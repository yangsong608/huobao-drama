/**
 * 统一生成任务服务 — 图片/视频生成共用 sys_task 表与同一条生命周期：
 * 创建(processing) → 适配器构建请求 → 同步完成或异步轮询 → 下载落盘 → 回写业务表
 */
import { db, getInsertId, schema } from '../db/index.js'
import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { downloadVideo, safeTaskError } from './video-download.js'
import { concatVideoParts, mergeStoryboardSlices, trimStoryboardSlice } from './ffmpeg-merge.js'
import { getProjectStorageRoot, isValidDramaId, projectStorageRelative } from './project-storage.js'
import { extractVideoFrame } from './video-frames.js'
import { STORAGE_ROOT } from '../utils/paths.js'
import { isLocalShimConfig } from './adapters/minimax-video.js'
import {
  buildSlicePrompt,
  computeSliceChainHash,
  parseStoryboardSlices,
  reusableSliceState,
  type V3GenerationSlice,
  type V3SliceState,
} from './video-slice-plan.js'
import { stripVideoAudio } from '../utils/video-audio-track.js'
import { prepareReferenceAudio, resolveReferenceAudioUrls } from './reference-audio.js'
import { resolveStoryboardVoiceReferences } from './character-voice-references.js'
import { getActiveConfig, getConfigById } from './ai.js'
import { now } from '../utils/response.js'
import { downloadFile, fetchImageAsCompressedDataUrl, generateImageThumb, getAbsolutePath, readImageAsCompressedDataUrl, saveBase64Image } from '../utils/storage.js'
import { extractVideoPoster } from '../utils/video-poster.js'
import { ffmpeg } from '../utils/ffmpeg.js'
import { getImageAdapter, getVideoAdapter } from './adapters/registry'
import { imageModelSupportsReferenceImages, imageReferenceLimit, durationSupportError, resolutionSupportError, videoModelCapabilities } from './model-capabilities.js'
import { normalizeVideoAudioMode, type VideoAudioMode } from './video-audio.js'
import { bootstrapCurrentFilmIfEmpty } from './film-hub.js'
import { queueAcceptance } from './storyboard-acceptance.js'
import { makeAcceptanceAdvisor } from './post-generation-validation.js'
import { getStoryboardPlanLineageError } from './storyboard-plan-document.js'
import type { AIConfig, ComfyTimelineTask, ImageProviderAdapter } from './adapters/types'
import { logTaskError, logTaskPayload, logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn, redactUrl } from '../utils/task-logger.js'
import { adoptContinuityFirstFrameForNextShot } from './continuity-first-frame.js'
import { withProviderSlot } from './provider-concurrency.js'
import { emitChange } from './sync-events.js'
import { crewImageAttemptQuota, retryableCrewImageTask } from './crew-image-budget.js'
import { crewRepairAttemptQuota } from './crew-repair-budget.js'
import { assertVideoPromptFinal } from './production-contracts.js'
import { compileLocalH3Prompt } from './h3-prompt.js'
import { hasReferenceGuide } from './video-reference-guide.js'
import { isH3TranslationEnabled } from './app-settings.js'

type TaskType = 'image' | 'video'

const activeTasks = new Set<number>()
const videoSubmissions = new Set<string>()
function assertVideoNotCancelled(id: number) {
  if (db.select().from(schema.appSettings).where(eq(schema.appSettings.key, `video.cancel.${id}`)).get()) {
    const error = new Error('任务已取消采用；供应商已提交请求可能继续运行，迟到结果保留但不激活') as Error & { code: string }
    error.code = 'cancelled'
    throw error
  }
}

export function cancelVideoTask(id: number, expectedUpdatedAt: string, note: string) {
  if (typeof note !== 'string' || note.trim().length < 5 || note.length > 2000) throw new Error('取消依据至少5字，最多2000字')
  return db.transaction(tx => {
    const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, id)).get()
    if (!task || task.type !== 'video' || task.status === 'completed' || task.updatedAt !== expectedUpdatedAt) throw new Error('任务不存在、已完成或已变化，请刷新')
    const at = now()
    const uncertain = !task.taskId && !task.resultUrl
    tx.insert(schema.appSettings).values({ key: `video.cancel.${id}`, value: JSON.stringify({ taskId: id, note: note.trim(), upstreamTaskId: task.taskId, submissionUnknown: uncertain, at }), updatedAt: at }).onConflictDoNothing().run()
    tx.update(schema.sysTask).set({ status: 'failed', stage: 'cancelled', errorCode: uncertain ? 'submission_unknown' : 'cancelled', errorMsg: '已取消本地采用；已提交的供应商任务可能继续运行，请保留原任务核对', updatedAt: at }).where(eq(schema.sysTask.id, id)).run()
    return { id, stage: 'cancelled' }
  }, { behavior: 'immediate' })
}
function runBackground(id: number, job: () => Promise<void>) {
  if (activeTasks.has(id)) return
  activeTasks.add(id)
  void job().catch(error => failTask(id, safeTaskError(error))).finally(() => activeTasks.delete(id))
}

/** 续段在当前任务回调内启动，必须等 activeTasks 释放后再排队，否则会被自锁丢弃。 */
function runBackgroundDeferred(id: number, job: () => Promise<void>) {
  const schedule = () => {
    if (activeTasks.has(id)) {
      setTimeout(schedule, 10)
      return
    }
    runBackground(id, job)
  }
  setTimeout(schedule, 0)
}

const taskLabel = (type: TaskType) => (type === 'image' ? 'ImageTask' : 'VideoTask')

function promptHash(prompt: string): string {
  return createHash('sha256').update(prompt).digest('hex')
}

export interface VideoPromptAdapterEvidence {
  kind: 'identity' | 'voice_reference' | 'local_h3' | 'reference_guide'
  version: string
  deterministic: boolean
  translationEnabled?: boolean
  inputHash: string
  outputHash: string
}

export interface VideoPromptRequestEvidence {
  approvedPromptSnapshot: string | null
  approvedPromptHash: string | null
  approvedPromptRevision: number | null
  requestPromptSnapshot: string | null
  requestPromptHash: string | null
  promptAdapter: VideoPromptAdapterEvidence | null
  promptSnapshot: string | null
}

// 轮询节奏：图片 5s×120（上限 10 分钟）；视频 10s×300
const POLL_PROFILES: Record<TaskType, { attempts: number; intervalMs: number; maxDurationMs: number | null }> = {
  image: { attempts: 120, intervalMs: 5000, maxDurationMs: 600_000 },
  video: { attempts: 300, intervalMs: 10_000, maxDurationMs: null },
}

interface GenerateImageParams {
  storyboardId?: number
  directorSketchId?: number
  dramaId?: number
  sceneId?: number
  characterId?: number
  propId?: number
  prompt: string
  /** V3 分镜必须提交当前审定视频提示的修订与哈希；provider 请求只消费该版本。 */
  promptRevision?: number
  promptHash?: string
  model?: string
  size?: string
  referenceImages?: string[]
  frameType?: string
  configId?: number
  crewWork?: { workId: number; expectedRevision: number; profileVersionId: number; inputHash: string; compositionEventId?: number;
    retryContext?: { reviewEventId: number; targetEventId: number; checks: unknown[] }; failedTaskId?: number }
}

export interface GenerateVideoParams {
  storyboardId?: number
  dramaId?: number
  /** ComfyUI 整集任务归属集；写入 params 供任务抽屉和成片登记使用 */
  episodeId?: number
  /** AI 过渡片段：video_transitions.id（与 storyboardId 互斥） */
  transitionId?: number
  /** 过渡断点的来源镜头，便于任务抽屉还原 */
  fromStoryboardId?: number
  toStoryboardId?: number
  prompt: string
  /** V3 视频必须提交当前审定视频提示的修订与哈希。 */
  promptRevision?: number
  promptHash?: string
  /** 任务创建时冻结的审定稿与请求稿；下游恢复不得重新推导。 */
  approvedPromptSnapshot?: string
  approvedPromptHash?: string
  approvedPromptRevision?: number
  requestPromptSnapshot?: string
  requestPromptHash?: string
  promptAdapter?: VideoPromptAdapterEvidence
  /** ComfyUI 整集请求中逐镜的审定稿/请求稿证据。 */
  promptEvidence?: VideoPromptRequestEvidence[]
  model?: string
  referenceMode?: string
  imageUrl?: string
  firstFrameUrl?: string
  lastFrameUrl?: string
  referenceImageUrls?: string[]
  /**
   * 参考图用途说明（由调用方按最终图片顺序生成）。
   * 只在请求稿上追加，不改写审定稿：审定稿哈希与血缘保持原样。
   */
  referenceGuidePrompt?: string
  referenceVideoUrls?: string[]
  referenceAudioUrls?: string[]
  referenceFileUrl?: string
  referenceLinkUrl?: string
  generateAudio?: boolean
  /** native 原生音画 / ambient 只要环境声（后期配音）/ silent 不要音轨 */
  audioMode?: VideoAudioMode
  duration?: number
  /** 过渡请求的原始时长与按模型折算后的时长 */
  durationRequested?: number
  durationEffective?: number
  /** 本地 H3 过渡允许低于常规下限的短时长 */
  allowShortDuration?: boolean
  aspectRatio?: string
  resolution?: string
  quality?: 'preview' | 'final'
  seed?: number
  promptExtend?: boolean
  watermark?: boolean
  configId?: number
  forceNew?: boolean
  crewRepair?: { rootTaskId: number; reportId: number; attempt: number }
  /**
   * 成片验收的自动重生成计数（post-generation-validation.ts 写入）。
   * 必须显式落库到 sys_task.params，否则每次读到的都是 0，限次形同虚设。
   * validation_prompt_retry_count 是跨任务的「同一提示词」累计，用于熔断。
   */
  validation_auto_retry_count?: number
  validation_prompt_retry_count?: number
  /** ComfyUI 整集时间线（与 storyboardId 互斥） */
  comfyTimeline?: ComfyTimelineTask
}

export async function generateImage(params: GenerateImageParams): Promise<number> {
  // 指定配置（集锁定）可能已停用/删除/厂商收敛，失效时回退到当前启用配置，避免生成被旧引用卡死
  const config = params.configId
    ? (await getConfigById(params.configId)) ?? (params.crewWork ? null : await getActiveConfig('image'))
    : await getActiveConfig('image')
  if (!config) throw new Error('未配置图片模型，请先到「设置」页添加并启用 AI 服务')
  if (config.serviceType !== 'image') throw new Error('摄影工单绑定的配置不是图片服务')

  // 参考图能力在提交任务前按模型校验：厂商支持不代表当前模型支持
  // （如阿里云仅 qwen-image-edit 系列可用参考图），避免任务创建后才失败
  const imageModel = params.model || config.model
  if (params.referenceImages?.length) {
    if (getImageAdapter(config.provider).supportsReferenceImages === false || !imageModelSupportsReferenceImages(config.provider, imageModel)) {
      throw new Error(`当前图片模型（${imageModel || config.provider}）不支持参考图生成，请改用支持参考图的模型（如 Gemini / GPT Image / Seedream / qwen-image-edit），或移除参考图后再生成`)
    }
    const limit = imageReferenceLimit(config.provider, imageModel)
    if (limit > 0 && params.referenceImages.length > limit) {
      throw new Error(`当前图片模型最多支持 ${limit} 张参考图，当前 ${params.referenceImages.length} 张`)
    }
  }

  const id = await createTask('image', config, {
    storyboardId: params.storyboardId,
    directorSketchId: params.directorSketchId,
    dramaId: params.dramaId,
    sceneId: params.sceneId,
    characterId: params.characterId,
    propId: params.propId,
    prompt: params.prompt,
    model: params.model || config.model,
  }, {
    size: params.size || '1920x1080',
    frameType: params.frameType,
    referenceImages: params.referenceImages,
    ...(params.crewWork ? { crewWorkId: params.crewWork.workId, crewInputHash: params.crewWork.inputHash,
      crewProfileVersionId: params.crewWork.profileVersionId, crewCompositionEventId: params.crewWork.compositionEventId,
      crewFailedImageTaskId: params.crewWork.failedTaskId,
      crewImageRetryContext: params.crewWork.retryContext, frameType: 'composed' } : {}),
  }, params.crewWork)

  logTaskStart('ImageTask', 'enqueue', {
    id,
    provider: config.provider,
    storyboardId: params.storyboardId,
    sceneId: params.sceneId,
    characterId: params.characterId,
    frameType: params.crewWork ? 'composed' : params.frameType,
    model: params.model || config.model,
  })
  logTaskPayload('ImageTask', 'enqueue params', {
    id,
    config: { provider: config.provider, model: config.model, baseUrl: config.baseUrl },
    params,
  })
  return id
}

