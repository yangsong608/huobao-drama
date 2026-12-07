/**
 * 剧集全自动流水线。
 *
 * 只执行 V3 单轨：剧本与资产备料后生成并复核分镜计划，等待同版声音计划
 * 合审，再从获批计划对原子落镜、审定摄影提示和生成视频。旧四段式分镜
 * 引擎、落镜后专业补派、生成时提示拼接与质检自动修复均不在此恢复。
 */
import { and, desc, eq, isNull } from 'drizzle-orm'
import type { Hono } from 'hono'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { mastra } from '../mastra/index.js'
import { buildAgentRequestContext } from '../agents/context.js'
import { selectedCrewProfile } from '../agents/index.js'
import { startAiTaskRun, finishAiTaskRun, failAiTaskRun } from './ai-task-runs.js'
import { captureScriptInput } from './script-input-snapshot.js'
import { createHash } from 'node:crypto'
import { approveDirectorPlan, getApprovedDirectorPlan, getLatestDirectorPlan } from './director-plan.js'
import { renderDirectorPlanForScript } from './director-plan-prompt.js'
import {
  approveScriptAdaptation,
  currentApprovedScriptAdaptation,
  getLatestScriptAdaptation,
  scriptRewriteInputFingerprint,
} from './script-adaptation.js'
import { getExtractionStatus, startExtraction, type ExtractTarget } from './extraction.js'
import { getVideoPromptBatchStatus, startVideoPromptBatch } from './video-prompts.js'
import { parsePromptCastNames } from './storyboard-contract.js'
import { renderPipelineRule } from './pipeline-rules.js'
import { renderScriptStyleBrief, resolveScriptStyle } from './script-style-presets.js'
import { createStoryboardPipelineJob } from './storyboard-pipeline.js'
import { assertStoryboardPlanReviewed, produceCrewStoryboardPlan } from './crew-plan-automation.js'
import { approvedPair, latestApprovedVideoPrompt } from './production-contracts.js'
import { getLatestPlanDocument } from './storyboard-plan-document.js'
import { produceCrewPlanPair } from './crew-plan-pair-automation.js'
import { produceCrewSoundPlan } from './crew-sound-plan-automation.js'
import { latestSoundPlanForStoryboardPlan } from './sound-plan-contract.js'
import { parseScriptSegments } from './script-segments.js'
import { withStoryBible } from './drama-story-bible.js'
import { getActiveConfig, getConfigById } from './ai.js'
import { isLocalShimConfig } from './adapters/minimax-video.js'
import { deriveProjectNegativeConstraints, formatProjectNegativeAnalysis } from './project-negative-constraints.js'
import { resolveExplicitTailFrames } from './video-auto-frame.js'
import {
  FIRST_FRAME_REFERENCE_NAME,
  type ReferenceRole,
} from './video-reference-guide.js'
import { buildStoryboardVisualFactContract, compileStoryboardVisualFacts } from './video-visual-facts.js'
import { extractEpisodeLines } from './dialogue-extract.js'
import { buildDialogueSheet, dialogueSheetReady, episodeDubMode } from './dialogue-sheet.js'
import {
  adoptReadyTakesForEpisode,
  generateTake,
  takeStatus,
} from './line-takes.js'
import { applyVoiceProfiles, generateNarratorProfile, generateVoiceProfiles } from './voice-design.js'
import { getNarratorVoice, getVoice, listVoiceRows, updateVoice } from './voice-profile.js'
import { cancelJob, enqueueJob } from './job-queue.js'
import { emitChange } from './sync-events.js'
import { getDubbingDefaults, isQueueEnabled, ttsLanguageOf } from './app-settings.js'
import { getAudioConfig, synthesize } from './tts.js'
import { normalizeVideoAudioMode } from './video-audio.js'
import { annotateAssetMentions, stripUnresolvedMentions } from './video-prompt-mentions.js'
import { logTaskError, logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
import { currentExtractionDeliveryState, writeCrewState } from './crew-stage-state.js'
import { recordCrewStageDelivery } from './crew-stage-delivery.js'
import {
  PRODUCTION_FLOW_STAGE_WEIGHTS,
  PRODUCTION_FLOW_STAGES,
  type ProductionFlowStageId,
} from './production-flow-definition.js'
import {
  actionIsAutoReleased,
  episodeWorkflowState,
  finishWorkflowRecoveryRun,
  findWorkflowAutoRelease,
  listWorkflowAutoReleases,
  recordWorkflowAutoRelease,
  storyboardPlanMappingState,
  workflowRecoveryRun,
  workflowRecoveryRunHistory,
} from './episode-workflow-state.js'

export type AutomationStatus = 'idle' | 'running' | 'waiting' | 'done' | 'failed' | 'stopped' | 'interrupted'
export type AutomationStage = ProductionFlowStageId | 'done'

/** 各阶段占总进度的权重（合计 100） */
const STAGE_WEIGHT = PRODUCTION_FLOW_STAGE_WEIGHTS
const STAGE_ORDER = PRODUCTION_FLOW_STAGES

/** 等待单个生成任务的超时与轮询间隔 */
const IMAGE_TASK_TIMEOUT_MS = 15 * 60 * 1000
const VIDEO_TASK_TIMEOUT_MS = 90 * 60 * 1000
const POLL_INTERVAL_MS = 3000

interface RunOptions {
  /** 文本模型覆盖（只作用于改写/提取/分镜/提示词这些 Agent 步骤；图片与视频模型仍按集锁定配置） */
  model?: string
  configId?: number
  /** 由队列 worker 触发：不再重复入队 */
  fromQueue?: boolean
}

interface RunState {
  stop: boolean
  startedAt: string
  warnings?: string[]
}

const runs = new Map<number, RunState>()

function recordAutomationWarning(episodeId: number, stage: string, message: string) {
  runs.get(episodeId)?.warnings?.push(`${stage}: ${message}`)
  const key = `crew.automation.warning.${episodeId}.${Date.now()}.${Math.random().toString(36).slice(2)}`
  const at = now()
  db.insert(schema.appSettings).values({ key, value: JSON.stringify({ stage, message, at }), updatedAt: at }).run()
  logTaskProgress('Automation', 'continued-with-warning', { episodeId, stage, message })
}

class StoppedError extends Error {
  constructor() {
    super('已停止')
    this.name = 'StoppedError'
  }
}

class AwaitingConfirmationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AwaitingConfirmationError'
  }
}

let mainApp: Hono | null = null
/** 由 index.ts 注入主 Hono 应用：自动化通过内部 REST 触发资产生图与视频任务 */
export function setAutomationApp(app: Hono) {
  mainApp = app
}

// ---------------------------------------------------------------------------
// 内部 REST
// ---------------------------------------------------------------------------

async function callApi(method: string, path: string, body?: unknown): Promise<any> {
  if (!mainApp) throw new Error('服务尚未就绪，请稍后重试')
  const init: RequestInit = { method, headers: { 'Content-Type': 'application/json' } }
  if (body !== undefined) init.body = JSON.stringify(body)
  const res = await mainApp.fetch(new Request(new URL(path, 'http://internal').toString(), init))
  const text = await res.text()
  let json: any = null
  try { json = text ? JSON.parse(text) : null } catch { /* 非 JSON */ }
  if (!res.ok || (json && typeof json.code === 'number' && json.code >= 400)) {
    throw new Error(json?.message || `HTTP ${res.status}`)
  }
  return json && Object.prototype.hasOwnProperty.call(json, 'data') ? json.data : json
}

// ---------------------------------------------------------------------------
// 状态读写
// ---------------------------------------------------------------------------

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function stageBase(stage: Exclude<AutomationStage, 'done'>): number {
  const index = STAGE_ORDER.indexOf(stage)
  return STAGE_ORDER.slice(0, Math.max(0, index)).reduce((sum, key) => sum + STAGE_WEIGHT[key], 0)
}

/** 写进度：part/total 描述当前阶段内的完成度，自动折算成 0-100 */
async function updateProgress(
  episodeId: number,
  stage: AutomationStage,
  part?: number,
  total?: number,
  note?: string,
) {
  let progress = 100
  if (stage !== 'done') {
    const weight = STAGE_WEIGHT[stage]
    const ratio = total && total > 0 ? Math.min(1, Math.max(0, (part || 0) / total)) : 0
    progress = Math.round(stageBase(stage) + weight * ratio)
  }
  await db.update(schema.episodes)
    .set({
      automationStatus: 'running',
      automationStage: stage,
      automationProgress: progress,
      automationNote: note ?? null,
      updatedAt: now(),
    })
    .where(eq(schema.episodes.id, episodeId))
}

