import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { createHash } from 'node:crypto'
import {
  mapShotsToSegments,
  parseScriptSegments,
  normalizeSegmentKey,
  type ScriptSegment,
  type SegmentShot,
} from './script-segments.js'

export interface EpisodeSegmentShotMap {
  segments: ScriptSegment[]
  shots: SegmentShot[]
  byKey: Map<string, SegmentShot[]>
  byStoryboardId: Map<number, SegmentShot>
  unassigned: SegmentShot[]
  stale: Set<string>
}

/**
 * 分镜可能来自多次整集/单段拆分，不能只看最近一次任务。
 * 以 live storyboard 为准，取每个分镜最新一次带 storyboard_id 的骨架摘录回挂当前剧本场次。
 */
export function buildEpisodeSegmentShotMap(
  episodeId: number,
  script: string,
  options: { includeStaging?: boolean } = {},
): EpisodeSegmentShotMap {
  const normalizedScript = String(script || '')
  const segments = parseScriptSegments(normalizedScript)
  const rows = db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
    .all()
    .filter(row => !row.deletedAt && (options.includeStaging === true || String(row.status || '') !== 'staging'))
    .sort((a, b) => a.storyboardNumber - b.storyboardNumber)

  const skeletons = db.select().from(schema.storyboardSkeletons)
    .where(eq(schema.storyboardSkeletons.episodeId, episodeId))
    .all()
    .filter(row => row.storyboardId != null)
    .sort((a, b) => (b.jobId - a.jobId) || (b.id - a.id))
  const latestSkeletonByStoryboardId = new Map<number, typeof skeletons[number]>()
  for (const skeleton of skeletons) {
    if (skeleton.storyboardId == null || latestSkeletonByStoryboardId.has(skeleton.storyboardId)) continue
    latestSkeletonByStoryboardId.set(skeleton.storyboardId, skeleton)
  }

  const shots: SegmentShot[] = rows.map(row => {
    const skeleton = latestSkeletonByStoryboardId.get(row.id)
    let planSegment = ''
    if (row.planKind === 'v3' && row.planId && row.planUnitId) {
      const plan = db.select().from(schema.storyboardV2Plans).where(eq(schema.storyboardV2Plans.id, row.planId)).get()
      if (plan?.episodeId === episodeId && plan.planKind === 'v3') {
        try {
          const document = JSON.parse(plan.planJson)
          const hash = createHash('sha256').update(normalizedScript.trim()).digest('hex')
          if (document.source?.scriptHash === hash) {
            const units = (document.layers?.shotPlan?.shots || []).filter((shot: any) => shot.shotId === row.planUnitId)
            if (units.length === 1) {
              const key = normalizeSegmentKey(units[0].sceneLabel)
              if (segments.filter(segment => segment.key === key).length === 1) planSegment = key
            }
          }
        } catch { /* Invalid historical plans cannot establish ownership. */ }
      }
    }
    const persisted = String(row.segmentKey || skeleton?.segmentKey || planSegment || '').trim() || null
    return {
      storyboard_id: row.id,
      storyboard_number: row.storyboardNumber,
      title: row.title || skeleton?.title || '',
      description: row.description || '',
      scene_id: row.sceneId,
      duration: Number(row.duration || 0),
      status: row.status || 'pending',
      validation_status: skeleton?.status || null,
      source_excerpt: skeleton?.sourceExcerpt || '',
      source_missing: false,
      segment_key: persisted,
      segment_inferred: false,
      segment_source: persisted ? 'persisted' : null,
    }
  })
  const mapped = mapShotsToSegments(normalizedScript, segments, shots)
  const byStoryboardId = new Map<number, SegmentShot>()
  for (const shot of shots) {
    if (shot.storyboard_id != null) byStoryboardId.set(Number(shot.storyboard_id), shot)
  }
  return {
    segments,
    shots,
    byKey: mapped.byKey,
    byStoryboardId,
    unassigned: mapped.unassigned,
    stale: mapped.stale,
  }
}

/**
 * 旧行的一次性归属迁移：使用同版本原计划身份或原文逐字唯一命中，
 * 不做前后补位推断、不覆盖已持久化归属；推断不出的行保持 NULL 交给调用方显式报错。
 */
export function backfillSegmentKeysFromScript(episodeId: number, script: string): { filled: number; ambiguous: number } {
  const map = buildEpisodeSegmentShotMap(episodeId, script)
  const ts = now()
  let filled = 0
  let ambiguous = 0
  for (const shot of map.shots) {
    const row = shot.storyboard_id == null ? null : db.select({
      id: schema.storyboards.id,
      segmentKey: schema.storyboards.segmentKey,
    }).from(schema.storyboards).where(eq(schema.storyboards.id, shot.storyboard_id)).get()
    if (!row || String(row.segmentKey || '').trim()) continue
    if ((shot.segment_source === 'excerpt' || shot.segment_source === 'persisted') && shot.segment_key) {
      db.update(schema.storyboards).set({ segmentKey: shot.segment_key, updatedAt: ts })
        .where(eq(schema.storyboards.id, row.id)).run()
      db.update(schema.storyboardSkeletons).set({ segmentKey: shot.segment_key })
        .where(and(eq(schema.storyboardSkeletons.storyboardId, row.id), isNull(schema.storyboardSkeletons.segmentKey))).run()
      filled += 1
    } else if (shot.segment_source === 'inferred' || !shot.segment_key) {
      ambiguous += 1
    }
  }
  return { filled, ambiguous }
}
