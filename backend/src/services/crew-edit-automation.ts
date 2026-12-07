import { createHash } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { executeCrewRole, reviewCrewArtifact } from './crew-role-execution.js'

const decisions = z.object({ transitions: z.array(z.object({ storyboardId: z.number().int().positive(),
  transition: z.enum(['cut', 'dissolve', 'fade', 'wipe']) })), note: z.string() })
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export async function prepareCrewEditing(episodeId: number, assignedIssues?: unknown) {
  const snapshot = () => ({ script: db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()?.scriptContent,
    shots: db.select().from(schema.storyboards).where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt))).all() })
  const input = snapshot()
  const key = `crew.edit.review.${episodeId}`
  const existing = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, key)).get()
  if (!assignedIssues && existing && JSON.parse(existing.value).inputHash === hash(input)) return
  const evidence: unknown[] = []
  try {
    let result: z.infer<typeof decisions> | undefined
    for (let round = 0; round < 2; round++) {
      result = await executeCrewRole({ type: 'editor', episodeId, stage: round ? 'editing.repair' : 'editing.production', schema: decisions,
        prompt: `设计当前镜头的剪辑转场。只决定已有镜头进入的转场，不改镜序、源视频、时长、对白或字幕。第一镜为cut。返回{"transitions":[{"storyboardId":1,"transition":"cut"}],"note":"剪辑依据"}。\n${JSON.stringify({ input, assignedIssues, feedback: evidence.at(-1) })}` })
      const ids = new Set<number>()
      if (result.transitions.length !== input.shots.length) throw new Error('剪辑未覆盖全部当前镜头')
      for (const item of result.transitions) {
        if (ids.has(item.storyboardId) || !input.shots.some(shot => shot.id === item.storyboardId)) throw new Error('剪辑返回重复或未知镜头')
        ids.add(item.storyboardId)
      }
      const first = [...input.shots].sort((a, b) => a.storyboardNumber - b.storyboardNumber)[0]
      if (first && result.transitions.find(item => item.storyboardId === first.id)?.transition !== 'cut') throw new Error('首镜不能使用入场交叠转场')
      const review = await reviewCrewArtifact({ producer: 'editor', episodeId, stage: 'editing', artifact: { input, result, mediaEvidence: '只审核剪辑结构；未提供可见视频与可听音频' } })
      evidence.push({ result, review })
      if (review.verdict !== 'repair') break
    }
    db.transaction(tx => {
      if (hash(snapshot()) !== hash(input)) throw new Error('剪辑期间镜头已变化，返修未覆盖用户修改')
      for (const item of result?.transitions || []) tx.update(schema.storyboards).set({ transition: item.transition }).where(eq(schema.storyboards.id, item.storyboardId)).run()
      tx.insert(schema.appSettings).values({ key: `crew.edit.before.${episodeId}.${hash(input)}`, value: JSON.stringify(input), updatedAt: new Date().toISOString() }).onConflictDoNothing().run()
    })
  } catch (error) { evidence.push({ verdict: 'insufficient', error: String(error) }) }
  const at = new Date().toISOString()
  const value = JSON.stringify({ episodeId, inputHash: hash(snapshot()), evidence, mediaReviewPassed: false, at })
  db.insert(schema.appSettings).values({ key, value, updatedAt: at }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedAt: at } }).run()
}