export async function finishRun(episodeId: number, status: AutomationStatus, error?: string) {
  if (status === 'waiting') {
    await db.update(schema.episodes)
      .set({
        automationStatus: 'waiting',
        automationNote: error || null,
        automationError: null,
        automationFinishedAt: now(),
        updatedAt: now(),
      })
      .where(eq(schema.episodes.id, episodeId))
    return
  }
  await db.update(schema.episodes)
    .set({
      ...(status === 'done' && !error ? { sourceStale: false } : {}),
      automationStatus: status,
      // 失败时保留最后阶段，界面才能区分「视频生成失败」并提示图文动画兜底
      automationStage: status === 'done' ? 'done' : (status === 'stopped' ? 'stopped' : undefined),
      automationProgress: status === 'done' ? 100 : undefined,
      automationNote: null,
      automationError: error ? error.slice(0, 500) : null,
      automationFinishedAt: now(),
      updatedAt: now(),
    })
    .where(eq(schema.episodes.id, episodeId))
}

/** 启动时把上次进程遗留的 running 标成 interrupted，避免界面永远转圈 */
export async function markInterruptedAutomations() {
  try {
    const rows = await db.select().from(schema.episodes).where(eq(schema.episodes.automationStatus, 'running'))
    for (const row of rows) {
      if (runs.has(row.id)) continue
      await db.update(schema.episodes)
        .set({
          automationStatus: 'interrupted',
          automationStage: 'failed',
          automationNote: null,
          automationError: '服务重启，自动化已中断，可重新启动继续',
          automationFinishedAt: now(),
        })
        .where(eq(schema.episodes.id, row.id))
    }
  } catch { /* 列不存在等异常不影响启动 */ }
}

export function isAutomationRunning(episodeId: number): boolean {
  return runs.has(episodeId)
}

// ---------------------------------------------------------------------------
// 数据读取
// ---------------------------------------------------------------------------

async function loadEpisode(episodeId: number) {
  const [ep] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  return ep && !ep.deletedAt ? ep : null
}

async function linkedAssetIds(episodeId: number) {
  const chars = await db.select().from(schema.episodeCharacters).where(eq(schema.episodeCharacters.episodeId, episodeId))
  const scenes = await db.select().from(schema.episodeScenes).where(eq(schema.episodeScenes.episodeId, episodeId))
  const props = await db.select().from(schema.episodeProps).where(eq(schema.episodeProps.episodeId, episodeId))
  return {
    characterIds: chars.map(r => r.characterId),
    sceneIds: scenes.map(r => r.sceneId),
    propIds: props.map(r => r.propId),
  }
}

async function episodeAssets(episodeId: number) {
  const { characterIds, sceneIds, propIds } = await linkedAssetIds(episodeId)
  const allChars = await db.select().from(schema.characters)
  const allScenes = await db.select().from(schema.scenes)
  const allProps = await db.select().from(schema.props)
  return {
    characters: allChars.filter(c => characterIds.includes(c.id) && !c.deletedAt),
    scenes: allScenes.filter(s => sceneIds.includes(s.id) && !s.deletedAt),
    props: allProps.filter(p => propIds.includes(p.id) && !p.deletedAt),
  }
}

/** 全剧资产池：分镜拆分用它，跨集场景/道具可直接绑定（保存分镜时自动关联本集） */
export async function dramaAssets(dramaId: number) {
  const allChars = await db.select().from(schema.characters)
  const allScenes = await db.select().from(schema.scenes)
  const allProps = await db.select().from(schema.props)
  return {
    characters: allChars.filter(c => c.dramaId === dramaId && !c.deletedAt),
    scenes: allScenes.filter(s => s.dramaId === dramaId && !s.deletedAt),
    props: allProps.filter(p => p.dramaId === dramaId && !p.deletedAt),
  }
}

async function episodeStoryboards(episodeId: number) {
  const rows = await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(schema.storyboards.storyboardNumber)
  return rows.filter(sb => !sb.deletedAt)
}

/** 视频配置标签 + 参考图上限（Wan 3.0 支持 10 张，其余 9 张） */
async function videoConfigInfo(ep: typeof schema.episodes.$inferSelect) {
  const configs = await db.select().from(schema.aiServiceConfigs)
  const cfg = ep.videoConfigId ? configs.find(c => c.id === ep.videoConfigId) : undefined
  const active = configs
    .filter(c => c.serviceType === 'video' && c.isActive !== false)
    .sort((a, b) => (b.priority || 0) - (a.priority || 0))[0]
  const effective = cfg || active
  let model = ''
  try { model = effective?.model ? (JSON.parse(effective.model)[0] || '') : '' } catch { /* 忽略 */ }
  const label = effective ? `${effective.name} (${effective.provider})` : '默认'
  const isWan3 = effective?.provider === 'aliyun' || String(model).startsWith('wan3.0-video')
  const localShim = effective ? isLocalShimConfig(await getConfigById(effective.id)) : false
  return {
    label,
    refLimit: isWan3 ? 10 : 9,
    provider: effective?.provider || '',
    model,
    isWan3,
    localShim,
  }
}

// ---------------------------------------------------------------------------
// 步骤
// ---------------------------------------------------------------------------

function assertRunning(episodeId: number) {
  if (runs.get(episodeId)?.stop) throw new StoppedError()
}

/** 1. AI 改写：只有与当前原文、当前导演剧本方案 和当前剧本哈希一致的已发布稿才跳过。 */
export async function stepRewrite(episodeId: number, dramaId: number, opts: RunOptions) {
  const ep = await loadEpisode(episodeId)
  if (!ep) throw new Error('剧集不存在')
  if (ep.dramaId !== dramaId) throw new Error('剧集不属于指定项目')
  if (currentApprovedScriptAdaptation(episodeId)) {
    logTaskProgress('Automation', 'skip-rewrite', { episodeId, reason: 'current approved script' })
    return
  }
  if (!String(ep.content || '').trim() && !String(ep.scriptContent || '').trim()) {
    throw new Error('该集没有原始内容，无法自动改写')
  }
  assertRunning(episodeId)
  await (await import('./director-plan-automation.js')).ensureDirectorPlanForEpisode(episodeId, 'preproduction')
  const rewriteSnapshot = captureScriptInput(episodeId)
  const d0 = rewriteSnapshot.d0

  const agent = mastra.getAgent('script_rewriter')
  if (!agent) throw new Error('改写 Agent 不可用')
  const requestContext = buildAgentRequestContext({
    episodeId,
    dramaId,
    scriptBaseVersion: rewriteSnapshot.baseVersion,
    scriptInputFingerprint: rewriteSnapshot.inputFingerprint,
    scriptInputSnapshot: { content: rewriteSnapshot.content, script: rewriteSnapshot.script, hash: rewriteSnapshot.hash },
  })
  const profile = selectedCrewProfile('script_rewriter', requestContext)!
  // 风格档位：项目未选择预设且题材未命中时保持原有上下文，不注入任何风格段落。
  const dramaStyle = db.select({
    genre: schema.dramas.genre,
    style: schema.dramas.style,
    metadata: schema.dramas.metadata,
  }).from(schema.dramas).where(eq(schema.dramas.id, dramaId)).get()
  const styleResolved = resolveScriptStyle(dramaStyle || null)
  const styleBlock = styleResolved.main ? renderScriptStyleBrief(styleResolved) : ''
  const input = `${styleBlock ? `${styleBlock}\n\n` : ''}${renderDirectorPlanForScript(d0)}\n\n${withStoryBible(renderPipelineRule('rewrite'), dramaId, 6000)}`
  const runTaskId = startAiTaskRun({ type: 'text', stage: 'automation.rewrite', episodeId, dramaId,
    params: { profileVersionId: profile.id, profileHash: profile.contentHash, tools: profile.content.tools,
      scriptInputFingerprint: requestContext.get('scriptInputFingerprint'),
      inputHash: createHash('sha256').update(input).digest('hex') } })
  try {
    await updateProgress(episodeId, 'rewrite', 0, 1, 'AI 改写中')
    const result = await agent.generate([{ role: 'user', content: input }], { maxSteps: 20, requestContext })
    for (const entry of result.toolResults || []) {
      const raw = (entry as any)?.payload?.result ?? (entry as any)?.result
      let output = raw
      if (typeof raw === 'string') { try { output = JSON.parse(raw) } catch { continue } }
      if (output?.error_code === 'SCRIPT_VERSION_CONFLICT') throw new Error('自动改写保存冲突：剧本已被其他操作修改，请核对后重新发起')
      if (String(output?.error || '').includes('编剧输入依据已变化')) throw new Error(output.error)
    }

    const fresh = await loadEpisode(episodeId)
    if (!String(fresh?.scriptContent || '').trim()) throw new Error('改写完成但没有生成格式化剧本，请检查改写规则或模型')
    await (await import('./crew-script-automation.js')).reviewAndRepairScript(episodeId)
    finishAiTaskRun(runTaskId)
  } catch (error) {
    failAiTaskRun(runTaskId, error instanceof Error ? error.message : String(error))
    throw error
  }
}

