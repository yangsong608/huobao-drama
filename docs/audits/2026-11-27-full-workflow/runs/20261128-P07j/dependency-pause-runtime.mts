import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { eq } = createRequire(new URL('../../../../../backend/package.json', import.meta.url))('drizzle-orm')
await import('../20261128-P07i/sound-commit-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { runStoryboardPipelineJob } = await import('../../../../../backend/src/services/storyboard-pipeline.js')
const job = db.select().from(schema.storyboardPipelineJobs).all().at(-1)!
const draft = db.select().from(schema.storyboards).all().find(row => row.stagingJobId === job.id)!
const ts = new Date().toISOString()
db.insert(schema.storyboardSkeletons).values({ jobId: job.id, episodeId: 1, dramaId: 1, storyboardNumber: draft.storyboardNumber,
  storyboardId: draft.id, status: 'validated', duration: 6, actionSummary: 'Empty room', sourceExcerpt: 'Empty room', createdAt: ts, updatedAt: ts }).run()
const scope = { segmentKey: 'S02', shotNumberBase: 1000, oldStoryboardIds: [2], oldStoryboardNumbers: [2], previousStoryboardNumber: 1 }
db.update(schema.storyboardPipelineJobs).set({ stage: 'repair', stateJson: JSON.stringify({ chunks: [], scope, storyboardsCleared: true }) })
  .where(eq(schema.storyboardPipelineJobs.id, job.id)).run()
const snapshot = () => [schema.storyboards, schema.soundPlans, schema.soundCues].map(table => db.select().from(table).all())
const before = snapshot()
let calls = 0
await runStoryboardPipelineJob(job.id, { repair: async () => { calls++ }, sound: async () => { calls++ } })
const blocked = db.select().from(schema.storyboardPipelineJobs).where(eq(schema.storyboardPipelineJobs.id, job.id)).get()!
assert.equal(blocked.status, 'interrupted')
assert.equal(blocked.stage, 'repair')
assert.notEqual(JSON.parse(blocked.stateJson || '{}').scopeRolledBack, true)
assert.match(blocked.errorMsg || '', /跨越 S02/)
assert.deepEqual(snapshot(), before)
assert.equal(calls, 0)
console.log(JSON.stringify({ mode: 'dependency-paused-with-validated-draft', jobId: job.id, draftId: draft.id, status: blocked.status, stage: blocked.stage, error: blocked.errorMsg, calls }))
