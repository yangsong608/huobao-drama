import assert from 'node:assert/strict'
await import('../20261128-P07f/two-episode-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { storyboardDirectorTools } = await import('../../../../../backend/src/agents/tools/storyboard-tools.js')
const { buildAgentRequestContext } = await import('../../../../../backend/src/agents/context.js')
const ts = new Date().toISOString()
const shots = db.select().from(schema.storyboards).all().filter(row => row.episodeId === 1 && !row.deletedAt)
const first = shots[0]!
const target = shots[1]!
const job = db.insert(schema.storyboardPipelineJobs).values({ episodeId: 1, dramaId: 1, message: 'S02 sound scope',
  stateJson: JSON.stringify({ chunks: [], scope: { segmentKey: 'S02' } }), createdAt: ts, updatedAt: ts }).returning().get()
db.insert(schema.storyboardSkeletons).values({ jobId: job.id, episodeId: 1, dramaId: 1, storyboardNumber: target.storyboardNumber,
  storyboardId: target.id, actionSummary: 'Empty room', sourceExcerpt: 'Empty room', status: 'validated', createdAt: ts, updatedAt: ts }).run()
const plan = db.insert(schema.soundPlans).values({ episodeId: 1, dramaId: 1, status: 'done', planJson: JSON.stringify({ delivery: 'post' }),
  createdAt: ts, updatedAt: ts }).returning().get()
const cue = db.insert(schema.soundCues).values({ planId: plan.id, unitKey: 'manual-first', kind: 'ambience', fromShotId: first.id,
  toShotId: first.id, fromShotNumber: first.storyboardNumber, toShotNumber: first.storyboardNumber, description: '保留第一段室内底噪',
  delivery: 'post', generationStatus: 'idle', createdAt: ts, updatedAt: ts }).returning().get()
const snapshot = () => [schema.storyboards, schema.soundPlans, schema.soundCues].map(table => db.select().from(table).all())
const before = snapshot()
const requestContext = buildAgentRequestContext({ dramaId: 1, episodeId: 1 })
requestContext.set('pipelineStage', 'sound')
requestContext.set('pipelineJobId', job.id)
const run = (delivery: 'native' | 'post') => (storyboardDirectorTools.saveSoundPlan as any).execute({ delivery, cues: [
  { unit_key: 'target', kind: 'ambience', from_shot_number: target.storyboardNumber, to_shot_number: target.storyboardNumber, description: '第二段室内底噪' },
] }, { requestContext })
await assert.rejects(() => run('native'), /保留线索.*不一致/)
assert.deepEqual(snapshot(), before)
const saved = await run('post')
assert.equal(saved.error, undefined)
assert.equal(saved.cues, 2)
assert.deepEqual(db.select().from(schema.storyboards).all().filter(row => row.id !== target.id), before[0]!.filter(row => row.id !== target.id))
assert.deepEqual(db.select().from(schema.soundCues).all().find(row => row.id === cue.id), cue)
console.log(JSON.stringify({ mode: 'sound-mode-conflict-rejected-and-preserved', saved, preservedShots: before[0]!.length - 1, cueId: cue.id }))
