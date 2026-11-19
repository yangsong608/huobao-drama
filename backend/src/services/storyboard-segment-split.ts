import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { cleanupFrameAssetsForStoryboard } from './storyboard-frame-assets.js'
import {
  STORYBOARD_REFERENCE_FIELDS,
  rewriteStoryboardReferences,
} from './storyboard-audit-insertion.js'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export interface SegmentStageScope {
  segmentKey: string
  shotNumberBase: number
  oldStoryboardIds: number[]
  oldStoryboardNumbers: number[]
  previousStoryboardNumber: number | null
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
    const rows = liveRowsForEpisode(tx, episodeId).filter(row => String(row.status || '') === 'staging')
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
export function finalizeScopedSegmentSplit(
  episodeId: number,
  jobId: number,
  scope: SegmentStageScope,
): ScopedSplitResult {
  const ts = now()
  const result = db.transaction((tx) => {
    const jobSkeletons = tx.select().from(schema.storyboardSkeletons)
      .where(eq(schema.storyboardSkeletons.jobId, jobId))
      .all()
    const newIds = [...new Set(jobSkeletons
      .map(item => item.storyboardId)
      .filter((id): id is number => typeof id === 'number'))]
    const all = liveRowsForEpisode(tx, episodeId)
    const newRows = all
      .filter(row => newIds.includes(row.id) || String(row.status || '') === 'staging')
      .sort((a, b) => a.storyboardNumber - b.storyboardNumber)
    if (!newRows.length) throw new Error('单段拆分没有产出可合并的分镜')

    const oldRows = all.filter(row =>
      scope.oldStoryboardIds.includes(row.id) || scope.oldStoryboardNumbers.includes(row.storyboardNumber))
    const oldIds = new Set(oldRows.map(row => row.id))
    const newIdSet = new Set(newRows.map(row => row.id))
    const existing = all.filter(row => !oldIds.has(row.id) && !newIdSet.has(row.id))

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
      if (newIdSet.has(row.id)) patch.status = 'pending'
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

    const shiftedOldIds = existing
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

    return {
      segment_key: scope.segmentKey,
      old_shots: oldRows.length,
      new_shots: newRows.length,
      total_shots: ordered.length,
    }
  })
  return result
}

/** 失败时丢弃 staging 分镜；旧场次分镜从未被移动，因此可以直接恢复。 */
export function rollbackScopedSegmentSplit(episodeId: number, jobId: number): number {
  const ts = now()
  return db.transaction((tx) => {
    const jobSkeletons = tx.select().from(schema.storyboardSkeletons)
      .where(eq(schema.storyboardSkeletons.jobId, jobId))
      .all()
    const ids = new Set(jobSkeletons
      .map(item => item.storyboardId)
      .filter((id): id is number => typeof id === 'number'))
    // 极端情况下保存工具已插入 staging 行但骨架尚未回写 storyboard_id；按状态兜底清理。
    const rows = liveRowsForEpisode(tx, episodeId).filter(row =>
      ids.has(row.id) || String(row.status || '') === 'staging')
    if (!rows.length) return 0
    deleteStoryboards(tx, rows, ts)
    return rows.length
  })
}
