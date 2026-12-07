import { createHash } from 'node:crypto'
import { eq, like } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'

function source(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const shots = db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, episodeId)).all().filter(row => !row.deletedAt)
  return createHash('sha256').update(JSON.stringify({ script: episode.scriptContent, shots: shots.map(row => ({ id: row.id, planId: row.planId, planVersion: row.planVersion, segmentKey: row.segmentKey })) })).digest('hex')
}

export function listEpisodeCrewHandoffs(episodeId: number) {
  return db.transaction(() => {
    const inputHash = source(episodeId)
    const rows = db.select().from(schema.appSettings).where(like(schema.appSettings.key, `crew.handoff.${episodeId}.%`)).all()
      .map(row => ({ key: row.key, ...JSON.parse(row.value) })).sort((a, b) => b.at.localeCompare(a.at))
    return { inputHash, rows: rows.map(row => ({ ...row, stale: row.inputHash !== inputHash })) }
  })
}

export function saveEpisodeCrewHandoff(episodeId: number, raw: unknown) {
  const input = z.object({ role: z.enum(['sound', 'editorial', 'quality', 'producer']), expectedInputHash: z.string(),
    owner: z.string().trim().min(2).max(100), reason: z.string().trim().min(5).max(2000),
    delivery: z.string().trim().min(5).max(6000), previousKey: z.string().nullable() }).strict().parse(raw)
  return db.transaction(tx => {
    const state = listEpisodeCrewHandoffs(episodeId)
    const current = state.rows.find(row => row.role === input.role)
    if (state.inputHash !== input.expectedInputHash || (current?.key ?? null) !== input.previousKey) throw new Error('岗位交付或输入已变化，草稿保留，请刷新后重新确认')
    const at = new Date().toISOString()
    const key = `crew.handoff.${episodeId}.${input.role}.${createHash('sha256').update(JSON.stringify({ input, at })).digest('hex')}`
    tx.insert(schema.appSettings).values({ key, value: JSON.stringify({ ...input, mode: 'human_takeover', inputHash: state.inputHash, at }), updatedAt: at }).run()
    return listEpisodeCrewHandoffs(episodeId)
  }, { behavior: 'immediate' })
}