/** 2. 资产提取：三类按角色→场景→道具串行；已有该类型资产则跳过。
 *  走 startExtraction 的任务注册表，避免和页面上的手动提取并发重复跑（也复用它的去重保护） */
async function stepExtract(episodeId: number, dramaId: number, opts: RunOptions) {
  const targets: ExtractTarget[] = ['characters', 'scenes', 'props', 'animals', 'items', 'systems']
  const labels: Record<ExtractTarget, string> = { characters: '角色', scenes: '场景', props: '道具', animals: '动物', items: '物品', systems: '系统' }
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const segments = parseScriptSegments(episode.scriptContent || episode.content || '')
  const segmentKeys = segments.map(segment => segment.key)
  const requiredSegmentKeys = segmentKeys.length ? segmentKeys : ['']
  const total = targets.length * requiredSegmentKeys.length
  let completed = 0
  const deadlineMs = 30 * 60 * 1000
  for (const target of targets) {
    for (const segmentKey of requiredSegmentKeys) {
      assertRunning(episodeId)
      const segmentLabel = segmentKey || '整集'
      const state = currentExtractionDeliveryState(episodeId, target, segmentKeys)
      const delivered = state.receipts.find(row => row.segmentKey === (segmentKey || 'all'))?.receipt
      if (delivered) {
        completed += 1
        await updateProgress(episodeId, 'extract', completed, total, `提取${labels[target]} ${segmentLabel}`)
        continue
      }
      await updateProgress(episodeId, 'extract', completed, total, `提取${labels[target]} ${segmentLabel}`)
      startExtraction(episodeId, dramaId, target, { ...opts, segmentKey: segmentKey || undefined })
      const deadline = Date.now() + deadlineMs
      while (true) {
        assertRunning(episodeId)
        const status = getExtractionStatus(episodeId, segmentKey)[target]
        if (status?.status === 'done') break
        if (status?.status === 'error') throw new Error(status.error || `${labels[target]}提取失败`)
        if (Date.now() > deadline) throw new Error(`${labels[target]}提取超时（30 分钟）`)
        await sleep(POLL_INTERVAL_MS)
      }
      completed += 1
      await updateProgress(episodeId, 'extract', completed, total, `提取${labels[target]} ${segmentLabel}`)
    }
  }
  // Empty categories are valid deliveries when the current source was read and saved.
}

/** 轮询单个生成任务直到结束 */
async function waitTask(taskId: number, timeoutMs: number, episodeId: number): Promise<'completed' | 'failed'> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    assertRunning(episodeId)
    const [task] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId))
    if (!task) throw new Error(`任务 ${taskId} 不存在`)
    if (task.status === 'completed') return 'completed'
    if (task.status === 'failed') {
      throw new Error(task.errorMsg ? String(task.errorMsg).slice(0, 300) : `任务 ${taskId} 生成失败`)
    }
    await sleep(POLL_INTERVAL_MS)
  }
  throw new Error(`任务 ${taskId} 超时（${Math.round(timeoutMs / 60000)} 分钟）`)
}

/** 3. 声音设定：为没有激活音色的角色批量生成提示词；旁白同时生成。
 *  语音服务不可用只影响试听，不影响这一步（只写文字档案）。 */
async function stepVoices(episodeId: number, dramaId: number, opts: RunOptions) {
  assertRunning(episodeId)
  const defaults = getDubbingDefaults()
  const language = ttsLanguageOf(defaults.voiceLanguage)
  const assets = await episodeAssets(episodeId)
  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId))
  const existing = listVoiceRows(dramaId)
  const pending = assets.characters.filter(c => !existing.some(v => v.characterId === c.id && v.isActive && v.voicePrompt))
  const touchedVoiceIds: number[] = []

  if (!defaults.autoPromptVoices) {
    logTaskProgress('Automation', 'skip-voices', { episodeId, reason: 'auto_prompt_voices=0' })
  } else if (pending.length) {
    await updateProgress(episodeId, 'voices', 0, 2, `生成声音设定：${pending.length} 个角色`)
    const profiles = await generateVoiceProfiles({
      characters: pending.map(c => ({
        id: c.id,
        name: c.name,
        role: c.role,
        description: c.description,
        appearance: c.appearance,
        personality: c.personality,
      })),
      dramaId,
      episodeId,
      background: drama?.background,
      genre: drama?.genre,
      language,
      defaultSpeed: defaults.voiceSpeed,
      model: opts.model,
      configId: opts.configId,
    })
    const applied = applyVoiceProfiles(dramaId, profiles, { language })
    touchedVoiceIds.push(...applied.voiceIds)
  } else {
    logTaskProgress('Automation', 'skip-voices', { episodeId, reason: 'all characters have voices' })
  }

  assertRunning(episodeId)
  if (!defaults.autoPromptVoices) {
    // 未开启自动声音设定时保留已有旁白，不强行新建
  } else if (!getNarratorVoice(dramaId)) {
    const narrator = await generateNarratorProfile(dramaId, {
      model: opts.model,
      configId: opts.configId,
      language,
      speed: defaults.voiceSpeed,
    })
    touchedVoiceIds.push(narrator.id)
  }
  if (defaults.autoPromptVoices && defaults.autoPreviewVoices) {
    await previewVoiceSamples(dramaId, episodeId, touchedVoiceIds)
  }
  await updateProgress(episodeId, 'voices', 2, 2, '声音设定完成')
}

/** 自动试听：仅对刚生成、还没有样音的档案合成一次；失败不阻塞流水线 */
async function previewVoiceSamples(dramaId: number, episodeId: number, voiceIds: number[]) {
  const unique = [...new Set(voiceIds.filter(Boolean))]
  if (!unique.length) return
  if (!(await getAudioConfig())) {
    logTaskProgress('Automation', 'skip-voice-preview', { episodeId, reason: 'no audio config' })
    return
  }
  for (const voiceId of unique) {
    assertRunning(episodeId)
    const voice = getVoice(voiceId)
    if (!voice || voice.sampleUrl || voice.refAudioUrl) continue
    const text = (voice.sampleText || `我是${voice.name}。`).slice(0, 120)
    try {
      const result = await synthesize({
        text,
        voice: {
          externalVoiceId: voice.externalVoiceId || undefined,
          voicePrompt: voice.voicePrompt || undefined,
          designInstruct: voice.designInstruct || undefined,
          refAudioUrl: voice.refAudioUrl || undefined,
          refText: voice.refText || undefined,
          xVectorOnly: Boolean(voice.xVectorOnly),
        },
        speed: voice.speed ?? 1,
        emotion: voice.emotion ?? undefined,
        language: voice.language ?? undefined,
        meta: { dramaId, episodeId, characterId: voice.characterId ?? undefined },
      })
      updateVoice(voiceId, { sampleUrl: result.url, status: 'ready' })
    } catch (error: any) {
      logTaskProgress('Automation', 'voice-preview-failed', { episodeId, voiceId, error: error?.message || String(error) })
    }
  }
}

/** 4. 资产生图：角色 → 场景 → 道具，逐个生成并等待完成 */
async function stepAssetImages(episodeId: number, opts: RunOptions) {
  const assets = await episodeAssets(episodeId)
  const jobs: { kind: 'character' | 'scene' | 'prop'; id: number; name: string }[] = [
    ...assets.characters.filter(c => !c.imageUrl).map(c => ({ kind: 'character' as const, id: c.id, name: c.name })),
    ...assets.scenes.filter(s => !s.imageUrl).map(s => ({ kind: 'scene' as const, id: s.id, name: s.location })),
    ...assets.props.filter(p => !p.imageUrl).map(p => ({ kind: 'prop' as const, id: p.id, name: p.name })),
  ]
  if (!jobs.length) {
    logTaskProgress('Automation', 'skip-images', { episodeId, reason: 'all assets have images' })
    return
  }

  for (let i = 0; i < jobs.length; i++) {
    assertRunning(episodeId)
    const job = jobs[i]
    const label = job.kind === 'character' ? '角色' : job.kind === 'scene' ? '场景' : '道具'
    await updateProgress(episodeId, 'asset_images', i, jobs.length, `${label}图 ${i + 1}/${jobs.length}：${job.name}`)
    const path = job.kind === 'character'
      ? `/api/v1/characters/${job.id}/generate-image`
      : job.kind === 'scene'
        ? `/api/v1/scenes/${job.id}/generate-image`
        : `/api/v1/props/${job.id}/generate-image`
    const result = await callApi('POST', path, {
      episode_id: episodeId,
      text_model: opts.model || undefined,
      text_config_id: opts.configId || undefined,
    })
    const taskId = Number(result?.image_generation_id)
    if (!Number.isInteger(taskId) || taskId <= 0) throw new Error(`${label}「${job.name}」没有返回生成任务`)
    await waitTask(taskId, IMAGE_TASK_TIMEOUT_MS, episodeId)
    await updateProgress(episodeId, 'asset_images', i + 1, jobs.length, `${label}图 ${i + 1}/${jobs.length}：${job.name}`)
  }
}

