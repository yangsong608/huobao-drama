import assert from 'node:assert/strict'
import path from 'node:path'
import { createRequire } from 'node:module'
const { eq } = createRequire(new URL('../../../../../backend/package.json', import.meta.url))('drizzle-orm')
const root = process.argv[2]!
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  WORKSPACE_PATH: path.join(root, 'workspace'), STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false' })
globalThis.fetch = (async () => { throw new Error('external network disabled') }) as typeof fetch
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { runStoryboardPipelineJob } = await import('../../../../../backend/src/services/storyboard-pipeline.js')
const plan = db.select().from(schema.soundPlans).all().at(-1)!
assert.equal(plan.version, 3)
const revision = JSON.parse(plan.planJson!).revision
assert.equal(revision.retiredCueId, 4)
assert.match(revision.reason, /确认停用旧跨段配乐/)
const history = db.select().from(schema.soundCues).where(eq(schema.soundCues.planId, revision.sourcePlanId)).all()
assert.ok(history.some(cue => cue.id === 4))
const before = db.select().from(schema.storyboards).all()
let repair = 0
let sound = 0
await runStoryboardPipelineJob(1, { repair: async () => { repair++ }, sound: async () => { sound++ } })
const job = db.select().from(schema.storyboardPipelineJobs).where(eq(schema.storyboardPipelineJobs.id, 1)).get()!
assert.equal(job.status, 'done')
assert.equal(JSON.parse(job.stateJson!).segmentCommitted, true)
assert.equal(repair, 0)
assert.equal(sound, 1)
assert.deepEqual(db.select().from(schema.soundCues).where(eq(schema.soundCues.planId, revision.sourcePlanId)).all(), history)
const after = db.select().from(schema.storyboards).all()
for (const shot of before.filter(shot => shot.episodeId !== 1)) assert.deepEqual(after.find(row => row.id === shot.id), shot)
console.log(JSON.stringify({ mode: 'ui-retirement-then-same-job-resume', revision, status: job.status, repair, sound,
  historyCueIds: history.map(cue => cue.id), shots: after.map(shot => ({ id: shot.id, number: shot.storyboardNumber, deleted: shot.deletedAt })) }))
;(db as any).$client.close()
