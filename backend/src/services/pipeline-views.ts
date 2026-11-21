/**
 * 分镜流水线 · 视图与共享基础层（计划点2 自 storyboard-pipeline.ts 拆出）
 *
 * 任务视图（toView）与读 API（getStoryboardPipelineJob / getLatest / Trace），
 * 以及全管线共享的低层助手：状态解析与落库、行读取、链参数、意图计划补算、
 * 场景原文定位等。由 prompts / stages / shot-ops 与主文件共同取用；
 * 本模块不反向依赖管线其它模块。
 */
import type { RequestContext } from '@mastra/core/request-context'
import { desc, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { buildAgentRequestContext, type AgentRequestContextValues } from '../agents/context.js'
import { getEpisodeCoverage, type EpisodeCoverage } from './breakdown-methods.js'
import {
  finishStepRun,
  listPipelinePlugins,
  listStepRuns,
  resolveChainForRun,
  startStepRun,
  type NarrationForm,
  type PipelineRunParameters,
  type PipelineStepDefinition,
} from './pipeline-chain.js'
import type { PlannedStoryboardShot } from './storyboard-planner.js'
import { extractPlanSpeechSegments } from './storyboard-plan-contract.js'
import { buildShotIntentPlan, intentPlanFromRow, type ShotIntentPlan } from './shot-intent-plan.js'
import { logTaskWarn } from '../utils/task-logger.js'
import { emitChange } from './sync-events.js'
import type { SegmentStageScope } from './storyboard-segment-split.js'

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

export function parseJsonObject(value: string | null | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/** 链参数：优先取任务快照里的生效值，缺失时按链/覆盖重新解析。 */
export function runParameters(row: PipelineJobRow): PipelineRunParameters {
  const fallback = resolveChainForRun(row.chainKey || 'standard-four-stage', row.dramaId, row.episodeId).parameters
  return { ...fallback, ...parseJsonObject(row.parametersJson) } as PipelineRunParameters
}

function stepDefinition(stepKey: string): PipelineStepDefinition | null {
  return listPipelinePlugins().find(step => step.key === stepKey) || null
}

export function stepKnowledgeIds(row: PipelineJobRow, stepKey: string): string[] {
  const definition = stepDefinition(stepKey)
  const overrides = resolveChainForRun(row.chainKey || 'standard-four-stage', row.dramaId, row.episodeId).overrides
  const override = overrides.knowledgeRefs?.[stepKey]
  return Array.isArray(override) && override.length ? override : (definition?.knowledgeRefs || [])
}

export function stepVersion(stepKey: string): string {
  return stepDefinition(stepKey)?.version || '1'
}

export function skeletonSpeechSegments(skeleton: SkeletonRow): Array<{ speaker?: string; text: string; os?: boolean; osCue?: string }> {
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

export function runStepInput(row: PipelineJobRow, stepKey: string, scope: 'episode' | 'chunk' | 'shot', itemKey: string, input?: unknown) {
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

export function nonWsLength(value: string) {
  return value.replace(/\s+/g, '').length
}

export function parseState(row: PipelineJobRow): PipelineState {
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

export function persistState(jobId: number, state: PipelineState, patch: {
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

export function getJobRow(jobId: number) {
  return db.select().from(schema.storyboardPipelineJobs)
    .where(eq(schema.storyboardPipelineJobs.id, jobId))
    .get()
}

export function parseJsonArray(value: string | null | undefined): number[] {
  try {
    const parsed = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'number') : []
  } catch {
    return []
  }
}

export function skeletonShots(jobId: number): SkeletonRow[] {
  return db.select().from(schema.storyboardSkeletons)
    .where(eq(schema.storyboardSkeletons.jobId, jobId))
    .all()
    .sort((a, b) => a.storyboardNumber - b.storyboardNumber)
}

export function liveStoryboards(episodeId: number) {
  return db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .all()
    .filter(row => !row.deletedAt)
    .sort((a, b) => a.storyboardNumber - b.storyboardNumber)
}

export function storyboardCharacterIds(storyboardId: number): number[] {
  return db.select().from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboardId))
    .all()
    .map(link => link.characterId)
}

export function toView(row: PipelineJobRow): PipelineJobView {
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
export function findNovelSceneText(novel: string, excerpt: string): string {
  const text = String(novel || '').trim()
  const normalizedExcerpt = String(excerpt || '').replace(/\s+/g, '')
  if (!text || !normalizedExcerpt) return ''
  if (!text.replace(/\s+/g, '').includes(normalizedExcerpt)) return ''
  return findSceneTextForExcerpt(text, excerpt).slice(0, 12000)
}

export function skeletonCharacterIds(skeleton: SkeletonRow): number[] {
  return parseJsonArray(skeleton.characterIds)
}

export function intentPlanFromSkeleton(skeleton: SkeletonRow): ShotIntentPlan | null {
  return intentPlanFromRow(skeleton)
}

export async function projectStyleText(dramaId: number): Promise<string> {
  const row = db.select({
    title: schema.dramas.title,
    genre: schema.dramas.genre,
    background: schema.dramas.background,
    tags: schema.dramas.tags,
  }).from(schema.dramas).where(eq(schema.dramas.id, dramaId)).get()
  return [row?.title, row?.genre, row?.background, row?.tags].filter(Boolean).join(' ')
}

export function computeIntentPlan(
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

export function persistIntentPlan(skeleton: SkeletonRow, plan: ShotIntentPlan) {
  db.update(schema.storyboardSkeletons).set({
    intentType: plan.intent,
    narrationJson: JSON.stringify(plan.narration),
    actionPlanJson: JSON.stringify(plan.action),
    updatedAt: now(),
  }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
}

/** 旧任务/单镜优化没有跑过新增意图步骤时，按需补算并落库。 */
export function ensureSkeletonIntentPlan(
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

export function chunkStartShot(chunks: PipelineChunkRecord[], chunk: PipelineChunkRecord, base = 1) {
  return base + chunks
    .filter(item => item.index < chunk.index && item.status === 'done')
    .reduce((sum, item) => sum + (item.shots || 0), 0)
}

export function pipelineContext(values: AgentRequestContextValues) {
  return buildAgentRequestContext(values)
}

export function markSkeletonSkipped(row: PipelineJobRow, skeleton: SkeletonRow, issues: string[], reason: string) {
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
