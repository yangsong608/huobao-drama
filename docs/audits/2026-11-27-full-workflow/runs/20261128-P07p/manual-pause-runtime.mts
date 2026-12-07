import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { eq } = createRequire(new URL('../../../../../backend/package.json', import.meta.url))('drizzle-orm')
await import('./nonempty-scope-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { runStoryboardPipelineJob } = await import('../../../../../backend/src/services/storyboard-pipeline.js')
const old = db.select().from(schema.storyboards).all().find(row => row.title === '第一集保留段人工镜头')!
const ts = new Date().toISOString()
const scope = { segmentKey: 'S02', shotNumberBase: 2000, oldStoryboardIds: [old.id], oldStoryboardNumbers: [old.storyboardNumber], previousStoryboardNumber: old.storyboardNumber - 1 }
const job = db.insert(schema.storyboardPipelineJobs).values({ episodeId: 1, dramaId: 1, stage: 'repair',
  stateJson: JSON.stringify({ chunks: [], scope, storyboardsCleared: true }), message: '人工保护验证', createdAt: ts, updatedAt: ts }).returning().get()
const draft = db.insert(schema.storyboards).values({ episodeId: 1, storyboardNumber: 2000, status: 'staging', stagingJobId: job.id, createdAt: ts, updatedAt: ts }).returning().get()
db.insert(schema.storyboardSkeletons).values({ jobId: job.id, episodeId: 1, dramaId: 1, storyboardNumber: 2000,
  storyboardId: draft.id, actionSummary: '空房', sourceExcerpt: '空房', status: 'validated', createdAt: ts, updatedAt: ts }).run()
const snapshot = () => [schema.storyboards, schema.storyboardLines, schema.storyboardCharacters, schema.storyboardProps, schema.assets].map(table => db.select().from(table).all())
const before = snapshot()
let calls = 0
await runStoryboardPipelineJob(job.id, { repair: async () => { calls++ }, sound: async () => { calls++ } })
const blocked = db.select().from(schema.storyboardPipelineJobs).where(eq(schema.storyboardPipelineJobs.id, job.id)).get()!
assert.equal(blocked.status, 'interrupted')
assert.equal(blocked.stage, 'repair')
assert.match(blocked.errorMsg!, /人工覆盖提示词.*锁定台词/)
assert.deepEqual(snapshot(), before)
assert.equal(calls, 0)
console.log(JSON.stringify({ mode: 'manual-content-paused-before-merge', jobId: job.id, draftId: draft.id,
  error: blocked.errorMsg, counts: before.map(rows => rows.length), calls }))
