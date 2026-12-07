import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { assertWorkflowActionReady } from './episode-workflow-state.js'

export type WorkflowAssetKind = 'character' | 'scene' | 'prop'

function linkedEpisodeIds(kind: WorkflowAssetKind, assetId: number): number[] {
  if (kind === 'character') {
    return db.select({ episodeId: schema.episodeCharacters.episodeId })
      .from(schema.episodeCharacters)
      .innerJoin(schema.episodes, eq(schema.episodes.id, schema.episodeCharacters.episodeId))
      .where(and(
        eq(schema.episodeCharacters.characterId, assetId),
        isNull(schema.episodes.deletedAt),
      ))
      .all()
      .map(row => row.episodeId)
  }
  if (kind === 'scene') {
    return db.select({ episodeId: schema.episodeScenes.episodeId })
      .from(schema.episodeScenes)
      .innerJoin(schema.episodes, eq(schema.episodes.id, schema.episodeScenes.episodeId))
      .where(and(
        eq(schema.episodeScenes.sceneId, assetId),
        isNull(schema.episodes.deletedAt),
      ))
      .all()
      .map(row => row.episodeId)
  }
  return db.select({ episodeId: schema.episodeProps.episodeId })
    .from(schema.episodeProps)
    .innerJoin(schema.episodes, eq(schema.episodes.id, schema.episodeProps.episodeId))
    .where(and(
      eq(schema.episodeProps.propId, assetId),
      isNull(schema.episodes.deletedAt),
    ))
    .all()
    .map(row => row.episodeId)
}

export async function assertEpisodeAssetAction(episodeId: number, actionId: string) {
  if (!Number.isSafeInteger(episodeId) || episodeId <= 0) return
  await assertWorkflowActionReady(episodeId, actionId)
}

export async function assertAssetAction(kind: WorkflowAssetKind, assetId: number, actionId: string) {
  const episodeIds = [...new Set(linkedEpisodeIds(kind, assetId))]
  if (!episodeIds.length) return
  for (const episodeId of episodeIds) {
    await assertWorkflowActionReady(episodeId, actionId)
  }
}