export async function generateVideo(params: GenerateVideoParams): Promise<number> {
  const storyboardId = params.storyboardId
  const transitionId = params.transitionId
  const episodeRun = params.comfyTimeline && params.episodeId ? `ep-${params.episodeId}` : ''
  const submissionKey = storyboardId ? `sb-${storyboardId}` : transitionId ? transitionTaskKey(transitionId) : episodeRun
  if (submissionKey && videoSubmissions.has(submissionKey)) throw new Error('该任务正在提交，请勿重复点击')
  if (submissionKey) videoSubmissions.add(submissionKey)
  try {
    if (storyboardId) {
      assertVideoPromptFinal(storyboardId, params.promptRevision, params.promptHash)
    }
    if (storyboardId) {
      const [latest] = await db.select().from(schema.sysTask).where(and(eq(schema.sysTask.type, 'video'), eq(schema.sysTask.storyboardId, storyboardId)))
        .orderBy(desc(schema.sysTask.id)).limit(1)
      if (latest?.status === 'processing') throw new Error('该分镜已有运行中的任务，请等待结果')
      if (latest?.errorCode === 'submission_unknown') throw new Error('视频提交结果未知，请先核对原任务；强制新建不能绕过核对')
      if (latest?.status === 'failed' && params.forceNew !== true) throw new Error('请先恢复原任务；重新生成需确认可能再次计费')
    }
    if (transitionId) {
      const [latest] = await db.select().from(schema.sysTask).where(and(eq(schema.sysTask.type, 'video'), eq(schema.sysTask.transitionId, transitionId)))
        .orderBy(desc(schema.sysTask.id)).limit(1)
      if (latest?.status === 'processing') throw new Error('该过渡片段已有运行中的任务，请等待结果')
      if (latest?.errorCode === 'submission_unknown') throw new Error('过渡提交结果未知，请先核对原任务')
      if (latest?.status === 'failed' && params.forceNew !== true) throw new Error('该过渡片段上次生成失败；重试需确认可能再次计费')
    }
    // 指定配置（集锁定）可能已停用/删除/厂商收敛，失效时回退到当前启用配置
    const config = params.configId
      ? (await getConfigById(params.configId)) ?? await getActiveConfig('video')
      : await getActiveConfig('video')
    if (!config) throw new Error('未配置视频模型，请先到「设置」页添加并启用 AI 服务')
    if (params.comfyTimeline && String(config.provider).toLowerCase() !== 'comfyui') {
      throw new Error('ComfyUI 整集任务必须使用 ComfyUI 视频配置')
    }

    if (storyboardId) {
      const final = assertVideoPromptFinal(storyboardId, params.promptRevision, params.promptHash)
      const approvedPromptSnapshot = final.prompt
      // 请求侧硬约束只进请求稿：审定稿仍是同一份哈希，重试/对账不会被判成改稿。
      // 1) 字幕：模型会把提示词正文或台词渲染成烧录字幕（真实案例：ep11 S01-01 烧入
      //    「坡石坡断水泥板后窝」、S01-04 烧入对白字幕并出现错字），末尾的负面约束压不住。
      // 2) 短镜：分镜只有 2–3 秒但模型最小生成 6 秒，多出来的几秒模型会自由加戏
      //    （把画外人物拉进画面、道具异化），必须明确「动作只占前 N 秒，其后保持不变」。
      const [shotRow] = await db.select({
        duration: schema.storyboards.duration,
        castOnScreen: schema.storyboards.castOnScreen,
        castOffScreen: schema.storyboards.castOffScreen,
      })
        .from(schema.storyboards)
        .where(eq(schema.storyboards.id, storyboardId))
      const plannedSeconds = Number(shotRow?.duration || 0)
      const requestedSeconds = Number(params.duration || 0)
      const requestNotes: string[] = [
        '【发送约束】画面中禁止出现任何文字、字幕、台词字幕、标题、水印或水印条；台词只作为语音输出，不得渲染成画面文字。',
      ]
      // 3) 空镜：审定稿的负面约束只有一句泛泛的「不得出现计划外人物」，压不住模型。
      //    实测 ep14 S01-01（空镜，画外为吕小鱼/吕树）连续 6 次成片都在前景出现两人：
      //    合同正面描述要求「来往行人脸上染红」，模型把行人演成主角并肩走进画面中央。
      //    空镜必须显式禁止近景人物与具名角色，并给群众划定量级上限。
      const parseIds = (raw: string | null) => {
        try {
          const parsed = JSON.parse(raw || '[]')
          return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : []
        } catch { return [] }
      }
      const onScreenIds = parseIds(shotRow?.castOnScreen ?? null)
      if (!onScreenIds.length) {
        const offIds = parseIds(shotRow?.castOffScreen ?? null)
        const offNames = offIds.length
          ? (await db.select({ name: schema.characters.name })
            .from(schema.characters)
            .where(inArray(schema.characters.id, offIds)))
            .map(row => String(row.name || '').trim()).filter(Boolean)
          : []
        requestNotes.push(
          '【空镜约束】本镜画面内没有任何具名角色。'
          + (offNames.length ? `不得出现${offNames.join('、')}，也不得出现他们的背影、侧影或局部身体；` : '')
          + '不得出现任何近景或中景人物，不得有人物占据前景、遮挡镜头或成为画面主体；'
          + '合同提到的行人/围观者只允许作为远景背景，人物高度不超过画高 1/8，不得走近镜头。',
        )
      }
      if (plannedSeconds > 0 && requestedSeconds > plannedSeconds + 0.05) {
        requestNotes.push(
          `【时长说明】本镜实际生成 ${requestedSeconds} 秒，但分镜动作只占前 ${plannedSeconds} 秒；`
          + `${plannedSeconds} 秒之后保持当前姿态、构图、人物位置与道具状态不变，`
          + '不新增动作、人物、道具或镜头变化。',
        )
      }
      const requestNoteBlock = requestNotes.join('\n')
      const withRequestNotes = (prompt: string) => `${prompt.replace(/\s+$/, '')}\n\n${requestNoteBlock}`
      // 参考图说明只进请求稿：审定稿仍是同一份哈希，重试/对账不会被判成改稿。
      const referenceGuide = String(params.referenceGuidePrompt || '').trim()
      const withReferenceGuide = (prompt: string) => {
        const withNotes = withRequestNotes(prompt)
        return referenceGuide && !hasReferenceGuide(withNotes)
          ? `${withNotes}\n\n${referenceGuide}`
          : withNotes
      }
      let requestPromptSnapshot = withReferenceGuide(approvedPromptSnapshot)
      let promptAdapter: VideoPromptAdapterEvidence = {
        kind: 'identity',
        version: 'identity-v1',
        deterministic: true,
        inputHash: promptHash(approvedPromptSnapshot),
        outputHash: promptHash(approvedPromptSnapshot),
      }
      if (!isLocalShimConfig(config)) {
        const voices = await resolveStoryboardVoiceReferences(
          approvedPromptSnapshot,
          storyboardId,
          params.referenceAudioUrls || [],
        )
        if (voices.hasVoiceReferences
          && normalizeVideoAudioMode(params.audioMode, params.generateAudio) === 'silent') {
          throw new Error('引用角色音色时需要开启视频声音')
        }
        if (voices.prompt !== approvedPromptSnapshot) {
          requestPromptSnapshot = withReferenceGuide(voices.prompt)
          params.referenceAudioUrls = voices.audioUrls
          promptAdapter = {
            kind: 'voice_reference',
            version: 'voice-reference-v1',
            deterministic: true,
            inputHash: promptHash(approvedPromptSnapshot),
            outputHash: promptHash(requestPromptSnapshot),
          }
        }
      }
      if (!isLocalShimConfig(config)
        && String(config.provider).toLowerCase() !== 'aliyun'
        && (params.referenceAudioUrls?.length || 0) > 0
        && (params.referenceImageUrls?.length || 0) + (params.referenceVideoUrls?.length || 0) === 0) {
        throw new Error('参考音频需要至少 1 个参考图片或视频')
      }
      if (isLocalShimConfig(config) && approvedPromptSnapshot.trim()) {
        const translationEnabled = isH3TranslationEnabled()
        let audioMode = normalizeVideoAudioMode(params.audioMode, params.generateAudio)
        // 无台词镜必须在提交前降为 silent：H3 的 negative 压不住自由生成，
        // 实测镜1（无台词、提示词里没有 <d>）仍生成了听不懂的人声和一段旋律 BGM。
        // 只靠收尾规则「不要念」不够——它连音轨都不该有，环境声由后期声音设计补。
        const lineCount = db.select({ id: schema.storyboardLines.id }).from(schema.storyboardLines)
          .where(and(
            eq(schema.storyboardLines.storyboardId, storyboardId),
            isNull(schema.storyboardLines.deletedAt),
          ))
          .all().length
        if (audioMode !== 'silent' && lineCount === 0) {
          audioMode = 'silent'
          params.audioMode = 'silent'
          params.generateAudio = false
          logTaskProgress('VideoGenerate', 'no-dialogue-silent', { storyboardId, lineCount })
        }
        requestPromptSnapshot = await compileLocalH3Prompt(withReferenceGuide(approvedPromptSnapshot), audioMode, { translationEnabled })
        promptAdapter = {
          kind: 'local_h3',
          version: 'local-h3-v1',
          deterministic: !translationEnabled,
          translationEnabled,
          inputHash: promptHash(approvedPromptSnapshot),
          outputHash: promptHash(requestPromptSnapshot),
        }
      }
      if (promptAdapter.kind === 'identity' && requestPromptSnapshot !== approvedPromptSnapshot) {
        promptAdapter = {
          kind: 'reference_guide',
          version: 'reference-guide-v1',
          deterministic: true,
          inputHash: promptHash(approvedPromptSnapshot),
          outputHash: promptHash(requestPromptSnapshot),
        }
      }
      params = {
        ...params,
        prompt: requestPromptSnapshot,
        approvedPromptSnapshot,
        approvedPromptHash: final.promptHash,
        approvedPromptRevision: final.revision,
        requestPromptSnapshot,
        requestPromptHash: promptHash(requestPromptSnapshot),
        promptAdapter,
      }
    }
    params.referenceAudioUrls = await prepareReferenceAudio(params.referenceAudioUrls, config.provider)

    // V3 多切片：单镜拆成多个生成段时任务只先跑第 1 段；完成后链式续段并合并。
    // 成本保护：同切片配置的上一失败任务已下载的分段直接复用，不重复计费。
    let sliceChain: { slices: V3GenerationSlice[]; state: V3SliceState; taskParams: Record<string, unknown> } | null = null
    if (storyboardId && !transitionId && !params.comfyTimeline) {
      const [sb] = await db.select({ generationSlicesJson: schema.storyboards.generationSlicesJson })
        .from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
      const slices = parseStoryboardSlices(sb?.generationSlicesJson)
      if (slices.length > 1) {
        const approvedPrompt = params.approvedPromptSnapshot || params.prompt
        const requestBasePrompt = params.requestPromptSnapshot || params.prompt
        const [failed] = await db.select().from(schema.sysTask).where(and(
          eq(schema.sysTask.type, 'video'),
          eq(schema.sysTask.storyboardId, storyboardId),
          eq(schema.sysTask.status, 'failed'),
        )).orderBy(desc(schema.sysTask.id)).limit(1)
        const state = failed?.params
          ? reusableSliceState(parseTaskParams(failed.params), slices, requestBasePrompt, p => fs.existsSync(getAbsolutePath(p)))
          : undefined
        const nextIndex = (state?.completed.length ?? 0) + 1
        const next = slices[nextIndex - 1]
        const firstFrameFromState = state && nextIndex > 1 ? state.completed[nextIndex - 2]?.endFramePath : undefined
        sliceChain = {
          slices,
          state: state ?? { completed: [] },
          taskParams: {
            v3Slices: slices,
            v3SliceState: state ?? { completed: [] },
            v3BasePrompt: requestBasePrompt,
            v3ApprovedPromptSnapshot: approvedPrompt,
            v3ApprovedPromptHash: params.approvedPromptHash,
            v3ApprovedPromptRevision: params.approvedPromptRevision,
            v3PromptAdapter: params.promptAdapter,
            v3SliceChainHash: computeSliceChainHash(slices, requestBasePrompt),
          },
        }
        params.prompt = buildSlicePrompt(requestBasePrompt, next, slices, { isLocalShim: isLocalShimConfig(config) })
        params.duration = next.generationSeconds
        if (firstFrameFromState) params.firstFrameUrl = firstFrameFromState
      }
    }

    if (params.storyboardId && !params.aspectRatio) {
      const [project] = await db.select({ aspectRatio: schema.dramas.aspectRatio })
        .from(schema.storyboards)
        .innerJoin(schema.episodes, eq(schema.episodes.id, schema.storyboards.episodeId))
        .innerJoin(schema.dramas, eq(schema.dramas.id, schema.episodes.dramaId))
        .where(eq(schema.storyboards.id, params.storyboardId))
        .limit(1)
      if (project?.aspectRatio) params.aspectRatio = project.aspectRatio
    }

    if (!params.comfyTimeline) {
      const model = params.model || config.model
      const options = { localShim: isLocalShimConfig(config) }
      const capability = videoModelCapabilities(config.provider, model, options)
      const error = resolutionSupportError(config.provider, model, params.resolution, options)
        || durationSupportError(config.provider, model, params.resolution, params.duration, options)
      if (error) throw new Error(error)
      for (const slice of sliceChain?.slices || []) {
        const sliceError = durationSupportError(config.provider, model, params.resolution, slice.generationSeconds, options)
        if (sliceError || slice.generationSeconds < capability.minDuration) throw new Error(sliceError || `切片 ${slice.index} 时长低于模型下限`)
      }
      if (params.duration !== undefined && (!Number.isFinite(params.duration) || params.duration <= 0 || (!params.allowShortDuration && params.duration < capability.minDuration))) throw new Error(`视频时长必须至少为 ${capability.minDuration} 秒`)
      if ((params.referenceImageUrls?.length || 0) > capability.referenceImages || (params.referenceVideoUrls?.length || 0) > capability.referenceVideos || (params.referenceAudioUrls?.length || 0) > capability.referenceAudios) throw new Error('参考素材数量超出当前模型能力，请减少素材或更换模型')
    }
    const id = await createTask('video', config, {
      storyboardId: params.storyboardId,
      transitionId: params.transitionId,
      episodeId: params.episodeId,
      dramaId: params.dramaId,
      prompt: params.prompt,
      model: params.model || config.model,
    }, {
      episodeId: params.episodeId,
      transitionId: params.transitionId,
      fromStoryboardId: params.fromStoryboardId,
      toStoryboardId: params.toStoryboardId,
      ...(storyboardId ? {
        promptRevision: params.promptRevision,
        promptHash: params.promptHash,
        promptSnapshot: params.prompt,
        approvedPromptSnapshot: params.approvedPromptSnapshot,
        approvedPromptHash: params.approvedPromptHash,
        approvedPromptRevision: params.approvedPromptRevision,
        requestPromptSnapshot: params.requestPromptSnapshot,
        requestPromptHash: params.requestPromptHash,
        promptAdapter: params.promptAdapter,
      } : {}),
      ...(params.promptEvidence?.length ? { promptEvidence: params.promptEvidence } : {}),
      promptKind: params.transitionId ? 'transition' : undefined,
      comfyTimeline: params.comfyTimeline,
      referenceMode: params.referenceMode || 'reference',
      imageUrl: params.imageUrl,
      firstFrameUrl: params.firstFrameUrl,
      lastFrameUrl: params.lastFrameUrl,
      referenceImageUrls: params.referenceImageUrls,
      referenceVideoUrls: params.referenceVideoUrls,
      referenceAudioUrls: params.referenceAudioUrls,
      referenceFileUrl: params.referenceFileUrl,
      referenceLinkUrl: params.referenceLinkUrl,
      generateAudio: params.generateAudio === false ? 0 : 1,
      audioMode: params.audioMode || 'native',
      duration: params.duration,
      durationRequested: params.durationRequested,
      durationEffective: params.durationEffective,
      allowShortDuration: params.allowShortDuration === true,
      aspectRatio: params.aspectRatio,
      // 统一存为项目内部格式，各适配器再转换为官方大小写与枚举。
      resolution: normalizeStoredVideoResolution(params.resolution),
      quality: params.quality,
      seed: params.seed,
      promptExtend: params.promptExtend,
      watermark: params.watermark,
      ...(params.crewRepair ? { crewRepair: params.crewRepair } : {}),
      // 成片验收的自动重生成计数必须落库：createTask 的 params 是白名单构造，
      // 不显式透传就会被丢弃，导致 post-generation-validation 每次读到的 used 都是 0，
      // MAX_AUTO_REGENERATE 形同虚设——ep14 S01-01 因此连续重生成 6 次（1074→1086），
      // 每次都是同一份与验收口径冲突的提示词，纯烧钱。
      // validation_prompt_retry_count 是跨任务的「同一提示词」累计，用于熔断。
      ...(params.validation_auto_retry_count !== undefined
        ? { validation_auto_retry_count: params.validation_auto_retry_count }
        : {}),
      ...(params.validation_prompt_retry_count !== undefined
        ? { validation_prompt_retry_count: params.validation_prompt_retry_count }
        : {}),
      ...(sliceChain ? sliceChain.taskParams : {}),
    })

    logTaskStart('VideoTask', 'enqueue', {
      id,
      provider: config.provider,
      storyboardId: params.storyboardId,
      episodeId: params.episodeId,
      dramaId: params.dramaId,
      referenceMode: params.referenceMode || 'reference',
      duration: params.duration || 5,
    })
    logTaskPayload('VideoTask', 'enqueue params', {
      id,
      config: { provider: config.provider, model: config.model, baseUrl: config.baseUrl },
      params: params.comfyTimeline
        ? {
            ...params,
            comfyTimeline: {
              node: params.comfyTimeline.node,
              input: params.comfyTimeline.input,
              segmentStoryboardIds: params.comfyTimeline.segmentStoryboardIds,
              fps: params.comfyTimeline.fps,
              totalFrames: params.comfyTimeline.totalFrames,
              timelineData: '[timeline_data omitted]',
              workflow: '[workflow omitted]',
            },
          }
        : params,
    })
    return id
  } finally {
    if (submissionKey) videoSubmissions.delete(submissionKey)
  }
}