/** 4. 生成并审核基础计划、专业需求和逐镜专业定稿；计划和声音合审前停止等待确认。 */
async function stepStoryboardPlan(episodeId: number, _dramaId: number, _opts: RunOptions) {
  assertRunning(episodeId)
  await (await import('./director-plan-automation.js')).ensureDirectorPlanForEpisode(episodeId, 'production')
  let plan = getLatestPlanDocument(episodeId)
  const needsProduction = !plan
    || plan.stale
    || Boolean(plan.document.source.invalidatedReason)
    || !['draft', 'confirmed'].includes(plan.status)
  let reviewed = false
  if (plan && !needsProduction) {
    try {
      assertStoryboardPlanReviewed(plan.id)
      reviewed = true
    } catch {
      reviewed = false
    }
  }
  if (needsProduction || !reviewed) {
    await updateProgress(episodeId, 'storyboard_plan', 0, 1, '生成稳定计划镜、专业需求与逐镜专业定稿')
    const produced = await produceCrewStoryboardPlan(episodeId)
    plan = produced.view
    if (!produced.reviewApproved) {
      throw new Error(produced.reviewRounds.map(round => round.error || round.summary).filter(Boolean).join('；')
        || `分镜计划 #${plan.id} 未通过导演复核，相关下游保持阻断`)
    }
    assertStoryboardPlanReviewed(plan.id)
    reviewed = true
  }
  if (!plan) throw new Error('分镜计划不存在')
  plan = getLatestPlanDocument(episodeId)
  if (!plan) throw new Error('分镜计划生成后无法读取')
  if (plan.stale || plan.document.source.invalidatedReason) throw new Error('分镜计划输入已变化，相关下游保持阻断')
  if (!reviewed) throw new Error('分镜计划尚未通过导演复核')
  if (!['draft', 'confirmed'].includes(plan.status)) {
    throw new Error(`分镜计划 #${plan.id} v${plan.version} 状态 ${plan.status} 不能进入计划对合审`)
  }
  await updateProgress(episodeId, 'storyboard_plan', 1, 1, `计划 #${plan.id} v${plan.version} 已通过导演复核和专业岗位链路，等待同版声音计划合审`)
}

/** 5. 声音导演只按已复核计划版本生成同版声音计划。 */
async function stepSoundPlan(episodeId: number, _dramaId: number, _opts: RunOptions) {
  assertRunning(episodeId)
  const plan = getLatestPlanDocument(episodeId)
  if (!plan) throw new Error('分镜计划不存在')
  if (!['draft', 'confirmed'].includes(plan.status)) throw new Error('分镜计划状态不能生成并合审声音计划')
  if (plan.stale || plan.document.source.invalidatedReason) throw new Error('分镜计划已过期，不能生成并合审声音计划')
  assertStoryboardPlanReviewed(plan.id)
  let sound = latestSoundPlanForStoryboardPlan(plan.id, plan.version)
  if (!sound) {
    await updateProgress(episodeId, 'sound_plan', 0, 1, '声音导演生成同版声音计划')
    sound = (await produceCrewSoundPlan(episodeId, plan.id, plan.version)).soundPlan
  }
  await updateProgress(episodeId, 'sound_plan', 1, 1, `声音计划 #${sound.id} v${sound.version}`)
}

/** 6. 导演合审同版分镜与声音计划；退稿只允许两岗位各直接改定一次。 */
async function stepPlanPair(episodeId: number, _dramaId: number, _opts: RunOptions) {
  assertRunning(episodeId)
  const plan = getLatestPlanDocument(episodeId)
  if (!plan) throw new Error('分镜计划不存在')
  if (!['draft', 'confirmed'].includes(plan.status)) throw new Error('分镜计划状态不能合审计划对')
  if (plan.stale || plan.document.source.invalidatedReason) throw new Error('分镜计划已过期，不能合审计划对')
  let pair = approvedPair(plan.id, plan.version)
  if (!pair) {
    await updateProgress(episodeId, 'plan_pair', 0, 1, '导演合审同版分镜与声音计划')
    await produceCrewPlanPair(episodeId, plan.id, plan.version)
    pair = approvedPair(plan.id, plan.version)
  }
  if (!pair) throw new Error('分镜与声音计划尚未作为同一版本通过导演合审')
  await updateProgress(episodeId, 'plan_pair', 1, 1, `计划对 ${plan.id} v${plan.version} 已合审`)
}

/** 6. 只从已合审计划对原子落镜；重复映射或任一写入失败均整体阻断。 */
async function stepStoryboards(episodeId: number, dramaId: number, _opts: RunOptions) {
  assertRunning(episodeId)
  const plan = getLatestPlanDocument(episodeId)
  if (!plan || plan.status !== 'confirmed') throw new Error('没有已确认的分镜计划')
  if (!approvedPair(plan.id, plan.version)) throw new Error('分镜与声音计划尚未同版合审')
  const before = storyboardPlanMappingState(episodeId, plan)
  if (before.complete) {
    logTaskProgress('Automation', 'skip-storyboards', {
      episodeId,
      count: before.mappedShots.length,
      planId: plan.id,
      mapping: 'one-to-one',
    })
    return
  }
  const { job } = await createStoryboardPipelineJob({
    episodeId,
    dramaId,
    planId: plan.id,
    planVersion: plan.version,
    message: 'V3 获批计划对落镜',
  })
  const after = storyboardPlanMappingState(episodeId, plan)
  if (!after.mappedShots.length) {
    throw new Error('分镜管线完成但没有生成有效分镜映射，请按当前获批计划重新落镜')
  }
  if (!after.complete) {
    throw new Error(
      `落镜映射不完整：计划 ${after.planShotCount} 镜，有效唯一映射 ${after.validMappings.length} 镜，`
      + '重复、缺镜或跨计划版本映射必须先由分镜导演原地重建',
    )
  }
  await updateProgress(
    episodeId,
    'storyboards',
    1,
    1,
    `获批计划 #${plan.id} 原子落镜 ${after.mappedShots.length} 个分镜（任务 #${job.id}）`,
  )
}

/** 7. 视频提示词：摄影候选、分镜导演审核、一次返修和接管均写入修订表。 */
async function stepVideoPrompts(episodeId: number, dramaId: number, opts: RunOptions) {
  assertRunning(episodeId)
  const started = await startVideoPromptBatch(episodeId, dramaId, opts)
  if (started.total === 0) {
    logTaskProgress('Automation', 'skip-video-prompts', { episodeId })
    return
  }
  const total = started.total > 0 ? started.total : 1
  await updateProgress(episodeId, 'video_prompts', 0, total, '生成视频提示词')
  const deadline = Date.now() + 60 * 60 * 1000
  while (Date.now() < deadline) {
    assertRunning(episodeId)
    const status = getVideoPromptBatchStatus(episodeId)
    if (status) {
      await updateProgress(episodeId, 'video_prompts', status.completed + status.failed, status.total || total, '生成视频提示词')
      if (status.status === 'done') {
        if (status.failed > 0) throw new Error(`${status.failed} 个分镜的视频提示词生成失败`)
        return
      }
      if (status.status === 'error') throw new Error(status.error || '视频提示词生成失败')
    }
    await sleep(POLL_INTERVAL_MS)
  }
  throw new Error('视频提示词生成超时')
}

/** 旧通用逐镜审核写入已退役；场记只输出提示，不能改写摄影定稿。 */
export async function stepStoryboardAudit(episodeId: number, _dramaId: number, _opts: RunOptions) {
  throw new Error(`旧通用逐镜审核阶段已下线（episode ${episodeId}）；请从已审定视频提示和实际回片生成质检提示`)
}

function parseStoredIdList(value: string | null | undefined): number[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed)
      ? parsed.filter((id): id is number => typeof id === 'number' && Number.isFinite(id))
      : []
  } catch {
    return []
  }
}

