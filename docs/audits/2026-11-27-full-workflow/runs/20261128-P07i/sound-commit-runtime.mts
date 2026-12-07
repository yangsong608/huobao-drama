import assert from 'node:assert/strict'
await import('../20261128-P07h/sound-boundary-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { finalizeScopedSegmentSplit } = await import('../../../../../backend/src/services/storyboard-segment-split.js')
const ts = new Date().toISOString()
const job = db.select().from(schema.storyboardPipelineJobs).all().at(-1)!
const old = db.select().from(schema.storyboards).all().find(row => row.episodeId === 1 && row.storyboardNumber === 2)!
const draft = db.insert(schema.storyboards).values({ episodeId: 1, storyboardNumber: 1000, title: '尚未提交的第二段草稿',
  status: 'staging', stagingJobId: job.id, createdAt: ts, updatedAt: ts }).returning().get()
const snapshot = () => [schema.episodes, schema.storyboards, schema.storyboardCharacters, schema.storyboardProps,
  schema.storyboardLines, schema.soundPlans, schema.soundCues, schema.storyboardPipelineJobs].map(table => db.select().from(table).all())
const before = snapshot()
assert.throws(() => finalizeScopedSegmentSplit(1, job.id, { segmentKey: 'S02', shotNumberBase: 1000,
  oldStoryboardIds: [old.id], oldStoryboardNumbers: [2], previousStoryboardNumber: 1 }), /拒绝合并.*跨越 S02/)
assert.deepEqual(snapshot(), before)
console.log(JSON.stringify({ mode: 'segment-commit-rejected-before-deleting-sound-endpoint', oldShotId: old.id, draftId: draft.id, counts: before.map(rows => rows.length) }))