async function resolveEpisodeId(fields: { episodeId?: number; storyboardId?: number; transitionId?: number; directorSketchId?: number }): Promise<number | null> {
  if (fields.episodeId) return fields.episodeId
  if (fields.storyboardId) {
    const [sb] = await db.select({ episodeId: schema.storyboards.episodeId })
      .from(schema.storyboards).where(eq(schema.storyboards.id, fields.storyboardId))
    return sb?.episodeId ?? null
  }
  if (fields.transitionId) {
    const [tr] = await db.select({ episodeId: schema.videoTransitions.episodeId })
      .from(schema.videoTransitions).where(eq(schema.videoTransitions.id, fields.transitionId))
    return tr?.episodeId ?? null
  }
  if (fields.directorSketchId) {
    const [sketch] = await db.select({ episodeId: schema.directorSketches.episodeId })
      .from(schema.directorSketches).where(eq(schema.directorSketches.id, fields.directorSketchId))
    return sketch?.episodeId ?? null
  }
  return null
}

async function createTask(
  type: TaskType,
  config: AIConfig,
  fields: {
    storyboardId?: number
    transitionId?: number
    directorSketchId?: number
    episodeId?: number
    dramaId?: number
    sceneId?: number
    characterId?: number
    propId?: number
    prompt: string
    model?: string | null
  },
  params: Record<string, unknown>,
  crewWork?: GenerateImageParams['crewWork'],
): Promise<number> {
  const ts = now()
  const episodeId = await resolveEpisodeId(fields)
  const id = db.transaction(tx => {
    const work = crewWork ? tx.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, crewWork.workId)).get() : null
    if (crewWork && (!work || work.revision !== crewWork.expectedRevision || work.status !== (crewWork.failedTaskId ? 'failed' : crewWork.retryContext ? 'rejected' : 'awaiting_media')
      || work.profileVersionId !== crewWork.profileVersionId || work.inputHash !== crewWork.inputHash
      || work.storyboardId !== fields.storyboardId || work.episodeId !== episodeId || work.dramaId !== fields.dramaId)) {
      throw new Error('摄影工单版本、状态或冻结输入已变化')
    }
    if (crewWork?.failedTaskId && retryableCrewImageTask(work!, tx)?.task.id !== crewWork.failedTaskId) throw new Error('失败图片任务已变化或需要先核对上游结果')
    if (crewWork?.retryContext && (JSON.parse(work!.reviewJson || '{}').eventId !== crewWork.retryContext.reviewEventId
      || JSON.parse(work!.artifactJson || '{}').eventId !== crewWork.retryContext.targetEventId)) throw new Error('图片返修审核对象已变化')
    if (crewWork && params.crewImageRetryContext && crewRepairAttemptQuota(work!.storyboardId, work!.inputHash, tx).remaining <= 0) {
      throw new Error('此镜头输入的两轮返修次数已用尽')
    }
    if (crewWork && crewImageAttemptQuota(work!.storyboardId, work!.inputHash, tx).remaining <= 0) {
      throw new Error('此镜头输入的图片尝试次数已用尽')
    }
    if (type === 'video' && fields.storyboardId) {
      const shot = tx.select().from(schema.storyboards).where(eq(schema.storyboards.id, fields.storyboardId)).get()
      const selected = shot?.firstFrameImage
      const slots = ['imageUrl', 'firstFrameUrl', 'referenceImageUrls'].filter(key =>
        Array.isArray(params[key]) ? (params[key] as unknown[]).includes(selected) : params[key] === selected)
      if (selected && slots.length) {
        params.selectedFrameSnapshot = {
          url: selected, revision: shot.firstFrameRevision, slots,
          sha256: /^https?:\/\//i.test(selected) ? null
            : createHash('sha256').update(fs.readFileSync(getAbsolutePath(selected))).digest('hex'),
        }
      }
    }
    const row = tx.insert(schema.sysTask).values({
      type,
      ...fields,
      episodeId,
      provider: config.provider,
      configId: config.id,
      configBaseUrl: config.baseUrl,
      stage: 'submitting',
      params: JSON.stringify(params),
      status: 'processing',
      createdAt: ts,
      updatedAt: ts,
    }).returning({ id: schema.sysTask.id }).get()
    if (crewWork) tx.update(schema.crewWorks).set({ status: 'running', activeTaskId: row.id,
      revision: crewWork.expectedRevision + 1, updatedAt: ts }).where(eq(schema.crewWorks.id, crewWork.workId)).run()
    return row.id
  }, { behavior: 'immediate' })
  runBackground(id, () => processTask(id, config, type))
  return id
}

