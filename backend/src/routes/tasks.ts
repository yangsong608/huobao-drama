import { Hono } from 'hono'
import { reconcileTtsSubmission } from '../services/tts-reconciliation.js'
import { reconcileVideoSubmission } from '../services/video-reconciliation.js'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, created, badRequest } from '../utils/response.js'
import { slimTaskParams } from '../utils/transform.js'
import { generateImage, generateVideo, recoverVideoTask, cancelVideoTask } from '../services/generation.js'
import { safeTaskError } from '../services/video-download.js'
import { getActiveConfig, getConfigById } from '../services/ai.js'
import { isH3TranslationEnabled } from '../services/app-settings.js'
import { getDramaStylePrompt } from '../services/style-preset.js'
import {
  getDramaBackground,
  getDramaVisualBackground,
  withDramaBackground,
  withVisualBackground,
} from '../services/drama-background.js'
import { resolveStoryboardVoiceReferences } from '../services/character-voice-references.js'
import { durationSupportError, resolutionSupportError, videoMaxDuration } from '../services/model-capabilities.js'
import { isLocalShimConfig } from '../services/adapters/minimax-video.js'
import { normalizeVideoAudioMode } from '../services/video-audio.js'
import { compileLocalH3Prompt, shouldSilenceLocalH3Audio, stripH3AudioLine, translateH3Text } from '../services/h3-prompt.js'
import { evaluateStoryboardGenerationGate } from '../services/storyboard-generation-gate.js'
import { stripLegacyAudioInstruction } from '../services/video-prompt-sanitize.js'
import { removeSoundSection } from '../services/storyboard-sound.js'
import { logTaskError, logTaskPayload, logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
import { prepareOpeningFrame } from '../services/storyboard-opening-frame.js'
import { assertVideoPromptFinal } from '../services/production-contracts.js'
import { buildStoryboardReferenceGuide, demoteFirstFrameToReference, sanitizeStoryboardReferenceUrls } from '../services/video-reference-guide.js'
import { adoptContinuityFirstFrame } from '../services/continuity-first-frame.js'
import { resolvePreviousShotTailReference } from '../services/previous-shot-reference.js'
import {
  applyExplicitTailFramesToRequest,
  resolveExplicitTailFrames,
} from '../services/video-auto-frame.js'
import {
  assertWorkflowActionReady,
  isWorkflowActionBlockedError,
} from '../services/episode-workflow-state.js'

const app = new Hono()
app.post('/:id/cancel', async c => {
  try { const body = await c.req.json(); return success(c, cancelVideoTask(Number(c.req.param('id')), body.expectedUpdatedAt, body.note)) }
  catch (error) { return badRequest(c, error instanceof Error ? error.message : String(error)) }
})
app.post('/:id/video-reconciliation', async c => {
  try { return success(c, reconcileVideoSubmission(Number(c.req.param('id')), await c.req.json())) }
  catch (error) { return badRequest(c, error instanceof Error ? error.message : String(error)) }
})

app.post('/:id/tts-reconciliation', async c => {
  try {
    const body = await c.req.json()
    const task = reconcileTtsSubmission(Number(c.req.param('id')), body.expected_updated_at, body.note)
    return success(c, { id: task.id, stage: task.stage, updated_at: task.updatedAt })
  } catch (error) { return badRequest(c, error instanceof Error ? error.message : String(error)) }
})

app.post('/:id/recover', async c => {
  try {
    await recoverVideoTask(Number(c.req.param('id')))
    return success(c, { id: Number(c.req.param('id')) })
  } catch (error) { return badRequest(c, safeTaskError(error)) }
})

app.get('/:id/diagnostics', async c => {
  const [task] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, Number(c.req.param('id'))))
  if (!task) return badRequest(c, '任务不存在')
  return success(c, { id: task.id, upstreamTaskId: task.taskId, provider: task.provider, model: task.model,
    status: task.status, stage: task.stage, errorCode: task.errorCode, error: safeTaskError(task.errorMsg),
    hasResult: !!task.resultUrl, hasLocalFile: !!task.localPath, createdAt: task.createdAt, updatedAt: task.updatedAt,
    version: process.env.HUOBAO_VERSION || 'development' })
})

type TaskType = 'image' | 'video'

function requestPromptRevision(body: any): number {
  return Number(body?.prompt_revision ?? body?.promptRevision)
}

