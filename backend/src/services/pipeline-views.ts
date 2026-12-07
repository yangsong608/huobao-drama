/**
 * V3 落镜任务投影。
 *
 * 这里只读取“获批计划对 → 真实分镜”的同步落镜结果。旧四段式任务不再
 * 提供状态机、续跑器、分块、意图或声音执行语义。
 */
import { desc, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

export type StoryboardPipelineStatus = 'pending' | 'running' | 'interrupted' | 'done' | 'failed'
export type StoryboardPipelineStage = 'apply'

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
  stage: 'apply'
  chain_key: 'v3-five-layer'
  chain_version: string
  current_step_key: string | null
  parameters: Record<string, unknown> | null
  snapshot: Record<string, unknown> | null
  plan_id: number | null
  plan_version: number | null
  total_shots: number
  applied_shots: number
  failed_shots: number
  error: string | null
  shots: PipelineShotView[]
  segment_key: string | null
  scope_rolled_back: boolean
  shot_count: number
  created_at: string
  updated_at: string
  finished_at: string | null
}

export interface CreatePipelineInput {
  episodeId: number
  dramaId: number
  message: string
  /** 已完成分镜、声音同版合审的 V3 计划。 */
  planId: number
  planVersion?: number
  segmentKey?: string
}

export function parseJsonObject(value: string | null | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

function parseJsonArray(value: string | null | undefined): unknown[] {
  try {
    const parsed = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function positiveInteger(value: unknown): number | null {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

export function getJobRow(jobId: number) {
  return db.select().from(schema.storyboardPipelineJobs)
    .where(eq(schema.storyboardPipelineJobs.id, jobId))
    .get()
}

export function skeletonShots(jobId: number): SkeletonRow[] {
  return db.select().from(schema.storyboardSkeletons)
    .where(eq(schema.storyboardSkeletons.jobId, jobId))
    .all()
    .sort((a, b) => a.storyboardNumber - b.storyboardNumber)
}

function speechSegments(skeleton: SkeletonRow): Array<{ speaker: string; text: string }> {
  return parseJsonArray(skeleton.speechSegmentsJson)
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
    .filter(item => typeof item.text === 'string')
    .map(item => ({
      speaker: String(item.speaker || ''),
      text: String(item.text || ''),
    }))
}

function issuesFor(skeleton: SkeletonRow): string[] {
  return parseJsonArray(skeleton.issuesJson).map(String).filter(Boolean)
}

function normalizedStatus(row: PipelineJobRow): StoryboardPipelineStatus {
  const status = String(row.status || 'pending') as StoryboardPipelineStatus
  if (['pending', 'running'].includes(status) && (row.chainKey !== 'v3-five-layer' || row.stage !== 'apply')) {
    return 'interrupted'
  }
  return status
}

export function toView(row: PipelineJobRow): PipelineJobView {
  const parameters = parseJsonObject(row.parametersJson)
  const snapshot = parseJsonObject(row.snapshotJson)
  const skeletons = skeletonShots(row.id)
  const appliedShots = skeletons.filter(shot => shot.storyboardId || shot.status === 'validated').length
  return {
    id: row.id,
    episode_id: row.episodeId,
    drama_id: row.dramaId,
    status: normalizedStatus(row),
    stage: 'apply',
    chain_key: 'v3-five-layer',
    chain_version: row.chainVersion || '1',
    current_step_key: row.currentStepKey || null,
    parameters: Object.keys(parameters).length ? parameters : null,
    snapshot: Object.keys(snapshot).length ? snapshot : null,
    plan_id: positiveInteger(parameters.planId),
    plan_version: positiveInteger(parameters.planVersion),
    total_shots: row.totalShots || skeletons.length,
    applied_shots: appliedShots,
    failed_shots: skeletons.filter(shot => ['failed', 'manual', 'skipped'].includes(shot.status)).length,
    error: row.errorMsg || null,
    shots: skeletons.map(shot => ({
      number: shot.storyboardNumber,
      title: shot.title || '',
      scene_id: shot.sceneId,
      storyboard_id: shot.storyboardId ?? null,
      duration: shot.duration || 0,
      status: shot.status,
      attempts: shot.attempts || 0,
      issues: issuesFor(shot),
      source_excerpt: shot.sourceExcerpt || '',
      speech_segments: speechSegments(shot),
    })),
    segment_key: typeof parameters.segmentKey === 'string' ? parameters.segmentKey : null,
    scope_rolled_back: false,
    shot_count: skeletons.length,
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
    steps: [{
      id: 0,
      step_key: 'v3-apply',
      step_version: '1',
      scope: 'episode',
      item_key: job.plan_id ? `plan-${job.plan_id}-v${job.plan_version || 1}` : String(job.id),
      status: job.status === 'done' ? 'passed' : (job.status === 'failed' ? 'failed' : 'interrupted'),
      attempts: 1,
      issues: job.error ? [job.error] : [],
      input: {
        plan_id: job.plan_id,
        plan_version: job.plan_version,
        segment_key: job.segment_key,
      },
      output: {
        storyboards: job.shots.filter(shot => shot.storyboard_id).map(shot => ({
          plan_shot_number: shot.number,
          storyboard_id: shot.storyboard_id,
        })),
      },
      prompt_hash: null,
      knowledge_hash: null,
      rule_pack_hash: null,
      model: null,
      started_at: job.created_at,
      finished_at: job.finished_at,
    }],
  }
}