function parseTaskParams(raw: string | null | undefined): Record<string, any> {
  if (!raw) return {}
  try {
    return JSON.parse(raw) || {}
  } catch {
    return {}
  }
}

function assertSelectedFrameCurrent(storyboardId: number | null | undefined, params: Record<string, any>) {
  if (storyboardId) {
    const final = assertVideoPromptFinal(storyboardId, params.promptRevision, params.promptHash)
    if (params.approvedPromptHash && String(params.approvedPromptHash) !== String(final.promptHash)) {
      const error = new Error('生成任务固化的审定提示哈希已失效，请重新创建任务') as Error & { code: string }
      error.code = 'plan_stale'
      throw error
    }
    const frozenApprovedPrompt = String(params.approvedPromptSnapshot ?? '').trim()
      ? String(params.approvedPromptSnapshot)
      : String(params.promptSnapshot ?? '')
    if (frozenApprovedPrompt.trim() && frozenApprovedPrompt.trim() !== final.prompt.trim()) {
      const error = new Error('生成任务固化的视频提示与当前审定稿不一致，请重新创建任务') as Error & { code: string }
      error.code = 'plan_stale'
      throw error
    }
  }
  const snapshot = params.selectedFrameSnapshot
  if (!storyboardId || !snapshot) return
  const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()
  let currentHash: string | null = null
  if (snapshot.sha256) {
    try { currentHash = createHash('sha256').update(fs.readFileSync(getAbsolutePath(snapshot.url))).digest('hex') } catch {}
  }
  if (!shot || shot.deletedAt || shot.firstFrameImage !== snapshot.url
    || shot.firstFrameRevision !== snapshot.revision || currentHash !== snapshot.sha256) {
    const error = new Error('视频引用的采用首帧已变化或文件已失效，请核对首帧后重新生成') as Error & { code: string }
    error.code = 'plan_stale'
    throw error
  }
}

function assertVideoResultPlanLineage(
  record: SysTaskRecord,
  params: Record<string, any>,
  action: string,
) {
  const timeline = params.comfyTimeline as ComfyTimelineTask | undefined
  const storyboardIds = record.storyboardId
    ? [record.storyboardId]
    : Array.isArray(timeline?.segmentStoryboardIds)
      ? timeline.segmentStoryboardIds.map(Number).filter(id => Number.isInteger(id) && id > 0)
      : []
  if (!storyboardIds.length) return
  const episodeId = Number(record.episodeId || params.episodeId)
    || (record.storyboardId
      ? db.select({ episodeId: schema.storyboards.episodeId })
        .from(schema.storyboards)
        .where(eq(schema.storyboards.id, record.storyboardId))
        .get()?.episodeId
      : null)
  if (!episodeId) return
  const lineageError = getStoryboardPlanLineageError(Number(episodeId), action, storyboardIds)
  if (lineageError) {
    const error = new Error(lineageError) as Error & { code: string }
    error.code = 'plan_stale'
    throw error
  }
}

async function processTask(id: number, config: AIConfig, type: TaskType) {
  // 视频按接口共享并发上限（默认 5），不同服务商/配置互不占用槽位
  if (type === 'video') {
    return withProviderSlot('video', config, () => runTask(id, config))
  }
  return runTask(id, config)
}

async function runTask(id: number, config: AIConfig) {
  let submissionAttempted = false
  let upstreamAccepted = false
  try {
    const [record] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id))
    if (!record) return
    const type = record.type as TaskType
    const params = parseTaskParams(record.params)
    if (type === 'video') {
      assertVideoNotCancelled(id)
      const timeline = params.comfyTimeline as ComfyTimelineTask | undefined
      const storyboardIds = record.storyboardId
        ? [record.storyboardId]
        : Array.isArray(timeline?.segmentStoryboardIds)
          ? timeline.segmentStoryboardIds.map(Number).filter(id => Number.isInteger(id) && id > 0)
          : []
      const targetEpisodeId = Number(record.episodeId || params.episodeId) || null
      const lineageError = targetEpisodeId && storyboardIds.length
        ? getStoryboardPlanLineageError(targetEpisodeId, '提交视频生成', storyboardIds)
        : null
      if (lineageError) {
        await failTask(id, lineageError, 'plan_stale')
        return
      }
    }
    const label = taskLabel(type)
    logTaskProgress(label, 'build-request', {
      id,
      provider: config.provider,
      storyboardId: record.storyboardId,
      sceneId: record.sceneId,
      characterId: record.characterId,
    })

    let url: string, method: string, headers: Record<string, string>, body: unknown

    if (type === 'image') {
      const adapter = getImageAdapter(config.provider)
      const resolvedReferenceImages = await normalizeReferenceImages(params.referenceImages)
      ;({ url, method, headers, body } = await adapter.buildGenerateRequest(config, {
        id: record.id,
        model: record.model,
        prompt: record.prompt,
        size: params.size,
        frameType: params.frameType,
        referenceImages: resolvedReferenceImages.length ? JSON.stringify(resolvedReferenceImages) : null,
      }))
    } else {
      const adapter = getVideoAdapter(config.provider)
      const resolvedImageUrl = await normalizeVideoReferenceUrl(params.imageUrl)
      const resolvedFirstFrameUrl = await normalizeVideoReferenceUrl(params.firstFrameUrl)
      const resolvedLastFrameUrl = await normalizeVideoReferenceUrl(params.lastFrameUrl)
      const resolvedReferenceImageUrls = await normalizeVideoReferenceUrls(params.referenceImageUrls)
      // 视频使用公网地址；短音色按厂商能力使用 data URL 或公网地址。
      const resolvedReferenceVideoUrls = resolvePublicMediaUrls(params.referenceVideoUrls, 'video')
      const resolvedReferenceAudioUrls = await resolveReferenceAudioUrls(params.referenceAudioUrls, config.provider)
      const resolvedReferenceFileUrl = resolvePublicMediaUrl(params.referenceFileUrl, 'file')
      ;({ url, method, headers, body } = await adapter.buildGenerateRequest(config, {
        id: record.id,
        model: record.model,
        prompt: record.prompt,
        referenceMode: params.referenceMode,
        imageUrl: resolvedImageUrl,
        firstFrameUrl: resolvedFirstFrameUrl,
        lastFrameUrl: resolvedLastFrameUrl,
        referenceImageUrls: resolvedReferenceImageUrls.length ? JSON.stringify(resolvedReferenceImageUrls) : null,
        referenceVideoUrls: resolvedReferenceVideoUrls.length ? JSON.stringify(resolvedReferenceVideoUrls) : null,
        referenceAudioUrls: resolvedReferenceAudioUrls.length ? JSON.stringify(resolvedReferenceAudioUrls) : null,
        referenceFileUrl: resolvedReferenceFileUrl,
        referenceLinkUrl: params.referenceLinkUrl,
        generateAudio: params.generateAudio,
        audioMode: params.audioMode,
        duration: params.duration,
        allowShortDuration: params.allowShortDuration,
        aspectRatio: params.aspectRatio,
        resolution: params.resolution,
        quality: params.quality,
        seed: params.seed,
        promptExtend: params.promptExtend,
        watermark: params.watermark,
        comfyTimeline: params.comfyTimeline,
      }))
    }

    logTaskProgress(label, 'request', {
      id,
      provider: config.provider,
      method,
      url: redactUrl(url),
      model: record.model,
    })

    const isMultipart = body instanceof FormData
    logTaskPayload(label, 'request payload', {
      id, method, url, headers,
      // multipart 表单（如 OpenAI /v1/images/edits）无法 JSON 化，记录字段摘要
      body: isMultipart
        ? `[multipart/form-data: ${[...(body as FormData).keys()].join(', ')}]`
        : params.comfyTimeline ? '[ComfyUI timeline workflow omitted]' : body,
    })

    if (type === 'video') {
      assertSelectedFrameCurrent(record.storyboardId, params)
      const requestEvidence = {
        sha256: createHash('sha256').update(JSON.stringify(body)).digest('hex'),
        selectedFrameSnapshot: params.selectedFrameSnapshot ?? null,
        promptRevision: params.promptRevision ?? null,
        promptHash: params.promptHash ?? null,
        approvedPromptRevision: params.approvedPromptRevision ?? null,
        approvedPromptHash: params.approvedPromptHash ?? null,
        approvedPromptSnapshot: params.approvedPromptSnapshot ?? null,
        requestPromptSnapshot: params.requestPromptSnapshot ?? params.promptSnapshot ?? null,
        requestPromptHash: params.requestPromptHash ?? null,
        promptAdapter: params.promptAdapter ?? null,
        promptSnapshot: params.promptSnapshot ?? null,
        promptEvidence: params.promptEvidence ?? null,
        inputSlots: {
          imageUrl: params.imageUrl ?? null,
          firstFrameUrl: params.firstFrameUrl ?? null,
          lastFrameUrl: params.lastFrameUrl ?? null,
          referenceImageUrls: params.referenceImageUrls ?? [],
          referenceVideoUrls: params.referenceVideoUrls ?? [],
          referenceAudioUrls: params.referenceAudioUrls ?? [],
          referenceFileUrl: params.referenceFileUrl ?? null,
          referenceLinkUrl: params.referenceLinkUrl ?? null,
        },
        createdAt: now(),
      }
      params.videoRequestEvidence = requestEvidence
      await db.update(schema.sysTask).set({ params: JSON.stringify(params), updatedAt: now() })
        .where(eq(schema.sysTask.id, record.id))
      record.params = JSON.stringify(params)
      assertSelectedFrameCurrent(record.storyboardId, params)
    }
    submissionAttempted = true
    let resp: Response
    for (let attempt = 0; ; attempt++) {
      if (type === 'video') {
        assertVideoNotCancelled(id)
        assertSelectedFrameCurrent(record.storyboardId, params)
      }
      resp = await fetch(url, {
        method,
        headers,
        body: isMultipart ? (body as FormData) : JSON.stringify(body),
        signal: AbortSignal.timeout(600_000),
      })
      const knownTask = resp.headers.get('X-Firemux-Task-Id') || resp.headers.get('X-Huobao-Task-Id')
      if (type === 'image' && config.provider === 'openai' && resp.status === 400 && !knownTask && !params.imageSizeCompatibility) {
        const error = await resp.clone().text()
        const { OpenAIImageAdapter } = await import('./adapters/openai-image.js')
        const adapter = new OpenAIImageAdapter()
        const size = adapter.compatibleSizeAfterRejection(resp.status, error, params.size)
        if (size) {
          params.imageSizeCompatibility = { requested: params.size, effective: size, reason: error.slice(0, 2000), at: now() }
          await db.update(schema.sysTask).set({ params: JSON.stringify(params), updatedAt: now() }).where(eq(schema.sysTask.id, id))
          record.params = JSON.stringify(params)
          if (body instanceof FormData) body.set('size', size)
          else body = { ...(body as Record<string, unknown>), size }
          await resp.body?.cancel()
          continue
        }
      }
      if (type !== 'video' || resp.status !== 429 || knownTask || attempt >= 2) break
      const retryAfter = resp.headers.get('Retry-After')
      const seconds = retryAfter == null ? NaN : Number(retryAfter)
      const advertisedDelay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter || '') - Date.now()
      // A long provider cooldown requires an explicit later retry, never an earlier send.
      if (advertisedDelay > 30_000) break
      const delay = Math.max(1000 * 2 ** attempt, Number.isFinite(advertisedDelay) ? advertisedDelay : 0)
      await resp.body?.cancel()
      params.videoSubmissionRetry = { reason: 'http_429', retries: attempt + 1, nextAttemptAt: new Date(Date.now() + delay).toISOString() }
      await db.update(schema.sysTask).set({ params: JSON.stringify(params), updatedAt: now() }).where(eq(schema.sysTask.id, id))
      record.params = JSON.stringify(params)
      await new Promise(resolve => setTimeout(resolve, delay))
    }

    // Firemux 在响应头提供内部任务编号；即使 JSON 响应体中断也能查询原任务。
    const gatewayTaskId = resp.headers.get('X-Firemux-Task-Id') || resp.headers.get('X-Huobao-Task-Id')
    upstreamAccepted = resp.ok || Boolean(gatewayTaskId)
    if (type === 'video' && gatewayTaskId) {
      await markPolling(id, gatewayTaskId)
      record.taskId = gatewayTaskId
    }

    if (!resp.ok) throw new Error(`API error ${resp.status}: ${await resp.text()}`)
    const result = await resp.json() as any
    logTaskPayload(label, 'response payload', { id, provider: config.provider, result })
    if (typeof result?.warning === 'string' && result.warning.trim()) {
      logTaskWarn(label, 'provider-warning', { id, provider: config.provider, warning: result.warning })
    }

    if (type === 'image') {
      const adapter = getImageAdapter(config.provider)
      const { isAsync, taskId, imageUrl } = adapter.parseGenerateResponse(result)

      if (!isAsync && imageUrl) {
        logTaskProgress(label, 'sync-complete', { id, imageUrl })
        await handleImageComplete(record, imageUrl)
        return
      }

      if (!isAsync && !imageUrl) {
        // 同步模式但无 URL（Gemini 等返回 base64）
        const b64 = adapter.extractImageBase64(result)
        if (b64) {
          logTaskProgress(label, 'sync-base64-complete', { id, mimeType: b64.mimeType })
          await handleImageCompleteBase64(record, b64.data, b64.mimeType)
          return
        }
        throw new Error('No image URL or base64 data in response')
      }

      await markPolling(id, taskId)
      await pollTask(record, config, taskId!)
      return
    }

    const adapter = getVideoAdapter(config.provider)
    const { isAsync, taskId, videoUrl, duration } = adapter.parseGenerateResponse(result)
    if (taskId) {
      await markPolling(id, taskId)
      record.taskId = taskId
    }

    if (!isAsync && videoUrl) {
      logTaskProgress(label, 'sync-complete', { id, videoUrl })
      await handleVideoComplete(record, videoUrl, duration ?? params.duration)
      return
    }

    await markPolling(id, taskId)
    await pollTask(record, config, taskId!)
  } catch (err: any) {
    const [current] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id))
    const uncertain = current?.type === 'video' && !current.taskId && !current.resultUrl
      && (upstreamAccepted || err instanceof TypeError || /timeout|abort|No task_id|API error 5/i.test(err.message))
    const crewImageUnknown = current?.type === 'image' && parseTaskParams(current.params).crewWorkId
      && submissionAttempted && !current.localPath
      && (current.taskId || current.resultUrl || !/^API error (400|422):/.test(String(err.message)))
    await failTask(id, safeTaskError(err), err?.code === 'plan_stale' ? 'plan_stale' : uncertain || crewImageUnknown ? 'submission_unknown' : undefined)
  }
}