function requestPromptHash(body: any): string {
  return String(body?.prompt_hash ?? body?.promptHash ?? '').trim()
}

const WAN_MEDIA_TYPES = new Set([
  'first_frame',
  'last_frame',
  'reference_image',
  'reference_video',
  'reference_audio',
  'file',
  'link',
])

/**
 * 兼容项目原有扁平入参，也支持 Wan 3.0 官方 model/input/parameters 结构。
 */
function normalizeVideoRequest(body: any) {
  const input = body.input && typeof body.input === 'object' && !Array.isArray(body.input) ? body.input : {}
  const parameters = body.parameters && typeof body.parameters === 'object' && !Array.isArray(body.parameters)
    ? body.parameters
    : {}
  const media = Array.isArray(input.media) ? input.media : []

  const mediaUrls = (type: string) => media
    .filter((item: any) => item?.type === type)
    .map((item: any) => item?.url)

  return {
    ...body,
    prompt: body.prompt ?? input.prompt ?? '',
    reference_image_urls: body.reference_image_urls ?? mediaUrls('reference_image'),
    reference_video_urls: body.reference_video_urls ?? mediaUrls('reference_video'),
    reference_audio_urls: body.reference_audio_urls ?? mediaUrls('reference_audio'),
    first_frame_url: body.first_frame_url ?? mediaUrls('first_frame')[0],
    last_frame_url: body.last_frame_url ?? mediaUrls('last_frame')[0],
    file_url: body.file_url ?? mediaUrls('file')[0],
    link_url: body.link_url ?? mediaUrls('link')[0],
    generate_audio: body.generate_audio ?? parameters.audio,
    audio_mode: normalizeVideoAudioMode(body.audio_mode ?? parameters.audio_mode, body.generate_audio ?? parameters.audio),
    include_sound_design: body.include_sound_design ?? parameters.include_sound_design ?? true,
    duration: body.duration ?? parameters.duration,
    aspect_ratio: body.aspect_ratio ?? parameters.ratio,
    resolution: body.resolution ?? parameters.resolution,
    quality: body.quality ?? parameters.quality,
    seed: body.seed ?? parameters.seed,
    prompt_extend: body.prompt_extend ?? parameters.prompt_extend,
    watermark: body.watermark ?? parameters.watermark,
    official_media: media,
  }
}

function validateVideoRequest(body: any, provider?: string, options: { localShim?: boolean } = {}): string | null {
  for (const key of ['reference_image_urls', 'reference_video_urls', 'reference_audio_urls']) {
    if (body[key] !== undefined && !Array.isArray(body[key])) return `${key} 必须为数组`
    if (Array.isArray(body[key]) && body[key].some((url: any) => typeof url !== 'string' || !url.trim())) {
      return `${key} 中的每个 URL 都必须为非空字符串`
    }
  }

  if (body.official_media.length) {
    for (const item of body.official_media) {
      if (!item || typeof item !== 'object' || !WAN_MEDIA_TYPES.has(item.type) || typeof item.url !== 'string' || !item.url.trim()) {
        return 'input.media 中的每项都必须包含官方支持的 type 和非空 url'
      }
    }
    for (const type of ['first_frame', 'last_frame', 'file', 'link']) {
      if (body.official_media.filter((item: any) => item.type === type).length > 1) {
        return `Wan 3.0 input.media 中 ${type} 最多 1 项`
      }
    }
  }

  const imgs = body.reference_image_urls.length
  const vids = body.reference_video_urls.length
  const auds = body.reference_audio_urls.length
  const first = Boolean(body.first_frame_url)
  const last = Boolean(body.last_frame_url)
  const file = Boolean(body.file_url)
  const link = Boolean(body.link_url)

  // 本地 shim 只实现了图片参考与首尾帧，其余素材不能静默丢弃
  if (options.localShim) {
    if (vids > 0) return '本地 H3 兼容层暂不支持参考视频，请移除后重试'
    if (auds > 0) return '本地 H3 兼容层暂不支持参考音频；角色音色请使用云端 H3，或改用后期配音'
    if (file || link) return '本地 H3 兼容层暂不支持 file/link 参考素材'
  }

  if ((provider || '').toLowerCase() === 'aliyun') {
    if (imgs > 10 || vids > 5 || auds > 5) return 'Wan 3.0 参考素材超限：图片≤10、视频≤5、音频≤5'
    if (last && !first) return 'Wan 3.0 尾帧必须与首帧同时传入'
    if (file && link) return 'Wan 3.0 file 与 link 不能同时传入'
    if ((first || last) && (imgs + vids + auds > 0 || file || link)) {
      return 'Wan 3.0 的 first_frame/last_frame 不能与 reference_image/reference_video/reference_audio/file/link 混用'
    }
    const total = imgs + vids + auds + Number(first) + Number(last) + Number(file) + Number(link)
    if (total > 20) return 'Wan 3.0 input.media 最多 20 项'
  } else {
    if (imgs > 9 || vids > 3 || auds > 3) return '参考素材超限：图片≤9、视频≤3、音频≤3'
    if (auds > 0 && imgs + vids === 0) return '参考音频需要至少 1 个参考图片或视频'
    if (last && !first) return '尾帧必须与首帧同时提供'
  }

  if (!String(body.prompt || '').trim() && imgs + vids + auds === 0 && !first && !last && !file && !link) {
    return '视频生成需要至少一个参考素材或 prompt'
  }
  return null
}

