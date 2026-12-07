import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
await import('../20261128-P07t/repeat-runtime.mts')
const { eq } = createRequire(new URL('../../../../../backend/package.json', import.meta.url))('drizzle-orm')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { storyboardScopeFingerprint } = await import('../../../../../backend/src/services/storyboard-scope-fingerprint.js')
const { runStoryboardPipelineJob } = await import('../../../../../backend/src/services/storyboard-pipeline.js')
const ep = db.select().from(schema.episodes).all().find(row => row.dramaId === 2 && row.episodeNumber === 1)!
const shot = db.select().from(schema.storyboards).all().find(row => row.episodeId === ep.id && row.segmentKey === 'S01' && !row.deletedAt)!
const ts = new Date().toISOString()
const scope = { segmentKey: 'S01', shotNumberBase: 2000, oldStoryboardIds: [shot.id], oldStoryboardNumbers: [shot.storyboardNumber],
  previousStoryboardNumber: 0, expectedFingerprint: storyboardScopeFingerprint(db, ep.id, [shot.id]) }
const job = db.insert(schema.storyboardPipelineJobs).values({ dramaId: 2, episodeId: ep.id, stage: 'repair', message: 'version conflict',
  stateJson: JSON.stringify({ chunks: [], scope, storyboardsCleared: true }), createdAt: ts, updatedAt: ts }).returning().get()
const draft = db.insert(schema.storyboards).values({ episodeId: ep.id, storyboardNumber: 2000, segmentKey: 'S01',
  status: 'staging', stagingJobId: job.id, createdAt: ts, updatedAt: ts }).returning().get()
db.insert(schema.storyboardSkeletons).values({ jobId: job.id, dramaId: 2, episodeId: ep.id, storyboardNumber: 2000,
  storyboardId: draft.id, status: 'validated', actionSummary: 'empty room', sourceExcerpt: 'empty room', createdAt: ts, updatedAt: ts }).run()
db.update(schema.storyboards).set({ title: '任务运行后用户修改的镜头' }).where(eq(schema.storyboards.id, shot.id)).run()
const snapshot = () => [schema.storyboards, schema.storyboardLines, schema.storyboardCharacters, schema.storyboardProps, schema.assets].map(table => db.select().from(table).all())
const before = snapshot()
let calls = 0
await runStoryboardPipelineJob(job.id, { repair: async () => { calls++ }, sound: async () => { calls++ } })
const blocked = db.select().from(schema.storyboardPipelineJobs).where(eq(schema.storyboardPipelineJobs.id, job.id)).get()!
assert.equal(blocked.status, 'interrupted')
assert.match(blocked.errorMsg!, /较新版本/)
assert.deepEqual(snapshot(), before)
assert.equal(calls, 0)
console.log(JSON.stringify({ mode: 'version-conflict-paused', episodeId: ep.id, jobId: job.id, draftId: draft.id, calls, error: blocked.errorMsg }))