async function markPolling(id: number, taskId: string | undefined) {
  const cancellation = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, `video.cancel.${id}`)).get()
  if (cancellation) {
    db.update(schema.sysTask).set({ taskId, status: 'failed', stage: 'cancelled', errorCode: taskId ? 'cancelled' : 'submission_unknown', updatedAt: now() }).where(eq(schema.sysTask.id, id)).run()
    assertVideoNotCancelled(id)
  }
  await db.update(schema.sysTask)
    .set({ taskId, stage: 'polling', status: 'processing', updatedAt: now() })
    .where(eq(schema.sysTask.id, id))
  logTaskProgress('SysTask', 'poll-start', { id, taskId })
}

async function failTask(id: number, message: string, code?: string) {
  const cancellation = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, `video.cancel.${id}`)).get()
  if (cancellation) {
    const record = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id)).get()
    db.update(schema.sysTask).set({ status: 'failed', stage: 'cancelled', errorCode: record?.taskId || record?.resultUrl ? 'cancelled' : 'submission_unknown', errorMsg: '已取消采用，供应商执行结果需按原任务核对', updatedAt: now() }).where(eq(schema.sysTask.id, id)).run()
    return
  }
  message = safeTaskError(message)
  logTaskError('SysTask', 'failed', { id, error: message })
  const [task] = await db.select({ transitionId: schema.sysTask.transitionId, directorSketchId: schema.sysTask.directorSketchId }).from(schema.sysTask).where(eq(schema.sysTask.id, id))
  const record = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id)).get()
  const crewWorkId = parseTaskParams(record?.params).crewWorkId
  const status = crewWorkId && code === 'submission_unknown' ? 'submission_unknown' : 'failed'
  await db.update(schema.sysTask)
    .set({ status, errorMsg: safeTaskError(message), ...(code ? { errorCode: code } : {}), updatedAt: now() })
    .where(eq(schema.sysTask.id, id))
  if (crewWorkId) {
    const work = await db.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, Number(crewWorkId))).get()
    if (work?.activeTaskId === id && work.status === 'running') {
      await db.update(schema.crewWorks).set({ status, revision: work.revision + 1, updatedAt: now() })
        .where(eq(schema.crewWorks.id, work.id))
    }
  }
  if (task?.transitionId) {
    // 只回写本任务关联的过渡记录，避免旧任务把重试后的新状态改成失败
    await db.update(schema.videoTransitions)
      .set({ status: 'failed', errorMsg: safeTaskError(message), updatedAt: now() })
      .where(and(eq(schema.videoTransitions.id, task.transitionId), eq(schema.videoTransitions.sysTaskId, id)))
  }
  if (task?.directorSketchId) {
    await db.update(schema.directorSketches)
      .set({ status: 'failed', errorMsg: safeTaskError(message), updatedAt: now() })
      .where(and(eq(schema.directorSketches.id, task.directorSketchId), eq(schema.directorSketches.taskId, id)))
  }
}

type SysTaskRecord = typeof schema.sysTask.$inferSelect

async function pollTask(record: SysTaskRecord, config: AIConfig, taskId: string) {
  const type = record.type as TaskType
  const label = taskLabel(type)
  // 整集 ComfyUI 时间线单次可跑 40 分钟以上，按视频档位放宽到约 100 分钟
  const profile = parseTaskParams(record.params)?.comfyTimeline
    ? { attempts: 600, intervalMs: 10_000, maxDurationMs: null }
    : POLL_PROFILES[type]
  const adapter = type === 'image' ? getImageAdapter(config.provider) : getVideoAdapter(config.provider)
  const startedAt = Date.now()

  for (let i = 0; i < profile.attempts; i++) {
    if (profile.maxDurationMs && Date.now() - startedAt >= profile.maxDurationMs) {
      await failTask(record.id, 'Timeout: Polling exceeded 10 minutes')
      return
    }
    await new Promise(r => setTimeout(r, profile.intervalMs))
    try {
      const { url, method, headers } = adapter.buildPollRequest(config, taskId)
      logTaskProgress(label, 'poll-request', {
        id: record.id,
        taskId,
        provider: config.provider,
        method,
        url: redactUrl(url),
        attempt: i + 1,
      })
      const remainingMs = profile.maxDurationMs
        ? Math.max(1_000, profile.maxDurationMs - (Date.now() - startedAt))
        : 600_000
      const resp = await fetch(url, {
        method,
        headers,
        signal: AbortSignal.timeout(remainingMs),
      })
      if (!resp.ok) continue
      const result = await resp.json() as any

      // 图片/视频 PollResponse 结构不同，这里统一按 any 取值后按 type 分支
      const pollResp: any = adapter.parsePollResponse(result, config, record)
      if (type === 'video' && pollResp.stage === 'transferring') {
        await db.update(schema.sysTask).set({ stage: 'transferring', updatedAt: now() }).where(eq(schema.sysTask.id, record.id))
      }

      if (pollResp.status === 'completed') {
        if (type === 'image') {
          if (pollResp.imageUrl) {
            logTaskSuccess(label, 'poll-complete', { id: record.id, taskId, imageUrl: pollResp.imageUrl })
            await handleImageComplete(record, pollResp.imageUrl)
            return
          }
          // URL 缺失时按 base64 处理（Gemini / Seedream b64_json 等）
          const b64 = (adapter as ImageProviderAdapter).extractImageBase64(result)
          if (b64) {
            logTaskSuccess(label, 'poll-base64-complete', { id: record.id, taskId, mimeType: b64.mimeType })
            await handleImageCompleteBase64(record, b64.data, b64.mimeType)
            return
          }
        } else if (pollResp.videoUrl) {
          logTaskSuccess(label, 'poll-complete', { id: record.id, taskId, videoUrl: pollResp.videoUrl })
          await handleVideoComplete(record, pollResp.videoUrl, pollResp.duration, pollResp.videoUrls)
          return
        }
      }
      if (pollResp.status === 'failed') {
        // 上游明确失败（如内容审核拦截）属终态：立即落库，不重试不等待超时
        const deliveryFailed = /video_transfer_failed/.test(pollResp.error || '')
        if (deliveryFailed) await db.update(schema.sysTask).set({ stage: 'transferring' }).where(eq(schema.sysTask.id, record.id))
        await failTask(record.id, pollResp.error || 'Generation failed', deliveryFailed ? 'delivery_failed' : 'generation_failed')
        return
      }
    } catch (err: any) {
      const exhausted = i === profile.attempts - 1
        || (profile.maxDurationMs != null && Date.now() - startedAt >= profile.maxDurationMs)
      if (exhausted) {
        await failTask(record.id, `Timeout: ${err.message}`)
        return
      }
      logTaskWarn(label, 'poll-retry', { id: record.id, taskId, attempt: i + 1, error: err.message })
    }
  }
  await failTask(record.id, 'Timeout: polling attempts exhausted')
}

async function handleImageComplete(record: SysTaskRecord, imageUrl: string) {
  const localPath = await downloadFile(imageUrl, 'images', { dramaId: record.dramaId })
  // 列表页缩略图（前端按命名约定推导地址，失败不影响主流程）
  await generateImageThumb(localPath)

  await db.update(schema.sysTask)
    .set({ resultUrl: imageUrl, localPath, status: 'completed', completedAt: now(), updatedAt: now() })
    .where(eq(schema.sysTask.id, record.id))

  logTaskSuccess('ImageTask', 'downloaded', { id: record.id, provider: record.provider, localPath })

  const params = parseTaskParams(record.params)
  if (params.crewWorkId) {
    const { recordCrewImageCandidate } = await import('./crew-results.js')
    try {
      await recordCrewImageCandidate(Number(params.crewWorkId), record.id)
      emitTaskChange(record)
      return
    } catch (error) {
      logTaskWarn('ImageTask', 'crew-candidate-registration-failed', { id: record.id, error: (error as Error).message })
      const { CrewInputReadConflict } = await import('./crew-input.js')
      if (error instanceof CrewInputReadConflict) {
        emitTaskChange(record)
        return
      }
      throw error
    }
  }
  await writeBackImageAssets(record, localPath)
}