// POST /tasks — 发起生成任务（body.type: image | video）
app.post('/', async (c) => {
  const body = await c.req.json()
  const type = body.type as TaskType
  if (type !== 'image' && type !== 'video') return badRequest(c, 'type 必须为 image 或 video')

  if (type === 'image') {
    if (!body.prompt) return badRequest(c, '提示词必填')
  }

  const videoBody = type === 'video' ? normalizeVideoRequest(body) : null
  const usesApprovedStoryboardPrompt = type === 'video'
    && Boolean(body.storyboard_id)
    && Number.isSafeInteger(requestPromptRevision(body))
    && Boolean(requestPromptHash(body))

  try {
    if (body.storyboard_id) {
      const storyboardId = Number(body.storyboard_id)
      const storyboard = db.select({ episodeId: schema.storyboards.episodeId })
        .from(schema.storyboards)
        .where(eq(schema.storyboards.id, storyboardId))
        .get()
      if (!storyboard) return badRequest(c, '分镜不存在')
      if (type === 'image') {
        if (body.opening_frame_fingerprint) {
          const prepared = await prepareOpeningFrame(storyboardId)
          if (prepared.input_fingerprint !== body.opening_frame_fingerprint) {
            return c.json({ code: 409, error_code: 'OPENING_INPUT_CHANGED', message: '首帧合同或素材已变化，请刷新后重新生成' }, 409)
          }
          if (Number(body.episode_id) !== prepared.episode_id || Number(body.drama_id) !== prepared.drama_id || body.frame_type !== 'composed') {
            return badRequest(c, '首帧请求的项目、集或画面类型不匹配')
          }
          body.prompt = prepared.prompt
          body.reference_images = prepared.reference_images
        }
        if (body.opening_frame_fingerprint || body.frame_type !== 'last_frame') {
          return c.json({ code: 409, error_code: 'OPENING_CREW_REQUIRED', message: '首帧生成请使用剧组工单，由摄影构图、图片生成和独立审核后采用' }, 409)
        }
      }
      // 子任务创建只校验输入合同是否就绪：本动作正在执行时它必须能继续创建自己的任务。
      await assertWorkflowActionReady(
        storyboard.episodeId,
        type === 'video' ? 'storyboard.videos' : 'storyboard.first_frames',
      )
    }
    if (type === 'video' && body.storyboard_id) {
      const [latest] = await db.select().from(schema.sysTask).where(and(
        eq(schema.sysTask.type, 'video'), eq(schema.sysTask.storyboardId, Number(body.storyboard_id))
      )).orderBy(desc(schema.sysTask.id)).limit(1)
      if (latest?.status === 'processing') return badRequest(c, '该分镜已有运行中的任务，请等待结果')
      if (latest?.status === 'failed' && body.force_new !== true) {
        return badRequest(c, '请先恢复原任务；重新生成需明确确认可能再次计费')
      }
    }
    // 请求显式指定 config_id（工作台模型下拉跨厂商切换）时优先；
    // 未指定才回退到集锁定配置，避免锁定配置与所选模型错配（如锁定 Seedance 却传 MiniMax 模型名）
    let configId: number | undefined = body.config_id
    let episodeResolution: string | undefined
    let storyboardDramaId: number | undefined
    let resolvedPromptRevision: number | undefined
    let resolvedPromptHash: string | undefined
    if (body.storyboard_id) {
      const [sb] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, Number(body.storyboard_id)))
      if (sb) {
        if (type === 'video') {
          // 门禁先判：被拒的请求不留下任何落库副作用（包括自动补首帧）。
          const gate = await evaluateStoryboardGenerationGate(sb.episodeId, sb.id)
          if (!gate.allowed) {
            const reason = gate.blockers.map(issue => issue.message).join('；') || '存在未修复的审计错误'
            return badRequest(c, `生成门禁未通过：${reason}`)
          }
          // 延续镜补首帧：同场同机位同主体的镜头被切开时，自动接上一镜末帧，
          // 用户不用再手动「抽末帧 → 设为首帧」。上一镜没出片就跳过，不挡生成。
          // 参考图已经占满 9 位时不加：多出来的图会被上游拒单，宁可这次不带首帧。
          try {
            const referenceFull = !sb.firstFrameImage && (videoBody!.reference_image_urls || []).length >= 9
            const adopted = referenceFull
              ? { status: 'skipped' as const, reason: '参考图已占满 9 位，本次不追加首帧', storyboardId: sb.id }
              : await adoptContinuityFirstFrame(sb.id)
            if (adopted.status === 'adopted') {
              const [refreshed] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id))
              if (refreshed) {
                sb.firstFrameImage = refreshed.firstFrameImage
                sb.firstFrameRevision = refreshed.firstFrameRevision
              }
            } else if (adopted.status === 'failed') {
              logTaskWarn('TaskAPI', 'continuity-first-frame', { storyboardId: sb.id, reason: adopted.reason })
            }
          } catch (error) {
            logTaskWarn('TaskAPI', 'continuity-first-frame-threw', {
              storyboardId: sb.id,
              reason: error instanceof Error ? error.message : String(error),
            })
          }
          // 分镜视频一律以当前审定稿为准：客户端多带的旧提示词直接忽略，
          // 修订号/哈希对不上也由服务端收敛到当前稿，不让用户为了内部契约去刷新重试。
          const finalPrompt = assertVideoPromptFinal(sb.id, requestPromptRevision(body), requestPromptHash(body))
          if (String(videoBody!.prompt || '').trim()) {
            logTaskWarn('TaskAPI', 'ignored-request-prompt', { storyboardId: sb.id })
            videoBody!.prompt = ''
          }
          resolvedPromptRevision = finalPrompt.revision
          resolvedPromptHash = finalPrompt.promptHash
          // 首帧图不再走 first_frame 通道：H3 收到首帧后会忽略其余参考图，
          // 角色/场景/道具图全部失效。统一挪到参考图第 1 位，由提示词点名“第 1 张是开场画面”。
          const demoted = demoteFirstFrameToReference({
            firstFrame: sb.firstFrameImage,
            lastFrame: videoBody!.last_frame_url,
            references: videoBody!.reference_image_urls || [],
          })
          if (demoted.moved) {
            videoBody!.first_frame_url = undefined
            videoBody!.reference_image_urls = demoted.references
            logTaskProgress('TaskAPI', 'first-frame-as-reference', {
              storyboardId: sb.id,
              referenceCount: demoted.references.length,
            })
          }
          const explicitTails = await resolveExplicitTailFrames(sb.episodeId, finalPrompt.prompt)
          const tailApplied = applyExplicitTailFramesToRequest({
            prompt: finalPrompt.prompt,
            reference_image_urls: videoBody!.reference_image_urls || [],
          }, explicitTails, { referenceLimit: 10 })
          videoBody!.prompt = String(tailApplied.request.prompt || finalPrompt.prompt)
          videoBody!.reference_image_urls = Array.isArray(tailApplied.request.reference_image_urls)
            ? tailApplied.request.reference_image_urls
            : videoBody!.reference_image_urls
          // 参考图卫生的唯一入口：画外人物图不送、主体不同时不带上一镜末帧。
          try {
            const filtered = await sanitizeStoryboardReferenceUrls(sb.id, videoBody!.reference_image_urls || [])
            if (filtered.removed.length) {
              videoBody!.reference_image_urls = filtered.urls
              logTaskProgress('TaskAPI', 'reference-hygiene', {
                storyboardId: sb.id,
                removed: filtered.removed.map(item => item.name),
              })
            }
          } catch (error) {
            logTaskWarn('TaskAPI', 'reference-hygiene-threw', {
              storyboardId: sb.id,
              reason: error instanceof Error ? error.message : String(error),
            })
          }
          // 编号必须与最终 reference_image_urls 顺序一致，因此放在末帧注入之后。
          // 同场切镜：把上一镜末帧作为普通参考图带上（不占首帧），承接空间与光位。
          try {
            const previousRef = await resolvePreviousShotTailReference(sb.id, videoBody!.reference_image_urls || [], 9)
            if (previousRef.status === 'attached' && previousRef.url) {
              videoBody!.reference_image_urls = [...(videoBody!.reference_image_urls || []), previousRef.url]
              logTaskProgress('TaskAPI', 'previous-shot-reference', {
                storyboardId: sb.id,
                previousStoryboardId: previousRef.previousStoryboardId,
                name: previousRef.name,
              })
            } else if (previousRef.status === 'failed') {
              logTaskWarn('TaskAPI', 'previous-shot-reference', { storyboardId: sb.id, reason: previousRef.reason })
            }
          } catch (error) {
            logTaskWarn('TaskAPI', 'previous-shot-reference-threw', {
              storyboardId: sb.id,
              reason: error instanceof Error ? error.message : String(error),
            })
          }
          const referenceGuide = await buildStoryboardReferenceGuide(sb.id, videoBody!.reference_image_urls || [])
          if (referenceGuide) (videoBody as any).reference_guide_prompt = referenceGuide
          ;(videoBody as any).prompt_revision = finalPrompt.revision
          ;(videoBody as any).prompt_hash = finalPrompt.promptHash
          if (videoBody!.duration == null && sb.duration != null && sb.duration > 0) videoBody!.duration = sb.duration
          let slices: any[] = []
          try {
            const parsed = JSON.parse(sb.generationSlicesJson || '[]')
            slices = Array.isArray(parsed) ? parsed : []
          } catch { /* 旧分镜无切片 */ }
          if (slices.length > 1) {
            // 多切片镜由 generateVideo 在服务层接入链式执行（首段生成 → 末帧续段 → seamless 合并），
            // 这里只记录入口日志，时长/首帧/续段 prompt 全部在服务层按切片状态接管。
            logTaskProgress('TaskAPI', 'v3-slice-chain', {
              storyboardId: sb.id,
              sliceCount: slices.length,
              timelineSeconds: sb.duration,
            })
          }
          if (slices.length >= 1) {
            const generationSeconds = Number(slices[0]?.generationSeconds)
            if (Number.isFinite(generationSeconds) && generationSeconds > 0) {
              // 插入镜在时间线上只有 2-3 秒，但模型最小生成时长可能更长；按切片生成时长提交。
              videoBody!.duration = Math.max(Number(videoBody!.duration) || 0, generationSeconds)
              logTaskProgress('TaskAPI', 'v3-slice-duration', {
                storyboardId: sb.id,
                generationSeconds,
                timelineSeconds: sb.duration,
                trimSeconds: slices[0]?.trimSeconds ?? 0,
              })
            }
          }
        }
        const [ep] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, sb.episodeId))
        const locked = type === 'image' ? ep?.imageConfigId : ep?.videoConfigId
        if (locked != null && configId == null) configId = locked
        if (type === 'video' && ep?.resolution) episodeResolution = ep.resolution
        storyboardDramaId = ep?.dramaId ?? undefined
      }
    }

    let localVideoShim = false
    if (type === 'video' && videoBody) {
      const effectiveConfig = configId
        ? (await getConfigById(configId)) ?? await getActiveConfig('video')
        : await getActiveConfig('video')
      localVideoShim = isLocalShimConfig(effectiveConfig)
      // 本地 H3 最小生成 4 秒：2–3 秒的短镜不能把 2.8 秒原样传给模型（会被直接拒绝，
      // 批量出片整批卡在单镜上）。提到下限后由 generation.ts 的【时长说明】
      // 约束「动作只占前 N 秒，其后保持静止」，画面仍是分镜要的那 2.8 秒。
      if (localVideoShim && videoBody!.duration != null && Number(videoBody!.duration) > 0) {
        videoBody!.duration = Math.max(Number(videoBody!.duration), 4)
      }
      const validationError = validateVideoRequest(videoBody, effectiveConfig?.provider, { localShim: localVideoShim })
      if (validationError) return badRequest(c, validationError)
      // 模型级分辨率：mini/fast 最高 720p、H3-Highspeed 仅 768P 等，创建任务前直接拒绝；
      // 本地 minimax shim 额外支持 480p 自有画布
      const requestedResolution = episodeResolution || videoBody.resolution
      // 生成时长必须收敛到模型能力信封。计划切片可能按更宽的档位算出 8.3s，
      // 而本地 H3 在 720p 上限 8s；超出时在这里确定性收敛并留证，
      // 不能让请求走到厂商层才失败（那会把整条视频链卡在单镜上）。
      const durationCap = videoMaxDuration(
        effectiveConfig?.provider,
        String(videoBody.model || effectiveConfig?.model || ''),
        requestedResolution,
        { localShim: localVideoShim },
      )
      const requestedDuration = Number(videoBody.duration)
      if (Number.isFinite(requestedDuration) && requestedDuration > durationCap) {
        videoBody.duration = durationCap
        ;(videoBody as any).duration_clamped_from = requestedDuration
        logTaskProgress('TaskAPI', 'v3-duration-clamp', {
          storyboardId: body.storyboard_id,
          requestedSeconds: requestedDuration,
          cappedSeconds: durationCap,
          resolution: requestedResolution,
        })
      }
      const resolutionError = resolutionSupportError(
        effectiveConfig?.provider,
        String(videoBody.model || effectiveConfig?.model || ''),
        requestedResolution,
        { localShim: localVideoShim },
      )
      if (resolutionError) return badRequest(c, resolutionError)
      if (localVideoShim) {
        const durationError = durationSupportError(
          effectiveConfig?.provider,
          String(videoBody.model || effectiveConfig?.model || ''),
          requestedResolution,
          videoBody.duration,
          { localShim: true },
        )
        if (durationError) return badRequest(c, durationError)
      }
      if (!localVideoShim) {
        const voices = await resolveStoryboardVoiceReferences(String(videoBody.prompt || ''), Number(body.storyboard_id) || undefined, videoBody.reference_audio_urls)
        videoBody.prompt = voices.prompt
        videoBody.reference_audio_urls = voices.audioUrls
        if (voices.hasVoiceReferences && videoBody.audio_mode === 'silent') return badRequest(c, '引用角色音色时需要开启视频声音')
        const referenceError = validateVideoRequest(videoBody, effectiveConfig?.provider)
        if (referenceError) return badRequest(c, referenceError)
      } else if (String(videoBody.prompt || '').includes('#')) {
        logTaskWarn('TaskAPI', 'local-shim-voice-tags-ignored', {
          storyboardId: body.storyboard_id,
          reason: 'local H3 has no audio reference input',
        })
      }
    }

    logTaskStart('TaskAPI', 'generate', {
      type,
      storyboardId: body.storyboard_id,
      sceneId: body.scene_id,
      characterId: body.character_id,
      dramaId: body.drama_id,
    })
    logTaskPayload('TaskAPI', 'request body', body)

    // 视频生成只注入「视觉背景 + 项目视觉风格」；剧情背景留给剧本/分镜/资产，避免诱导旁白。
    // 顺序：视觉背景（场景/光影）→ 风格（画法/色调）→ 分镜提示词
    const promptDramaId = body.drama_id ?? storyboardDramaId ?? null
    let videoPrompt = videoBody?.prompt
    let visualBackgroundPrompt = ''
    let stylePromptText = ''
    const h3TranslationEnabled = localVideoShim ? isH3TranslationEnabled() : true
    if (type === 'video' && !usesApprovedStoryboardPrompt && String(videoPrompt || '').trim()) {
      const [stylePrompt, visualBackground] = await Promise.all([
        getDramaStylePrompt(promptDramaId),
        getDramaVisualBackground(promptDramaId),
      ])
      if (stylePrompt) {
        if (localVideoShim) {
          if (!h3TranslationEnabled) {
            stylePromptText = stylePrompt
          } else {
            const translated = await translateH3Text(stylePrompt)
            if (translated) {
              stylePromptText = translated
            } else {
              logTaskWarn('TaskAPI', 'style-skipped', {
                dramaId: promptDramaId,
                reason: 'translate-failed',
              })
            }
          }
        } else {
          videoPrompt = `${stylePrompt}，\n${videoPrompt}`
        }
      }
      if (visualBackground) {
        if (localVideoShim) {
          if (!h3TranslationEnabled) {
            visualBackgroundPrompt = visualBackground
          } else {
            const translated = await translateH3Text(visualBackground)
            if (translated) {
              visualBackgroundPrompt = translated
            } else {
              logTaskWarn('TaskAPI', 'visual-background-skipped', {
                dramaId: promptDramaId,
                reason: 'translate-failed',
              })
            }
          }
        } else {
          visualBackgroundPrompt = visualBackground
        }
      }
    }

    // 旧模板生成的「音频：人声清晰靠前……旁白/心声为画外音」会诱导云端模型生成人声/旁白，
    // 模板已移除；存量分镜在提交前统一清掉，云端与本地 H3 同一口径
    if (type === 'video' && !usesApprovedStoryboardPrompt && String(videoPrompt || '').trim()) {
      const rawPrompt = String(videoPrompt)
      videoPrompt = stripLegacyAudioInstruction(rawPrompt)
      if (videoPrompt !== rawPrompt) {
        logTaskProgress('TaskAPI', 'legacy-audio-line-stripped', {
          storyboardId: body.storyboard_id,
          chars: `${rawPrompt.length}->${videoPrompt.length}`,
        })
      }
    }

    // 生成时是否把环境声/群众声设计写进模型提示词；关闭后仍保留后期声音计划。
    if (type === 'video' && !usesApprovedStoryboardPrompt && videoBody?.include_sound_design === false && String(videoPrompt || '').trim()) {
      const rawPrompt = String(videoPrompt)
      videoPrompt = removeSoundSection(rawPrompt)
      if (videoPrompt !== rawPrompt) {
        logTaskProgress('TaskAPI', 'sound-design-line-stripped', {
          storyboardId: body.storyboard_id,
          chars: `${rawPrompt.length}->${videoPrompt.length}`,
        })
      }
    }

    // 本地 H3 把中文正文当字幕烧进画面：提交前统一转英文结构，对白只留口型动作
    if (type === 'video' && !usesApprovedStoryboardPrompt && localVideoShim && String(videoPrompt || '').trim()) {
      const audioMode = normalizeVideoAudioMode(videoBody!.audio_mode, videoBody!.generate_audio)
      const rawPrompt = String(videoPrompt)
      videoPrompt = await compileLocalH3Prompt(rawPrompt, audioMode, { translationEnabled: h3TranslationEnabled })
      logTaskProgress('TaskAPI', 'h3-prompt-compiled', {
        storyboardId: body.storyboard_id,
        audioMode,
        translation: h3TranslationEnabled,
        chars: `${rawPrompt.length}->${videoPrompt.length}`,
      })
      const dialogueLineCount = body.storyboard_id
        ? db.select({ text: schema.storyboardLines.text }).from(schema.storyboardLines)
          .where(and(
            eq(schema.storyboardLines.storyboardId, Number(body.storyboard_id)),
            isNull(schema.storyboardLines.deletedAt),
          ))
          .all()
          .filter(line => String(line.text || '').trim()).length
        : 0
      if (body.storyboard_id && shouldSilenceLocalH3Audio(audioMode, videoPrompt, dialogueLineCount)) {
        // 无台词镜头只靠提示词无法阻止 H3 生成人声；降为 silent，环境声/BGM 由后期声音设计补。
        videoBody!.audio_mode = 'silent'
        videoBody!.generate_audio = false
        videoPrompt = stripH3AudioLine(videoPrompt)
        logTaskProgress('TaskAPI', 'h3-no-dialogue-silent', {
          storyboardId: body.storyboard_id,
          chars: videoPrompt.length,
        })
      }
    }

    // 本地 H3 的风格与视觉背景在编译后再前置，避免重复翻译；云端则在拼装阶段已就绪
    if (type === 'video' && stylePromptText) {
      videoPrompt = `${stylePromptText}，\n${videoPrompt}`
    }
    if (type === 'video' && visualBackgroundPrompt) {
      videoPrompt = withVisualBackground(String(videoPrompt || ''), visualBackgroundPrompt)
    }

    // 分镜图等直连图片任务同样带项目背景（资产生图走各自路由，已在路由内注入）
    let imagePrompt = body.prompt
    if (type === 'image' && !body.opening_frame_fingerprint && String(imagePrompt || '').trim()) {
      imagePrompt = withDramaBackground(String(imagePrompt), await getDramaBackground(promptDramaId))
    }

    const id = type === 'image'
      ? await generateImage({
        storyboardId: body.storyboard_id,
        dramaId: body.drama_id ?? storyboardDramaId,
        sceneId: body.scene_id,
        characterId: body.character_id,
        prompt: imagePrompt,
        model: body.model,
        size: body.size,
        referenceImages: body.reference_images,
        frameType: body.frame_type,
        configId,
      })
      : await generateVideo({
        forceNew: body.force_new === true,
        storyboardId: body.storyboard_id,
        dramaId: body.drama_id ?? storyboardDramaId,
        prompt: videoPrompt,
        promptRevision: type === 'video' && body.storyboard_id
          ? (resolvedPromptRevision ?? requestPromptRevision(body))
          : undefined,
        promptHash: type === 'video' && body.storyboard_id
          ? (resolvedPromptHash ?? requestPromptHash(body))
          : undefined,
        model: videoBody!.model,
        referenceMode: 'reference',
        imageUrl: videoBody!.image_url,
        firstFrameUrl: videoBody!.first_frame_url,
        lastFrameUrl: videoBody!.last_frame_url,
        referenceImageUrls: videoBody!.reference_image_urls,
        referenceGuidePrompt: (videoBody as any).reference_guide_prompt,
        referenceVideoUrls: videoBody!.reference_video_urls,
        referenceAudioUrls: videoBody!.reference_audio_urls,
        referenceFileUrl: videoBody!.file_url,
        referenceLinkUrl: videoBody!.link_url,
        generateAudio: videoBody!.audio_mode === 'silent' ? false : videoBody!.generate_audio,
        audioMode: videoBody!.audio_mode,
        duration: videoBody!.duration,
        aspectRatio: videoBody!.aspect_ratio,
        resolution: episodeResolution || videoBody!.resolution,
        quality: videoBody!.quality === 'final' ? 'final' : videoBody!.quality === 'preview' ? 'preview' : undefined,
        seed: videoBody!.seed,
        promptExtend: videoBody!.prompt_extend,
        watermark: videoBody!.watermark,
        configId,
      })

    const [record] = await db.select().from(schema.sysTask)
      .where(eq(schema.sysTask.id, id))
    logTaskSuccess('TaskAPI', 'generate', { taskId: id, type, provider: record?.provider })
    return created(c, record)
  } catch (err: any) {
    if (isWorkflowActionBlockedError(err)) {
      return c.json({
        code: 409,
        error_code: err.code,
        message: err.message,
      }, 409)
    }
    logTaskError('TaskAPI', 'generate', { type, error: err.message })
    return badRequest(c, err.message)
  }
})

// GET /tasks/:id — 轮询任务状态
app.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [row] = await db.select().from(schema.sysTask)
    .where(eq(schema.sysTask.id, id))
  return success(c, row ? slimTaskParams(row) : null)
})

// GET /tasks — 按 type / storyboard_id / drama_id 过滤
app.get('/', async (c) => {
  const type = c.req.query('type')
  const storyboardId = c.req.query('storyboard_id')
  const dramaId = c.req.query('drama_id')

  let rows = await db.select().from(schema.sysTask)

  if (type) rows = rows.filter(r => r.type === type)
  if (storyboardId) rows = rows.filter(r => r.storyboardId === Number(storyboardId))
  if (dramaId) rows = rows.filter(r => r.dramaId === Number(dramaId))

  return success(c, rows.map(slimTaskParams))
})

// DELETE /tasks/:id
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [task] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id))
  if (task?.status === 'processing') return badRequest(c, '任务运行中，暂不能删除')
  if (task?.stage === 'tts.submission_unknown' || task?.errorCode === 'submission_unknown') return badRequest(c, '提交尚未核对，不能删除阻断依据')
  await db.delete(schema.sysTask).where(eq(schema.sysTask.id, id))
  return success(c)
})

export default app