/** 分镜 → 视频请求参数：绑定素材作参考图，@名字 替换为 @图片N名字（导出便于单测与 MCP 复用） */
export async function buildVideoRequest(
  episodeId: number,
  sb: typeof schema.storyboards.$inferSelect,
  approvedPrompt: string,
) {
  const ep = await loadEpisode(episodeId)
  if (!ep) throw new Error('剧集不存在')
  if (!String(approvedPrompt || '').trim()) throw new Error(`分镜 #${sb.storyboardNumber} 缺少已审定视频提示`)
  const { refLimit } = await videoConfigInfo(ep)
  // 画面比例固定在项目上（创建项目时选择），视频生成统一沿用
  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, ep.dramaId))

  const [scene] = sb.sceneId
    ? await db.select().from(schema.scenes).where(eq(schema.scenes.id, sb.sceneId))
    : [undefined]
  const charLinks = await db.select().from(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, sb.id))
  const propLinks = await db.select().from(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, sb.id))
  const allChars = await db.select().from(schema.characters)
  const allProps = await db.select().from(schema.props)
  const chars = allChars.filter(c => charLinks.some(l => l.characterId === c.id) && !c.deletedAt)
  const props = allProps.filter(p => propLinks.some(l => l.propId === p.id) && !p.deletedAt)
  // 优先用合同落库的画内人物；旧数据回落信息头解析；都没有才送全部绑定角色。
  const contractCastIds = parseStoredIdList(sb.castOnScreen)
  const promptSource = String(approvedPrompt)
  // Only explicit @镜头N末帧 references are resolved. Adjacent shots are not
  // an implicit frame dependency, and no frame is extracted during dispatch.
  const explicitTailFrames = await resolveExplicitTailFrames(episodeId, promptSource)
  const headerCastNames = parsePromptCastNames(promptSource)
  const onScreenChars = contractCastIds.length
    ? chars.filter(c => contractCastIds.includes(c.id))
    : headerCastNames.length
      ? chars.filter(c => headerCastNames.some(name => name === c.name || name.includes(c.name) || c.name.includes(name)))
      : chars

  const explicitFirstFrame = String(sb.firstFrameImage || '').trim()
  // 首帧不单独占用 first_frame 通道：H3 收到首帧后会忽略其余参考图，角色/场景/道具图全部失效。
  // 统一把首帧当第 1 张参考图送进去，由提示词锁定 0 秒构图（见 video-reference-guide）。
  const ordered: { name: string; url: string; role: ReferenceRole }[] = []
  const seen = new Set<string>()
  const push = (name: string | null | undefined, url: string | null | undefined, role: ReferenceRole = 'reference') => {
    if (!url || seen.has(url) || ordered.length >= refLimit) return
    seen.add(url)
    ordered.push({ name: name || '', url, role })
  }
  push(FIRST_FRAME_REFERENCE_NAME, explicitFirstFrame, 'first_frame')
  push(scene?.location, scene?.imageUrl, 'scene')
  for (const c of onScreenChars) push(c.name, c.imageUrl, 'character')
  for (const p of props) push(p.name, p.imageUrl, 'prop')
  for (const tail of explicitTailFrames) push(tail.token, tail.url, 'tail_frame')

  const nameToIndex: Record<string, number> = {}
  ordered.forEach((item, i) => {
    if (item.name && !(item.name in nameToIndex)) nameToIndex[item.name] = i + 1
  })
  for (const tail of explicitTailFrames) {
    const index = ordered.findIndex(item => item.url === tail.url)
    if (index < 0) {
      throw new Error(`分镜 #${sb.storyboardNumber} 显式引用了 @${tail.token}，但参考图位不足，无法绑定该末帧`)
    }
    if (!(tail.token in nameToIndex)) nameToIndex[tail.token] = index + 1
  }
  const names = Object.keys(nameToIndex).sort((a, b) => b.length - a.length)
  // 已定稿的旧提示词可能没写 @；这里按真正进了参考图的素材名补一次，保证模型知道第 N 张图是谁。
  const annotated = annotateAssetMentions(promptSource, names) || promptSource
  // 摄影岗自己写的 @名字 若没有进参考图，就是空引用：发送稿里必须剥掉 @，只留名字。
  // 只改请求稿，不动用户已审定的定稿（定稿哈希不变，历史稿也不会被改写）。
  const { prompt: rawPrompt, stripped } = stripUnresolvedMentions(annotated, names)
  if (stripped.length) {
    logTaskWarn('VideoRequest', 'unresolved-mention-stripped', {
      episodeId,
      storyboardId: sb.id,
      storyboardNumber: sb.storyboardNumber,
      names: stripped,
    })
  }
  const mappedPrompt = names.length
    ? rawPrompt.replace(/@([^\s@#]+)/g, (match, raw: string) => {
      for (const name of names) {
        if (raw.startsWith(name)) return `@图片${nameToIndex[name]}${name}${raw.slice(name.length)}`
      }
      return match
    })
    : rawPrompt
  const compiled = compileStoryboardVisualFacts(mappedPrompt, await buildStoryboardVisualFactContract(sb.id))
  if (compiled.errors.length) throw new Error(`分镜 #${sb.storyboardNumber} 视觉事实冲突：${compiled.errors.join('；')}`)

  return {
    prompt: compiled.prompt,
    referenceImageUrls: ordered.map(item => item.url),
    // 首帧已并入参考图首位，不能再走 first_frame 通道。
    firstFrameUrl: '',
    duration: Number(sb.duration || 10),
    aspectRatio: drama?.aspectRatio || '16:9',
    // 后期配音的集：让模型只出环境声；静音集明确不要音轨
    audioMode: normalizeVideoAudioMode(ep.videoAudioMode),
    generateAudio: ep.videoAudioMode !== 'ambient' && ep.videoAudioMode !== 'silent',
  }
}

/** 6. 视频生成：逐分镜串行，已有成片跳过；失败任务先尝试恢复，避免重复计费 */
async function stepVideos(episodeId: number, dramaId: number) {
  const sbs = await episodeStoryboards(episodeId)
  const pending = sbs.filter(sb => !String(sb.videoUrl || '').trim())
  if (!pending.length) {
    logTaskProgress('Automation', 'skip-videos', { episodeId, reason: 'all shots have video' })
    return
  }

  for (let i = 0; i < pending.length; i++) {
    assertRunning(episodeId)
    const sb = pending[i]
    await updateProgress(episodeId, 'videos', i, pending.length, `视频 ${i + 1}/${pending.length}：分镜 #${sb.storyboardNumber}`)
    const approved = latestApprovedVideoPrompt(sb.id)
    const request = await buildVideoRequest(episodeId, sb, approved.prompt)

    // 只复用与当前审定稿同修订、同哈希的任务；旧任务只能查询或由用户明确处理。
    const [latest] = await db.select().from(schema.sysTask)
      .where(and(eq(schema.sysTask.type, 'video'), eq(schema.sysTask.storyboardId, sb.id)))
      .orderBy(desc(schema.sysTask.id))
      .limit(1)
    let taskId: number | null = null
    if (latest) {
      let latestParams: Record<string, any> = {}
      try { latestParams = JSON.parse(latest.params || '{}') } catch { latestParams = {} }
      const samePrompt = Number(latestParams.promptRevision) === approved.revision
        && String(latestParams.promptHash || '') === approved.promptHash
      if (!samePrompt) {
        throw new Error(
          `分镜 #${sb.storyboardNumber} 的最近视频任务不是当前审定提示，旧任务保持历史`
          + '且系统不会自动再次付费提交；请先核对或恢复原任务',
        )
      }
      if (latest.status === 'processing') {
        taskId = latest.id
      } else if (latest.status === 'failed') {
        await callApi('POST', `/api/v1/tasks/${latest.id}/recover`)
        taskId = latest.id
      } else {
        throw new Error(`分镜 #${sb.storyboardNumber} 的最新视频任务状态为 ${latest.status}，不能重复提交`)
      }
    }
    if (taskId == null) {
      const created = await callApi('POST', '/api/v1/tasks', {
        type: 'video',
        storyboard_id: sb.id,
        drama_id: dramaId,
        prompt_revision: approved.revision,
        prompt_hash: approved.promptHash,
        duration: request.duration,
        aspect_ratio: request.aspectRatio,
        generate_audio: request.generateAudio,
        audio_mode: request.audioMode,
        reference_image_urls: request.referenceImageUrls,
        first_frame_url: request.firstFrameUrl || undefined,
      })
      const createdId = Number(created?.id)
      if (!Number.isInteger(createdId) || createdId <= 0) throw new Error(`分镜 #${sb.storyboardNumber} 没有返回视频任务`)
      taskId = createdId
    }

    await waitTask(taskId, VIDEO_TASK_TIMEOUT_MS, episodeId)
    await updateProgress(episodeId, 'videos', i + 1, pending.length, `视频 ${i + 1}/${pending.length}：分镜 #${sb.storyboardNumber}`)
  }
}

/**
 * 8a. Generate missing line-audio candidates. Candidate generation never
 * adopts audio and therefore cannot complete the `dub` stage by itself.
 */