async function handleImageCompleteBase64(record: SysTaskRecord, base64Data: string, mimeType: string) {
  const localPath = await saveBase64Image(base64Data, mimeType, 'images', { dramaId: record.dramaId })
  await generateImageThumb(localPath)

  await db.update(schema.sysTask)
    .set({ localPath, status: 'completed', completedAt: now(), updatedAt: now() })
    .where(eq(schema.sysTask.id, record.id))

  logTaskSuccess('ImageTask', 'saved-base64', { id: record.id, provider: record.provider, mimeType, localPath })

  const params = parseTaskParams(record.params)
  if (params.crewWorkId) {
    const { recordCrewImageCandidate } = await import('./crew-results.js')
    try {
      await recordCrewImageCandidate(Number(params.crewWorkId), record.id)
      emitTaskChange(record)
      return
    } catch (error) {
      logTaskWarn('ImageTask', 'crew-candidate-registration-failed', { id: record.id, error: (error as Error).message })
      const { CrewInputReadConflict } = await import('./crew-input.js')
      if (error instanceof CrewInputReadConflict) {
        emitTaskChange(record)
        return
      }
      throw error
    }
  }
  await writeBackImageAssets(record, localPath)
}

// 图片完成后回写业务表：分镜(按 frameType)、角色、场景、道具
function taskResourcePath(record: SysTaskRecord): string | null {
  if (record.directorSketchId) return `/api/v1/storyboard-v2/director-sketches/${record.directorSketchId}`
  if (record.episodeId) return `/api/v1/episodes/${record.episodeId}`
  if (record.storyboardId) return `/api/v1/storyboards/${record.storyboardId}`
  if (record.characterId) return `/api/v1/characters/${record.characterId}`
  if (record.sceneId) return `/api/v1/scenes/${record.sceneId}`
  if (record.propId) return `/api/v1/props/${record.propId}`
  if (record.transitionId) return `/api/v1/transitions/${record.transitionId}`
  return null
}

// 任务完成后的业务回写不走 REST，需显式补发变更事件
function emitTaskChange(record: SysTaskRecord): void {
  const path = taskResourcePath(record)
  if (path) emitChange({ method: 'POST', path, source: 'generation' })
}

async function writeBackImageAssets(record: SysTaskRecord, localPath: string) {
  const params = parseTaskParams(record.params)
  if (record.storyboardId) {
    const sbUpdate: Record<string, any> = { updatedAt: now() }
    if (params.frameType === 'last_frame') sbUpdate.lastFrameImage = localPath
    else sbUpdate.composedImage = localPath
    await db.update(schema.storyboards).set(sbUpdate).where(eq(schema.storyboards.id, record.storyboardId))
  }
  if (record.characterId) {
    await db.update(schema.characters).set({ imageUrl: localPath, updatedAt: now() }).where(eq(schema.characters.id, record.characterId))
  }
  if (record.sceneId) {
    await db.update(schema.scenes).set({ imageUrl: localPath, status: 'completed', updatedAt: now() }).where(eq(schema.scenes.id, record.sceneId))
  }
  if (record.propId) {
    await db.update(schema.props).set({ imageUrl: localPath, updatedAt: now() }).where(eq(schema.props.id, record.propId))
  }
  if (record.directorSketchId) {
    await db.update(schema.directorSketches)
      .set({ status: 'completed', assetUrl: localPath, localPath, errorMsg: null, updatedAt: now() })
      .where(eq(schema.directorSketches.id, record.directorSketchId))
  }
  if (record.storyboardId || record.characterId || record.sceneId || record.propId || record.directorSketchId) emitTaskChange(record)
}

/**
 * 整集 ComfyUI 产物：单文件直接落 videos/comfyui；多文件按节点顺序下载后拼接，
 * 静音模式拼接时即丢弃音轨。返回逻辑路径，中间分片在拼接后清理。
 */
async function downloadTimelineVideos(
  record: SysTaskRecord,
  urls: string[],
  audioMode: VideoAudioMode,
): Promise<string> {
  const dramaId = record.dramaId
  const subdir = 'videos/comfyui'
  const logical = (name: string) => isValidDramaId(dramaId)
    ? projectStorageRelative(dramaId, subdir, name)
    : `static/${subdir}/${name}`
  if (urls.length === 1) {
    return downloadVideo(urls[0], record.id, { dramaId, subdir, name: `task-${record.id}` })
  }
  const parts: string[] = []
  const output = logical(`task-${record.id}.mp4`)
  const outputAbs = getAbsolutePath(output)
  try {
    for (let i = 0; i < urls.length; i++) {
      parts.push(await downloadVideo(urls[i], record.id, { dramaId, subdir, name: `task-${record.id}-part${i + 1}` }))
    }
    try {
      await concatVideoParts(parts, outputAbs, { silent: audioMode === 'silent' })
    } catch (error) {
      fs.rmSync(outputAbs, { force: true })
      throw error
    }
  } finally {
    for (const part of parts) fs.rmSync(getAbsolutePath(part), { force: true })
  }
  return output
}

async function timelineMergeTitle(episodeId: number): Promise<string> {
  const [episode] = await db.select({ number: schema.episodes.episodeNumber, title: schema.episodes.title })
    .from(schema.episodes).where(eq(schema.episodes.id, episodeId)).limit(1)
  return episode?.title?.trim()
    ? `${episode.title.trim()} · ComfyUI 整集`
    : `第${episode?.number ?? episodeId}集 · ComfyUI 整集`
}

export function transitionTaskKey(transitionId: number): string {
  return `tr-${transitionId}`
}

function probeDurationSeconds(relativePath: string): Promise<number | null> {
  return new Promise(resolve => {
    ffmpeg.ffprobe(getAbsolutePath(relativePath), (error, metadata) => {
      if (error) return resolve(null)
      const value = Number(metadata?.format?.duration)
      resolve(Number.isFinite(value) && value > 0 ? Math.round(value * 1000) / 1000 : null)
    })
  })
}

export async function handleVideoComplete(record: SysTaskRecord, videoUrl: string, duration: number | null | undefined, videoUrls?: string[]) {
  if (db.select().from(schema.appSettings).where(eq(schema.appSettings.key, `video.cancel.${record.id}`)).get()) {
    db.insert(schema.appSettings).values({ key: `video.cancel.result.${record.id}.${Date.now()}`, value: JSON.stringify({ videoUrl, duration, videoUrls, upstreamTaskId: record.taskId, at: now() }), updatedAt: now() }).run()
    return
  }
  const initialParams = parseTaskParams(record.params)
  const timeline = initialParams.comfyTimeline as ComfyTimelineTask | undefined
  const urls = Array.from(new Set([videoUrl, ...(videoUrls || [])]
    .filter((url): url is string => typeof url === 'string' && !!url.trim())))
  // 先落库地址与实际时长；后续下载失败仍可恢复，且不重新提交生成。
  // 多产物地址一并持久化，恢复时无需重新查询 /history 即可重下。
  const params: Record<string, any> = { ...initialParams, resultDuration: duration }
  if (urls.length > 1) params.resultUrls = urls
  await db.update(schema.sysTask).set({ resultUrl: videoUrl, params: JSON.stringify(params),
    stage: 'downloading', status: 'processing', errorCode: null, errorMsg: null, updatedAt: now() })
    .where(eq(schema.sysTask.id, record.id))
  try {
    const audioMode = normalizeVideoAudioMode(params.audioMode, params.generateAudio)
    assertVideoResultPlanLineage(record, initialParams, '接收视频产物')
    // V3 多切片链：分镜级任务且 params 带切片序列时走链式执行，不进入单段下载回写。
    if (!record.transitionId && record.storyboardId && isV3SliceChainParams(initialParams)) {
      return await handleV3SliceChain(record, videoUrl, duration, audioMode)
    }
    const localPath = record.localPath && fs.existsSync(getAbsolutePath(record.localPath))
      ? record.localPath
      : record.transitionId
        ? await downloadVideo(videoUrl, record.id, {
            dramaId: record.dramaId,
            subdir: 'transitions',
            // 任务号入文件名：新旧任务重试不会互相覆盖同一路径。
            name: `transition-${record.transitionId}-task-${record.id}`,
          })
        : timeline
          ? await downloadTimelineVideos(record, urls, audioMode)
          : await downloadVideo(videoUrl, record.id, { dramaId: record.dramaId })
    await db.update(schema.sysTask).set({ localPath, stage: 'saving', updatedAt: now() }).where(eq(schema.sysTask.id, record.id))
    // 云端模型可能忽略 audio_mode；静音任务在落盘后强制去掉音轨，避免后续合片带原声。
    if (audioMode === 'silent') {
      const stripped = await stripVideoAudio(getAbsolutePath(localPath))
      logTaskProgress('VideoTask', 'silent-strip', { id: record.id, stripped })
    }
    await extractVideoPoster(localPath)

    if (record.transitionId) {
      const transitionId = record.transitionId
      const actualDuration = Number(duration) > 0
        ? Math.round(Number(duration) * 1000) / 1000
        : await probeDurationSeconds(localPath)
      // 过渡片段只回写 video_transitions，绝不触碰分镜与成片；旧任务不覆盖更新的过渡结果。
      db.transaction(tx => {
        assertVideoNotCancelled(record.id)
        const newer = tx.select({ id: schema.sysTask.id }).from(schema.sysTask)
          .where(and(
            eq(schema.sysTask.type, 'video'),
            eq(schema.sysTask.transitionId, transitionId),
            gt(schema.sysTask.id, record.id),
          )).get()
        if (!newer) {
          tx.update(schema.videoTransitions).set({
            status: 'completed',
            videoUrl: localPath,
            durationActual: actualDuration ?? null,
            sysTaskId: record.id,
            errorMsg: null,
            completedAt: now(),
            updatedAt: now(),
          }).where(eq(schema.videoTransitions.id, transitionId)).run()
        }
        tx.update(schema.sysTask).set({
          localPath, status: 'completed', stage: 'completed', errorCode: null,
          errorMsg: null, completedAt: now(), updatedAt: now(),
        }).where(eq(schema.sysTask.id, record.id)).run()
      })
      emitTaskChange(record)
      return
    }

    const { newMergeId, episodeId } = await completeStoryboardDelivery(record, localPath, duration, audioMode)
    // 事务提交后：仅当本次新建了拼接成片且该集还没有当前成片时，才接管当前指针
    if (newMergeId != null) bootstrapCurrentFilmIfEmpty(episodeId, newMergeId)
  } catch (error) {
    const code = (error as { code?: string } | null)?.code === 'plan_stale' ? 'plan_stale' : 'delivery_failed'
    await failTask(record.id, safeTaskError(error), code)
  }
}

