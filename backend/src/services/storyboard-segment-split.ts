import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { cleanupFrameAssetsForStoryboard } from './storyboard-frame-assets.js'
import { assertStoryboardReplacementAllowed } from './storyboard-manual-protection.js'
import { storyboardScopeFingerprint } from './storyboard-scope-fingerprint.js'

import {
  STORYBOARD_REFERENCE_FIELDS,
  rewriteStoryboardReferences,
} from './storyboard-audit-insertion.js'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export class SegmentDependencyConflict extends Error {}

export class SegmentSoundDependencyConflict extends SegmentDependencyConflict {
  constructor(message: string) {
    super(message)
    this.name = 'SegmentSoundDependencyConflict'
  }
}

export interface SegmentStageScope {
  segmentKey: string
  shotNumberBase: number
  oldStoryboardIds: number[]
  oldStoryboardNumbers: number[]
  previousStoryboardNumber: number | null
  expectedFingerprint?: string
}

interface LiveStoryboardRow {
  id: number
  storyboardNumber: number
  status: string | null
  duration: number | null
  description: string | null
  videoPrompt: string | null
  result: string | null
  continuity: string | null
  imagePrompt: string | null
  segmentKey: string | null
  stagingJobId: number | null
}

function liveRowsForEpisode(exec: Tx | typeof db, episodeId: number): LiveStoryboardRow[] {
  return exec.select({
    id: schema.storyboards.id,
    storyboardNumber: schema.storyboards.storyboardNumber,
    status: schema.storyboards.status,
    duration: schema.storyboards.duration,
    description: schema.storyboards.description,
    videoPrompt: schema.storyboards.videoPrompt,
    result: schema.storyboards.result,
    continuity: schema.storyboards.continuity,
    imagePrompt: schema.storyboards.imagePrompt,
    segmentKey: schema.storyboards.segmentKey,
    stagingJobId: schema.storyboards.stagingJobId,
  }).from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
    .all()
    .sort((a, b) => a.storyboardNumber - b.storyboardNumber)
}

function deleteStoryboards(exec: Tx, rows: LiveStoryboardRow[], ts: string) {
  const ids = rows.map(row => row.id)
  if (!ids.length) return
  exec.delete(schema.storyboardCharacters)
    .where(inArray(schema.storyboardCharacters.storyboardId, ids))
    .run()
  exec.delete(schema.storyboardProps)
    .where(inArray(schema.storyboardProps.storyboardId, ids))
    .run()
  exec.update(schema.storyboardLines)
    .set({ deletedAt: ts, updatedAt: ts })
    .where(and(
      inArray(schema.storyboardLines.storyboardId, ids),
      isNull(schema.storyboardLines.deletedAt),
    ))
    .run()
  for (const id of ids) cleanupFrameAssetsForStoryboard(exec, id, ts)
  exec.delete(schema.storyboards).where(inArray(schema.storyboards.id, ids)).run()
}

export function cleanupStagingStoryboards(episodeId: number): number {
  const ts = now()
  return db.transaction((tx) => {
    const skeletons = tx.select().from(schema.storyboardSkeletons)
      .where(eq(schema.storyboardSkeletons.episodeId, episodeId)).all()
    const jobs = tx.select().from(schema.storyboardPipelineJobs)
      .where(eq(schema.storyboardPipelineJobs.episodeId, episodeId)).all()
    const jobsById = new Map(jobs.map(job => [job.id, job]))
    const rows = liveRowsForEpisode(tx, episodeId).filter(row => {
      if (String(row.status || '') !== 'staging') return false
      const owners = new Set(skeletons.filter(item => item.storyboardId === row.id).map(item => item.jobId))
      const tagged = stagingJobOf(row)
      if (tagged) owners.add(tagged)
      // Unknown ownership is not evidence that a draft is disposable.
      return owners.size > 0 && [...owners].every(id => {
        const job = jobsById.get(id)
        return job && ['failed', 'cancelled', 'done'].includes(String(job.status))
      })
    })
    if (!rows.length) return 0
    const ids = rows.map(row => row.id)
    deleteStoryboards(tx, rows, ts)
    tx.delete(schema.storyboardSkeletons)
      .where(and(
        eq(schema.storyboardSkeletons.episodeId, episodeId),
        inArray(schema.storyboardSkeletons.storyboardId, ids),
      ))
      .run()
    return rows.length
  })
}

function stagingJobOf(row: LiveStoryboardRow): number | null {
  return row.stagingJobId
}

export interface ScopedSplitResult {
  segment_key: string
  old_shots: number
  new_shots: number
  total_shots: number
}

/**
 * 把 staging 分镜从临时高编号合并进目标场次原位置：
 * 删除该场次旧分镜、按顺序重排整集编号、同步改写镜头引用与末帧资产。
 */
