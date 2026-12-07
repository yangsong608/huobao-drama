import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { syncStoryboardContractSync } from './storyboard-contract.js'
import { directorAngleOf } from './director-coverage-contract.js'

/** Repair only unrendered, generated V3 inserts with provable visible action subjects. */
export function repairGeneratedInsertCast(storyboardId?: number): number[] {
  const repaired: number[] = []
  db.transaction(tx => {
    const rows = tx.select().from(schema.storyboards).where(and(eq(schema.storyboards.planKind, 'v3'),
      eq(schema.storyboards.coverageType, 'insert'), isNull(schema.storyboards.deletedAt))).all()
    for (const row of rows) {
      if (storyboardId !== undefined && row.id !== storyboardId) continue
      const episode = tx.select().from(schema.episodes).where(eq(schema.episodes.id, row.episodeId!)).get()
      if (!episode || episode.deletedAt) continue
      if (!row.planId || row.finalPromptOverride || row.firstFrameImage || row.composedImage || row.videoUrl
        || row.lastFrameImage || row.composedVideoUrl || row.status !== 'pending') continue
      const stored = tx.select().from(schema.storyboardV2Plans).where(eq(schema.storyboardV2Plans.id, row.planId)).get()
      if (!stored) continue
      const document = JSON.parse(stored.planJson)
      const shot = document.layers?.shotPlan?.shots?.find((s: any) => s.shotId === row.planUnitId)
      if (!shot || shot.function !== 'insert' || shot.castOnScreen?.length || !shot.castOffScreen?.length) continue
      const beats = (document.layers?.beatSheet?.beats || []).filter((b: any) => shot.beatIds.includes(b.beatId))
      const names = [...new Set<string>(beats.filter((b: any) => b.kind === 'action')
        .flatMap((b: any) => b.subjects || []).filter((name: string) => shot.castOffScreen.includes(name)
          && beats.some((b: any) => b.text.includes(name))))]
      if (!names.length || !row.videoPrompt?.startsWith('出场人物：无｜')
        || row.blockingStart !== shot.blockingStart || row.blockingEnd !== shot.blockingEnd) continue
      const characters = tx.select().from(schema.characters).where(and(eq(schema.characters.dramaId, stored.dramaId), isNull(schema.characters.deletedAt))).all()
      if (names.some(name => characters.filter(c => c.name === name).length !== 1)) continue
      const key = `repair.insert-cast.v1.${row.id}`
      if (tx.select().from(schema.appSettings).where(eq(schema.appSettings.key, key)).get()) continue
      const onScreenIds = names.map(name => characters.find(character => character.name === name)!.id)
      let prompt = row.videoPrompt.replace(/^出场人物：无｜/, `出场人物：${names.map(name => `@${name}`).join('、')}｜`)
      const angleWasNegated = row.angle === 'over_shoulder' && /(?:不进入|不采用|不要|禁止|避免|不做|无|非)\s*(?:正反打|反打|过肩|越肩)/.test(shot.coverageReason || '')
        && !directorAngleOf(shot.coverageReason)
      if (angleWasNegated) prompt = prompt.replace('角度：过肩', '角度：平视')
      tx.insert(schema.appSettings).values({ key, value: JSON.stringify({ before: row, visibleSubjects: names }), updatedAt: new Date().toISOString() }).run()
      tx.update(schema.storyboards).set({ castOnScreen: JSON.stringify(onScreenIds), castOffScreen: '[]', videoPrompt: prompt, ...(angleWasNegated ? { angle: 'eye_level',
        description: row.description?.replace('角度=over_shoulder', '角度=eye_level') } : {}) })
        .where(eq(schema.storyboards.id, row.id)).run()
      syncStoryboardContractSync(row.id)
      repaired.push(row.id)
    }
  })
  return repaired
}
