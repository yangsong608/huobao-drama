import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getApprovedDirectorPlan } from './director-plan.js'
import { resolveSceneLabel } from './scene-key.js'
import { episodeAssetBinding } from './asset-resolution.js'
import { canonicalSceneKey } from './scene-canonical.js'

/** Approved scene IDs are stronger evidence than a rewritten location name. */
export function approvedDirectorSceneBindings(
  episodeId: number,
  segments: Array<{ label: string; location?: string | null }>,
): Map<string, number> {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  const director = getApprovedDirectorPlan(episodeId, 'production')
  const bindings = new Map<string, number>()
  if (!episode || !director) return bindings
  const projectScenes = db.select({ id: schema.scenes.id, location: schema.scenes.location, time: schema.scenes.time }).from(schema.scenes)
    .where(and(eq(schema.scenes.dramaId, episode.dramaId), isNull(schema.scenes.deletedAt))).all()
  const validIds = new Set(projectScenes.map(row => row.id))
  for (const scene of director.document.plan.scenes || []) {
    const resolved = resolveSceneLabel(scene.sceneKey, scene.location, segments, episode.episodeNumber)
    if (!resolved.label) continue
    let id = Number(scene.sceneId || episodeAssetBinding(episodeId, 'scenes', String(scene.location || '')))
    if (!id) {
      // Resolve the approved D1 location, since the formatted script may abbreviate it.
      const location = canonicalSceneKey(scene.location)
      const time = String(scene.time || '').trim()
      const candidates = location ? projectScenes.filter(row => canonicalSceneKey(row.location) === location
        && (!time || String(row.time || '').trim() === time)) : []
      if (candidates.length > 1) throw new Error(`${resolved.label} 的 D1 地点匹配到多个项目场景，请明确 sceneId 或确认场景关联`)
      id = candidates[0]?.id || 0
    }
    if (!Number.isSafeInteger(id) || id <= 0) continue
    if (!validIds.has(id)) throw new Error(`${resolved.label} 的 D1 场景 #${id} 已删除或不属于当前项目，请修复 D1 场景关联`)
    const existing = bindings.get(resolved.label)
    if (existing != null && existing !== id) throw new Error(`${resolved.label} 的 D1 指定了多个不同场景，请修复场景关联`)
    bindings.set(resolved.label, id)
  }
  return bindings
}
