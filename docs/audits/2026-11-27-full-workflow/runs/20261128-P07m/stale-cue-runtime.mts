import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { eq } = createRequire(new URL('../../../../../backend/package.json', import.meta.url))('drizzle-orm')
await import('../20261128-P07g/sound-scope-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { describeSoundPlan } = await import('../../../../../backend/src/services/sound-plan-audio.js')
const { startSoundPlanGeneration } = await import('../../../../../backend/src/services/sound-plan-generation.js')
const cue = db.select().from(schema.soundCues).all().at(-1)!
db.update(schema.soundCues).set({ fromShotId: 999999 }).where(eq(schema.soundCues.id, cue.id)).run()
const snapshot = () => [schema.soundCues, schema.dubbingJobs, schema.episodeAudioClips].map(table => db.select().from(table).all())
const before = snapshot()
await assert.rejects(() => startSoundPlanGeneration(1, { cueIds: [cue.id] }), /来源镜头已失效/)
const view = await describeSoundPlan(1, 1, { audioConfigReady: true })
const stale = view.cues.find(row => row.id === cue.id)!
assert.equal(stale.can_generate, false)
assert.equal(stale.can_attach, false)
assert.match(stale.generation_error, /来源镜头已失效/)
assert.deepEqual(snapshot(), before)
console.log(JSON.stringify({ mode: 'stale-cue-blocked-without-task', cueId: cue.id, error: stale.generation_error, counts: before.map(rows => rows.length) }))
