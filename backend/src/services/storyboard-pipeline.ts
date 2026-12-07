/**
 * V3 落镜控制面。
 *
 * 该命令只把已获批的分镜/声音计划对同步写入真实分镜。旧四段式生成链没有
 * 暂停、续跑、自动跳过或声音重跑入口。
 */
import { and, eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { emitChange } from './sync-events.js'
import { cleanupStagingStoryboards } from './storyboard-segment-split.js'
import { createV3ProductionJob } from './storyboard-v3-production.js'
import {
  getLatestStoryboardPipelineJob,
  getStoryboardPipelineJob,
  getStoryboardPipelineTrace,
  toView,
  type CreatePipelineInput,
  type PipelineJobView,
} from './pipeline-views.js'
import { splittingEpisodes } from './storyboard-pipeline-locks.js'

export async function createStoryboardPipelineJob(
  input: CreatePipelineInput,
): Promise<{ job: PipelineJobView; alreadyRunning: boolean }> {
  const episodeId = Number(input.episodeId)
  const dramaId = Number(input.dramaId)
  const planId = Number(input.planId)
  if (!Number.isSafeInteger(episodeId) || episodeId <= 0) throw new Error('剧集编号无效')
  if (!Number.isSafeInteger(dramaId) || dramaId <= 0) throw new Error('项目编号无效')
  if (!Number.isSafeInteger(planId) || planId <= 0) {
    throw new Error('落镜必须先提供已完成分镜、声音同版合审的 planId')
  }
  if (splittingEpisodes.has(episodeId)) throw new Error('该集正在拆分分镜，请稍后再试')
  splittingEpisodes.add(episodeId)
  try {
    const active = db.select().from(schema.storyboardPipelineJobs)
      .where(and(
        eq(schema.storyboardPipelineJobs.episodeId, episodeId),
        inArray(schema.storyboardPipelineJobs.status, ['pending', 'running']),
        eq(schema.storyboardPipelineJobs.chainKey, 'v3-five-layer'),
        eq(schema.storyboardPipelineJobs.stage, 'apply'),
      ))
      .get()
    if (active) return { job: toView(active), alreadyRunning: true }

    // 旧链在途行只作历史记录，不能阻塞或续跑 V3。
    const legacy = db.select().from(schema.storyboardPipelineJobs)
      .where(and(
        eq(schema.storyboardPipelineJobs.episodeId, episodeId),
        inArray(schema.storyboardPipelineJobs.status, ['pending', 'running']),
      ))
      .all()
      .filter(row => row.chainKey !== 'v3-five-layer' || row.stage !== 'apply')
    if (legacy.length) {
      db.update(schema.storyboardPipelineJobs).set({
        status: 'interrupted',
        errorMsg: '旧分镜生成任务已退役；请从当前获批计划对重新落镜',
        updatedAt: now(),
      }).where(inArray(schema.storyboardPipelineJobs.id, legacy.map(row => row.id))).run()
    }

    cleanupStagingStoryboards(episodeId)
    const result = await createV3ProductionJob({
      episodeId,
      dramaId,
      planId,
      planVersion: input.planVersion,
      message: input.message,
      replace: true,
      segmentKey: input.segmentKey,
    })
    const job = getStoryboardPipelineJob(result.jobId)
    if (!job) throw new Error('V3 落镜完成但读取任务视图失败')
    emitChange({ method: 'POST', path: `/api/v1/episodes/${episodeId}`, source: 'storyboard-v3' })
    return { job, alreadyRunning: false }
  } finally {
    splittingEpisodes.delete(episodeId)
  }
}

/** 启动恢复只标记未完成行；V3 落镜本身是单事务同步命令。 */
export function markInterruptedStoryboardPipelines(): number {
  const result = db.update(schema.storyboardPipelineJobs).set({
    status: 'interrupted',
    errorMsg: '应用退出时落镜任务未完成；请从当前获批计划对重新落镜',
    updatedAt: now(),
  }).where(inArray(schema.storyboardPipelineJobs.status, ['pending', 'running'])).run()
  return Number(result.changes || 0)
}

export { getLatestStoryboardPipelineJob, getStoryboardPipelineJob, getStoryboardPipelineTrace }
export type { CreatePipelineInput, PipelineJobView, StoryboardPipelineStatus } from './pipeline-views.js'