/** 分镜/整集完成回写的共享尾部：完成状态与业务回写原子提交，随后发事件并排验收。 */
async function completeStoryboardDelivery(
  record: SysTaskRecord,
  localPath: string,
  duration: number | null | undefined,
  audioMode: VideoAudioMode,
): Promise<{ newMergeId: number | null; episodeId: number }> {
  const params = parseTaskParams(record.params)
  const timeline = params.comfyTimeline as ComfyTimelineTask | undefined
  const episodeId = timeline && Number(params.episodeId) > 0 ? Number(params.episodeId) : 0
  const mergeTitle = episodeId ? await timelineMergeTitle(episodeId) : ''
  const mergeDuration = duration || (timeline?.totalFrames && timeline.fps
    ? Math.max(1, Math.round(timeline.totalFrames / timeline.fps))
    : undefined)
  // 完成状态与业务回写原子提交；恢复旧任务不能覆盖用户后来生成的视频。
  let newMergeId: number | null = null
  db.transaction(tx => {
    assertVideoNotCancelled(record.id)
    const targetStoryboardIds = record.storyboardId
      ? [record.storyboardId]
      : timeline?.segmentStoryboardIds || []
    if (targetStoryboardIds.length) {
      const targetEpisodeId = record.storyboardId
        ? tx.select({ episodeId: schema.storyboards.episodeId }).from(schema.storyboards)
          .where(eq(schema.storyboards.id, record.storyboardId)).get()?.episodeId
        : episodeId
      const lineageError = targetEpisodeId
        ? getStoryboardPlanLineageError(targetEpisodeId, '完成视频产物回写', targetStoryboardIds)
        : null
      if (lineageError) {
        const error = new Error(lineageError) as Error & { code?: string }
        error.code = 'plan_stale'
        throw error
      }
    }
    assertSelectedFrameCurrent(record.storyboardId, params)
    const newer = record.storyboardId ? tx.select({ id: schema.sysTask.id }).from(schema.sysTask)
      .where(and(eq(schema.sysTask.storyboardId, record.storyboardId), eq(schema.sysTask.type, 'video'), gt(schema.sysTask.id, record.id))).get() : null
    if (record.storyboardId && !newer) {
      const planned = tx.select({ duration: schema.storyboards.duration }).from(schema.storyboards)
        .where(eq(schema.storyboards.id, record.storyboardId)).get()
      // 分镜时长是计划/时间帧合同；实际成片时长只用于无计划时兜底，避免 15 秒镜头被写成 15.083 后再次生成被拒。
      tx.update(schema.storyboards)
        .set({ videoUrl: localPath, duration: planned?.duration && planned.duration > 0 ? planned.duration : (duration || undefined), updatedAt: now() })
        .where(eq(schema.storyboards.id, record.storyboardId)).run()
    }
    // 整集产物登记为拼接导出候选项；同集同 prompt 的恢复任务只更新不新增。
    if (timeline && episodeId) {
      const taskKey = record.taskId || `task-${record.id}`
      const existing = tx.select({ id: schema.videoMerges.id }).from(schema.videoMerges)
        .where(and(eq(schema.videoMerges.episodeId, episodeId), eq(schema.videoMerges.taskId, taskKey),
          eq(schema.videoMerges.kind, 'concat'))).get()
      if (existing) {
        tx.update(schema.videoMerges).set({ status: 'completed', mergedUrl: localPath, duration: mergeDuration ?? null,
          kind: 'concat', origin: 'concat', completedAt: now(), errorMsg: null })
          .where(eq(schema.videoMerges.id, existing.id)).run()
      } else {
        const inserted = tx.insert(schema.videoMerges).values({
          episodeId,
          dramaId: record.dramaId ?? undefined,
          title: mergeTitle,
          provider: record.provider,
          model: record.model || undefined,
          status: 'completed',
          scenes: JSON.stringify(timeline.segmentStoryboardIds || []),
          mergedUrl: localPath,
          duration: mergeDuration ?? null,
          taskId: taskKey,
          kind: 'concat',
          origin: 'concat',
          mixOptions: JSON.stringify({
            audioMode,
            source: 'comfyui-timeline',
            totalFrames: timeline.totalFrames,
            fps: timeline.fps,
          }),
          createdAt: now(),
          completedAt: now(),
        }).run()
        newMergeId = getInsertId(inserted as any)
      }
    }
    tx.update(schema.sysTask).set({ localPath, status: 'completed', stage: 'completed', errorCode: null,
      errorMsg: null, completedAt: now(), updatedAt: now() }).where(eq(schema.sysTask.id, record.id)).run()
  })
  if (record.storyboardId || record.transitionId || timeline) emitTaskChange(record)
  if (record.storyboardId && !timeline) {
    const [fresh] = await db.select({ videoUrl: schema.storyboards.videoUrl })
      .from(schema.storyboards)
      .where(eq(schema.storyboards.id, record.storyboardId))
    if (fresh?.videoUrl === localPath) {
      // 阶段 5.2：自动验收后若出现可判定的硬伤，只写「建议重生成」留痕，
      // 不再自动重出——旧实现会让用户点一次生成却拿到两个视频，还多烧一份额度。
      // 前端读到 acceptance_pending_review 后提示「是否重新生成」，确认再走正常生成链路。
      const onReport = makeAcceptanceAdvisor({
        storyboardId: record.storyboardId,
        taskId: record.id,
      })
      queueAcceptance(record.storyboardId, { onReport })
    }
    // 本镜出片后，若下一镜是延续镜且还没设首帧，立刻把本镜末帧接过去；
    // 批量并发时下一镜可能已经发出去，这里补上的首帧会在它重新生成时生效。
    try {
      const adopted = await adoptContinuityFirstFrameForNextShot(record.storyboardId)
      if (adopted?.status === 'adopted') {
        logTaskProgress('ContinuityFirstFrame', 'next-shot-first-frame', {
          previousStoryboardId: record.storyboardId,
          storyboardId: adopted.storyboardId,
          reason: adopted.reason,
        })
        // 自动补/换首帧不走 REST，补一条变更事件让工作台刷新首帧显示。
        emitChange({ method: 'POST', path: `/api/v1/storyboards/${adopted.storyboardId}`, source: 'continuity-first-frame' })
      }
    } catch (error) {
      logTaskWarn('ContinuityFirstFrame', 'next-shot-adopt-failed', {
        storyboardId: record.storyboardId,
        reason: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return { newMergeId, episodeId }
}

// ─── V3 多切片链式执行 ─────────────────────────────────────────────

function isV3SliceChainParams(params: Record<string, any>): boolean {
  return Array.isArray(params.v3Slices) && params.v3Slices.length > 1
    && Array.isArray(params.v3SliceState?.completed)
    && typeof params.v3BasePrompt === 'string' && !!params.v3BasePrompt.trim()
}

async function v3SliceOutputPath(record: SysTaskRecord): Promise<string> {
  const name = `sb${record.storyboardId}-slices-task-${record.id}.mp4`
  if (record.dramaId && isValidDramaId(record.dramaId)) return path.join(getProjectStorageRoot(record.dramaId), 'videos', name)
  return path.join(STORAGE_ROOT, 'videos', name)
}

/** 单段切片完成：下载 → 静音处理 → 末帧抽取 → 状态推进 → 续段或合并。 */
async function handleV3SliceChain(record: SysTaskRecord, videoUrl: string, duration: number | null | undefined, audioMode: VideoAudioMode) {
  const params = parseTaskParams(record.params)
  const slices = params.v3Slices as V3GenerationSlice[]
  const state = params.v3SliceState as V3SliceState
  const total = slices.length
  // sliceConsumedUrl 命中说明该 resultUrl 对应的分段已入库（续段未启动或合并失败中断）：
  // 直接推进链路，不重复下载计费。
  if (params.sliceConsumedUrl === videoUrl) {
    if (state.completed.length >= total) {
      await finalizeV3SliceChain(record, slices, state, audioMode, params)
      return
    }
    await continueV3SliceChain(record, slices, state, state.completed.length, params)
    return
  }
  const index = state.completed.length + 1
  const slice = slices[index - 1]
  if (!slice || slice.index !== index) throw new Error('切片状态与切片序列不一致，请重新生成该镜头')
  try {
    const pad = String(index).padStart(2, '0')
    const localPath = await downloadVideo(videoUrl, record.id, {
      dramaId: record.dramaId,
      subdir: 'videos/slices',
      // 任务号入文件名：恢复重下不会互相覆盖；合并成功后分段会被清理。
      name: `sb${record.storyboardId}-slice${pad}-task-${record.id}`,
    })
    if (audioMode === 'silent') {
      await stripVideoAudio(getAbsolutePath(localPath))
      logTaskProgress('VideoTask', 'silent-strip', { id: record.id, slice: index })
    }
    const generatedDuration = Number(duration) > 0
      ? Number(duration)
      : (await probeDurationSeconds(localPath)) ?? slice.generationSeconds
    // 先按最终时间线裁切并持久化。续段参考帧与最终合片都消费这份相同的画面边界。
    const preparedName = `sb${record.storyboardId}-slice${pad}-timeline-task-${record.id}.mp4`
    const preparedAbsolute = path.join(path.dirname(getAbsolutePath(localPath)), preparedName)
    await trimStoryboardSlice(localPath, preparedAbsolute, slice.timelineSeconds)
    const preparedPath = record.dramaId && isValidDramaId(record.dramaId)
      ? projectStorageRelative(record.dramaId, 'videos/slices', preparedName)
      : `static/videos/slices/${preparedName}`
    const preparedDuration = (await probeDurationSeconds(preparedPath))
      ?? Math.min(generatedDuration, slice.timelineSeconds)
    void fs.promises.rm(getAbsolutePath(localPath), { force: true }).catch(() => {})
    // 抽帧从规范化裁切媒体的尾部提取；旧的无项目数据仍保留分段，但没有续段图像引用。
    let endFramePath: string | undefined
    if (index < total && record.dramaId && isValidDramaId(record.dramaId)) {
      const frame = await extractVideoFrame(preparedPath, 'last', {
        dramaId: record.dramaId,
        label: `sb${record.storyboardId}-slice${pad}-end`,
        subDir: 'videos/slices/frames',
      })
      endFramePath = frame.relativePath
    }
    state.completed.push({ index, localPath: preparedPath, resultUrl: videoUrl, durationSeconds: preparedDuration, endFramePath })
    const freshParams = { ...params, v3SliceState: state, sliceConsumedUrl: videoUrl }
    await db.update(schema.sysTask).set({
      localPath: preparedPath,
      params: JSON.stringify(freshParams),
      stage: index < total ? `slice-${index}/${total}` : 'merging',
      updatedAt: now(),
    }).where(eq(schema.sysTask.id, record.id))
    emitTaskChange(record)
    logTaskProgress('VideoTask', 'slice-downloaded', { id: record.id, slice: index, total, duration: preparedDuration })
    if (index < total) {
      await continueV3SliceChain(record, slices, state, index, freshParams)
      return
    }
    await finalizeV3SliceChain(record, slices, state, audioMode, freshParams)
  } catch (error: any) {
    await failTask(record.id, safeTaskError(error), error?.code === 'plan_stale' ? 'plan_stale' : 'delivery_failed')
  }
}

/** 续段：以末段结束画面为首帧、按切片窗口重写 prompt，交给原配置继续生成。 */
async function continueV3SliceChain(
  record: SysTaskRecord,
  slices: V3GenerationSlice[],
  state: V3SliceState,
  completedIndex: number,
  freshParams: Record<string, any>,
) {
  assertVideoNotCancelled(record.id)
  assertSelectedFrameCurrent(record.storyboardId, freshParams)
  if (record.storyboardId) {
    const [storyboard] = await db.select({ episodeId: schema.storyboards.episodeId })
      .from(schema.storyboards).where(eq(schema.storyboards.id, record.storyboardId))
    const lineageError = storyboard
      ? getStoryboardPlanLineageError(storyboard.episodeId, '继续切片', [record.storyboardId])
      : null
    if (lineageError) {
      const error = new Error(lineageError)
      ;(error as Error & { code?: string }).code = 'plan_stale'
      throw error
    }
  }
  const next = slices[completedIndex]
  const previous = state.completed[completedIndex - 1]
  if (!next || next.index !== completedIndex + 1) throw new Error('切片序列不连续，请重新生成该镜头')
  const config = await recoveryConfig(record)
  const slicePrompt = buildSlicePrompt(String(freshParams.v3BasePrompt), next, slices, { isLocalShim: isLocalShimConfig(config) })
  await db.update(schema.sysTask).set({
    prompt: slicePrompt,
    params: JSON.stringify({
      ...freshParams,
      duration: next.generationSeconds,
      firstFrameUrl: previous?.endFramePath ?? null,
      v3SliceState: state,
    }),
    stage: `slice-${next.index}/${slices.length}`,
    status: 'processing',
    errorCode: null,
    errorMsg: null,
    updatedAt: now(),
  }).where(eq(schema.sysTask.id, record.id))
  emitTaskChange(record)
  logTaskProgress('VideoTask', 'slice-chain-continue', { id: record.id, next: next.index, total: slices.length })
  runBackgroundDeferred(record.id, () => processTask(record.id, config, 'video'))
}

/** 末段完成：按 timelineSeconds 裁剪并以 seamless 缝合，随后走共享完成尾部。 */
async function finalizeV3SliceChain(
  record: SysTaskRecord,
  slices: V3GenerationSlice[],
  state: V3SliceState,
  audioMode: VideoAudioMode,
  freshParams: Record<string, any>,
) {
  const ordered = [...state.completed].sort((a, b) => a.index - b.index)
  const outputAbs = await v3SliceOutputPath(record)
  await db.update(schema.sysTask).set({ stage: 'merging', updatedAt: now() }).where(eq(schema.sysTask.id, record.id))
  emitTaskChange(record)
  let mergeResult: Awaited<ReturnType<typeof mergeStoryboardSlices>>
  try {
    mergeResult = await mergeStoryboardSlices(
      ordered.map(entry => ({
        path: getAbsolutePath(entry.localPath),
        timelineSeconds: slices[entry.index - 1].timelineSeconds,
        seam: slices[entry.index - 1].seam,
        pretrimmed: true,
      })),
      outputAbs,
      { audioMode },
    )
  } catch (error) {
    // 缝合失败时保留分段文件以便恢复重合，只回退任务状态
    await failTask(record.id, safeTaskError(error), 'delivery_failed')
    return
  }
  const localPath = record.dramaId && isValidDramaId(record.dramaId)
    ? projectStorageRelative(record.dramaId, 'videos', path.basename(outputAbs))
    : `static/videos/${path.basename(outputAbs)}`
  const mergedDuration = await probeDurationSeconds(localPath)
  await db.update(schema.sysTask).set({
    localPath,
    params: JSON.stringify({ ...freshParams, v3SliceMerge: mergeResult, resultUrls: ordered.map(entry => entry.resultUrl).filter(Boolean) }),
    stage: 'saving',
    updatedAt: now(),
  }).where(eq(schema.sysTask.id, record.id))
  // 合并成功后清理分段与末帧；失败重试路径仍需要它们，所以放在 merge 之后
  for (const entry of ordered) {
    void fs.promises.rm(getAbsolutePath(entry.localPath), { force: true }).catch(() => {})
    if (entry.endFramePath) void fs.promises.rm(getAbsolutePath(entry.endFramePath), { force: true }).catch(() => {})
  }
  await extractVideoPoster(localPath)
  await completeStoryboardDelivery(record, localPath, mergedDuration ?? undefined, audioMode)
}

async function recoveryConfig(record: SysTaskRecord): Promise<AIConfig> {
  if (record.configId) {
    const config = await getConfigById(record.configId)
    if (config && config.provider === record.provider && config.baseUrl === record.configBaseUrl) return config
    throw new Error('原视频服务配置已删除、停用或地址变更，请恢复原配置')
  }
  // 旧任务只在同厂商唯一配置时恢复，绝不任意换服务商查询。
  const rows = (await db.select().from(schema.aiServiceConfigs)).filter(c => c.isActive && c.serviceType === 'video' && c.provider === record.provider)
  if (rows.length === 1) {
    const config = await getConfigById(rows[0].id)
    if (config) return config
  }
  throw new Error('历史任务无法确定原服务配置，请先核对配置')
}

export async function recoverVideoTask(id: number): Promise<void> {
  const [record] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id))
  if (!record || record.type !== 'video') throw new Error('视频任务不存在')
  assertVideoNotCancelled(id)
  if (activeTasks.has(id) || record.status === 'completed') return
  if (record.errorCode === 'plan_stale') throw new Error('分镜计划已过期；请重新确认计划后创建新生成任务')
  if (!record.resultUrl && !record.taskId) throw new Error('未保存上游任务编号，请先核对上游记录，勿重复生成')
  if (record.errorCode === 'generation_failed') throw new Error('上游已确认生成失败，无法恢复原任务')
  assertSelectedFrameCurrent(record.storyboardId, parseTaskParams(record.params))
  // 在任何异步配置读取前获取锁，重复点击不会启动多个下载。
  activeTasks.add(id)
  try {
    const config = record.taskId && !record.resultUrl ? await recoveryConfig(record) : null
    await db.update(schema.sysTask).set({ status: 'processing', errorMsg: null, errorCode: null,
      stage: record.resultUrl ? 'downloading' : record.stage === 'transferring' || record.errorCode === 'delivery_failed' ? 'transferring' : 'polling', updatedAt: now() }).where(eq(schema.sysTask.id, id))
    void (async () => {
      if (record.resultUrl) {
        const recoverParams = parseTaskParams(record.params)
        const savedUrls = Array.isArray(recoverParams.resultUrls)
          ? recoverParams.resultUrls.filter((url: unknown): url is string => typeof url === 'string' && !!url.trim())
          : undefined
        await handleVideoComplete(record, record.resultUrl, recoverParams.resultDuration, savedUrls)
        const [fresh] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id))
        if (fresh?.status !== 'failed' || !record.taskId) return
        // 签名链接可能过期：重新查询原任务拿新地址。
      }
      const originalConfig = config ?? await recoveryConfig(record)
      // Firemux 的交付恢复是独立接口；只在其明确返回交付失败时调用。
      if (record.provider === 'minimax' && (record.errorCode === 'delivery_failed' || record.stage === 'transferring') && !record.resultUrl) {
        const req = getVideoAdapter('minimax').buildPollRequest(originalConfig, record.taskId!)
        const resp = await fetch(`${req.url}/recover`, { method: 'POST', headers: req.headers, signal: AbortSignal.timeout(30_000) })
        if (!resp.ok) throw new Error(`Video delivery recovery HTTP ${resp.status}`)
      }
      await markPolling(id, record.taskId!)
      await pollTask(record, originalConfig, record.taskId!)
    })().catch(error => failTask(id, safeTaskError(error), 'recovery_failed')).finally(() => activeTasks.delete(id))
  } catch (error) {
    activeTasks.delete(id)
    throw error
  }
}

