/**
 * 四段式分镜管线
 *
 * 1 预拆：按场次分块产出分镜骨架（逐字原文摘录，不写最终台词/提示词）
 * 2 逐镜修补：严格按镜头顺序，目标骨架 + 前 1-2 镜成稿 + 后 1-2 镜草稿 + 完整场景原文
 * 3 逐镜校验：修补一镜立即校验一镜，通过才进入下一镜；失败同镜最多重试 2 次后停下等人工
 * 4 声音设计：全部普通分镜校验通过后，按场景/剧情声音单元生成跨镜 BGM/环境声/音效/静默
 */
import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import type { RequestContext } from '@mastra/core/request-context'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { buildAgentRequestContext, getContentLanguageFromRC, type AgentRequestContextValues } from '../agents/context.js'
import { getEpisodeCoverage, getMaxSegmentSeconds, type EpisodeCoverage } from './breakdown-methods.js'
import { splitScriptIntoChunks } from './storyboard-split-jobs.js'
import { buildEpisodeSegmentShotMap } from './storyboard-segment-map.js'
import {
  cleanupStagingStoryboards,
  finalizeScopedSegmentSplit,
  rollbackScopedSegmentSplit,
  type SegmentStageScope,
} from './storyboard-segment-split.js'
import { normalizeSegmentKey } from './script-segments.js'
import { buildSceneBindingBlock, getCanonicalSceneGroups } from './scene-canonical.js'
import { buildSceneContractBlock, getSceneContractMap } from './scene-contract.js'
import { deriveProjectNegativeConstraints, formatProjectNegativeAnalysis } from './project-negative-constraints.js'
import { buildPlannedShotsBlock, planStoryboardShots, type PlannedStoryboardShot } from './storyboard-planner.js'
import { planProductionStoryboardShots } from './storyboard-v2-production.js'
import { getActiveV2CoveragePreset, getStoryboardPlanEngine, isStoryboardV2ProductionEnabled } from './storyboard-v2-config.js'
import { createV3ProductionJob } from './storyboard-v3-production.js'
import { startVideoPromptBatch } from './video-prompts.js'
import { collectVoiceTimingProfiles } from './voice-timing.js'
import { interruptStoryboardAuditForEpisode } from './storyboard-audit-jobs.js'
import { validateRepairedShot } from './storyboard-shot-validation.js'
import { cleanupFrameAssetsForEpisode } from './storyboard-frame-assets.js'
import {
  buildRunSnapshot,
  finishStepRun,
  listPipelinePlugins,
  listStepRuns,
  resolveChainForRun,
  resolvePipelineParameters,
  setCurrentStep,
  startStepRun,
  validatePipelineOverrides,
  type NarrationForm,
  type PipelineRunParameters,
  type PipelineStepDefinition,
} from './pipeline-chain.js'
import { extractPlanSpeechSegments } from './storyboard-plan-contract.js'
import {
  buildShotIntentPlan,
  formatIntentPlanBlock,
  intentLabel,
  intentPlanFromRow,
  parseActionPlan,
  parseNarrationPlan,
  validateSilentRuns,
  type ShotIntentPlan,
  type SilentRunEntry,
} from './shot-intent-plan.js'
import { parseSoundSection, setSoundSection } from './storyboard-sound.js'
import { logTaskError, logTaskProgress, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
import { emitChange } from './sync-events.js'

export type StoryboardPipelineStatus = 'pending' | 'running' | 'interrupted' | 'done' | 'failed'
export type StoryboardPipelineStage = 'skeleton' | 'intent' | 'repair' | 'sound'

export interface PipelineChunkRecord {
  index: number
  label: string
  script: string
  status: 'pending' | 'running' | 'done' | 'failed'
  shots: number
  error?: string
  startedAt?: string
  finishedAt?: string
}

export interface PipelineSegmentScope extends SegmentStageScope {
  previousStoryboard?: {
    id: number
    storyboardNumber: number
    sceneId: number | null
    location: string | null
    time: string | null
    screenLeft: string | null
    screenRight: string | null
    axisSide: string | null
    landmarkSide: string | null
    videoPrompt: string | null
    transition: string | null
    characterIds: number[]
  } | null
}

export interface PipelineState {
  chunks: PipelineChunkRecord[]
  skeletonsInitialized?: boolean
  storyboardsCleared?: boolean
  soundPlanId?: number
  /** 任务创建时锁定规划器；续跑时不受全局开关变化影响。 */
  plannerMode?: 'v1' | 'v2'
  /** 单段拆分：只处理目标场次，分镜先以 staging 状态保存在高编号区，成功后合并。 */
  scope?: PipelineSegmentScope
  /** staging 已被回滚的异常任务不允许继续 */
  scopeRolledBack?: boolean
  /** 单段已合并；后续声音阶段失败不得回滚已提交的分镜 */
  segmentCommitted?: boolean
}

export type PipelineJobRow = typeof schema.storyboardPipelineJobs.$inferSelect
export type SkeletonRow = typeof schema.storyboardSkeletons.$inferSelect

export interface PipelineShotView {
  number: number
  title: string
  scene_id: number | null
  storyboard_id: number | null
  duration: number
  status: string
  attempts: number
  issues: string[]
  source_excerpt: string
  speech_segments: Array<{ speaker: string; text: string }>
}

export interface PipelineJobView {
  id: number
  episode_id: number
  drama_id: number
  status: StoryboardPipelineStatus
  stage: StoryboardPipelineStage
  chain_key: string
  chain_version: string
  current_step_key: string | null
  parameters: Record<string, unknown> | null
  snapshot: Record<string, unknown> | null
  total_shots: number
  repaired_shots: number
  validated_shots: number
  failed_shots: number
  current_shot_number: number | null
  sound_units: number
  sound_status: string
  skipped_shots: number
  skipped_shot_numbers: number[]
  error: string | null
  pause_requested: boolean
  chunks: Array<{ index: number; label: string; status: string; shots: number; error: string | null }>
  shots: PipelineShotView[]
  /** 单段拆分的目标场次；null 表示整集拆分 */
  segment_key: string | null
  scope_rolled_back: boolean
  /** 兼容视频制作页的分块进度展示 */
  completed_chunks: number
  total_chunks: number
  shot_count: number
  coverage: EpisodeCoverage | null
  created_at: string
  updated_at: string
  finished_at: string | null
}

export interface CreatePipelineInput {
  episodeId: number
  dramaId: number
  message: string
  model?: string
  configId?: number
  budgetChars?: number
  chainKey?: string
  parameters?: Record<string, unknown>
  /** 只拆分指定 S 段；其他段分镜保持不动 */
  segmentKey?: string
}

export interface SkeletonRunnerInput {
  jobId: number
  episodeId: number
  dramaId: number
  chunk: PipelineChunkRecord
  totalChunks: number
  shotStart: number
  baseMessage: string
  maxSegmentSeconds: number
  previousDrafts: Array<Record<string, any>>
  plannedShots: PlannedStoryboardShot[]
  narrationForm?: NarrationForm
  requestContext: RequestContext<AgentRequestContextValues>
}

export interface RepairRunnerInput {
  jobId: number
  episodeId: number
  dramaId: number
  skeleton: SkeletonRow
  previousShots: Array<Record<string, any>>
  nextDrafts: Array<Record<string, any>>
  sceneText: string
  novelSceneText: string
  issues: string[]
  attempt: number
  requestContext: RequestContext<AgentRequestContextValues>
  previousFrameAnchor?: { shotNumber: number; url: string } | null
}

export interface SoundRunnerInput {
  jobId: number
  episodeId: number
  dramaId: number
  shots: Array<Record<string, any>>
  requestContext: RequestContext<AgentRequestContextValues>
}

export type SkeletonRunner = (input: SkeletonRunnerInput) => Promise<void>
export type RepairRunner = (input: RepairRunnerInput) => Promise<void>
export type SoundRunner = (input: SoundRunnerInput) => Promise<void>

export interface PipelineRunners {
  skeleton?: SkeletonRunner
  repair?: RepairRunner
  sound?: SoundRunner
}

const runningJobs = new Set<number>()
const optimizingEpisodes = new Set<number>()

function parseJsonObject(value: string | null | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/** 链参数：优先取任务快照里的生效值，缺失时按链/覆盖重新解析。 */
function runParameters(row: PipelineJobRow): PipelineRunParameters {
  const fallback = resolveChainForRun(row.chainKey || 'standard-four-stage', row.dramaId, row.episodeId).parameters
  return { ...fallback, ...parseJsonObject(row.parametersJson) } as PipelineRunParameters
}

function budgetMessage(params: PipelineRunParameters): string {
  return `本次运行已超过 ${params.maxWallClockMinutes} 分钟墙钟预算，已暂停；可提高上限后继续，或重新运行。`
}

function wallClockExceeded(row: PipelineJobRow, params: PipelineRunParameters): boolean {
  const limit = Number(params.maxWallClockMinutes)
  if (!Number.isFinite(limit) || limit <= 0) return false
  const started = Date.parse(row.runStartedAt || row.createdAt || '')
  return Number.isFinite(started) && Date.now() - started > limit * 60_000
}

function stepDefinition(stepKey: string): PipelineStepDefinition | null {
  return listPipelinePlugins().find(step => step.key === stepKey) || null
}

function stepKnowledgeIds(row: PipelineJobRow, stepKey: string): string[] {
  const definition = stepDefinition(stepKey)
  const overrides = resolveChainForRun(row.chainKey || 'standard-four-stage', row.dramaId, row.episodeId).overrides
  const override = overrides.knowledgeRefs?.[stepKey]
  return Array.isArray(override) && override.length ? override : (definition?.knowledgeRefs || [])
}

function stepVersion(stepKey: string): string {
  return stepDefinition(stepKey)?.version || '1'
}

function skeletonSpeechSegments(skeleton: SkeletonRow): Array<{ speaker?: string; text: string; os?: boolean; osCue?: string }> {
  try {
    const parsed = JSON.parse(skeleton.speechSegmentsJson || '[]')
    if (Array.isArray(parsed) && parsed.length) {
      return parsed.filter(item => item && typeof item.text === 'string')
    }
  } catch {
    // 旧骨架没有计划台词字段，从原文摘录补算
  }
  return extractPlanSpeechSegments(skeleton.sourceExcerpt).map(item => ({
    speaker: item.speaker,
    text: item.text,
    ...(item.os ? { os: true, osCue: item.osCue || '' } : {}),
  }))
}

function skeletonHasSpeechRequirement(skeleton: SkeletonRow): boolean {
  try {
    return Boolean(JSON.parse(skeleton.speechRequirementJson || 'null'))
  } catch {
    return false
  }
}

function runStepInput(row: PipelineJobRow, stepKey: string, scope: 'episode' | 'chunk' | 'shot', itemKey: string, input?: unknown) {
  return {
    jobId: row.id,
    stepKey,
    stepVersion: stepVersion(stepKey),
    scope,
    itemKey,
    input,
    model: row.model || null,
  } as const
}

async function ensureRunSnapshot(row: PipelineJobRow): Promise<void> {
  if (row.snapshotJson) return
  try {
    const { chain, overrides } = resolveChainForRun(row.chainKey || 'standard-four-stage', row.dramaId, row.episodeId)
    const parameters = runParameters(row)
    const snapshot = await buildRunSnapshot({
      chain,
      parameters,
      overrides,
      model: row.model,
      configId: row.configId,
    })
    db.update(schema.storyboardPipelineJobs).set({
      snapshotJson: JSON.stringify(snapshot),
      updatedAt: now(),
    }).where(eq(schema.storyboardPipelineJobs.id, row.id)).run()
  } catch (error) {
    logTaskWarn('StoryboardPipeline', 'snapshot-failed', {
      jobId: row.id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

function failRunningStepRuns(jobId: number, message: string): void {
  db.update(schema.pipelineStepRuns).set({
    status: 'failed',
    issuesJson: JSON.stringify([message]),
    finishedAt: now(),
    updatedAt: now(),
  }).where(and(
    eq(schema.pipelineStepRuns.jobId, jobId),
    eq(schema.pipelineStepRuns.status, 'running'),
  )).run()
}

function nonWsLength(value: string) {
  return value.replace(/\s+/g, '').length
}

function parseState(row: PipelineJobRow): PipelineState {
  try {
    const parsed = JSON.parse(row.stateJson || '{}')
    return {
      chunks: Array.isArray(parsed.chunks) ? parsed.chunks : [],
      skeletonsInitialized: parsed.skeletonsInitialized === true,
      storyboardsCleared: parsed.storyboardsCleared === true,
      soundPlanId: typeof parsed.soundPlanId === 'number' ? parsed.soundPlanId : undefined,
      plannerMode: parsed.plannerMode === 'v2' ? 'v2' : parsed.plannerMode === 'v1' ? 'v1' : undefined,
      scope: parsed.scope && typeof parsed.scope === 'object' && typeof parsed.scope.segmentKey === 'string'
        ? parsed.scope as PipelineSegmentScope
        : undefined,
      scopeRolledBack: parsed.scopeRolledBack === true,
    }
  } catch {
    return { chunks: [] }
  }
}

function persistState(jobId: number, state: PipelineState, patch: {
  status?: StoryboardPipelineStatus
  stage?: StoryboardPipelineStage
  totalShots?: number
  repairedShots?: number
  validatedShots?: number
  failedShots?: number
  currentShotNumber?: number | null
  soundUnits?: number
  soundStatus?: string
  errorMsg?: string | null
  finishedAt?: string | null
} = {}) {
  db.update(schema.storyboardPipelineJobs).set({
    stateJson: JSON.stringify(state),
    ...(patch.status ? { status: patch.status } : {}),
    ...(patch.stage ? { stage: patch.stage } : {}),
    ...(patch.totalShots !== undefined ? { totalShots: patch.totalShots } : {}),
    ...(patch.repairedShots !== undefined ? { repairedShots: patch.repairedShots } : {}),
    ...(patch.validatedShots !== undefined ? { validatedShots: patch.validatedShots } : {}),
    ...(patch.failedShots !== undefined ? { failedShots: patch.failedShots } : {}),
    ...(patch.currentShotNumber !== undefined ? { currentShotNumber: patch.currentShotNumber } : {}),
    ...(patch.soundUnits !== undefined ? { soundUnits: patch.soundUnits } : {}),
    ...(patch.soundStatus ? { soundStatus: patch.soundStatus } : {}),
    ...(patch.errorMsg !== undefined ? { errorMsg: patch.errorMsg } : {}),
    ...(patch.finishedAt !== undefined ? { finishedAt: patch.finishedAt } : {}),
    updatedAt: now(),
  }).where(eq(schema.storyboardPipelineJobs.id, jobId)).run()
}

function getJobRow(jobId: number) {
  return db.select().from(schema.storyboardPipelineJobs)
    .where(eq(schema.storyboardPipelineJobs.id, jobId))
    .get()
}

function parseJsonArray(value: string | null | undefined): number[] {
  try {
    const parsed = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'number') : []
  } catch {
    return []
  }
}

function skeletonShots(jobId: number): SkeletonRow[] {
  return db.select().from(schema.storyboardSkeletons)
    .where(eq(schema.storyboardSkeletons.jobId, jobId))
    .all()
    .sort((a, b) => a.storyboardNumber - b.storyboardNumber)
}

function liveStoryboards(episodeId: number) {
  return db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .all()
    .filter(row => !row.deletedAt)
    .sort((a, b) => a.storyboardNumber - b.storyboardNumber)
}

function storyboardCharacterIds(storyboardId: number): number[] {
  return db.select().from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboardId))
    .all()
    .map(link => link.characterId)
}

function toView(row: PipelineJobRow): PipelineJobView {
  const state = parseState(row)
  const skeletons = skeletonShots(row.id)
  return {
    id: row.id,
    episode_id: row.episodeId,
    drama_id: row.dramaId,
    status: (row.status || 'pending') as StoryboardPipelineStatus,
    stage: (row.stage || 'skeleton') as StoryboardPipelineStage,
    chain_key: row.chainKey || 'standard-four-stage',
    chain_version: row.chainVersion || '1',
    current_step_key: row.currentStepKey || null,
    parameters: Object.keys(parseJsonObject(row.parametersJson)).length ? parseJsonObject(row.parametersJson) : null,
    snapshot: Object.keys(parseJsonObject(row.snapshotJson)).length ? parseJsonObject(row.snapshotJson) : null,
    total_shots: row.totalShots || skeletons.length,
    repaired_shots: row.repairedShots || 0,
    validated_shots: row.validatedShots || 0,
    failed_shots: row.failedShots || 0,
    current_shot_number: row.currentShotNumber ?? null,
    sound_units: row.soundUnits || 0,
    sound_status: row.soundStatus || 'none',
    skipped_shots: skeletons.filter(item => item.status === 'skipped').length,
    skipped_shot_numbers: skeletons.filter(item => item.status === 'skipped').map(item => item.storyboardNumber),
    segment_key: state.scope?.segmentKey || null,
    scope_rolled_back: state.scopeRolledBack === true,
    error: row.errorMsg || null,
    pause_requested: Boolean(row.pauseRequested),
    chunks: state.chunks.map(chunk => ({
      index: chunk.index,
      label: chunk.label,
      status: chunk.status,
      shots: chunk.shots || 0,
      error: chunk.error || null,
    })),
    shots: skeletons.map(skeleton => ({
      number: skeleton.storyboardNumber,
      title: skeleton.title || '',
      scene_id: skeleton.sceneId,
      storyboard_id: skeleton.storyboardId ?? null,
      duration: skeleton.duration || 0,
      status: skeleton.status,
      attempts: skeleton.attempts || 0,
      issues: (() => {
        try {
          const parsed = JSON.parse(skeleton.issuesJson || '[]')
          return Array.isArray(parsed) ? parsed.map(String) : []
        } catch {
          return []
        }
      })(),
      source_excerpt: skeleton.sourceExcerpt || '',
      speech_segments: skeletonSpeechSegments(skeleton).map(item => ({
        speaker: String(item.speaker || ''),
        text: String(item.text || ''),
      })),
    })),
    completed_chunks: state.chunks.filter(chunk => chunk.status === 'done').length,
    total_chunks: state.chunks.length,
    shot_count: skeletons.length,
    coverage: state.scope ? null : (() => {
      const parameters = parseJsonObject(row.parametersJson)
      const method = typeof parameters.splitPresetKey === 'string' && parameters.splitPresetKey !== 'inherit'
        ? parameters.splitPresetKey
        : null
      const ratio = Number(parameters.coverageFloorRatio)
      return getEpisodeCoverage(row.episodeId, Number.isFinite(ratio) && ratio > 0 ? ratio : 0.9, undefined, method)
    })(),
    created_at: row.createdAt,
    updated_at: row.updatedAt,
    finished_at: row.finishedAt || null,
  }
}

export function getStoryboardPipelineJob(jobId: number): PipelineJobView | null {
  if (!Number.isFinite(jobId) || jobId <= 0) return null
  const row = getJobRow(jobId)
  return row ? toView(row) : null
}

export function getLatestStoryboardPipelineJob(episodeId: number): PipelineJobView | null {
  const row = db.select().from(schema.storyboardPipelineJobs)
    .where(eq(schema.storyboardPipelineJobs.episodeId, episodeId))
    .orderBy(desc(schema.storyboardPipelineJobs.id))
    .limit(1)
    .get()
  return row ? toView(row) : null
}

export function getStoryboardPipelineTrace(jobId: number): {
  job: PipelineJobView
  steps: Array<Record<string, unknown>>
} | null {
  const job = getStoryboardPipelineJob(jobId)
  if (!job) return null
  return {
    job,
    steps: listStepRuns(jobId).map(run => ({
      id: run.id,
      step_key: run.stepKey,
      step_version: run.stepVersion,
      scope: run.scope,
      item_key: run.itemKey,
      status: run.status,
      attempts: run.attempts,
      issues: parseJsonObjectArray(run.issuesJson),
      output: parseJsonObject(run.outputJson),
      input: parseJsonObject(run.inputJson),
      prompt_hash: run.promptHash,
      knowledge_hash: run.knowledgeHash,
      rule_pack_hash: run.rulePackHash,
      model: run.model,
      started_at: run.startedAt,
      finished_at: run.finishedAt,
    })),
  }
}

function parseJsonObjectArray(value: string | null | undefined): unknown[] {
  try {
    const parsed = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function hasActiveStoryboardPipeline(episodeId: number): boolean {  const row = db.select().from(schema.storyboardPipelineJobs)
    .where(and(
      eq(schema.storyboardPipelineJobs.episodeId, episodeId),
      inArray(schema.storyboardPipelineJobs.status, ['pending', 'running']),
    ))
    .orderBy(desc(schema.storyboardPipelineJobs.id))
    .limit(1)
    .get()
  return Boolean(row)
}

function clearEpisodeStoryboards(episodeId: number) {
  const ts = now()
  const rows = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .all()
  for (const row of rows) {
    db.delete(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, row.id)).run()
    db.delete(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, row.id)).run()
  }
  db.update(schema.storyboardLines)
    .set({ deletedAt: ts, updatedAt: ts })
    .where(and(
      eq(schema.storyboardLines.episodeId, episodeId),
      isNotNull(schema.storyboardLines.storyboardId),
      isNull(schema.storyboardLines.deletedAt),
    ))
    .run()
  db.delete(schema.storyboards).where(eq(schema.storyboards.episodeId, episodeId)).run()
  cleanupFrameAssetsForEpisode(db, episodeId, ts)
}

/** 找到包含原文摘录的完整场次；找不到时返回整段文本 */
export function findSceneTextForExcerpt(script: string, excerpt: string): string {
  const normalizedScript = String(script || '')
  const normalizedExcerpt = String(excerpt || '').replace(/\s+/g, '')
  if (!normalizedExcerpt) return normalizedScript
  const lines = normalizedScript.split('\n')
  const starts: number[] = []
  lines.forEach((line, index) => {
    if (/^#{1,4}\s*(?:S\s*\d+|第\s*\d+\s*场|场景\s*[0-9一二三四五六七八九十百]+)/i.test(line.trim())) starts.push(index)
  })
  for (let i = 0; i < starts.length; i += 1) {
    const block = lines.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : lines.length).join('\n')
    if (block.replace(/\s+/g, '').includes(normalizedExcerpt)) return block
  }
  return normalizedScript
}

/** 原始小说场景：只在小说确实包含该镜摘录时返回，最多 12000 字 */
function findNovelSceneText(novel: string, excerpt: string): string {
  const text = String(novel || '').trim()
  const normalizedExcerpt = String(excerpt || '').replace(/\s+/g, '')
  if (!text || !normalizedExcerpt) return ''
  if (!text.replace(/\s+/g, '').includes(normalizedExcerpt)) return ''
  return findSceneTextForExcerpt(text, excerpt).slice(0, 12000)
}

function skeletonCharacterIds(skeleton: SkeletonRow): number[] {
  return parseJsonArray(skeleton.characterIds)
}

function intentPlanFromSkeleton(skeleton: SkeletonRow): ShotIntentPlan | null {
  return intentPlanFromRow(skeleton)
}

async function projectStyleText(dramaId: number): Promise<string> {
  const row = db.select({
    title: schema.dramas.title,
    genre: schema.dramas.genre,
    background: schema.dramas.background,
    tags: schema.dramas.tags,
  }).from(schema.dramas).where(eq(schema.dramas.id, dramaId)).get()
  return [row?.title, row?.genre, row?.background, row?.tags].filter(Boolean).join(' ')
}

function computeIntentPlan(
  skeleton: SkeletonRow,
  styleText: string,
  previousCharacterIds: number[],
  isOpeningShot = false,
  narrationForm: NarrationForm = 'dialogue',
): ShotIntentPlan {
  const speechRequirement = (() => {
    try { return JSON.parse(skeleton.speechRequirementJson || 'null') } catch { return null }
  })()
  const narrativeRun = (() => {
    try { return JSON.parse(skeleton.narrativeRunJson || 'null') } catch { return null }
  })()
  return buildShotIntentPlan({
    storyboardNumber: skeleton.storyboardNumber,
    duration: skeleton.duration,
    transition: skeleton.transition,
    shotType: skeleton.shotType,
    actionSummary: skeleton.actionSummary,
    actionStart: skeleton.actionStart,
    actionEnd: skeleton.actionEnd,
    sourceExcerpt: skeleton.sourceExcerpt,
    speechSegments: skeletonSpeechSegments(skeleton),
    speechRequirement,
    characterCount: skeletonCharacterIds(skeleton).length,
    characterIds: skeletonCharacterIds(skeleton),
    previousCharacterIds,
    projectStyleText: styleText,
    isOpeningShot,
    compressedSilent: Boolean(narrativeRun?.compressed),
    narrationForm,
  })
}

function persistIntentPlan(skeleton: SkeletonRow, plan: ShotIntentPlan) {
  db.update(schema.storyboardSkeletons).set({
    intentType: plan.intent,
    narrationJson: JSON.stringify(plan.narration),
    actionPlanJson: JSON.stringify(plan.action),
    updatedAt: now(),
  }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
}

/** 旧任务/单镜优化没有跑过新增意图步骤时，按需补算并落库。 */
function ensureSkeletonIntentPlan(
  skeleton: SkeletonRow,
  styleText: string,
  previousCharacterIds: number[],
  isOpeningShot = false,
  narrationForm: NarrationForm = 'dialogue',
): ShotIntentPlan {
  const existing = intentPlanFromSkeleton(skeleton)
  if (existing) return existing
  const plan = computeIntentPlan(skeleton, styleText, previousCharacterIds, isOpeningShot, narrationForm)
  persistIntentPlan(skeleton, plan)
  return plan
}

/** 统一生成连续无声门禁输入；意图阶段与续跑修补共用同一套口径。 */
function buildSilentRunEntries(skeletons: SkeletonRow[], styleText: string, narrationForm: NarrationForm = 'dialogue'): SilentRunEntry[] {
  const openingShotNumber = skeletons[0]?.storyboardNumber
  const seenCharacterIds: number[] = []
  return skeletons.map(skeleton => {
    const plan = ensureSkeletonIntentPlan(
      skeleton,
      styleText,
      seenCharacterIds,
      skeleton.storyboardNumber === openingShotNumber,
      narrationForm,
    )
    seenCharacterIds.push(...skeletonCharacterIds(skeleton))
    return {
      storyboardNumber: skeleton.storyboardNumber,
      intent: plan.intent,
      duration: skeleton.duration || 0,
      speechCount: skeletonSpeechSegments(skeleton).length,
      speechRequirement: skeletonHasSpeechRequirement(skeleton),
      narrationMode: plan.narration.mode,
    }
  })
}

function skeletonPayload(skeleton: SkeletonRow) {
  return {
    id: skeleton.id,
    storyboard_number: skeleton.storyboardNumber,
    title: skeleton.title || '',
    scene_id: skeleton.sceneId,
    location: skeleton.location || '',
    time: skeleton.time || '',
    character_ids: parseJsonArray(skeleton.characterIds),
    prop_ids: parseJsonArray(skeleton.propIds),
    duration: skeleton.duration || 0,
    transition: skeleton.transition || 'cut',
    continuity: skeleton.continuity || '',
    action_summary: skeleton.actionSummary,
    action_start: skeleton.actionStart || '',
    action_end: skeleton.actionEnd || '',
    coverage_type: skeleton.coverageType || '',
    shot_type: skeleton.shotType || '',
    subject: skeleton.subject || '',
    plan_unit_id: skeleton.planUnitId || '',
    action_arc: (() => {
      try { return JSON.parse(skeleton.actionArcJson || 'null') } catch { return null }
    })(),
    speech_requirement: (() => {
      try { return JSON.parse(skeleton.speechRequirementJson || 'null') } catch { return null }
    })(),
    speech_segments: skeletonSpeechSegments(skeleton),
    narrative_run: (() => {
      try { return JSON.parse(skeleton.narrativeRunJson || 'null') } catch { return null }
    })(),
    boundary_type: skeleton.boundaryType || '',
    boundary_word: skeleton.boundaryWord || '',
    boundary_out: (() => {
      try { return JSON.parse(skeleton.boundaryOutJson || '{}') } catch { return {} }
    })(),
    screen_left: skeleton.screenLeft || '',
    screen_right: skeleton.screenRight || '',
    axis_side: skeleton.axisSide || '',
    landmark_side: skeleton.landmarkSide || '',
    intent_type: skeleton.intentType || '',
    narration: parseNarrationPlan(skeleton.narrationJson),
    action_plan: parseActionPlan(skeleton.actionPlanJson),
    plan_version: skeleton.planVersion || 1,
    source_excerpt: skeleton.sourceExcerpt,
    status: skeleton.status,
    attempts: skeleton.attempts || 0,
  }
}

function previousShotPayload(row: typeof schema.storyboards.$inferSelect) {
  return {
    id: row.id,
    storyboard_number: row.storyboardNumber,
    scene_id: row.sceneId,
    sceneId: row.sceneId,
    description: row.description || '',
    video_prompt: row.videoPrompt || '',
    videoPrompt: row.videoPrompt || '',
    transition: row.transition || 'cut',
    continuity: row.continuity || '',
    duration: row.duration || 0,
    character_ids: storyboardCharacterIds(row.id),
    characterIds: storyboardCharacterIds(row.id),
  }
}

/** 单段拆分的 staging 镜头号在远离旧分镜的高位；衔接上下文只取本条新链或目标段之前的旧镜。 */
function repairPreviousStoryboards(
  row: PipelineJobRow,
  state: PipelineState,
  skeleton: SkeletonRow,
): Array<typeof schema.storyboards.$inferSelect> {
  const before = liveStoryboards(row.episodeId)
    .filter(item => item.storyboardNumber < skeleton.storyboardNumber)
  if (!state.scope) return before.slice(-2)
  const staging = before.filter(item => String(item.status || '') === 'staging')
  if (staging.length) return staging.slice(-2)
  const previous = state.scope.previousStoryboard
  if (!previous) return []
  const previousRow = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, previous.id))
    .get()
  return previousRow && !previousRow.deletedAt ? [previousRow] : []
}

function buildSkeletonMessage(input: SkeletonRunnerInput, sceneBindingBlock: string, sceneContractBlock: string) {
  const chunkChars = nonWsLength(input.chunk.script)
  const previousBlock = input.previousDrafts.length
    ? input.previousDrafts.map(draft => `- 第 ${draft.storyboard_number} 镜：${draft.action_summary || ''}（场景 ${draft.scene_id ?? '未绑定'}，${draft.duration || 0} 秒，转场 ${draft.transition || 'cut'}）`).join('\n')
    : '（本段是第一段，没有前序骨架）'
  const plannedCount = input.plannedShots.length
  return [
    input.baseMessage.trim(),
    '',
    `## 四段式管线 · 第一段：预拆骨架（第 ${input.chunk.index + 1}/${input.totalChunks} 段）`,
    `本段范围：${input.chunk.label}，约 ${chunkChars} 字；镜头号由系统从第 ${input.shotStart} 镜连续分配。`,
    '',
    buildPlannedShotsBlock(input.plannedShots, input.narrationForm),
    '',
    '### 本段任务',
    `- 拆分主算法已经按「台词→场景→说话人→节拍→分镜」完成预拆分，本段固定 ${plannedCount} 个骨架；你的任务不是重新拆分，而是逐条补全语义字段后保存。`,
    '- 必须严格按上面清单的顺序和数量调用 save_storyboard_skeletons；禁止增删、合并、拆分、改镜头号或改摘录边界。',
    '- source_excerpt、duration、台词、动作起点/终点、shot_type 由系统锁定；scene_id 已给出的必须沿用，显示“场景待绑定”的由你补绑；即使你传了不同摘录/时长，服务端也会按锁定量覆盖。',
    '- 需要你补全：action_summary（谁做什么）、character_ids、prop_ids、title、transition、continuity、coverage_type、boundary_type、boundary_word、screen_left/right、axis_side、landmark_side。',
    '- 有“发声要求”的镜头（原文只有揽客/吆喝/唱喝等动作，没有具体词）必须补 inferred_speaker 和 inferred_dialogue；台词要符合人物和动作语境，不得与原文其他信息冲突。',
    '- 不写最终台词，不写 video_prompt，不写 BGM/环境声；这些留给逐镜修补和声音设计。',
    '- action_summary 只写谁做什么、动作起点和终点，一句话；不要写台词原文。',
    '- 同一场第一镜必须补全画面左/右、轴线、地标侧，作为场景地理契约的建立镜；后续镜头逐字沿用，不得因为说话人变化交换左右。',
    '- boundary_type 取 speech/action/reaction/scene/time；boundary_word 只在确有过渡词时填写，且过渡词只能出现一次。',
    '- 每个骨架必须绑定 canonical 场景；同名场景只选主场景，不要用别名。',
    '- 直接调用 save_storyboard_skeletons 保存本段全部骨架；全部保存完成前不要结束。',
    '',
    '### 前序骨架（用于本段第一镜承接，不要重复拆）',
    previousBlock,
    sceneContractBlock ? `\n${sceneContractBlock}` : '',
    sceneBindingBlock ? `\n${sceneBindingBlock}` : '',
    '',
    `### 本段剧本片段（${input.chunk.label}）`,
    input.chunk.script,
  ].filter(Boolean).join('\n')
}

function coverageInstruction(coverage: string, subject: string): string[] {
  const value = String(coverage || '').trim().toLowerCase()
  if (!value) return []
  if (value === 'insert') {
    return [`- 插入镜要求：画面主体必须是「${subject || '关键细节'}」的近景/俯拍（道具、手部、脖颈、腰间、火焰等），不得改成说话人中景；台词如有只能作画外音。`]
  }
  if (value === 'reaction') {
    return [`- 反应镜要求：画面主体是听者/旁观者${subject ? `（${subject}）` : ''}，不要拍说话人正脸；台词如有，由画外音或对方声音进入。`]
  }
  if (value === 'reverse') {
    return ['- 反打要求：从对话另一方的机位拍，构图必须和上一镜 Master 明确不同，不要重复同一侧双人构图。']
  }
  if (value === 'master') {
    return ['- Master 要求：先建立/保持双人空间、屏幕左右和轴线，不切无依据的新角度。']
  }
  return []
}

async function buildRepairMessage(input: RepairRunnerInput) {
  const projectNegative = await deriveProjectNegativeConstraints(input.dramaId, input.episodeId)
  const skeleton = skeletonPayload(input.skeleton)
  const intentPlan = intentPlanFromSkeleton(input.skeleton)
  const previousBlock = input.previousShots.length
    ? input.previousShots.map(shot => [
        `### 第 ${shot.storyboard_number} 镜（已修补成稿）`,
        `场景：${shot.scene_id ?? '未绑定'}｜时长：${shot.duration || 0} 秒｜转场：${shot.transition || 'cut'}`,
        `description：${shot.description || ''}`,
        `video_prompt：\n${shot.video_prompt || ''}`,
      ].join('\n')).join('\n\n')
    : '（本镜是第一镜，没有前镜）'
  const previousDispatch = input.previousShots.length
    ? String(input.previousShots[input.previousShots.length - 1]?.video_prompt || '')
        .split('\n')
        .find(line => /画面调度\s*[：:]/.test(line)) || ''
    : ''
  const speechBlock = Array.isArray(skeleton.speech_segments) && skeleton.speech_segments.length
    ? skeleton.speech_segments.map((item: any, index: number) => `${index + 1}. ${item.speaker || '角色'}：「${item.text || ''}」`).join('\n')
    : '（计划层没有台词；本镜不得自行加台词）'
  const boundary = skeleton.boundary_out && typeof skeleton.boundary_out === 'object' ? skeleton.boundary_out : {}
  const nextBlock = input.nextDrafts.length
    ? input.nextDrafts.map(draft => `- 第 ${draft.storyboard_number} 镜草稿：${draft.action_summary || ''}（场景 ${draft.scene_id ?? '未绑定'}，${draft.duration || 0} 秒）`).join('\n')
    : '（本镜是最后一镜）'
  const issueBlock = input.issues.length
    ? `\n### 上一轮校验问题（必须逐条修正）\n${input.issues.map((issue, index) => `${index + 1}. ${issue}`).join('\n')}`
    : ''
  return [
    `## 四段式管线 · 第二段：逐镜修补（第 ${skeleton.storyboard_number} 镜，第 ${input.attempt + 1} 次）`,
    '先调用 read_storyboard_pipeline_context 读取完整上下文，再逐字理解原文，最后只保存这一镜。',
    '',
    '### 目标骨架（计划层，边界已定）',
    `- 骨架 ID：${skeleton.id}（保存时必须回传 skeleton_id=${skeleton.id}）`,
    `- 镜头号：${skeleton.storyboard_number}`,
    `- 标题：${skeleton.title || ''}`,
    `- 场景：${skeleton.location || ''}（scene_id=${skeleton.scene_id ?? '待绑定'}）`,
    `- 人物 ID：${skeleton.character_ids.join(',') || '无'}`,
    `- 道具 ID：${skeleton.prop_ids.join(',') || '无'}`,
    `- 时长：${skeleton.duration} 秒`,
    `- 动作摘要：${skeleton.action_summary}`,
    `- 镜头类型：${skeleton.shot_type || '未写'}；主体：${skeleton.subject || '场景'}`,
    `- 动作起点：${skeleton.action_start || '未写'}`,
    `- 动作终点：${skeleton.action_end || '未写'}`,
    ...(skeleton.action_arc ? [`- 动作弧：${skeleton.action_arc.initial} → ${skeleton.action_arc.result}`] : []),
    ...(skeleton.speech_requirement ? [`- 发声要求：${skeleton.speech_requirement.speaker || '角色'}「${skeleton.speech_requirement.basis}」`] : []),
    `- 覆盖类型：${skeleton.coverage_type || '未写'}${skeleton.subject ? `；画面主体：${skeleton.subject}` : ''}`,
    ...coverageInstruction(skeleton.coverage_type, skeleton.subject),
    `- 计划台词（只能逐字使用这些，不得新增/删除/改写）：\n${speechBlock}`,
    `- 边界类型：${skeleton.boundary_type || '未写'}；过渡词：${skeleton.boundary_word || '无'}`,
    `- 上一镜尾状态：${boundary.fromEndState || '未写'}`,
    `- 本镜起状态：${boundary.toStartState || '未写'}`,
    `- 同场画面常量：画面左 ${skeleton.screen_left || '未写'}；画面右 ${skeleton.screen_right || '未写'}；轴线 ${skeleton.axis_side || '未写'}；地标侧 ${skeleton.landmark_side || '未写'}`,
    `- 原文摘录：\n${skeleton.source_excerpt}`,
    ...(intentPlan ? ['', formatIntentPlanBlock(intentPlan)] : []),
    '',
    '### 完整场次原文（补台词、动作、调度的依据）',
    input.sceneText,
    ...(input.novelSceneText ? [
      '',
      '### 原始小说场景（语义优先级最高；台词是否该补、该说什么以小说为准）',
      input.novelSceneText,
    ] : []),
    '',
    '### 前镜成稿（承接尾动作、视线、站位、轴线、屏幕左右）',
    previousBlock,
    ...(previousDispatch ? ['', '### 上一镜画面调度（本镜必须逐字沿用）', previousDispatch] : []),
    '',
    '### 后镜草稿（只用于判断本镜动作终点，不要提前写后镜）',
    nextBlock,
    issueBlock,
    ...(input.previousFrameAnchor ? [
      '',
      '### 首帧锚点（已作为首帧输入）',
      `本镜首帧固定为第 ${input.previousFrameAnchor.shotNumber} 镜末帧；0 秒必须从该帧的人物身份、手部姿势、视线和道具位置继续，禁止重新摆姿势、换前景道具或改机位。`,
    ] : []),
    '',
    '### 修补要求（最高优先级）',
    '1. 镜头意图计划是唯一裁定：计划有台词就逐字写进 description 和 video_prompt；计划没有台词就不得自行加台词。发声动作没有具体词时，只能在计划层补出原文依据后再使用，不能直接创作。',
    ...(intentPlan?.narration.mode === 'none' && intentPlan.action.category !== 'none' && intentPlan?.narration.form !== 'narration'
      ? [`1.1 本镜意图为${intentLabel(intentPlan.intent)}：禁止旁白、画外音、内心独白；除计划台词与骨架发声要求外不得新增角色台词。按动作编排写连续动作、特效、机位与声音元素，画面不要出现张嘴说话。`]
      : []),
    ...(intentPlan?.narration.mode === 'source'
      ? [`1.2 本镜旁白只能作为画外音逐字使用：${intentPlan.narration.lines.map(line => `「${line}」`).join('；')}；格式为「旁白（画外音）：「原文」」；画面人物嘴唇闭合，不张嘴。`]
      : []),
    ...(intentPlan?.narration.mode === 'adapted'
      ? [`1.2 本镜旁白为改写式画外音：以计划素材改写为第三人称完整句，可写情绪/心理/前因，称呼用项目规范名，不得逐字复述对白；格式「旁白（画外音）：「改写旁白」」，逐字同时写入 description 和 video_prompt；旁白与对白不得在同一时间帧；旁白在标点处分段，禁止词中断开；旁白总字数不超过 ${intentPlan.narration.budgetChars} 字；画面人物嘴唇闭合，不张嘴。`]
      : []),
    ...(skeleton.narrative_run?.compressed
      ? ['1.3 本镜由多个连续叙述节拍压缩而成：必须用一个连续机位完成，禁止切镜；按时间顺序压缩为连续运镜，删掉重复动作，不要写成多个子镜头。']
      : []),
    '2. description 直接写一个连续镜头：谁 + 具体动作 + 肢体细节 + 表情 + 站位/视线；不要写【镜头1】这类编号，禁止子镜头切镜。',
    '3. video_prompt 固定四区：信息头 → 画面调度（画面左/右、过肩、背景地标屏幕侧、轴线、动作起点/终点）→ 时间帧 → 负面约束。',
    intentPlan?.narration.form === 'narration'
      ? '4. 时间帧从 0 连续写到 duration，每段 1-6 秒；台词与旁白按正常语速分配（最终以 TTS 音频为准）；台词逐字复制 description；旁白与台词分时不重叠。'
      : '4. 时间帧从 0 连续写到 duration，每段 1-6 秒；台词按正常语速分配（最终以 TTS 音频为准）；台词逐字复制 description。',
    '5. 不写完整 BGM/环境声风格；声音由第四步统一设计。',
    '6. 不得改变计划层的边界：上一镜尾状态和本镜起状态必须接上；过渡词只允许出现一次，不能在本镜和上一镜重复。',
    '7. 同一场戏必须逐字沿用上一镜的画面左/右、地标侧、轴线；不得因为说话人变化交换左右；需要换边/越轴时先插中性镜头，不要在本镜硬翻。',
    '8. 多角色同框时只有说话人张嘴；其他角色嘴唇闭合、不说话、不做说话动作。',
    '9. 同一说话人的一句台词尽量放在一个时间帧；装不下就在原文标点处拆到相邻分镜，不要在本镜拆成多段轮流说话。',
    '10. 只调用 save_repaired_storyboard 保存这一镜；不要批量保存、不要修改其它镜头。',
    '11. 服务端拒绝时按错误清单修同一镜后重试，最多 2 次；不要跳过。',
    `12. 负面约束按项目分析生成：只出现画内人物；不换脸/换装/加人；不生成字幕；${projectNegative.rule}。`,
    `13. ${formatProjectNegativeAnalysis(projectNegative)}。`,
    ...(Array.isArray(skeleton.speech_segments) && skeleton.speech_segments.length ? [
      '14. 保存前逐句核对：以下台词必须原样出现在 description 和 video_prompt，缺任意一句都会被拒绝并重试：',
      speechBlock,
    ] : []),
  ].join('\n')
}

function buildSoundMessage(input: SoundRunnerInput) {
  const shots = input.shots.map(shot => [
    `- 第 ${shot.shot_number} 镜｜场景 ${shot.scene_id ?? '未绑定'}｜${shot.location || ''}｜${shot.time || ''}｜${shot.duration} 秒｜转场 ${shot.transition}`,
    `  description：${String(shot.description || '').replace(/\s+/g, ' ').slice(0, 180)}`,
    `  有无台词：${shot.has_dialogue ? '有' : '无'}${shot.intent_type ? `｜意图：${shot.intent_type}` : ''}`,
  ].join('\n')).join('\n')
  return [
    '## 四段式管线 · 第四段：场景/剧情级声音设计',
    '所有普通分镜已通过逐镜校验。先调用 read_storyboard_pipeline_context 读取全部分镜，再按场景/剧情归组声音单元。',
    '',
    '### 分镜清单',
    shots,
    '',
    '### 设计规则',
    '1. 声音单元是场景/剧情单位，可覆盖多个分镜甚至跨场；过渡分镜归入相邻单元。',
    '2. 同一地点/时间/连续动作/同一情绪段落组成一个声音单元；单元内 BGM 只建立一次，后续镜头延续不重启。',
    '3. BGM 弧可以跨场：换场用淡出/淡入，不重新起一段同风格音乐。',
    '4. 环境声按地点/时间建立底噪；群众声按公开场所、人群密度、围观/观众/街市等场景建立不可辨识的人声底噪，可与环境声叠加，但不能有清晰台词。',
    '5. 画内音效（门、脚步、锅灶、碗筷、火焰、针管等）只出现在对应动作镜头；每个场景至少一条环境声，公开/人群场景至少一条群众声。',
    '6. 静默是合法设计；无 BGM/环境声时明确写静默，不重复默认风格。战斗/比拼/动作镜只设计动作音效、环境声与群众声，不添加旁白或人声台词。',
    '7. 每个普通分镜必须被环境声或静默线索覆盖；BGM/环境声/静默同轨不能重叠，群众声可在同一单元内连续铺底。',
    '8. 同一单元只能有一条 BGM 线索；禁止每镜重新起 BGM。',
    '9. 单镜 BGM 只写短增量（进入/延续/淡出/静默），禁止重复完整 BGM 风格；环境声/群众声每镜重复同一段底噪描述，保证逐镜生成一致。',
    '',
    '### 保存',
    '调用 save_sound_plan 保存：delivery 选 native 或 post；每条 cue 写 unit_key、unit_label、kind（bgm/ambience/crowd/sfx/silence）、from_shot_number、to_shot_number、description，可选 intensity/entry/exit。',
    '只提交一份覆盖全集的计划，不要逐镜保存。',
  ].join('\n')
}

async function defaultSkeletonRunner(input: SkeletonRunnerInput) {
  const { mastra } = await import('../mastra/index.js')
  const agent = mastra.getAgent('storyboard_director')
  if (!agent) throw new Error('分镜导演 Agent 不可用')
  const groups = await getCanonicalSceneGroups(input.dramaId)
  const sceneBindingBlock = buildSceneBindingBlock(input.chunk.script, groups)
  const contracts = [...(await getSceneContractMap(input.dramaId)).values()]
  const sceneContractBlock = buildSceneContractBlock(contracts)
  const started = Date.now()
  logTaskProgress('StoryboardPipeline', 'skeleton-agent-start', {
    jobId: input.jobId,
    chunk: `${input.chunk.index + 1}/${input.totalChunks}`,
    label: input.chunk.label,
    chars: input.chunk.script.length,
    plannedShots: input.plannedShots.length,
    previousShots: input.previousDrafts.length,
  })
  try {
    await agent.generate(
      [{ role: 'user', content: buildSkeletonMessage(input, sceneBindingBlock, sceneContractBlock) }],
      { maxSteps: 12, requestContext: input.requestContext },
    )
    logTaskSuccess('StoryboardPipeline', 'skeleton-agent-done', {
      jobId: input.jobId,
      chunk: `${input.chunk.index + 1}/${input.totalChunks}`,
      elapsedMs: Date.now() - started,
    })
  } catch (error) {
    logTaskError('StoryboardPipeline', 'skeleton-agent-failed', {
      jobId: input.jobId,
      chunk: `${input.chunk.index + 1}/${input.totalChunks}`,
      elapsedMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}

async function defaultRepairRunner(input: RepairRunnerInput) {
  const { mastra } = await import('../mastra/index.js')
  const agent = mastra.getAgent('storyboard_director')
  if (!agent) throw new Error('分镜导演 Agent 不可用')
  await agent.generate(
    [{ role: 'user', content: await buildRepairMessage(input) }],
    { maxSteps: 24, requestContext: input.requestContext },
  )
}

async function defaultSoundRunner(input: SoundRunnerInput) {
  const { mastra } = await import('../mastra/index.js')
  const agent = mastra.getAgent('storyboard_director')
  if (!agent) throw new Error('分镜导演 Agent 不可用')
  await agent.generate(
    [{ role: 'user', content: buildSoundMessage(input) }],
    { maxSteps: 16, requestContext: input.requestContext },
  )
}

export async function createStoryboardPipelineJob(
  input: CreatePipelineInput,
  options: { autorun?: boolean; runners?: PipelineRunners } = {},
): Promise<{ job: PipelineJobView; alreadyRunning: boolean }> {
  const episodeId = Number(input.episodeId)
  const dramaId = Number(input.dramaId)
  if (!episodeId || !dramaId) throw new Error('需要 drama_id 与 episode_id')
  const episode = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, episodeId))
    .get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  if (episode.dramaId !== dramaId) throw new Error('剧集不属于当前项目')
  const fullScript = String(episode.scriptContent || episode.content || '').trim()
  if (!fullScript) throw new Error('该集还没有剧本，无法拆分分镜')
  if (optimizingEpisodes.has(episodeId)) throw new Error('该集正在优化单镜，请稍后再拆分')

  const active = db.select().from(schema.storyboardPipelineJobs)
    .where(and(
      eq(schema.storyboardPipelineJobs.episodeId, episodeId),
      inArray(schema.storyboardPipelineJobs.status, ['pending', 'running']),
    ))
    .orderBy(desc(schema.storyboardPipelineJobs.id))
    .limit(1)
    .get()
  if (active) return { job: toView(active), alreadyRunning: true }

  // 全局默认 V3：整集拆分直接走五层计划→确认→落镜；单段拆分暂保留 V2 路径。
  if (getStoryboardPlanEngine() === 'v3' && !input.segmentKey) {
    const result = await createV3ProductionJob({
      episodeId,
      dramaId,
      message: input.message,
      replace: true,
    })
    const v3Row = getJobRow(result.jobId)
    if (!v3Row) throw new Error('V3 拆分完成但读取任务失败')
    try {
      await runSoundStage(v3Row, parseState(v3Row), { sound: defaultSoundRunner })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      db.update(schema.storyboardPipelineJobs).set({
        status: 'failed',
        soundStatus: 'failed',
        errorMsg: `V3 声音设计失败：${message}`,
        updatedAt: now(),
      }).where(eq(schema.storyboardPipelineJobs.id, result.jobId)).run()
      throw new Error(`V3 拆分已落镜，但声音设计失败：${message}`)
    }
    // 提示词批量生成是异步任务；不阻塞拆分返回，前端可轮询 video-prompts-status。
    void startVideoPromptBatch(episodeId, dramaId, {}).catch(error => {
      logTaskWarn('StoryboardV3', 'prompt-batch-failed', {
        episodeId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
    const job = getStoryboardPipelineJob(result.jobId)
    if (!job) throw new Error('V3 拆分完成但读取任务视图失败')
    return { job, alreadyRunning: false }
  }

  // 新任务启动前清掉上一次未完成单段拆分遗留的 staging 分镜；旧场次分镜未被移动。
  cleanupStagingStoryboards(episodeId)

  let scope: PipelineSegmentScope | undefined
  let script = fullScript
  if (input.segmentKey) {
    const segmentKey = normalizeSegmentKey(input.segmentKey)
    const map = buildEpisodeSegmentShotMap(episodeId, fullScript)
    const targetIndex = map.segments.findIndex(segment => segment.key === segmentKey)
    if (targetIndex < 0) throw new Error(`剧本中不存在 ${segmentKey} 段`)
    const orderByKey = new Map(map.segments.map((segment, index) => [segment.key, index]))
    const oldShots = (map.byKey.get(segmentKey) || []).sort((a, b) => a.storyboard_number - b.storyboard_number)
    const preceding = map.shots
      .filter(shot => shot.segment_key && (orderByKey.get(shot.segment_key) ?? targetIndex) < targetIndex)
      .sort((a, b) => a.storyboard_number - b.storyboard_number)
    const previousShot = preceding[preceding.length - 1] || null
    const liveRows = db.select().from(schema.storyboards)
      .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
      .all()
      .filter(row => String(row.status || '') !== 'staging')
    const maxNumber = liveRows.reduce((max, row) => Math.max(max, Number(row.storyboardNumber) || 0), 0)
    let previousStoryboard: PipelineSegmentScope['previousStoryboard'] = null
    if (previousShot?.storyboard_id) {
      const row = liveRows.find(item => item.id === previousShot.storyboard_id)
      if (row) {
        previousStoryboard = {
          id: row.id,
          storyboardNumber: row.storyboardNumber,
          sceneId: row.sceneId,
          location: row.location,
          time: row.time,
          screenLeft: row.screenLeft,
          screenRight: row.screenRight,
          axisSide: row.axisSide,
          landmarkSide: null,
          videoPrompt: row.videoPrompt,
          transition: row.transition,
          characterIds: db.select().from(schema.storyboardCharacters)
            .where(eq(schema.storyboardCharacters.storyboardId, row.id))
            .all()
            .map(link => link.characterId),
        }
      }
    }
    scope = {
      segmentKey,
      shotNumberBase: maxNumber + 1000,
      oldStoryboardIds: oldShots.map(shot => Number(shot.storyboard_id)).filter(Boolean),
      oldStoryboardNumbers: oldShots.map(shot => shot.storyboard_number),
      previousStoryboardNumber: previousStoryboard?.storyboardNumber ?? null,
      previousStoryboard,
    }
    script = map.segments[targetIndex].text
  }

  const chainKey = String(input.chainKey || 'standard-four-stage')
  const chainResolution = resolveChainForRun(chainKey, dramaId, episodeId)
  const mergedOverrides = validatePipelineOverrides({
    parameters: {
      ...(chainResolution.overrides.parameters || {}),
      ...(input.parameters || {}),
    },
    stepToggles: chainResolution.overrides.stepToggles,
    knowledgeRefs: chainResolution.overrides.knowledgeRefs,
  })
  const parameters = resolvePipelineParameters(chainResolution.chain, mergedOverrides)
  // 旁白形态是项目级生产决策：启动时冻结进快照，运行中改项目不影响本次运行
  const drama = db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId)).get()
  parameters.narrationForm = drama?.narrationForm === 'narration' ? 'narration' : 'dialogue'
  const snapshot = await buildRunSnapshot({
    chain: chainResolution.chain,
    parameters,
    overrides: mergedOverrides,
    model: input.model || null,
    configId: input.configId || null,
  }).catch(error => {
    logTaskWarn('StoryboardPipeline', 'snapshot-failed', {
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  })

  await interruptStoryboardAuditForEpisode(episodeId, '重新拆分，检验作废')

  const parts = splitScriptIntoChunks(script, input.budgetChars)
  if (!parts.length) throw new Error('剧本为空，无法拆分分镜')
  const chunks: PipelineChunkRecord[] = parts.map((part, index) => ({
    index,
    label: part.label,
    script: part.script,
    status: 'pending',
    shots: 0,
  }))
  const ts = now()
  const row = db.insert(schema.storyboardPipelineJobs).values({
    episodeId,
    dramaId,
    status: 'pending',
    stage: 'skeleton',
    chainKey: chainResolution.chain.key,
    chainVersion: chainResolution.chain.version,
    parametersJson: JSON.stringify(parameters),
    snapshotJson: snapshot ? JSON.stringify(snapshot) : null,
    currentStepKey: 'prepare',
    runStartedAt: ts,
    message: scope
      ? `单段拆分 ${scope.segmentKey}：${String(input.message || '').trim() || '请拆分目标场次'}`
      : String(input.message || '').trim() || '请按四段式管线拆分本集分镜',
    model: input.model || null,
    configId: input.configId || null,
    stateJson: JSON.stringify({ chunks, ...(scope ? { scope } : {}) }),
    totalShots: 0,
    soundStatus: 'none',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()

  const prepareRun = startStepRun({
    jobId: row.id,
    stepKey: 'prepare',
    stepVersion: stepVersion('prepare'),
    scope: scope ? 'chunk' : 'episode',
    itemKey: scope ? `chunk-0` : 'episode',
    input: { episodeId, dramaId, chunks: chunks.length, chain: chainResolution.chain.key, segmentKey: scope?.segmentKey },
  })
  finishStepRun(prepareRun, {
    status: 'passed',
    output: { chunks: chunks.length, scriptChars: nonWsLength(script), segmentKey: scope?.segmentKey },
  })
  setCurrentStep(row.id, 'skeleton-split')

  logTaskProgress('StoryboardPipeline', 'created', {
    jobId: row.id,
    episodeId,
    chunks: chunks.length,
    scriptChars: nonWsLength(script),
    chain: chainResolution.chain.key,
    parameters,
  })
  if (options.autorun !== false) {
    void runStoryboardPipelineJob(row.id, options.runners).catch(error => {
      logTaskError('StoryboardPipeline', 'run-crashed', {
        jobId: row.id,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
  return { job: toView(row), alreadyRunning: false }
}

export function pauseStoryboardPipelineJob(jobId: number): PipelineJobView {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (!['pending', 'running'].includes(String(row.status || ''))) throw new Error('当前任务不在进行中，无法暂停')
  db.update(schema.storyboardPipelineJobs)
    .set({ pauseRequested: 1, updatedAt: now() })
    .where(eq(schema.storyboardPipelineJobs.id, jobId))
    .run()
  return toView(getJobRow(jobId)!)
}

export function setStoryboardPipelineAutoSkip(jobId: number, attempts: number): PipelineJobView {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (row.status === 'done') throw new Error('任务已完成，不能再调整自动跳过')
  if (runningJobs.has(jobId)) throw new Error('流水线正在运行，请先暂停后再调整自动跳过')
  const value = Math.max(0, Math.min(10, Math.round(Number(attempts) || 0)))
  const nextParameters = { ...runParameters(row), autoSkipAfterAttempts: value }
  const snapshot = parseJsonObject(row.snapshotJson)
  if (Object.keys(snapshot).length) {
    const snapshotParameters = snapshot.parameters && typeof snapshot.parameters === 'object' && !Array.isArray(snapshot.parameters)
      ? snapshot.parameters as Record<string, unknown>
      : {}
    snapshot.parameters = { ...snapshotParameters, autoSkipAfterAttempts: value }
  }
  db.update(schema.storyboardPipelineJobs).set({
    parametersJson: JSON.stringify(nextParameters),
    ...(Object.keys(snapshot).length ? { snapshotJson: JSON.stringify(snapshot) } : {}),
    updatedAt: now(),
  }).where(eq(schema.storyboardPipelineJobs.id, jobId)).run()
  logTaskProgress('StoryboardPipeline', 'auto-skip-updated', {
    jobId,
    attempts: value,
  })
  return toView(getJobRow(jobId)!)
}

export function setStoryboardPipelineMaxSilentRun(jobId: number, value: number): PipelineJobView {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (row.status === 'done') throw new Error('任务已完成，不能再调整连续无声上限')
  if (runningJobs.has(jobId)) throw new Error('流水线正在运行，请先暂停后再调整连续无声上限')
  const maxSilentRun = Math.max(1, Math.min(4, Math.round(Number(value) || 0)))
  const nextParameters = { ...runParameters(row), maxSilentRun }
  const snapshot = parseJsonObject(row.snapshotJson)
  if (Object.keys(snapshot).length) {
    const snapshotParameters = snapshot.parameters && typeof snapshot.parameters === 'object' && !Array.isArray(snapshot.parameters)
      ? snapshot.parameters as Record<string, unknown>
      : {}
    snapshot.parameters = { ...snapshotParameters, maxSilentRun }
  }
  db.update(schema.storyboardPipelineJobs).set({
    parametersJson: JSON.stringify(nextParameters),
    ...(Object.keys(snapshot).length ? { snapshotJson: JSON.stringify(snapshot) } : {}),
    updatedAt: now(),
  }).where(eq(schema.storyboardPipelineJobs.id, jobId)).run()
  logTaskProgress('StoryboardPipeline', 'max-silent-run-updated', {
    jobId,
    maxSilentRun,
  })
  return toView(getJobRow(jobId)!)
}

export async function revalidateSkippedStoryboardPipelineShots(jobId: number) {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (['pending', 'running'].includes(String(row.status || '')) || runningJobs.has(jobId)) {
    throw new Error('流水线正在运行，不能重新校验跳过镜头')
  }
  const skeletons = skeletonShots(jobId)
  const live = liveStoryboards(row.episodeId)
  const byNumber = new Map(live.map(item => [item.storyboardNumber, item]))
  const params = runParameters(row)
  const splitPresetKey = params.splitPresetKey && params.splitPresetKey !== 'inherit'
    ? params.splitPresetKey
    : (db.select({ method: schema.episodes.breakdownMethod }).from(schema.episodes)
        .where(eq(schema.episodes.id, row.episodeId)).get()?.method || null)
  const schemeMaxSeconds = getMaxSegmentSeconds(splitPresetKey)
  const styleText = await projectStyleText(row.dramaId)
  const characters = db.select({ id: schema.characters.id, name: schema.characters.name })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, row.dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const openingShotNumber = skeletons[0]?.storyboardNumber
  const revalidateRunId = startStepRun(runStepInput(row, 'shot-validate', 'episode', 'revalidate-skipped', {
    skipped: skeletons.filter(item => item.status === 'skipped').length,
  }))
  let recovered = 0
  let remaining = 0
  let seenCharacterIds: number[] = []
  for (const skeleton of skeletons) {
    const intentPlan = ensureSkeletonIntentPlan(
      skeleton,
      styleText,
      seenCharacterIds,
      skeleton.storyboardNumber === openingShotNumber,
      params.narrationForm,
    )
    seenCharacterIds.push(...skeletonCharacterIds(skeleton))
    if (skeleton.status !== 'skipped') continue
    const storyboard = byNumber.get(skeleton.storyboardNumber)
    if (!storyboard) {
      remaining += 1
      continue
    }
    const previous = live.filter(item => item.storyboardNumber < skeleton.storyboardNumber).slice(-1)[0]
    const validation = validateRepairedShot({
      sourceExcerpt: skeleton.sourceExcerpt,
      planSpeechSegments: skeletonSpeechSegments(skeleton),
      intentPlan,
      maxAllowedSeconds: schemeMaxSeconds,
      expectedActionStart: skeleton.actionStart,
      expectedActionEnd: skeleton.actionEnd,
      expectedShotType: skeleton.shotType,
      description: storyboard.description,
      videoPrompt: storyboard.videoPrompt,
      characterIds: storyboardCharacterIds(storyboard.id),
      characters,
      duration: storyboard.duration,
      sceneId: storyboard.sceneId,
      shotLabel: `第 ${skeleton.storyboardNumber} 镜`,
      previous: previous ? {
        storyboardNumber: previous.storyboardNumber,
        sceneId: previous.sceneId,
        videoPrompt: previous.videoPrompt,
        transition: previous.transition,
        characterIds: storyboardCharacterIds(previous.id),
      } : null,
      transition: storyboard.transition,
    })
    if (!validation.errors.length) {
      db.update(schema.storyboardSkeletons).set({
        status: 'validated',
        issuesJson: validation.warnings.length ? JSON.stringify(validation.warnings) : null,
        updatedAt: now(),
      }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
      recovered += 1
    } else {
      db.update(schema.storyboardSkeletons).set({
        issuesJson: JSON.stringify(validation.errors),
        updatedAt: now(),
      }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
      remaining += 1
    }
  }
  syncJobShotCounts(jobId)
  finishStepRun(revalidateRunId, {
    status: 'passed',
    output: { recovered, remaining },
  })
  logTaskSuccess('StoryboardPipeline', 'revalidate-skipped', { jobId, recovered, remaining })
  return {
    job: toView(getJobRow(jobId)!),
    recovered,
    remaining,
  }
}

export async function resumeStoryboardPipelineJob(
  jobId: number,
  options: { autorun?: boolean; runners?: PipelineRunners } = {},
): Promise<PipelineJobView> {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (optimizingEpisodes.has(row.episodeId)) throw new Error('该集正在优化单镜，请稍后再继续流水线')
  if (row.status === 'done') return toView(row)
  if (runningJobs.has(jobId)) return toView(row)
  const state = parseState(row)
  if (state.scope && state.scopeRolledBack) {
    throw new Error('单段拆分失败后已回滚，请重新拆分本段')
  }
  await interruptStoryboardAuditForEpisode(row.episodeId, '重新拆分，检验作废')
  // 失败/中断的预拆块重新开始，并清掉该块半截骨架
  for (const chunk of state.chunks) {
    if (chunk.status === 'running' || chunk.status === 'failed') {
      const shotStart = chunkStartShot(state.chunks, chunk)
      db.delete(schema.storyboardSkeletons)
        .where(and(
          eq(schema.storyboardSkeletons.jobId, jobId),
          eq(schema.storyboardSkeletons.chunkIndex, chunk.index),
        ))
        .run()
      chunk.status = 'pending'
      chunk.shots = 0
      chunk.error = undefined
      chunk.startedAt = undefined
      chunk.finishedAt = undefined
      void shotStart
    }
  }
  // 修补阶段的半截镜头：把 repairing 重置为 draft，已 validated 的保留
  db.update(schema.storyboardSkeletons)
    .set({ status: 'draft', updatedAt: now() })
    .where(and(
      eq(schema.storyboardSkeletons.jobId, jobId),
      eq(schema.storyboardSkeletons.status, 'repairing'),
    ))
    .run()

  persistState(jobId, state, {
    status: 'pending',
    errorMsg: null,
    finishedAt: null,
    currentShotNumber: null,
  })
  db.update(schema.storyboardPipelineJobs)
    .set({ pauseRequested: 0, runStartedAt: now(), updatedAt: now() })
    .where(eq(schema.storyboardPipelineJobs.id, jobId))
    .run()
  logTaskProgress('StoryboardPipeline', 'resume', {
    jobId,
    episodeId: row.episodeId,
    stage: row.stage,
  })
  if (options.autorun !== false) {
    void runStoryboardPipelineJob(jobId, options.runners).catch(error => {
      logTaskError('StoryboardPipeline', 'run-crashed', {
        jobId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
  return toView(getJobRow(jobId)!)
}

/** 只重跑第四步声音设计：不重新拆分、不重新修补，生成新版本声音计划并重写各镜声音行。 */
export async function rerunStoryboardPipelineSound(
  jobId: number,
  options: { autorun?: boolean; runners?: PipelineRunners } = {},
): Promise<PipelineJobView> {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (['pending', 'running'].includes(String(row.status || '')) || runningJobs.has(jobId)) {
    throw new Error('任务正在进行中，不能重跑声音设计')
  }
  if (optimizingEpisodes.has(row.episodeId)) throw new Error('该集正在优化单镜，请稍后再重跑声音设计')
  const skeletons = skeletonShots(jobId)
  const unfinished = skeletons.filter(item => !['validated', 'skipped'].includes(String(item.status || '')))
  if (unfinished.length) {
    throw new Error(`还有 ${unfinished.length} 镜未通过校验，不能重跑声音设计`)
  }
  const ordinaryShots = liveStoryboards(row.episodeId).filter(item => !item.transitionKind)
  if (!ordinaryShots.length) throw new Error('没有可设计声音的普通分镜')

  const state = parseState(row)
  state.soundPlanId = undefined
  persistState(jobId, state, {
    status: 'pending',
    stage: 'sound',
    soundStatus: 'none',
    soundUnits: 0,
    errorMsg: null,
    finishedAt: null,
    currentShotNumber: null,
  })
  db.update(schema.storyboardPipelineJobs)
    .set({ pauseRequested: 0, runStartedAt: now(), updatedAt: now() })
    .where(eq(schema.storyboardPipelineJobs.id, jobId))
    .run()
  logTaskProgress('StoryboardPipeline', 'sound-rerun', {
    jobId,
    episodeId: row.episodeId,
    shots: ordinaryShots.length,
  })
  if (options.autorun !== false) {
    void runStoryboardPipelineJob(jobId, options.runners).catch(error => {
      logTaskError('StoryboardPipeline', 'sound-rerun-crashed', {
        jobId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
  return toView(getJobRow(jobId)!)
}

export interface OptimizeStoryboardShotResult {
  storyboard_id: number
  shot_number: number
  attempts: number
  warnings: string[]
}

/**
 * 单镜优化：对指定分镜重跑第二段逐镜修补 + 第三段逐镜校验。
 * 不重新拆分、不清理其它分镜；沿用该集最近一次拆分的计划与边界。
 */
export async function optimizeStoryboardShot(
  storyboardId: number,
  options: { runners?: PipelineRunners } = {},
): Promise<OptimizeStoryboardShotResult> {
  const storyboard = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, Number(storyboardId)))
    .get()
  if (!storyboard || storyboard.deletedAt) throw new Error('分镜不存在')
  const episode = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, storyboard.episodeId))
    .get()
  if (!episode) throw new Error('剧集不存在')
  const row = db.select().from(schema.storyboardPipelineJobs)
    .where(eq(schema.storyboardPipelineJobs.episodeId, episode.id))
    .orderBy(desc(schema.storyboardPipelineJobs.id))
    .limit(1)
    .get()
  if (!row) throw new Error('该集还没有分镜拆分记录，请先拆分分镜')
  if (['pending', 'running'].includes(String(row.status || '')) || runningJobs.has(row.id)) {
    throw new Error('流水线正在运行，请稍后再优化')
  }
  if (optimizingEpisodes.has(episode.id)) throw new Error('已有分镜正在优化，请稍后再试')
  const optimizeSkeletons = skeletonShots(row.id)
  const initialSkeleton = optimizeSkeletons
    .find(item => item.storyboardNumber === storyboard.storyboardNumber)
  if (!initialSkeleton) throw new Error('该分镜没有拆分计划，请先重新拆分分镜')
  const optimizeStyleText = await projectStyleText(row.dramaId)
  const previousCharacterIds = optimizeSkeletons
    .filter(item => item.storyboardNumber < storyboard.storyboardNumber)
    .flatMap(item => skeletonCharacterIds(item))
  const initialIntentPlan = ensureSkeletonIntentPlan(
    initialSkeleton,
    optimizeStyleText,
    previousCharacterIds,
    initialSkeleton.storyboardNumber === optimizeSkeletons[0]?.storyboardNumber,
    runParameters(row).narrationForm,
  )

  const previousStoryboard = liveStoryboards(episode.id)
    .filter(item => item.storyboardNumber < storyboard.storyboardNumber)
    .slice(-1)[0]
  const previousFrameAsset = previousStoryboard
    ? db.select().from(schema.assets)
        .where(and(
          eq(schema.assets.storyboardId, previousStoryboard.id),
          eq(schema.assets.category, 'storyboard_frame'),
          isNull(schema.assets.deletedAt),
        ))
        .orderBy(desc(schema.assets.id))
        .get()
    : null
  const previousFrameAnchor = previousStoryboard && previousFrameAsset?.url
    ? { shotNumber: previousStoryboard.storyboardNumber, url: previousFrameAsset.url }
    : null

  const script = String(episode.scriptContent || episode.content || '')
  const novelContent = String(episode.content || '')
  const hasSeparateNovel = Boolean(novelContent.trim()) && novelContent.trim() !== script.trim()
  const sceneText = findSceneTextForExcerpt(script, initialSkeleton.sourceExcerpt)
  const novelSceneText = hasSeparateNovel
    ? findNovelSceneText(novelContent, initialSkeleton.sourceExcerpt)
    : ''
  const params = runParameters(row)
  const maxAttempts = Math.max(1, Number(params.shotMaxAttempts || 3))
  const splitPresetKey = params.splitPresetKey && params.splitPresetKey !== 'inherit'
    ? params.splitPresetKey
    : (episode.breakdownMethod || null)
  const schemeMaxSeconds = getMaxSegmentSeconds(splitPresetKey)
  const previousSound = parseSoundSection(storyboard.videoPrompt)
  const hasPreviousSound = Boolean(previousSound && [
    previousSound.bgm, previousSound.ambience, previousSound.sfx, previousSound.silence,
  ].some(Boolean))
  let lastIssues: string[] = (() => {
    try {
      const parsed = JSON.parse(initialSkeleton.issuesJson || '[]')
      return Array.isArray(parsed) ? parsed.map(String) : []
    } catch {
      return []
    }
  })()

  optimizingEpisodes.add(episode.id)
  logTaskProgress('StoryboardPipeline', 'shot-optimize-start', {
    jobId: row.id,
    episodeId: episode.id,
    shot: storyboard.storyboardNumber,
    storyboardId: storyboard.id,
  })
  try {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const current = db.select().from(schema.storyboardSkeletons)
        .where(eq(schema.storyboardSkeletons.id, initialSkeleton.id))
        .get()
      if (!current) throw new Error('拆分计划已被删除，无法优化')
      const previousShots = liveStoryboards(episode.id)
        .filter(item => item.storyboardNumber < current.storyboardNumber)
        .slice(-2)
        .map(previousShotPayload)
      const nextDrafts = skeletonShots(row.id)
        .filter(item => item.storyboardNumber > current.storyboardNumber && item.status === 'draft')
        .slice(0, 2)
        .map(skeletonPayload)
      const knowledgeIds = stepKnowledgeIds(row, 'shot-repair')
      const requestContext = pipelineContext({
        episodeId: episode.id,
        dramaId: row.dramaId,
        modelOverride: row.model || undefined,
        textConfigId: row.configId || undefined,
        pipelineJobId: row.id,
        pipelineStage: 'repair',
        pipelineStepKey: 'shot-repair',
        ...(knowledgeIds.length ? { pipelineKnowledgeIds: knowledgeIds } : {}),
        ...(splitPresetKey ? { pipelineBreakdownMethod: splitPresetKey } : {}),
        pipelineShotNumber: current.storyboardNumber,
        pipelineSkeleton: skeletonPayload(current),
        pipelinePreviousShots: previousShots,
        pipelineNextDrafts: nextDrafts,
        pipelineSceneText: sceneText,
        pipelineNovelSceneText: novelSceneText,
        pipelineIssues: lastIssues,
      })
      const repairRunId = startStepRun(runStepInput(row, 'shot-repair', 'shot', `shot-${current.storyboardNumber}`, {
        optimize: true,
        storyboardId: storyboard.id,
        attempt: attempt + 1,
        maxAttempts,
        issues: lastIssues,
      }))
      let runnerError: string | null = null
      try {
        await (options.runners?.repair || defaultRepairRunner)({
          jobId: row.id,
          episodeId: episode.id,
          dramaId: row.dramaId,
          skeleton: current,
          previousShots,
          nextDrafts,
          sceneText,
          novelSceneText,
          issues: lastIssues,
          attempt,
          requestContext,
          previousFrameAnchor,
        })
      } catch (error) {
        runnerError = `修补调用失败：${error instanceof Error ? error.message : String(error)}`
        lastIssues = [runnerError]
      }

      const latestSkeleton = db.select().from(schema.storyboardSkeletons)
        .where(eq(schema.storyboardSkeletons.id, current.id))
        .get()
      const saveAttempted = (latestSkeleton?.attempts || 0) > (current.attempts || 0)
      if (!saveAttempted) {
        lastIssues = [...lastIssues, `第 ${current.storyboardNumber} 镜本轮没有执行保存。`]
        finishStepRun(repairRunId, { status: 'failed', issues: lastIssues })
        db.update(schema.storyboardSkeletons).set({
          attempts: attempt + 1,
          issuesJson: JSON.stringify(lastIssues),
          updatedAt: now(),
        }).where(eq(schema.storyboardSkeletons.id, current.id)).run()
        continue
      }

      const fresh = liveStoryboards(episode.id)
        .find(item => item.storyboardNumber === current.storyboardNumber)
      if (!fresh) {
        lastIssues = [...lastIssues, `第 ${current.storyboardNumber} 镜没有保存成稿。`]
        finishStepRun(repairRunId, { status: 'failed', issues: lastIssues })
        continue
      }
      finishStepRun(repairRunId, {
        status: 'passed',
        issues: runnerError ? [runnerError] : [],
        output: { optimize: true, storyboardId: fresh.id, attempt: attempt + 1 },
      })

      const previous = liveStoryboards(episode.id)
        .filter(item => item.storyboardNumber < current.storyboardNumber)
        .slice(-1)[0]
      const validation = validateRepairedShot({
        sourceExcerpt: current.sourceExcerpt,
        planSpeechSegments: skeletonSpeechSegments(current),
        intentPlan: intentPlanFromSkeleton(current) || initialIntentPlan,
        maxAllowedSeconds: schemeMaxSeconds,
        expectedActionStart: current.actionStart,
        expectedActionEnd: current.actionEnd,
        expectedShotType: current.shotType,
        description: fresh.description,
        videoPrompt: fresh.videoPrompt,
        characterIds: storyboardCharacterIds(fresh.id),
        duration: fresh.duration,
        sceneId: fresh.sceneId,
        shotLabel: `第 ${current.storyboardNumber} 镜`,
        previous: previous ? {
          storyboardNumber: previous.storyboardNumber,
          sceneId: previous.sceneId,
          videoPrompt: previous.videoPrompt,
          transition: previous.transition,
          characterIds: storyboardCharacterIds(previous.id),
        } : null,
        transition: fresh.transition,
      })
      const validateRunId = startStepRun(runStepInput(row, 'shot-validate', 'shot', `shot-${current.storyboardNumber}`, {
        optimize: true,
        storyboardId: fresh.id,
        attempt: attempt + 1,
        duration: fresh.duration,
      }))
      if (!validation.errors.length) {
        finishStepRun(validateRunId, {
          status: 'passed',
          issues: validation.warnings,
          output: { optimize: true, warnings: validation.warnings.length, attempt: attempt + 1 },
        })
        if (hasPreviousSound && previousSound) {
          const prompt = setSoundSection(
            fresh.videoPrompt || '',
            previousSound,
            getContentLanguageFromRC(requestContext as RequestContext),
          )
          db.update(schema.storyboards).set({
            videoPrompt: prompt,
            updatedAt: now(),
          }).where(eq(schema.storyboards.id, fresh.id)).run()
        }
        db.update(schema.storyboardSkeletons).set({
          status: 'validated',
          issuesJson: validation.warnings.length ? JSON.stringify(validation.warnings) : null,
          updatedAt: now(),
        }).where(eq(schema.storyboardSkeletons.id, current.id)).run()
        syncJobShotCounts(row.id, String(row.status) === 'failed' && String(row.stage) === 'repair'
          ? {
              status: 'interrupted',
              stage: 'repair',
              currentShotNumber: null,
              errorMsg: '该镜已优化，可继续拆分',
              finishedAt: null,
            }
          : {})
        logTaskSuccess('StoryboardPipeline', 'shot-optimize-done', {
          jobId: row.id,
          episodeId: episode.id,
          shot: current.storyboardNumber,
          storyboardId: fresh.id,
          attempts: attempt + 1,
        })
        return {
          storyboard_id: fresh.id,
          shot_number: current.storyboardNumber,
          attempts: attempt + 1,
          warnings: validation.warnings,
        }
      }
      finishStepRun(validateRunId, {
        status: 'failed',
        issues: validation.errors,
        output: { optimize: true, errors: validation.errors.length, attempt: attempt + 1 },
      })
      lastIssues = validation.errors
      db.update(schema.storyboardSkeletons).set({
        status: 'manual',
        attempts: attempt + 1,
        issuesJson: JSON.stringify(lastIssues),
        updatedAt: now(),
      }).where(eq(schema.storyboardSkeletons.id, current.id)).run()
    }
    db.update(schema.storyboardSkeletons).set({
      status: 'manual',
      attempts: maxAttempts,
      issuesJson: JSON.stringify(lastIssues),
      updatedAt: now(),
    }).where(eq(schema.storyboardSkeletons.id, initialSkeleton.id)).run()
    syncJobShotCounts(row.id, {
      status: 'failed',
      stage: 'repair',
      currentShotNumber: storyboard.storyboardNumber,
      errorMsg: `第 ${storyboard.storyboardNumber} 镜优化未通过：${lastIssues.join('；')}`,
      finishedAt: null,
    })
    throw new Error(`第 ${storyboard.storyboardNumber} 镜优化未通过：${lastIssues.join('；')}`)
  } finally {
    optimizingEpisodes.delete(episode.id)
  }
}

/** 人工跳过当前失败镜：标记问题、记录原因，继续下一镜或进入声音设计。 */
export async function skipStoryboardPipelineShot(
  jobId: number,
  shotNumber: number,
  reason?: string,
  options: { autorun?: boolean; runners?: PipelineRunners } = {},
): Promise<PipelineJobView> {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (optimizingEpisodes.has(row.episodeId)) throw new Error('该集正在优化单镜，请稍后再跳过镜头')
  if (row.status === 'done') throw new Error('任务已完成，不能再跳过镜头')
  const skeleton = db.select().from(schema.storyboardSkeletons)
    .where(and(
      eq(schema.storyboardSkeletons.jobId, jobId),
      eq(schema.storyboardSkeletons.storyboardNumber, Number(shotNumber)),
    ))
    .get()
  if (!skeleton) throw new Error(`第 ${shotNumber} 镜不存在`)
  if (skeleton.status === 'validated') throw new Error(`第 ${shotNumber} 镜已通过，不需要跳过`)
  if (skeleton.status === 'skipped') return toView(row)

  let issues: string[] = []
  try {
    const parsed = JSON.parse(skeleton.issuesJson || '[]')
    issues = Array.isArray(parsed) ? parsed.map(String) : []
  } catch { /* 旧记录没有结构化问题 */ }
  markSkeletonSkipped(row, skeleton, issues, String(reason || '').trim() || '人工跳过并标记问题')

  const state = parseState(row)
  persistState(jobId, state, {
    status: 'running',
    stage: 'repair',
    currentShotNumber: null,
    errorMsg: null,
    finishedAt: null,
  })
  db.update(schema.storyboardPipelineJobs)
    .set({ pauseRequested: 0, runStartedAt: now(), updatedAt: now() })
    .where(eq(schema.storyboardPipelineJobs.id, jobId))
    .run()
  setCurrentStep(jobId, 'shot-repair')
  logTaskProgress('StoryboardPipeline', 'shot-skip-requested', {
    jobId,
    shotNumber,
    reason: reason || '',
  })
  if (options.autorun !== false) {
    void runStoryboardPipelineJob(jobId, options.runners).catch(error => {
      logTaskError('StoryboardPipeline', 'run-crashed', {
        jobId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
  return toView(getJobRow(jobId)!)
}

function chunkStartShot(chunks: PipelineChunkRecord[], chunk: PipelineChunkRecord, base = 1) {
  return base + chunks
    .filter(item => item.index < chunk.index && item.status === 'done')
    .reduce((sum, item) => sum + (item.shots || 0), 0)
}

function pipelineContext(values: AgentRequestContextValues) {
  return buildAgentRequestContext(values)
}

async function runSkeletonStage(
  row: PipelineJobRow,
  state: PipelineState,
  runners: Required<Pick<PipelineRunners, 'skeleton'>>,
) {
  const episode = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, row.episodeId))
    .get()
  const params = runParameters(row)
  const splitPresetKey = params.splitPresetKey && params.splitPresetKey !== 'inherit'
    ? params.splitPresetKey
    : (episode?.breakdownMethod || null)
  const maxSegmentSeconds = getMaxSegmentSeconds(splitPresetKey)
  // 第一次进入预拆：清掉本任务旧骨架；续拆时保留已完成块。
  // 规划器在任务首次进入预拆时锁定，续跑不会被全局开关中途切换。
  if (!state.skeletonsInitialized) {
    db.delete(schema.storyboardSkeletons).where(eq(schema.storyboardSkeletons.jobId, row.id)).run()
    for (const chunk of state.chunks) {
      chunk.status = 'pending'
      chunk.shots = 0
      chunk.error = undefined
    }
    state.skeletonsInitialized = true
    state.plannerMode = isStoryboardV2ProductionEnabled() ? 'v2' : 'v1'
    persistState(row.id, state, { status: 'running' })
  }
  const useV2Production = state.plannerMode === 'v2'
  const v2CoveragePreset = useV2Production ? getActiveV2CoveragePreset() : null
  const v2TimingProfiles = useV2Production ? await collectVoiceTimingProfiles(row.dramaId) : null
  for (const chunk of state.chunks) {
    if (chunk.status === 'done') continue
    const fresh = getJobRow(row.id)
    if (fresh?.pauseRequested) {
      persistState(row.id, state, { status: 'interrupted', errorMsg: '已暂停，可继续', finishedAt: null })
      return false
    }
    if (wallClockExceeded(row, params)) {
      persistState(row.id, state, { status: 'interrupted', errorMsg: budgetMessage(params), finishedAt: null })
      return false
    }
    chunk.status = 'running'
    chunk.startedAt = now()
    chunk.error = undefined
    chunk.shots = 0
    persistState(row.id, state, { status: 'running', errorMsg: null })
    const shotStart = chunkStartShot(state.chunks, chunk, state.scope?.shotNumberBase || 1)
    const allHistory = skeletonShots(row.id).filter(item => item.storyboardNumber < shotStart)
    const previousDrafts = allHistory.slice(-2).map(skeletonPayload)
    const previousSkeleton = allHistory[allHistory.length - 1]
    const sceneGroups = await getCanonicalSceneGroups(row.dramaId)
    const sceneContracts = await getSceneContractMap(row.dramaId)
    const characters = db.select({ id: schema.characters.id, name: schema.characters.name })
      .from(schema.characters)
      .where(and(eq(schema.characters.dramaId, row.dramaId), isNull(schema.characters.deletedAt)))
      .all()
    const props = db.select({ id: schema.props.id, name: schema.props.name })
      .from(schema.props)
      .where(and(eq(schema.props.dramaId, row.dramaId), isNull(schema.props.deletedAt)))
      .all()
    const previousShot = previousSkeleton ? {
      shotNumber: previousSkeleton.storyboardNumber,
      sceneId: previousSkeleton.sceneId,
      location: previousSkeleton.location,
      time: previousSkeleton.time,
      screenLeft: previousSkeleton.screenLeft,
      screenRight: previousSkeleton.screenRight,
      axisSide: previousSkeleton.axisSide,
      landmarkSide: previousSkeleton.landmarkSide,
    } : state.scope?.previousStoryboard ? {
      shotNumber: state.scope.previousStoryboard.storyboardNumber,
      sceneId: state.scope.previousStoryboard.sceneId,
      location: state.scope.previousStoryboard.location,
      time: state.scope.previousStoryboard.time,
      screenLeft: state.scope.previousStoryboard.screenLeft,
      screenRight: state.scope.previousStoryboard.screenRight,
      axisSide: state.scope.previousStoryboard.axisSide,
      landmarkSide: state.scope.previousStoryboard.landmarkSide,
    } : null
    const planned = planProductionStoryboardShots({
      script: chunk.script,
      shotStart,
      sceneGroups,
      characters,
      props,
      previousShot,
      sceneContracts,
      minDuration: 6,
      maxDuration: maxSegmentSeconds,
      silentDuration: params.silentShotSeconds,
      narrationForm: params.narrationForm,
    }, {
      useV2: useV2Production,
      timingProfiles: v2TimingProfiles || undefined,
      coveragePreset: v2CoveragePreset || undefined,
    })
    if (!planned.shots.length) {
      persistState(row.id, state, {
        status: 'failed',
        errorMsg: `第 ${chunk.index + 1}/${state.chunks.length} 段没有可拆分的台词或动作节拍`,
      })
      return false
    }
    logTaskProgress('StoryboardPipeline', 'skeleton-plan', {
      jobId: row.id,
      chunk: `${chunk.index + 1}/${state.chunks.length}`,
      shots: planned.shots.length,
      coverage: Number(planned.coverage.toFixed(3)),
      shotStart,
      planner: useV2Production ? 'v2' : 'v1',
    })
    if (useV2Production) {
      const splitRunId = startStepRun(runStepInput(row, 'skeleton-split', 'chunk', `chunk-${chunk.index}`, {
        label: chunk.label,
        chars: nonWsLength(chunk.script),
        shotStart,
        attempt: 1,
        planner: 'v2',
        directSkeletons: true,
      }))
      if (planned.coverage < params.excerptRejectRatio) {
        const issue = `本段 V2 骨架只覆盖了约 ${(planned.coverage * 100).toFixed(0)}% 的原文，低于拒收阈值 ${(params.excerptRejectRatio * 100).toFixed(0)}%。`
        finishStepRun(splitRunId, { status: 'failed', issues: [issue] })
        persistState(row.id, state, { status: 'failed', errorMsg: issue })
        return false
      }
      const characterIdByName = new Map(characters.map(character => [character.name, character.id]))
      const groups = sceneGroups || []
      const ts = now()
      const rows = planned.shots.map(shot => {
        const ids = [...new Set([shot.speaker, ...(shot.subjects || [])].filter(Boolean))]
          .map(name => characterIdByName.get(String(name)))
          .filter((id): id is number => typeof id === 'number')
        const sceneId = shot.sceneId ?? groups.find(group => group.name === shot.location)?.canonicalId ?? null
        return {
          jobId: row.id,
          episodeId: row.episodeId,
          dramaId: row.dramaId,
          chunkIndex: chunk.index,
          storyboardNumber: shot.storyboardNumber,
          sceneId,
          title: shot.titleHint,
          location: shot.location,
          time: shot.time,
          characterIds: JSON.stringify(ids),
          propIds: JSON.stringify([]),
          duration: shot.duration,
          transition: shot.transition || 'cut',
          continuity: '',
          actionStart: shot.actionStart,
          actionEnd: shot.actionEnd,
          coverageType: shot.coverageType,
          shotType: shot.shotType,
          subject: shot.subject,
          planUnitId: shot.longTakeUnitId || null,
          beatPlanJson: JSON.stringify(shot.beats || []),
          actionArcJson: JSON.stringify(shot.actionArc || null),
          speechRequirementJson: null,
          narrativeRunJson: null,
          speechSegmentsJson: JSON.stringify(shot.speechSegments || []),
          boundaryType: shot.boundaryType,
          boundaryWord: shot.boundaryWord,
          boundaryOutJson: JSON.stringify({}),
          screenLeft: shot.screenLeft,
          screenRight: shot.screenRight,
          axisSide: shot.axisSide,
          landmarkSide: shot.landmarkSide,
          intentType: null,
          narrationJson: null,
          actionPlanJson: null,
          planVersion: 2,
          actionSummary: shot.summaryHint || shot.sourceExcerpt.slice(0, 80),
          sourceExcerpt: shot.sourceExcerpt,
          status: 'draft',
          createdAt: ts,
          updatedAt: ts,
        }
      })
      if (rows.length) db.insert(schema.storyboardSkeletons).values(rows).run()
      chunk.status = 'done'
      chunk.shots = rows.length
      chunk.finishedAt = ts
      const totalShots = skeletonShots(row.id).length
      persistState(row.id, state, { status: 'running', totalShots, errorMsg: null })
      finishStepRun(splitRunId, {
        status: 'passed',
        output: { shots: rows.length, coverage: planned.coverage, planner: 'v2', direct: true },
      })
      logTaskSuccess('StoryboardPipeline', 'skeleton-v2-direct-done', {
        jobId: row.id,
        chunk: `${chunk.index + 1}/${state.chunks.length}`,
        shots: rows.length,
        coverage: Number(planned.coverage.toFixed(3)),
      })
      continue
    }
    let chunkDone = false
    let lastError = ''
    for (let blockAttempt = 1; blockAttempt <= params.blockMaxAttempts; blockAttempt += 1) {
      if (wallClockExceeded(row, params)) {
        persistState(row.id, state, { status: 'interrupted', errorMsg: budgetMessage(params), finishedAt: null })
        return false
      }
      const chunkState = {
        replaced: false,
        nextShot: shotStart,
        saved: 0,
        excerptCursor: 0,
        plannedShots: planned.shots,
      }
      const knowledgeIds = stepKnowledgeIds(row, 'skeleton-split')
      const requestContext = pipelineContext({
        episodeId: row.episodeId,
        dramaId: row.dramaId,
        modelOverride: row.model || undefined,
        textConfigId: row.configId || undefined,
        pipelineJobId: row.id,
        pipelineStage: 'skeleton',
        pipelineStepKey: 'skeleton-split',
        ...(knowledgeIds.length ? { pipelineKnowledgeIds: knowledgeIds } : {}),
        ...(splitPresetKey ? { pipelineBreakdownMethod: splitPresetKey } : {}),
        pipelineChunkScript: chunk.script,
        pipelineChunkIndex: chunk.index,
        pipelineChunkTotal: state.chunks.length,
        pipelineChunkLabel: chunk.label,
        pipelineChunkShotStart: shotStart,
        pipelineChunkState: chunkState,
        pipelinePreviousShots: previousDrafts,
      })
      const splitRunId = startStepRun(runStepInput(row, 'skeleton-split', 'chunk', `chunk-${chunk.index}`, {
        label: chunk.label,
        chars: nonWsLength(chunk.script),
        shotStart,
        attempt: blockAttempt,
        maxSegmentSeconds,
      }))
      try {
        logTaskProgress('StoryboardPipeline', 'skeleton-chunk-start', {
          jobId: row.id,
          chunk: `${chunk.index + 1}/${state.chunks.length}`,
          label: chunk.label,
          shotStart,
          attempt: blockAttempt,
        })
        await runners.skeleton({
          jobId: row.id,
          episodeId: row.episodeId,
          dramaId: row.dramaId,
          chunk,
          totalChunks: state.chunks.length,
          shotStart,
          baseMessage: row.message,
          maxSegmentSeconds,
          previousDrafts,
          plannedShots: planned.shots,
          narrationForm: params.narrationForm,
          requestContext,
        })
        if (chunkState.saved <= 0) throw new Error('本段没有保存任何分镜骨架（模型可能只回复了文字）')
        const chunkSkeletons = skeletonShots(row.id)
          .filter(item => item.chunkIndex === chunk.index)
        const excerptChars = chunkSkeletons.reduce((sum, item) => sum + nonWsLength(item.sourceExcerpt), 0)
        const coverage = nonWsLength(chunk.script) ? excerptChars / nonWsLength(chunk.script) : 1
        const gateRunId = startStepRun(runStepInput(row, 'skeleton-gate', 'chunk', `chunk-${chunk.index}`, {
          coverage,
          shotStart,
          excerptRejectRatio: params.excerptRejectRatio,
          excerptWarnRatio: params.excerptWarnRatio,
        }))
        if (coverage < params.excerptRejectRatio) {
          const issue = `本段骨架只覆盖了约 ${(coverage * 100).toFixed(0)}% 的原文，低于拒收阈值 ${(params.excerptRejectRatio * 100).toFixed(0)}%。`
          finishStepRun(gateRunId, { status: 'failed', issues: [issue] })
          throw new Error(issue)
        }
        const gateIssues = coverage < params.excerptWarnRatio
          ? [`本段摘录覆盖率 ${(coverage * 100).toFixed(0)}%，低于警告阈值 ${(params.excerptWarnRatio * 100).toFixed(0)}%。`]
          : []
        finishStepRun(gateRunId, { status: 'passed', issues: gateIssues, output: { coverage } })
        finishStepRun(splitRunId, {
          status: 'passed',
          output: { shots: chunkState.saved, coverage, attempt: blockAttempt },
        })
        chunk.shots = chunkState.saved
        chunk.status = 'done'
        chunk.finishedAt = now()
        const totalShots = skeletonShots(row.id).length
        persistState(row.id, state, {
          status: 'running',
          totalShots,
          errorMsg: null,
        })
        logTaskSuccess('StoryboardPipeline', 'skeleton-chunk-done', {
          jobId: row.id,
          chunk: `${chunk.index + 1}/${state.chunks.length}`,
          shots: chunk.shots,
          totalShots,
          attempt: blockAttempt,
        })
        chunkDone = true
        break
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
        finishStepRun(splitRunId, { status: 'failed', issues: [lastError] })
        db.delete(schema.storyboardSkeletons)
          .where(and(
            eq(schema.storyboardSkeletons.jobId, row.id),
            eq(schema.storyboardSkeletons.chunkIndex, chunk.index),
          ))
          .run()
        chunk.shots = 0
        if (blockAttempt < params.blockMaxAttempts) {
          logTaskWarn('StoryboardPipeline', 'skeleton-chunk-retry', {
            jobId: row.id,
            chunk: chunk.index + 1,
            attempt: blockAttempt,
            maxAttempts: params.blockMaxAttempts,
            error: lastError,
          })
          continue
        }
        break
      }
    }
    if (!chunkDone) {
      chunk.status = 'failed'
      chunk.error = lastError
      chunk.finishedAt = now()
      chunk.shots = 0
      persistState(row.id, state, {
        status: 'failed',
        errorMsg: `第 ${chunk.index + 1}/${state.chunks.length} 段预拆失败：${lastError}`,
      })
      logTaskError('StoryboardPipeline', 'skeleton-chunk-failed', {
        jobId: row.id,
        chunk: `${chunk.index + 1}/${state.chunks.length}`,
        error: lastError,
      })
      emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
      return false
    }
  }
  const skeletons = skeletonShots(row.id)
  if (!skeletons.length) {
    persistState(row.id, state, { status: 'failed', errorMsg: '预拆没有产出任何分镜骨架' })
    return false
  }
  const coverage = getEpisodeCoverage(row.episodeId, params.coverageFloorRatio, skeletons.length, splitPresetKey)
  const coverageGateRun = startStepRun(runStepInput(row, 'skeleton-gate', 'episode', 'episode', {
    coverage,
    coverageGateEnabled: params.coverageGateEnabled,
    coverageFloorRatio: params.coverageFloorRatio,
    segmentKey: state.scope?.segmentKey,
  }))
  if (!state.scope && params.coverageGateEnabled && coverage && coverage.floor > 0 && !coverage.ok) {
    const issue = `整集只有 ${coverage.actual} 个分镜，低于方案下限 ${coverage.floor} 个（单段最长 ${coverage.maxSegmentSeconds} 秒，覆盖比例 ${params.coverageFloorRatio}）。`
    logTaskError('StoryboardPipeline', 'coverage-gate-failed', {
      jobId: row.id,
      episodeId: row.episodeId,
      coverage,
      coverageFloorRatio: params.coverageFloorRatio,
    })
    finishStepRun(coverageGateRun, { status: 'failed', issues: [issue], output: { coverage } })
    persistState(row.id, state, {
      status: 'failed',
      stage: 'skeleton',
      errorMsg: issue,
    })
    emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
    return false
  }
  finishStepRun(coverageGateRun, { status: 'passed', output: { coverage } })
  setCurrentStep(row.id, 'shot-intent-plan')
  persistState(row.id, state, {
    status: 'running',
    stage: 'intent',
    totalShots: skeletons.length,
    repairedShots: skeletons.filter(item => ['repaired', 'validated'].includes(item.status)).length,
    validatedShots: skeletons.filter(item => item.status === 'validated').length,
    errorMsg: null,
  })
  logTaskSuccess('StoryboardPipeline', 'skeleton-stage-done', {
    jobId: row.id,
    shots: skeletons.length,
    coverage: coverage ? { actual: coverage.actual, floor: coverage.floor, ok: coverage.ok } : null,
  })
  return true
}

async function runIntentPlanStage(
  row: PipelineJobRow,
  state: PipelineState,
) {
  const skeletons = skeletonShots(row.id)
  if (!skeletons.length) {
    persistState(row.id, state, { status: 'failed', errorMsg: '意图计划没有可处理的骨架' })
    return false
  }
  setCurrentStep(row.id, 'shot-intent-plan')
  persistState(row.id, state, { status: 'running', stage: 'intent', errorMsg: null })
  const styleText = await projectStyleText(row.dramaId)
  const params = runParameters(row)
  const seenCharacterIds: number[] = []
  const openingShotNumber = skeletons[0]?.storyboardNumber
  for (const skeleton of skeletons) {
    if (!['validated', 'skipped'].includes(skeleton.status)) {
      const plan = computeIntentPlan(
        skeleton,
        styleText,
        seenCharacterIds,
        skeleton.storyboardNumber === openingShotNumber,
        params.narrationForm,
      )
      const runId = startStepRun(runStepInput(row, 'shot-intent-plan', 'shot', `shot-${skeleton.storyboardNumber}`, {
        intent: plan.intent,
        narrationMode: plan.narration.mode,
        actionCategory: plan.action.category,
      }))
      try {
        const issues: string[] = []
        if (plan.narration.overflow) {
          issues.push(`第 ${skeleton.storyboardNumber} 镜原文旁白超出 ${plan.narration.budgetChars} 字预算，修补时需按原文标点拆到相邻镜。`)
        }
        persistIntentPlan(skeleton, plan)
        finishStepRun(runId, { status: 'passed', issues, output: { intent: plan.intent, tags: plan.tags } })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        finishStepRun(runId, { status: 'failed', issues: [message] })
        persistState(row.id, state, { status: 'failed', errorMsg: `意图计划失败：${message}` })
        return false
      }
    }
    seenCharacterIds.push(...skeletonCharacterIds(skeleton))
  }
  const silentEntries = buildSilentRunEntries(skeletons, styleText, params.narrationForm)
  const silentGateRunId = startStepRun(runStepInput(row, 'shot-intent-plan', 'episode', 'silent-run-gate', {
    shots: silentEntries.length,
  }))
  const silentIssues = validateSilentRuns(silentEntries, params.maxSilentRun, params.silentShotSeconds)
  if (silentIssues.length) {
    finishStepRun(silentGateRunId, { status: 'failed', issues: silentIssues })
    persistState(row.id, state, {
      status: 'failed',
      errorMsg: `连续无声门禁未通过：${silentIssues.join('；')}`,
    })
    return false
  }
  finishStepRun(silentGateRunId, { status: 'passed' })
  setCurrentStep(row.id, 'shot-repair')
  persistState(row.id, state, {
    status: 'running',
    stage: 'repair',
    errorMsg: null,
  })
  logTaskSuccess('StoryboardPipeline', 'intent-plan-stage-done', {
    jobId: row.id,
    shots: skeletons.length,
  })
  return true
}

async function runRepairStage(
  row: PipelineJobRow,
  state: PipelineState,
  runners: Required<Pick<PipelineRunners, 'repair'>>,
) {
  const episode = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, row.episodeId))
    .get()
  if (!episode) throw new Error('剧集不存在')
  const script = String(episode.scriptContent || episode.content || '')
  const novelContent = String(episode.content || '')
  const hasSeparateNovel = Boolean(novelContent.trim()) && novelContent.trim() !== script.trim()
  const params = runParameters(row)
  const autoSkipAfter = Math.max(0, Number(params.autoSkipAfterAttempts || 0))
  const maxAttempts = autoSkipAfter > 0
    ? Math.min(params.shotMaxAttempts, autoSkipAfter)
    : params.shotMaxAttempts
  const splitPresetKey = params.splitPresetKey && params.splitPresetKey !== 'inherit'
    ? params.splitPresetKey
    : (episode.breakdownMethod || null)
  const schemeMaxSeconds = getMaxSegmentSeconds(splitPresetKey)
  const styleText = await projectStyleText(row.dramaId)
  if (!state.storyboardsCleared) {
    if (!state.scope) clearEpisodeStoryboards(row.episodeId)
    state.storyboardsCleared = true
    persistState(row.id, state, { status: 'running', stage: 'repair' })
    emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
  }

  const skeletons = skeletonShots(row.id)
  const openingShotNumber = skeletons[0]?.storyboardNumber
  const gateEntries = buildSilentRunEntries(skeletons, styleText, params.narrationForm)
  const gateIssues = validateSilentRuns(gateEntries, params.maxSilentRun, params.silentShotSeconds)
  if (gateIssues.length) {
    persistState(row.id, state, {
      status: 'failed',
      errorMsg: `连续无声门禁未通过，需要重新拆分：${gateIssues.join('；')}`,
    })
    logTaskError('StoryboardPipeline', 'silent-run-gate-failed', {
      jobId: row.id,
      episodeId: row.episodeId,
      issues: gateIssues,
    })
    return false
  }
  for (const skeleton of skeletons) {
    if (['validated', 'skipped'].includes(skeleton.status)) continue
    const fresh = getJobRow(row.id)
    if (fresh?.pauseRequested) {
      persistState(row.id, state, { status: 'interrupted', errorMsg: '已暂停，可继续', finishedAt: null })
      return false
    }
    if (wallClockExceeded(row, params)) {
      persistState(row.id, state, { status: 'interrupted', errorMsg: budgetMessage(params), finishedAt: null })
      return false
    }
    persistState(row.id, state, {
      status: 'running',
      stage: 'repair',
      currentShotNumber: skeleton.storyboardNumber,
      errorMsg: null,
    })
    const sceneText = findSceneTextForExcerpt(script, skeleton.sourceExcerpt)
    const novelSceneText = hasSeparateNovel ? findNovelSceneText(novelContent, skeleton.sourceExcerpt) : ''
    const previousCharacterIds = skeletons
      .filter(item => item.storyboardNumber < skeleton.storyboardNumber)
      .flatMap(item => skeletonCharacterIds(item))
    const skeletonIntentPlan = ensureSkeletonIntentPlan(
      skeleton,
      styleText,
      previousCharacterIds,
      skeleton.storyboardNumber === openingShotNumber,
      params.narrationForm,
    )
    let attempt = skeleton.attempts || 0
    let lastIssues: string[] = []
    let passed = false

    // 人工已修过的镜头：先校验现有成稿
    if (skeleton.status === 'manual' && skeleton.storyboardId) {
      const existing = db.select().from(schema.storyboards)
        .where(eq(schema.storyboards.id, skeleton.storyboardId))
        .get()
      if (existing && !existing.deletedAt) {
        const previous = repairPreviousStoryboards(row, state, skeleton).slice(-1)[0]
        const validation = validateRepairedShot({
          sourceExcerpt: skeleton.sourceExcerpt,
          planSpeechSegments: skeletonSpeechSegments(skeleton),
          intentPlan: skeletonIntentPlan,
          maxAllowedSeconds: schemeMaxSeconds,
          expectedActionStart: skeleton.actionStart,
          expectedActionEnd: skeleton.actionEnd,
          expectedShotType: skeleton.shotType,
          description: existing.description,
          videoPrompt: existing.videoPrompt,
          characterIds: storyboardCharacterIds(existing.id),
          duration: existing.duration,
          sceneId: existing.sceneId,
          shotLabel: `第 ${skeleton.storyboardNumber} 镜`,
          previous: previous ? {
            storyboardNumber: previous.storyboardNumber,
            sceneId: previous.sceneId,
            videoPrompt: previous.videoPrompt,
            transition: previous.transition,
            characterIds: storyboardCharacterIds(previous.id),
          } : null,
          transition: existing.transition,
        })
        const manualValidateRun = startStepRun(runStepInput(row, 'shot-validate', 'shot', `shot-${skeleton.storyboardNumber}`, {
          manual: true,
          attempt: 0,
        }))
        if (!validation.errors.length) {
          finishStepRun(manualValidateRun, { status: 'passed', issues: validation.warnings, output: { manual: true } })
          markSkeletonValidated(row, skeleton, validation.warnings)
          passed = true
        } else {
          finishStepRun(manualValidateRun, { status: 'failed', issues: validation.errors, output: { manual: true } })
          lastIssues = validation.errors
          attempt = 0
          db.update(schema.storyboardSkeletons).set({
            status: 'repairing',
            attempts: 0,
            issuesJson: JSON.stringify(lastIssues),
            updatedAt: now(),
          }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
        }
      }
    }

    while (!passed && attempt < maxAttempts) {
      if (wallClockExceeded(row, params)) {
        persistState(row.id, state, { status: 'interrupted', errorMsg: budgetMessage(params), finishedAt: null })
        return false
      }
      const current = db.select().from(schema.storyboardSkeletons)
        .where(eq(schema.storyboardSkeletons.id, skeleton.id))
        .get()!
      const currentIntentPlan = intentPlanFromSkeleton(current) || skeletonIntentPlan
      const previousShots = repairPreviousStoryboards(row, state, skeleton).map(previousShotPayload)
      const nextDrafts = skeletons
        .filter(item => item.storyboardNumber > skeleton.storyboardNumber && item.status === 'draft')
        .slice(0, 2)
        .map(skeletonPayload)
      const knowledgeIds = stepKnowledgeIds(row, 'shot-repair')
      const requestContext = pipelineContext({
        episodeId: row.episodeId,
        dramaId: row.dramaId,
        modelOverride: row.model || undefined,
        textConfigId: row.configId || undefined,
        pipelineJobId: row.id,
        pipelineStage: 'repair',
        pipelineStepKey: 'shot-repair',
        pipelineSegmentSplit: Boolean(state.scope),
        ...(knowledgeIds.length ? { pipelineKnowledgeIds: knowledgeIds } : {}),
        ...(splitPresetKey ? { pipelineBreakdownMethod: splitPresetKey } : {}),
        pipelineShotNumber: skeleton.storyboardNumber,
        pipelineSkeleton: skeletonPayload(current),
        pipelinePreviousShots: previousShots,
        pipelineNextDrafts: nextDrafts,
        pipelineSceneText: sceneText,
        pipelineNovelSceneText: novelSceneText,
        pipelineIssues: lastIssues,
      })
      const repairRunId = startStepRun(runStepInput(row, 'shot-repair', 'shot', `shot-${skeleton.storyboardNumber}`, {
        attempt: attempt + 1,
        maxAttempts,
        issues: lastIssues,
        sceneTextChars: nonWsLength(sceneText),
        previousShots: previousShots.length,
        nextDrafts: nextDrafts.length,
      }))
      let runnerError: string | null = null
      try {
        logTaskProgress('StoryboardPipeline', 'shot-repair-start', {
          jobId: row.id,
          shot: skeleton.storyboardNumber,
          attempt: attempt + 1,
          issues: lastIssues.length,
        })
        await runners.repair({
          jobId: row.id,
          episodeId: row.episodeId,
          dramaId: row.dramaId,
          skeleton: current,
          previousShots,
          nextDrafts,
          sceneText,
          novelSceneText,
          issues: lastIssues,
          attempt,
          requestContext,
        })
      } catch (error) {
        runnerError = `修补调用失败：${error instanceof Error ? error.message : String(error)}`
        lastIssues = [runnerError]
        finishStepRun(repairRunId, { status: 'failed', issues: [runnerError] })
      }

      const latestSkeleton = db.select().from(schema.storyboardSkeletons)
        .where(eq(schema.storyboardSkeletons.id, skeleton.id))
        .get()
      const saveAttempted = (latestSkeleton?.attempts || 0) > (current.attempts || 0)
      if (!saveAttempted) {
        lastIssues = [...lastIssues, `第 ${skeleton.storyboardNumber} 镜本轮没有执行保存。`]
        finishStepRun(repairRunId, { status: 'failed', issues: lastIssues })
        attempt += 1
        db.update(schema.storyboardSkeletons).set({
          attempts: attempt,
          issuesJson: JSON.stringify(lastIssues),
          updatedAt: now(),
        }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
        if (attempt < maxAttempts) {
          logTaskWarn('StoryboardPipeline', 'shot-repair-retry', {
            jobId: row.id,
            shot: skeleton.storyboardNumber,
            nextAttempt: attempt + 1,
            issues: lastIssues.join('；'),
          })
        }
        continue
      }

      const storyboard = liveStoryboards(row.episodeId)
        .find(item => item.storyboardNumber === skeleton.storyboardNumber)
      finishStepRun(repairRunId, {
        status: storyboard ? 'passed' : 'failed',
        issues: storyboard ? [] : lastIssues,
        output: { saved: Boolean(storyboard), attempt: attempt + 1 },
      })
      if (!storyboard) {
        lastIssues = [...lastIssues, `第 ${skeleton.storyboardNumber} 镜没有保存成稿。`]
      } else {
        const previous = repairPreviousStoryboards(row, state, skeleton).slice(-1)[0]
        const validation = validateRepairedShot({
          sourceExcerpt: skeleton.sourceExcerpt,
          planSpeechSegments: skeletonSpeechSegments(skeleton),
          intentPlan: currentIntentPlan,
          maxAllowedSeconds: schemeMaxSeconds,
          expectedActionStart: skeleton.actionStart,
          expectedActionEnd: skeleton.actionEnd,
          expectedShotType: skeleton.shotType,
          description: storyboard.description,
          videoPrompt: storyboard.videoPrompt,
          characterIds: storyboardCharacterIds(storyboard.id),
          duration: storyboard.duration,
          sceneId: storyboard.sceneId,
          shotLabel: `第 ${skeleton.storyboardNumber} 镜`,
          previous: previous ? {
            storyboardNumber: previous.storyboardNumber,
            sceneId: previous.sceneId,
            videoPrompt: previous.videoPrompt,
            transition: previous.transition,
            characterIds: storyboardCharacterIds(previous.id),
          } : null,
          transition: storyboard.transition,
        })
        const validateRunId = startStepRun(runStepInput(row, 'shot-validate', 'shot', `shot-${skeleton.storyboardNumber}`, {
          attempt: attempt + 1,
          duration: storyboard.duration,
        }))
        if (!validation.errors.length) {
          finishStepRun(validateRunId, {
            status: 'passed',
            issues: validation.warnings,
            output: { warnings: validation.warnings.length, attempt: attempt + 1 },
          })
          markSkeletonValidated(row, skeleton, validation.warnings)
          passed = true
          break
        }
        finishStepRun(validateRunId, {
          status: 'failed',
          issues: validation.errors,
          output: { errors: validation.errors.length, attempt: attempt + 1 },
        })
        lastIssues = validation.errors
        db.update(schema.storyboardSkeletons).set({
          status: 'repairing',
          issuesJson: JSON.stringify(lastIssues),
          updatedAt: now(),
        }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
      }
      attempt += 1
      db.update(schema.storyboardSkeletons).set({
        attempts: attempt,
        updatedAt: now(),
      }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
      if (attempt < maxAttempts) {
        logTaskWarn('StoryboardPipeline', 'shot-repair-retry', {
          jobId: row.id,
          shot: skeleton.storyboardNumber,
          nextAttempt: attempt + 1,
          issues: lastIssues.join('；'),
        })
      }
    }

    if (!passed) {
      if (autoSkipAfter > 0) {
        markSkeletonSkipped(
          row,
          skeleton,
          lastIssues,
          `自动跳过：连续 ${maxAttempts} 次修补未通过（阈值 ${autoSkipAfter} 次）。`,
        )
        persistState(row.id, state, {
          status: 'running',
          stage: 'repair',
          failedShots: 0,
          currentShotNumber: null,
          errorMsg: null,
        })
        continue
      }
      db.update(schema.storyboardSkeletons).set({
        status: 'manual',
        issuesJson: JSON.stringify(lastIssues),
        updatedAt: now(),
      }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
      persistState(row.id, state, {
        status: 'failed',
        failedShots: 1,
        currentShotNumber: skeleton.storyboardNumber,
        errorMsg: `第 ${skeleton.storyboardNumber} 镜连续 ${maxAttempts} 次修补仍未通过，已停下等待人工。${lastIssues.join('；')}`,
      })
      logTaskError('StoryboardPipeline', 'shot-manual', {
        jobId: row.id,
        shot: skeleton.storyboardNumber,
        issues: lastIssues.join('；'),
      })
      emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
      return false
    }
  }

  const updated = skeletonShots(row.id)
  persistState(row.id, state, {
    status: 'running',
    stage: 'sound',
    totalShots: updated.length,
    repairedShots: updated.filter(item => ['repaired', 'validated'].includes(item.status)).length,
    validatedShots: updated.filter(item => item.status === 'validated').length,
    failedShots: 0,
    currentShotNumber: null,
    soundStatus: 'running',
    errorMsg: null,
  })
  logTaskSuccess('StoryboardPipeline', 'repair-stage-done', {
    jobId: row.id,
    shots: updated.length,
  })
  emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
  return true
}

function markSkeletonSkipped(row: PipelineJobRow, skeleton: SkeletonRow, issues: string[], reason: string) {
  const ts = now()
  const allIssues = [...new Set([reason, ...issues.filter(Boolean)])]
  db.update(schema.storyboardSkeletons).set({
    status: 'skipped',
    issuesJson: JSON.stringify(allIssues),
    updatedAt: ts,
  }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
  const stepRun = startStepRun(runStepInput(row, 'shot-validate', 'shot', `shot-${skeleton.storyboardNumber}`, {
    skipped: true,
    reason,
  }))
  finishStepRun(stepRun, { status: 'skipped', issues: allIssues })
  logTaskWarn('StoryboardPipeline', 'shot-skipped', {
    jobId: row.id,
    shot: skeleton.storyboardNumber,
    reason,
    issues: allIssues.join('；'),
  })
  emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
}

function syncJobShotCounts(jobId: number, patch: Partial<Pick<PipelineJobRow,
  'status' | 'stage' | 'currentShotNumber' | 'errorMsg' | 'finishedAt'>> = {}) {
  const updated = skeletonShots(jobId)
  db.update(schema.storyboardPipelineJobs).set({
    repairedShots: updated.filter(item => ['repaired', 'validated'].includes(String(item.status))).length,
    validatedShots: updated.filter(item => item.status === 'validated').length,
    failedShots: updated.some(item => item.status === 'manual') ? 1 : 0,
    updatedAt: now(),
    ...patch,
  }).where(eq(schema.storyboardPipelineJobs.id, jobId)).run()
}

function markSkeletonValidated(row: PipelineJobRow, skeleton: SkeletonRow, warnings: string[]) {  const ts = now()
  db.update(schema.storyboardSkeletons).set({
    status: 'validated',
    issuesJson: warnings.length ? JSON.stringify(warnings) : null,
    updatedAt: ts,
  }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
  const updated = skeletonShots(row.id)
  db.update(schema.storyboardPipelineJobs).set({
    repairedShots: updated.filter(item => ['repaired', 'validated'].includes(item.status)).length,
    validatedShots: updated.filter(item => item.status === 'validated').length,
    errorMsg: null,
    updatedAt: ts,
  }).where(eq(schema.storyboardPipelineJobs.id, row.id)).run()
  logTaskSuccess('StoryboardPipeline', 'shot-validated', {
    jobId: row.id,
    shot: skeleton.storyboardNumber,
    warnings: warnings.length,
  })
}

async function runSoundStage(
  row: PipelineJobRow,
  state: PipelineState,
  runners: Required<Pick<PipelineRunners, 'sound'>>,
) {
  const shots = liveStoryboards(row.episodeId).filter(item => !item.transitionKind)
  if (!shots.length) throw new Error('没有可设计声音的普通分镜')
  const params = runParameters(row)
  const episode = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, row.episodeId))
    .get()
  const splitPresetKey = params.splitPresetKey && params.splitPresetKey !== 'inherit'
    ? params.splitPresetKey
    : (episode?.breakdownMethod || null)
  const intentByShot = new Map(skeletonShots(row.id).map(item => [item.storyboardNumber, item.intentType]))
  const shotsPayload = shots.map(shot => ({
    shot_number: shot.storyboardNumber,
    storyboard_id: shot.id,
    scene_id: shot.sceneId,
    location: shot.location || '',
    time: shot.time || '',
    duration: shot.duration || 0,
    transition: shot.transition || 'cut',
    description: shot.description || '',
    has_dialogue: Boolean(String(shot.description || '').match(/「[^」]+」/)),
    intent_type: intentByShot.get(shot.storyboardNumber) || '',
    sound_effect: shot.soundEffect || '',
  }))
  const knowledgeIds = stepKnowledgeIds(row, 'sound-design')
  const requestContext = pipelineContext({
    episodeId: row.episodeId,
    dramaId: row.dramaId,
    modelOverride: row.model || undefined,
    textConfigId: row.configId || undefined,
    pipelineJobId: row.id,
    pipelineStage: 'sound',
    pipelineStepKey: 'sound-design',
    ...(knowledgeIds.length ? { pipelineKnowledgeIds: knowledgeIds } : {}),
    ...(splitPresetKey ? { pipelineBreakdownMethod: splitPresetKey } : {}),
  })
  setCurrentStep(row.id, 'sound-design')
  let lastError = ''
  for (let attempt = 1; attempt <= params.soundMaxAttempts; attempt += 1) {
    if (wallClockExceeded(row, params)) throw new Error(budgetMessage(params))
    const soundRunId = startStepRun(runStepInput(row, 'sound-design', 'episode', 'episode', {
      shots: shots.length,
      attempt,
      maxAttempts: params.soundMaxAttempts,
    }))
    let validateRunId = 0
    try {
      await runners.sound({
        jobId: row.id,
        episodeId: row.episodeId,
        dramaId: row.dramaId,
        shots: shotsPayload,
        requestContext,
      })
      const plan = db.select().from(schema.soundPlans)
        .where(eq(schema.soundPlans.episodeId, row.episodeId))
        .orderBy(desc(schema.soundPlans.id))
        .limit(1)
        .get()
      if (!plan) throw new Error('声音设计没有保存任何声音计划')
      const cues = db.select().from(schema.soundCues)
        .where(eq(schema.soundCues.planId, plan.id))
        .all()
      if (!cues.length) throw new Error('声音计划没有声音线索')
      const units = new Set(cues.map(cue => cue.unitKey)).size
      validateRunId = startStepRun(runStepInput(row, 'sound-validate', 'episode', 'episode', {
        planId: plan.id,
        cues: cues.length,
        units,
        attempt,
      }))
      finishStepRun(validateRunId, {
        status: 'passed',
        output: { planId: plan.id, cues: cues.length, units, attempt },
      })
      finishStepRun(soundRunId, {
        status: 'passed',
        output: { planId: plan.id, cues: cues.length, units, attempt },
      })
      state.soundPlanId = plan.id
      persistState(row.id, state, {
        status: 'done',
        stage: 'sound',
        soundStatus: 'done',
        soundUnits: units,
        errorMsg: null,
        finishedAt: now(),
      })
      const finalizeRunId = startStepRun(runStepInput(row, 'finalize', 'episode', 'episode', {
        planId: plan.id,
        soundUnits: units,
        cues: cues.length,
      }))
      finishStepRun(finalizeRunId, {
        status: 'passed',
        output: { planId: plan.id, soundUnits: units, shots: shots.length },
      })
      setCurrentStep(row.id, null)
      logTaskSuccess('StoryboardPipeline', 'done', {
        jobId: row.id,
        episodeId: row.episodeId,
        shots: shots.length,
        soundUnits: units,
        cues: cues.length,
        attempt,
      })
      emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
      return
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      finishStepRun(soundRunId, { status: 'failed', issues: [lastError] })
      if (validateRunId) finishStepRun(validateRunId, { status: 'failed', issues: [lastError] })
      if (attempt < params.soundMaxAttempts) {
        logTaskWarn('StoryboardPipeline', 'sound-retry', {
          jobId: row.id,
          attempt,
          maxAttempts: params.soundMaxAttempts,
          error: lastError,
        })
        continue
      }
      throw error
    }
  }
}

function rollbackScopedSplitIfFailed(jobId: number, state: PipelineState): void {
  if (!state.scope || state.segmentCommitted) return
  const latest = getJobRow(jobId)
  if (!latest || latest.status !== 'failed') return
  const removed = rollbackScopedSegmentSplit(latest.episodeId, jobId)
  if (removed) {
    state.scopeRolledBack = true
    persistState(jobId, state, {})
    logTaskWarn('StoryboardPipeline', 'segment-split-rolled-back', {
      jobId,
      segmentKey: state.scope.segmentKey,
      removed,
    })
  }
}

export async function runStoryboardPipelineJob(
  jobId: number,
  runners: PipelineRunners = {},
): Promise<void> {
  if (runningJobs.has(jobId)) return
  const initialRow = getJobRow(jobId)
  if (!initialRow || initialRow.status === 'done') return
  if (optimizingEpisodes.has(initialRow.episodeId)) return
  runningJobs.add(jobId)
  try {
    let row = getJobRow(jobId)
    if (!row || row.status === 'done') return
    await ensureRunSnapshot(row)
    row = getJobRow(jobId)!
    const state = parseState(row)
    const resolved: PipelineRunners = {
      skeleton: runners.skeleton || defaultSkeletonRunner,
      repair: runners.repair || defaultRepairRunner,
      sound: runners.sound || defaultSoundRunner,
    }
    persistState(jobId, state, { status: 'running', errorMsg: null })

    let stage = (row.stage || 'skeleton') as StoryboardPipelineStage
    if (stage === 'skeleton') {
      setCurrentStep(jobId, 'skeleton-split')
      const ok = await runSkeletonStage(row, state, resolved as any)
      if (!ok) return
      stage = 'intent'
      const next = getJobRow(jobId)
      if (!next) return
      row = next
    }
    if (stage === 'intent') {
      const ok = await runIntentPlanStage(row, state)
      if (!ok) return
      stage = 'repair'
      const next = getJobRow(jobId)
      if (!next) return
      row = next
    }
    if (stage === 'repair') {
      setCurrentStep(jobId, 'shot-repair')
      const ok = await runRepairStage(row, state, resolved as any)
      if (!ok) return
      if (state.scope) {
        const finalizeRunId = startStepRun(runStepInput(row, 'finalize', 'episode', `segment-${state.scope.segmentKey}`, {
          segmentKey: state.scope.segmentKey,
        }))
        let mergedCommitted = false
        try {
          const merged = finalizeScopedSegmentSplit(row.episodeId, jobId, state.scope)
          mergedCommitted = true
          state.segmentCommitted = true
          finishStepRun(finalizeRunId, { status: 'passed', output: merged })
          const updated = skeletonShots(jobId)
          persistState(jobId, state, {
            status: 'running',
            stage: 'sound',
            soundStatus: 'running',
            soundUnits: 0,
            totalShots: updated.length,
            validatedShots: updated.filter(item => item.status === 'validated').length,
            failedShots: 0,
            currentShotNumber: null,
            errorMsg: null,
            finishedAt: null,
          })
          logTaskSuccess('StoryboardPipeline', 'segment-split-finalized', {
            jobId,
            episodeId: row.episodeId,
            ...merged,
          })
          emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          finishStepRun(finalizeRunId, { status: 'failed', issues: [message] })
          // finalize 事务提交后再失败（如状态写入异常）不能删已合并的新分镜
          if (!mergedCommitted) {
            rollbackScopedSegmentSplit(row.episodeId, jobId)
            state.scopeRolledBack = true
          }
          persistState(jobId, state, {
            status: 'failed',
            errorMsg: `单段拆分合并${mergedCommitted ? '后收尾' : ''}失败：${message}`,
          })
          logTaskError('StoryboardPipeline', 'segment-split-merge-failed', { jobId, error: message })
          emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
          return
        }
      }
      stage = 'sound'
      const next = getJobRow(jobId)
      if (!next) return
      row = next
    }
    if (stage === 'sound') {
      try {
        setCurrentStep(jobId, 'sound-design')
        persistState(jobId, state, { status: 'running', stage: 'sound', soundStatus: 'running', errorMsg: null })
        await runSoundStage(row, state, resolved as any)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        persistState(jobId, state, {
          status: 'failed',
          soundStatus: 'failed',
          errorMsg: `声音设计失败：${message}`,
        })
        logTaskError('StoryboardPipeline', 'sound-failed', { jobId, error: message })
        emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const budgetExceeded = message.includes('墙钟预算')
    const latest = getJobRow(jobId)
    if (latest && latest.status !== 'done') {
      db.update(schema.storyboardPipelineJobs).set({
        status: budgetExceeded ? 'interrupted' : 'failed',
        errorMsg: budgetExceeded ? message : `分镜管线异常终止：${message}`,
        updatedAt: now(),
      }).where(eq(schema.storyboardPipelineJobs.id, jobId)).run()
      if (!budgetExceeded) rollbackScopedSplitIfFailed(jobId, parseState(latest))
    }
    failRunningStepRuns(jobId, message)
    logTaskError('StoryboardPipeline', 'job-crashed', { jobId, error: message })
  } finally {
    runningJobs.delete(jobId)
  }
}

/** 启动恢复：上次进程退出时未完成的管线标记为中断，可继续 */
export function markInterruptedStoryboardPipelines(): number {
  const ts = now()
  db.update(schema.pipelineStepRuns).set({
    status: 'failed',
    issuesJson: JSON.stringify(['应用退出导致步骤中断']),
    finishedAt: ts,
    updatedAt: ts,
  }).where(eq(schema.pipelineStepRuns.status, 'running')).run()
  const result = db.update(schema.storyboardPipelineJobs).set({
    status: 'interrupted',
    errorMsg: '应用退出导致分镜管线中断，可继续',
    updatedAt: ts,
  }).where(inArray(schema.storyboardPipelineJobs.status, ['pending', 'running'])).run()
  return Number(result.changes || 0)
}