export function finalizeScopedSegmentSplitInTransaction(
  tx: Tx,
  episodeId: number,
  jobId: number,
  scope: SegmentStageScope,
): ScopedSplitResult {
  const ts = now()
  const result = (() => {
    const job = tx.select().from(schema.storyboardPipelineJobs)
      .where(eq(schema.storyboardPipelineJobs.id, jobId)).get()
    if (!job || job.episodeId !== episodeId) throw new Error('分段任务不存在或不属于本集')
    let state: Record<string, unknown> = {}
    try { state = JSON.parse(job.stateJson || '{}') } catch { /* Preserve legacy empty state. */ }
    if (state.segmentCommitted === true) throw new SegmentDependencyConflict('分段任务已经提交，拒绝重复合并旧结果。')
    if (scope.expectedFingerprint && scope.expectedFingerprint !== storyboardScopeFingerprint(tx, episodeId, scope.oldStoryboardIds)) {
      throw new SegmentDependencyConflict('目标段内容或剧本已变化，拒绝覆盖较新版本；旧镜头与校验草稿已保留，请重新核对拆分范围。')
    }
    const jobSkeletons = tx.select().from(schema.storyboardSkeletons)
      .where(eq(schema.storyboardSkeletons.jobId, jobId))
      .all()
    const newIds = [...new Set(jobSkeletons
      .map(item => item.storyboardId)
      .filter((id): id is number => typeof id === 'number'))]
    const all = liveRowsForEpisode(tx, episodeId)
    const newRows = all
      .filter(row => newIds.includes(row.id)
        || (String(row.status || '') === 'staging' && stagingJobOf(row) === jobId))
      .sort((a, b) => a.storyboardNumber - b.storyboardNumber)
    if (!newRows.length) throw new Error('单段拆分没有产出可合并的分镜')

    const oldRows = all.filter(row => scope.oldStoryboardIds.includes(row.id))
    if (oldRows.length !== new Set(scope.oldStoryboardIds).size
      || oldRows.some(row => row.status === 'staging' || (row.segmentKey && row.segmentKey !== scope.segmentKey))) {
      throw new SegmentDependencyConflict('目标段镜头已变化，拒绝合并旧结果；请重新核对拆分范围。')
    }
    if (newRows.some(row => row.status !== 'staging'
      || (row.stagingJobId != null && row.stagingJobId !== jobId)
      || (row.segmentKey && row.segmentKey !== scope.segmentKey))) {
      throw new SegmentDependencyConflict('拆分草稿归属或状态已变化，拒绝合并旧结果。')
    }
    const oldIds = new Set(oldRows.map(row => row.id))
    assertStoryboardReplacementAllowed(tx, episodeId, [...oldIds])
    const latestSoundPlan = tx.select().from(schema.soundPlans)
      .where(eq(schema.soundPlans.episodeId, episodeId)).all()
      .sort((a, b) => b.id - a.id)[0]
    if (oldRows.length && latestSoundPlan) {
      const currentRows = all.filter(row => String(row.status || '') !== 'staging')
      const currentById = new Map(currentRows.map(row => [row.id, row]))
      const cues = tx.select().from(schema.soundCues)
        .where(eq(schema.soundCues.planId, latestSoundPlan.id)).all()
      for (const cue of cues) {
        const from = cue.fromShotId == null ? undefined : currentById.get(cue.fromShotId)
        const to = cue.toShotId == null ? undefined : currentById.get(cue.toShotId)
        if (!from || !to) continue
        const min = Math.min(from.storyboardNumber, to.storyboardNumber)
        const max = Math.max(from.storyboardNumber, to.storyboardNumber)
        const covered = currentRows.filter(row => row.storyboardNumber >= min && row.storyboardNumber <= max)
        if (covered.some(row => oldIds.has(row.id)) && covered.some(row => !oldIds.has(row.id))) {
          throw new SegmentSoundDependencyConflict(`拒绝合并单段分镜：声音线索 #${cue.id}「${cue.unitLabel || cue.unitKey}」跨越 ${scope.segmentKey} 与保留段；请先处理跨段声音或使用整集重新设计，旧镜头尚未替换。`)
        }
      }
    }
    const newIdSet = new Set(newRows.map(row => row.id))
    const existing = all.filter(row => String(row.status || '') !== 'staging' && !oldIds.has(row.id) && !newIdSet.has(row.id))

    const cutoff = oldRows.length
      ? Math.min(...oldRows.map(row => row.storyboardNumber)) - 1
      : (scope.previousStoryboardNumber ?? 0)
    const insertIndex = existing.filter(row => row.storyboardNumber <= cutoff).length
    const ordered = [
      ...existing.slice(0, insertIndex),
      ...newRows,
      ...existing.slice(insertIndex),
    ]

    const numberById = new Map<number, number>()
    ordered.forEach((row, index) => numberById.set(row.id, index + 1))
    const oldToNew = new Map<number, number>()
    for (const row of existing) {
      oldToNew.set(row.storyboardNumber, numberById.get(row.id) as number)
    }
    for (const row of newRows) {
      oldToNew.set(row.storyboardNumber, numberById.get(row.id) as number)
    }
    const newNumbers = newRows.map(row => numberById.get(row.id) as number)
    oldRows.forEach((row, index) => {
      const mapped = newNumbers[Math.min(index, newNumbers.length - 1)]
      if (mapped != null) oldToNew.set(row.storyboardNumber, mapped)
    })

    deleteStoryboards(tx, oldRows, ts)

    for (const row of ordered) {
      const nextNumber = numberById.get(row.id) as number
      const patch: Record<string, unknown> = {
        storyboardNumber: nextNumber,
        updatedAt: ts,
      }
      if (newIdSet.has(row.id)) {
        patch.status = 'pending'
        patch.stagingJobId = null
      }
      for (const field of STORYBOARD_REFERENCE_FIELDS) {
        const before = row[field]
        if (typeof before !== 'string' || !before) continue
        const after = rewriteStoryboardReferences(before, oldToNew)
        if (after !== before) patch[field] = after
      }
      tx.update(schema.storyboards).set(patch as never)
        .where(eq(schema.storyboards.id, row.id))
        .run()
    }

    const shiftedOldIds = ordered
      .map((row, index) => ({ row, nextNumber: numberById.get(row.id) as number }))
      .filter(({ row, nextNumber }) => nextNumber !== row.storyboardNumber)
    if (shiftedOldIds.length) {
      const assets = tx.select().from(schema.assets)
        .where(and(
          eq(schema.assets.category, 'storyboard_frame'),
          isNull(schema.assets.deletedAt),
          inArray(schema.assets.storyboardId, shiftedOldIds.map(item => item.row.id)),
        ))
        .all()
      const nextById = new Map(shiftedOldIds.map(item => [item.row.id, item.nextNumber]))
      const oldById = new Map(shiftedOldIds.map(item => [item.row.id, item.row.storyboardNumber]))
      for (const asset of assets) {
        if (asset.storyboardId == null) continue
        const nextNumber = nextById.get(asset.storyboardId)
        const oldNumber = oldById.get(asset.storyboardId)
        if (nextNumber == null || oldNumber == null || nextNumber === oldNumber) continue
        const matched = /^镜头(\d+)末帧$/.exec(asset.name || '')
        const rename = matched && Number(matched[1]) === oldNumber
        tx.update(schema.assets).set({
          storyboardNum: nextNumber,
          ...(rename ? { name: `镜头${nextNumber}末帧` } : {}),
          updatedAt: ts,
        } as never).where(eq(schema.assets.id, asset.id)).run()
      }
    }

    for (const skeleton of jobSkeletons) {
      if (skeleton.storyboardId == null) continue
      const nextNumber = numberById.get(skeleton.storyboardId)
      if (nextNumber == null) continue
      tx.update(schema.storyboardSkeletons).set({
        storyboardNumber: nextNumber,
        updatedAt: ts,
      }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
    }

    const totalDuration = ordered.reduce((sum, row) => sum + Number(row.duration || 0), 0)
    tx.update(schema.episodes).set({
      duration: Math.ceil(totalDuration / 60),
      updatedAt: ts,
    }).where(eq(schema.episodes.id, episodeId)).run()

    tx.update(schema.storyboardPipelineJobs).set({
      stateJson: JSON.stringify({ ...state, scope, segmentCommitted: true }),
      updatedAt: ts,
    }).where(eq(schema.storyboardPipelineJobs.id, jobId)).run()

    return {
      segment_key: scope.segmentKey,
      old_shots: oldRows.length,
      new_shots: newRows.length,
      total_shots: ordered.length,
    }
  })()
  return result
}

export function finalizeScopedSegmentSplit(
  episodeId: number,
  jobId: number,
  scope: SegmentStageScope,
): ScopedSplitResult {
  return db.transaction(
    tx => finalizeScopedSegmentSplitInTransaction(tx, episodeId, jobId, scope),
    { behavior: 'immediate' },
  )
}

/** 失败时丢弃 staging 分镜；旧场次分镜从未被移动，因此可以直接恢复。 */
export function rollbackScopedSegmentSplit(episodeId: number, jobId: number): number {
  const ts = now()
  return db.transaction((tx) => {
    const job = tx.select({ stateJson: schema.storyboardPipelineJobs.stateJson })
      .from(schema.storyboardPipelineJobs)
      .where(eq(schema.storyboardPipelineJobs.id, jobId))
      .get()
    try {
      if (JSON.parse(job?.stateJson || '{}').segmentCommitted === true) return 0
    } catch { /* Legacy state may be missing. */ }
    const jobSkeletons = tx.select().from(schema.storyboardSkeletons)
      .where(eq(schema.storyboardSkeletons.jobId, jobId))
      .all()
    const ids = new Set(jobSkeletons
      .map(item => item.storyboardId)
      .filter((id): id is number => typeof id === 'number'))
    // Only this job's skeleton links or staging owner column establish ownership.
    const rows = liveRowsForEpisode(tx, episodeId).filter(row =>
      ids.has(row.id)
      || (String(row.status || '') === 'staging' && stagingJobOf(row) === jobId))
    if (!rows.length) return 0
    deleteStoryboards(tx, rows, ts)
    return rows.length
  })
}