export async function resumeInterruptedTasks() {
  const tasks = await db.select().from(schema.sysTask).where(eq(schema.sysTask.status, 'processing')).orderBy(desc(schema.sysTask.id))
  for (const task of tasks) {
    if (task.type === 'video' && (task.taskId || task.resultUrl)) {
      try { await recoverVideoTask(task.id) } catch (error) { await failTask(task.id, safeTaskError(error), 'recovery_failed') }
    } else {
      const unknownSubmission = task.type === 'video' || (task.type === 'image' && parseTaskParams(task.params).crewWorkId)
      await failTask(task.id, unknownSubmission ? '服务中断，提交结果待确认，请先核对上游记录' : '服务重启，生成任务中断，请重试',
        unknownSubmission ? 'submission_unknown' : 'interrupted')
    }
  }
}

// ─── 参考素材归一化 ───────────────────────────────────────────────

async function normalizeReferenceImages(refs: string[] | null | undefined): Promise<string[]> {
  if (!Array.isArray(refs) || !refs.length) return []

  const deduped = Array.from(
    new Set(
      refs
        .map((item) => String(item || '').trim())
        .filter(Boolean),
    ),
  )

  const normalized = await Promise.all(deduped.map(async (value) => {
    if (value.startsWith('data:image/')) return value
    if (value.startsWith('static/') || value.startsWith('/static/')) {
      const localPath = value.startsWith('/static/') ? value.slice(1) : value
      try {
        return await readImageAsCompressedDataUrl(localPath, {
          maxWidth: 768,
          maxHeight: 768,
          quality: 68,
        })
      } catch (err) {
        logTaskWarn('ImageTask', 'reference-read-failed', { path: localPath, error: (err as Error).message })
        return null
      }
    }
    // 远程 URL：下载压缩为 data URL，保证 multipart 上传（OpenAI edits）/ inline_data（Gemini）都可用
    if (/^https?:\/\//.test(value)) {
      try {
        return await fetchImageAsCompressedDataUrl(value, {
          maxWidth: 768,
          maxHeight: 768,
          quality: 68,
        })
      } catch (err) {
        logTaskWarn('ImageTask', 'reference-fetch-failed', { url: value, error: (err as Error).message })
        return null
      }
    }
    return value
  }))

  return normalized.filter((item): item is string => !!item).slice(0, 6)
}

async function normalizeVideoReferenceUrl(value: string | null | undefined): Promise<string | null> {
  const raw = String(value || '').trim()
  if (!raw) return null
  if (raw.startsWith('data:image/')) return raw
  if (raw.startsWith('static/') || raw.startsWith('/static/')) {
    const localPath = raw.startsWith('/static/') ? raw.slice(1) : raw
    try {
      // 自建网关运行在服务器上，本机静态路径必须内联成 data URL 才拿得到；
      // 压到 1024 长边既保留 H3 参考细节，也避免请求体超限。
      return await readImageAsCompressedDataUrl(localPath, VIDEO_REFERENCE_COMPRESSION)
    } catch (err) {
      logTaskWarn('VideoTask', 'reference-read-failed', { path: localPath, error: (err as Error).message })
      return null
    }
  }
  // 云端厂商与远程网关都访问不到用户本机 loopback 地址，同样内联为 data URL
  if (isLoopbackHttpUrl(raw)) {
    try {
      return await fetchImageAsCompressedDataUrl(raw, VIDEO_REFERENCE_COMPRESSION)
    } catch (err) {
      logTaskWarn('VideoTask', 'reference-fetch-failed', { url: redactUrl(raw), error: (err as Error).message })
      return null
    }
  }
  return raw
}

const VIDEO_REFERENCE_COMPRESSION = { maxWidth: 1024, maxHeight: 1024, quality: 80 }

function isLoopbackHttpUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
  } catch {
    return false
  }
}

async function normalizeVideoReferenceUrls(refs: string[] | null | undefined): Promise<string[]> {
  if (!Array.isArray(refs) || !refs.length) return []
  const normalized = await Promise.all(
    Array.from(new Set(refs.map((item) => String(item || '').trim()).filter(Boolean))).map((item) => normalizeVideoReferenceUrl(item)),
  )
  return normalized.filter((item): item is string => !!item)
}

/**
 * 将参考视频/音频解析为 Seedance API 可访问的 URL。
 * http(s)/dataURL 直通；本地 static 路径需要 PUBLIC_BASE_URL 拼成公网地址，
 * 未配置时抛出可操作的中文错误（落入 catch 写入 error_msg 供前端展示）。
 */
function resolvePublicMediaUrl(value: string | null | undefined, kind: 'video' | 'audio' | 'file'): string | null {
  const raw = String(value || '').trim()
  if (!raw) return null
  if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) return raw
  if (raw.startsWith('static/') || raw.startsWith('/static/')) {
    const base = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '')
    if (!base) {
      const label = kind === 'video' ? '视频' : kind === 'audio' ? '音频' : '文件'
      throw new Error(
        `参考${label}为本地路径 ${raw}，但后端未配置 PUBLIC_BASE_URL，上游视频生成 API 无法访问内网地址。` +
        `请在 backend/.env 配置 PUBLIC_BASE_URL（如 https://your-domain.com）后重试，或改用公网 URL。`,
      )
    }
    const p = raw.startsWith('/') ? raw : `/${raw}`
    return `${base}${p}`
  }
  return raw
}

function resolvePublicMediaUrls(refs: string[] | null | undefined, kind: 'video' | 'audio'): string[] {
  if (!Array.isArray(refs) || !refs.length) return []
  const items = Array.from(new Set(refs.map((item) => String(item || '').trim()).filter(Boolean)))
  return items.map((item) => resolvePublicMediaUrl(item, kind)).filter((item): item is string => !!item)
}

function normalizeStoredVideoResolution(resolution: string | null | undefined): string | undefined {
  const value = String(resolution || '').trim().toLowerCase()
  if (value === '480p' || value === '720p' || value === '1080p') return value
  if (value === '2k') return '2K'
  return undefined
}
