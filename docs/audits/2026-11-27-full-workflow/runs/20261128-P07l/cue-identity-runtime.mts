import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { eq } = createRequire(new URL('../../../../../backend/package.json', import.meta.url))('drizzle-orm')
await import('../20261128-P07g/sound-scope-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { describeSoundPlan } = await import('../../../../../backend/src/services/sound-plan-audio.js')
const first = db.select().from(schema.storyboards).all().find(row => row.episodeId === 1 && row.storyboardNumber === 1)!
db.update(schema.storyboards).set({ storyboardNumber: 4 }).where(eq(schema.storyboards.id, first.id)).run()
const before = db.select().from(schema.soundCues).all()
const view = await describeSoundPlan(1, 1, { audioConfigReady: false })
const carried = view.cues.find(row => row.from_shot_id === first.id)!
assert.equal(carried.from_shot_number, 4)
assert.equal(carried.to_shot_number, 4)
assert.match(carried.source_summary, /#4–#4/)
assert.ok(carried.start_ms > 0)
assert.deepEqual(db.select().from(schema.soundCues).all(), before)
console.log(JSON.stringify({ mode: 'cue-live-identity-after-reorder', cue: carried, storedCueUnchanged: true }))
