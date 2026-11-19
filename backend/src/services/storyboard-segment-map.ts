import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import {
  mapShotsToSegments,
  parseScriptSegments,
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
      segment_key: null,
      segment_inferred: false,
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