async function stepGenerateSoundCandidates(episodeId: number, dramaId: number) {
  assertRunning(episodeId)
  const ep = await loadEpisode(episodeId)
  if (!ep) throw new Error('剧集不存在')
  // 文本模式：配音交付物是「配音对白表」，不生成录音候选、不调用 TTS。
  if (episodeDubMode(ep) === 'text') {
    const sheet = buildDialogueSheet(episodeId)
    if (sheet.rows.length && !dialogueSheetReady(sheet)) {
      throw new AwaitingConfirmationError(
        `配音对白还有 ${sheet.summary.needsReviewCount} 句缺少说话人或音色，请先在配音页补齐`,
      )
    }
    const seconds = Math.round(sheet.summary.estimatedMs / 1000)
    db.update(schema.episodes)
      .set({ dubStatus: 'done', dubProgress: 100, dubNote: `配音对白 ${sheet.rows.length} 句（文本交付，未合成语音）` })
      .where(eq(schema.episodes.id, episodeId))
      .run()
    await updateProgress(episodeId, 'dub', 1, 1, `配音对白已生成：${sheet.rows.length} 句，预估 ${seconds} 秒`)
    return { mode: 'text', lines: sheet.rows.length, estimatedMs: sheet.summary.estimatedMs }
  }
  const lines = db.select().from(schema.storyboardLines)
    .where(and(
      eq(schema.storyboardLines.episodeId, episodeId),
      isNull(schema.storyboardLines.deletedAt),
    ))
    .all()
  const status = takeStatus(episodeId)
  const currentCandidates = new Set(status.candidateLineIds)
  const pending = lines.filter(line => (
    String(line.speakText || line.text || '').trim()
    && !currentCandidates.has(line.id)
  ))
  if (!pending.length) {
    await updateProgress(episodeId, 'dub', 1, 1, '全部台词已有当前录音候选')
    return { generated: 0, covered: status.candidateReady, total: lines.length }
  }
  if (!ep.autoDub) {
    throw new AwaitingConfirmationError(
      `还有 ${pending.length} 句缺少当前录音候选，自动配音已关闭；请在配音页生成候选后继续采用`,
    )
  }
  const audio = await getAudioConfig()
  if (!audio) {
    throw new AwaitingConfirmationError(
      `还有 ${pending.length} 句缺少当前录音候选，但未配置可用的语音服务`,
    )
  }

  const errors: string[] = []
  let generated = 0
  for (let index = 0; index < pending.length; index += 1) {
    assertRunning(episodeId)
    const line = pending[index]
    await updateProgress(
      episodeId,
      'dub',
      index,
      pending.length,
      `生成录音候选 ${index + 1}/${pending.length}：台词 #${line.id}`,
    )
    try {
      await generateTake({
        lineId: line.id,
        contextMode: 'light',
        reuse: true,
        activate: false,
      }, { config: audio })
      generated += 1
    } catch (error) {
      errors.push(`台词 #${line.id}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const latest = takeStatus(episodeId)
  if (errors.length || latest.candidateReady < lines.filter(line => (
    String(line.speakText || line.text || '').trim()
  )).length) {
    throw new Error(
      `录音候选仍有缺口（${latest.candidateReady}/${lines.length}）：${errors.slice(0, 5).join('；')}`,
    )
  }
  await updateProgress(episodeId, 'dub', 1, 1, `录音候选已齐：${latest.candidateReady}/${lines.length}`)
  logTaskProgress('Automation', 'sound-candidates', {
    episodeId,
    dramaId,
    generated,
    covered: latest.candidateReady,
    total: lines.length,
  })
  return { generated, covered: latest.candidateReady, total: lines.length }
}

/** 8b. Adopt existing current candidates. This must never call a paid TTS provider. */
async function stepAdoptDubCandidates(episodeId: number) {
  assertRunning(episodeId)
  const ep = await loadEpisode(episodeId)
  if (!ep) throw new Error('剧集不存在')
  // 文本模式：确认「配音对白表」即视为配音交付完成，不采用任何录音。
  if (episodeDubMode(ep) === 'text') {
    const sheet = buildDialogueSheet(episodeId)
    if (sheet.rows.length && !dialogueSheetReady(sheet)) {
      throw new AwaitingConfirmationError(
        `配音对白还有 ${sheet.summary.needsReviewCount} 句缺少说话人或音色，请先在配音页补齐`,
      )
    }
    db.update(schema.episodes)
      .set({ dubStatus: 'done', dubProgress: 100, dubNote: `配音对白已确认 ${sheet.rows.length} 句（文本交付）` })
      .where(eq(schema.episodes.id, episodeId))
      .run()
    await updateProgress(episodeId, 'dub', 1, 1, `配音对白已确认：${sheet.rows.length} 句（文本交付，未合成语音）`)
    return { mode: 'text', adopted: 0, lines: sheet.rows.length }
  }
  await updateProgress(episodeId, 'dub', 0, 1, '采用当前录音候选')
  const result = adoptReadyTakesForEpisode(episodeId)
  if (result.failed) {
    throw new AwaitingConfirmationError(
      result.errors.map(item => `台词 #${item.lineId}: ${item.message}`).join('；')
      || `还有 ${result.failed} 句没有可采用的当前录音候选`,
    )
  }
  await updateProgress(
    episodeId,
    'dub',
    1,
    1,
    `采用录音完成：新采用 ${result.adopted}，已采用 ${result.skipped}`,
  )
  return result
}

type ApprovalIssue = {
  severity: string
  ruleId: string
  message: string
}

function nonBlockingWarningNote(scope: string, version: number, issues: ApprovalIssue[]) {
  const warnings = issues.filter(issue => issue.severity === 'warning')
  if (!warnings.length) return ''
  const details = warnings
    .slice(0, 12)
    .map(issue => `${issue.ruleId}: ${issue.message}`)
    .join('；')
  const more = warnings.length > 12 ? `；另有 ${warnings.length - 12} 条` : ''
  return `${scope} v${version} 通过结构门禁；以下警告仅作为责任岗位后续跟踪项，不冒充已修改内容：${details}${more}`
}

/**
 * Executes one state-machine recovery action through the same business
 * services used by the production UI. Recovery never accepts a caller-provided
 * input hash, role, prompt, or version.
 */
export async function runWorkflowRecoveryAction(episodeId: number, actionId: string) {
  const episode = await loadEpisode(episodeId)
  if (!episode) throw new Error('剧集不存在')
  const dramaId = episode.dramaId

  if (actionId === 'd0.generate' || actionId === 'd0.repair') {
    const { ensureDirectorPlanForEpisode } = await import('./director-plan-automation.js')
    return ensureDirectorPlanForEpisode(episodeId, 'preproduction')
  }
  if (actionId === 'd0.approve') {
    const plan = getLatestDirectorPlan(episodeId, 'preproduction')
    if (!plan) throw new Error('当前没有可批准的导演剧本方案')
    const { reviewAndAdoptDirectorPlan } = await import('./director-plan-automation.js')
    return reviewAndAdoptDirectorPlan(plan.id)
  }
  if (actionId === 'd1.generate' || actionId === 'd1.repair') {
    const { ensureDirectorPlanForEpisode } = await import('./director-plan-automation.js')
    return ensureDirectorPlanForEpisode(episodeId, 'production')
  }
  if (actionId === 'd1.approve') {
    const plan = getLatestDirectorPlan(episodeId, 'production')
    if (!plan) throw new Error('当前没有可批准的导演拍摄方案')
    const { reviewAndAdoptDirectorPlan } = await import('./director-plan-automation.js')
    return reviewAndAdoptDirectorPlan(plan.id)
  }
  if (actionId === 'script.rewrite') {
    return stepRewrite(episodeId, dramaId, {})
  }
  if (actionId === 'script.review') {
    const { reviewAndRepairScript } = await import('./crew-script-automation.js')
    return reviewAndRepairScript(episodeId)
  }
  if (actionId === 'script.approve') {
    const adaptation = getLatestScriptAdaptation(episodeId)
    if (!adaptation) throw new Error('当前没有可发布的剧本')
    const approved = approveScriptAdaptation(adaptation.id, {
      approvedBy: 'crew_automation',
      note: nonBlockingWarningNote('剧本', adaptation.version, adaptation.issues),
    })
    // 文档阶段归位：专业需求标记 + 武指/特效段落候选 + 导演审核属于剧本预演阶段（H→K），
    // 在剧本发布后立即准备，分镜阶段只按获批段落候选逐镜派工（Q→U）。
    // 候选生成幂等（同名主体复用已批准稿），失败按通用放行规则由状态机记录，不阻断剧本发布。
    try {
      const { prepareScriptStageSpecialists } = await import('./crew-specialist-automation.js')
      const prepared = await prepareScriptStageSpecialists(episodeId)
      logTaskProgress('Automation', 'script-specialist-candidates-ready', {
        episodeId, ...prepared,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // 段级候选准备失败不回滚剧本发布；记录为可追溯警告，后续阶段按放行规则继续。
      recordAutomationWarning(episodeId, 'script.specialists', `段落候选准备未完成：${message}`)
    }
    return approved
  }
  if (actionId === 'assets.extract') {
    return stepExtract(episodeId, dramaId, {})
  }
  if (actionId === 'assets.voice') {
    return stepVoices(episodeId, dramaId, {})
  }
  if (actionId === 'assets.generate_images') {
    return stepAssetImages(episodeId, {})
  }
  if (actionId === 'storyboard.plan') {
    return produceCrewStoryboardPlan(episodeId)
  }

  const plan = getLatestPlanDocument(episodeId)
  if (['storyboard.specialists', 'storyboard.sound_plan', 'storyboard.approve_pair'].includes(actionId)) {
    if (!plan) throw new Error('当前没有可分派的分镜计划')
  }
  if (actionId === 'storyboard.specialists' && plan) {
    const { produceCrewPlanSpecialists } = await import('./crew-specialist-automation.js')
    return produceCrewPlanSpecialists(episodeId, plan.id, plan.version)
  }
  if (actionId === 'storyboard.sound_plan' && plan) {
    return produceCrewSoundPlan(episodeId, plan.id, plan.version)
  }
  if (actionId === 'storyboard.approve_pair' && plan) {
    return produceCrewPlanPair(episodeId, plan.id, plan.version)
  }
  if (actionId === 'storyboard.split' && plan) {
    return createStoryboardPipelineJob({
      episodeId,
      dramaId,
      planId: plan.id,
      planVersion: plan.version,
      message: '页面状态机原地恢复落镜',
    })
  }
  if (actionId === 'storyboard.first_frames') {
    const { ensureCrewOpeningFrame } = await import('./crew-automation.js')
    const shots = (await episodeStoryboards(episodeId))
      .filter(shot => Number(shot.planId) === Number(plan?.id) && Number(shot.planVersion) === Number(plan?.version))
    if (!shots.length) throw new Error('当前计划没有已落镜镜头')
    const ready: number[] = []
    for (const shot of shots) {
      await ensureCrewOpeningFrame(shot.id)
      ready.push(shot.id)
    }
    return { storyboards: ready.length }
  }
  if (actionId === 'storyboard.video_prompts') {
    return stepVideoPrompts(episodeId, dramaId, {})
  }
  if (actionId === 'storyboard.videos') {
    return stepVideos(episodeId, dramaId)
  }
  if (actionId === 'storyboard.lines_prepare') {
    return extractEpisodeLines(episodeId, {})
  }
  if (actionId === 'storyboard.voice_assign') {
    return stepVoices(episodeId, dramaId, {})
  }
  if (actionId === 'storyboard.sound_generate') {
    return stepGenerateSoundCandidates(episodeId, dramaId)
  }
  if (actionId === 'storyboard.dub') {
    return stepAdoptDubCandidates(episodeId)
  }
  if (actionId === 'storyboard.mix') {
    const { mergeEpisodeVideos, waitForMergeCompletion } = await import('./ffmpeg-merge.js')
    const mergeId = await mergeEpisodeVideos(
      episodeId,
      dramaId,
      undefined,
      `第 ${episode.episodeNumber || '-'} 集自动恢复混音源片`,
    )
    await waitForMergeCompletion(mergeId, { timeoutMs: VIDEO_TASK_TIMEOUT_MS })
    const { persistMixSource } = await import('./mix-source.js')
    const { createMixRevision } = await import('./mix-plan.js')
    await persistMixSource(episodeId, mergeId)
    const revision = await createMixRevision(episodeId, '页面状态机原地恢复：当前采用录音与混音计划')
    return { mergeId, mixRevisionId: revision.id, revisionNo: revision.revisionNo }
  }
  if (actionId === 'storyboard.subtitles') {
    const { renderSubtitles } = await import('./dubbing.js')
    return renderSubtitles(episodeId, dramaId)
  }
  if (actionId === 'storyboard.edit') {
    const { prepareCrewEditing } = await import('./crew-edit-automation.js')
    await prepareCrewEditing(episodeId)
    const { getEpisodeEditState } = await import('./edit-service.js')
    const editState = await getEpisodeEditState(episodeId)
    if (!editState.project) throw new Error('当前混音成片尚不能建立剪辑工程')
    const { requireEditProject } = await import('./edit-project-service.js')
    const { createEditRevision } = await import('./edit-revision-service.js')
    const created = createEditRevision(requireEditProject(episodeId, editState.project.id), {
      plan: editState.plan,
      note: '页面状态机原地恢复：当前剪辑工程初始修订',
      force: true,
    })
    return {
      projectId: editState.project.id,
      revisionId: created.revision.id,
      revisionNo: created.revision.revision_no,
    }
  }
  if (actionId === 'storyboard.export') {
    const projectId = Number(episode.editProjectId)
    if (!Number.isSafeInteger(projectId) || projectId <= 0) throw new Error('当前集没有可导出的剪辑工程')
    const {
      getEditExportStatus,
      startEditExport,
      waitForEditExportCompletion,
    } = await import('./edit-export-service.js')
    const { projectFilmFromExport, setCurrentFilm } = await import('./film-hub.js')
    const active = db.select().from(schema.episodeExports)
      .where(and(
        eq(schema.episodeExports.episodeId, episodeId),
        eq(schema.episodeExports.projectId, projectId),
        eq(schema.episodeExports.kind, 'edit'),
        isNull(schema.episodeExports.deletedAt),
      ))
      .all()
      .sort((left, right) => right.id - left.id)
      .find(row => ['pending', 'running', 'rendering'].includes(String(row.status || '')))
    let exportId = active?.id ?? 0
    if (!exportId) {
      const draft = db.select().from(schema.episodeEditDrafts)
        .where(eq(schema.episodeEditDrafts.projectId, projectId)).get()
      const started = await startEditExport(episodeId, {
        project_id: projectId,
        preset: 'vertical-hd',
        subtitle_mode: 'soft',
        set_current: false,
        base_version: draft?.version ?? 0,
      })
      exportId = started.exportId
    }
    await waitForEditExportCompletion(episodeId, exportId, { timeoutMs: VIDEO_TASK_TIMEOUT_MS })
    const filmId = projectFilmFromExport(exportId, episodeId, { promoteExport: true })
    setCurrentFilm(episodeId, filmId, { promoteExport: true })
    return getEditExportStatus(episodeId, exportId)
  }
  if (actionId === 'storyboard.confirm') {
    throw new Error('最终交付确认只能由可信用户在指定文件版本上完成')
  }
  throw new Error(`当前动作没有自动恢复执行器：${actionId}`)
}

function workflowActionById(state: Awaited<ReturnType<typeof episodeWorkflowState>>, actionId: string) {
  return Object.values(state.nodes)
    .flatMap(node => [
      ...node.actions,
      ...(node.substages || []).flatMap(stage => stage.actions),
    ])
    .find(item => item.id === actionId) || null
}

/**
 * The whole-episode run is only a consumer of the same page state machine.
 * Each pass reads the authoritative state, executes one exposed recovery
 * action, and then re-evaluates. It never carries a second stage order or a
 * second set of retry rules.
 */
async function runAutomationStateMachine(
  episodeId: number,
  markChanged: () => void,
) {
  const finalSubstages = new Set(['mix', 'subtitles', 'edit', 'export', 'confirm'])
  let previousSignature = ''
  let unchangedPasses = 0
  // 自修一次→仍失败即显式放行：按 action+指纹统计本轮失败次数，第 2 次失败放行。
  const selfRepairFailures = new Map<string, number>()
  const responsibilityOf = (stage: string, actionId: string | null): string => {
    if (actionId?.startsWith('storyboard.')) return '分镜导演'
    if (actionId?.startsWith('d0.')) return '导演'
    if (actionId?.startsWith('d1.')) return '导演'
    if (actionId?.startsWith('script.')) return '编剧'
    if (actionId?.startsWith('assets.')) return '制片/场务'
    return stage || '系统'
  }
  while (true) {
    assertRunning(episodeId)
    const state = await episodeWorkflowState(episodeId)
    const executionStage = state.executionStages.find(row => !['current', 'complete'].includes(row.state))
    const finalSubstage = executionStage
      ? null
      : state.nodes.storyboard.substages.find(row => finalSubstages.has(row.id)
        && !['current', 'complete'].includes(row.state))
    if (!executionStage && !finalSubstage) return
    const target = executionStage
      ? {
          id: executionStage.id,
          state: executionStage.state,
          recovery: executionStage.recovery,
          blockedReason: executionStage.blockedReason,
          progressStage: executionStage.id,
        }
      : {
          id: finalSubstage!.id,
          state: finalSubstage!.state,
          recovery: finalSubstage!.recovery,
          blockedReason: finalSubstage!.recovery.reason,
          progressStage: 'dub' as const,
        }

    const recovery = target.recovery
    const actionRow = recovery.action ? workflowActionById(state, recovery.action) : null
    const fingerprint = actionRow?.inputFingerprint || null

    // A+B 融合：AI 自产步骤自修（现有重试/恢复动作）仍失败时，显式放行并记录，流程继续。
    // 只放行系统自产的步骤；真正需要用户输入的（原文、交付确认）仍走等待，绝不代用户确认。
    const release = (reason: string): void => {
      if (recovery.mode === 'needs_user_input') {
        throw new AwaitingConfirmationError(reason || `${target.id} 需要用户提供输入`)
      }
      const already = findWorkflowAutoRelease(episodeId, recovery.action || target.id, fingerprint)
      if (already && selfRepairFailures.get(`${target.id}:${recovery.action}`)) {
        // 已放行仍回到同一步，说明放行未让流程前进；避免忙等，明确停止并暴露问题。
        throw new Error(`${target.id} 已显式放行但流程仍未前进（责任岗：${already.responsibility}）：${already.reason}`)
      }
      recordWorkflowAutoRelease(episodeId, {
        stageKey: recovery.action || target.id,
        actionId: recovery.action,
        fingerprint,
        reason: reason.slice(0, 600),
        responsibility: responsibilityOf(target.id, recovery.action),
      })
      selfRepairFailures.set(`${target.id}:${recovery.action}`, 1)
      recordAutomationWarning(episodeId, target.id, `${recovery.action || '-'} 自修后仍未解决，已显式放行继续：${reason.slice(0, 200)}`)
      markChanged()
    }

    if (!recovery.action) {
      release(`${target.id} 没有可执行的流程动作：${recovery.reason || target.blockedReason || target.state}`)
      await sleep(300)
      continue
    }
    if (!recovery.automatic) {
      release(recovery.reason || `${target.id} 自动恢复已停止：${recovery.mode}`)
      await sleep(300)
      continue
    }

    const signature = `${target.id}:${target.state}:${recovery.action}`
    unchangedPasses = signature === previousSignature ? unchangedPasses + 1 : 0
    previousSignature = signature
    if (unchangedPasses > 4) {
      release(`${target.id} 连续执行 ${recovery.action} 但流程状态没有前进`)
      unchangedPasses = 0
      await sleep(300)
      continue
    }

    const run = workflowRecoveryRun(
      episodeId,
      recovery.action,
      fingerprint,
    )
    await updateProgress(episodeId, target.progressStage, 0, 1, `${target.id} 自动恢复：${recovery.action}`)
    try {
      await runWorkflowRecoveryAction(episodeId, recovery.action)
      finishWorkflowRecoveryRun(episodeId, run.id, 'succeeded')
      markChanged()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      finishWorkflowRecoveryRun(episodeId, run.id, 'failed', message.slice(0, 1000))
      markChanged()
      if (error instanceof StoppedError || error instanceof AwaitingConfirmationError) throw error
      recordAutomationWarning(episodeId, target.id, `${recovery.action}: ${message}`)
      // 自修一次后再次失败：显式放行，让流程继续（下一轮状态投影会把本步标为已放行）。
      const failKey = `${target.id}:${recovery.action}`
      const failures = (selfRepairFailures.get(failKey) || 0) + 1
      selfRepairFailures.set(failKey, failures)
      if (failures >= 2) {
        release(`${recovery.action} 连续失败：${message}`)
      }
      await sleep(500)
    }
  }
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------

/** 启动自动化；同集已在运行时返回 false */
export async function startAutomation(episodeId: number, opts: RunOptions = {}): Promise<boolean> {
  if (runs.has(episodeId)) return false
  // 先占位再 await：双击启动时两个请求都会通过上面的检查，
  // 只有同步占位能让第二个请求在第一个 await 之前就被挡住。
  runs.set(episodeId, { stop: false, startedAt: new Date().toISOString() })

  let ep: typeof schema.episodes.$inferSelect
  try {
    if (workflowRecoveryRunHistory(episodeId).some(run => run.status === 'running')) {
      throw new Error('当前已有页面自动恢复任务在执行，请等待完成后再启动整集自动化')
    }
    const found = await loadEpisode(episodeId)
    if (!found) throw new Error('剧集不存在')
    if (!String(found.content || '').trim() && !String(found.scriptContent || '').trim()) {
      throw new Error('该集没有原始内容，请先填写原始内容再启动自动化')
    }
    ep = found

    // 队列开启时只入队，由 worker 按并发上限领取；关闭时保持原内存路径
    if (!opts.fromQueue && isQueueEnabled()) {
      const job = enqueueJob({
        kind: 'automation',
        resource: 'episode',
        episodeId,
        dramaId: ep.dramaId,
        payload: { model: opts.model, configId: opts.configId },
      })
      runs.delete(episodeId)
      await db.update(schema.episodes)
        .set({
          automationStatus: 'running',
          automationStage: 'rewrite',
          automationProgress: 0,
          automationNote: `排队中（#${job.id}）`,
          automationError: null,
          automationStartedAt: now(),
          automationFinishedAt: null,
          updatedAt: now(),
        })
        .where(eq(schema.episodes.id, episodeId))
      logTaskStart('Automation', 'queued', { episodeId, jobId: job.id, reused: job.reused })
      return true
    }

    await db.update(schema.episodes)
      .set({
        automationStatus: 'running',
        automationStage: 'rewrite',
        automationProgress: 0,
        automationNote: '准备中',
        automationError: null,
        automationStartedAt: now(),
        automationFinishedAt: null,
        updatedAt: now(),
      })
      .where(eq(schema.episodes.id, episodeId))
  } catch (error) {
    runs.delete(episodeId)
    throw error
  }

  logTaskStart('Automation', 'run', { episodeId, dramaId: ep.dramaId })
  // 各步骤直写业务表（非 REST），收尾统一补发一次变更事件供其他设备刷新
  const markChanged = () => {
    emitChange({ method: 'POST', path: `/api/v1/episodes/${episodeId}`, source: 'automation' })
  }
  void (async () => {
    try {
      const warnings: string[] = []
      runs.get(episodeId)!.warnings = warnings
      await runAutomationStateMachine(episodeId, markChanged)
      writeCrewState(`crew.automation.delivery.${episodeId}`, { episodeId, executionFinished: true,
        deliveryCompleted: false, userConfirmed: false, warnings, at: now(),
        note: '自动化只表示生产执行结束；正式交付仍需用户对实际导出文件版本确认' })
      await updateProgress(episodeId, 'done')
      await finishRun(episodeId, 'done')
      logTaskSuccess('Automation', 'run', { episodeId })
    } catch (error: any) {
      const stopped = error instanceof StoppedError || runs.get(episodeId)?.stop
      const message = error?.message || String(error)
      if (error instanceof AwaitingConfirmationError) {
        await finishRun(episodeId, 'waiting', message)
        logTaskProgress('Automation', 'waiting-confirmation', { episodeId, message })
      } else {
        await finishRun(episodeId, stopped ? 'stopped' : 'failed', stopped ? undefined : message)
        if (stopped) logTaskProgress('Automation', 'stopped', { episodeId })
        else logTaskError('Automation', 'run', { episodeId, error: message })
      }
    } finally {
      runs.delete(episodeId)
    }
  })()

  return true
}

/** 停止：标记后由等待循环在下一个检查点退出 */
export async function stopAutomation(episodeId: number): Promise<boolean> {
  const state = runs.get(episodeId)
  if (!state) {
    // 队列里还排着：把排队任务取消，避免 worker 之后又把它跑起来
    const queued = db.select().from(schema.pipelineJobs)
      .where(and(eq(schema.pipelineJobs.episodeId, episodeId), eq(schema.pipelineJobs.kind, 'automation'), eq(schema.pipelineJobs.status, 'queued')))
      .get()
    if (queued) cancelJob(queued.id)
    // 进程已无运行实例（如刚重启），但仍然显示 running 的集：直接落 stopped。
    // 注意只处理 running，避免「刚跑完、界面还没刷新」时点停止把 done 覆盖成 stopped。
    const ep = await loadEpisode(episodeId)
    if (ep?.automationStatus === 'running') await finishRun(episodeId, 'stopped')
    return false
  }
  state.stop = true
  await db.update(schema.episodes)
    .set({ automationNote: '停止中…', updatedAt: now() })
    .where(eq(schema.episodes.id, episodeId))
  return true
}

/** 供接口返回的单集自动化状态 */
export async function getAutomationState(episodeId: number) {
  const ep = await loadEpisode(episodeId)
  if (!ep) return null
  return {
    episode_id: episodeId,
    status: ep.automationStatus || 'idle',
    stage: ep.automationStage || null,
    progress: ep.automationProgress || 0,
    note: ep.automationNote || null,
    error: ep.automationError || null,
    started_at: ep.automationStartedAt || null,
    finished_at: ep.automationFinishedAt || null,
    running: runs.has(episodeId),
    delivery: (await import('./crew-stage-state.js')).readCrewState(`crew.automation.delivery.${episodeId}`),
  }
}

/** 仅用于测试：等待某集自动化结束（最多 timeoutMs） */
export async function waitForAutomationIdle(episodeId: number, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (runs.has(episodeId) && Date.now() < deadline) await sleep(100)
}
