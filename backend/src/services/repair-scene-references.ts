import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

/** Align untouched generated scene headers with their persisted scene identity. */
export function repairGeneratedSceneReferences(storyboardId?: number): number[] {
  return db.transaction(tx => {
    const repaired: number[] = []
    const rows = tx.select().from(schema.storyboards).where(and(eq(schema.storyboards.planKind, 'v3'), isNull(schema.storyboards.deletedAt))).all()
    for (const row of rows) {
      if (storyboardId !== undefined && row.id !== storyboardId) continue
      if (!row.planId || !row.sceneId || row.finalPromptOverride || row.status !== 'pending'
        || row.firstFrameImage || row.lastFrameImage || row.composedImage || row.videoUrl || row.composedVideoUrl) continue
      const episode = tx.select().from(schema.episodes).where(eq(schema.episodes.id, row.episodeId!)).get()
      const scene = tx.select().from(schema.scenes).where(eq(schema.scenes.id, row.sceneId)).get()
      if (!episode || episode.deletedAt || !scene || scene.deletedAt || scene.dramaId !== episode.dramaId) continue
      const plan = tx.select().from(schema.storyboardV2Plans).where(eq(schema.storyboardV2Plans.id, row.planId)).get()
      if (!plan || plan.episodeId !== row.episodeId) continue
      const document = JSON.parse(plan.planJson)
      const shot = document.layers?.shotPlan?.shots?.find((item: any) => item.shotId === row.planUnitId)
      const plannedScene = document.layers?.beatSheet?.scenes?.find((item: any) => item.label === shot?.sceneLabel)
      if (!shot || shot.sceneId !== scene.id || !plannedScene?.location || plannedScene.location === scene.location) continue
      const before = `｜场景：@${plannedScene.location}\n`
      if (!row.videoPrompt?.startsWith('出场人物：') || !row.videoPrompt.includes(before)) continue
      const key = `repair.scene-reference.v1.${row.id}`
      if (tx.select().from(schema.appSettings).where(eq(schema.appSettings.key, key)).get()) continue
      tx.insert(schema.appSettings).values({ key, value: JSON.stringify({ before: row.videoPrompt, sceneId: scene.id }), updatedAt: new Date().toISOString() }).run()
      tx.update(schema.storyboards).set({ videoPrompt: row.videoPrompt.replace(before, `｜场景：@${scene.location}\n`) })
        .where(eq(schema.storyboards.id, row.id)).run()
      repaired.push(row.id)
    }
    return repaired
  })
}
