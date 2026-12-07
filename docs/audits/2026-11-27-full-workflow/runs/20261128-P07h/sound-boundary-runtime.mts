import assert from 'node:assert/strict'
await import('../20261128-P07g/sound-scope-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { storyboardDirectorTools } = await import('../../../../../backend/src/agents/tools/storyboard-tools.js')
const { buildAgentRequestContext } = await import('../../../../../backend/src/agents/context.js')
const ts = new Date().toISOString()
const shots = db.select().from(schema.storyboards).all().filter(row => row.episodeId === 1 && !row.deletedAt)
const plan = db.select().from(schema.soundPlans).all().at(-1)!
const job = db.select().from(schema.storyboardPipelineJobs).all().at(-1)!
const cue = db.insert(schema.soundCues).values({ planId: plan.id, unitKey: 'cross-boundary', unitLabel: '跨段连续配乐', kind: 'bgm',
  fromShotId: shots[0]!.id, toShotId: shots[1]!.id, fromShotNumber: 1, toShotNumber: 2,
  description: '第一段延续到第二段的连续配乐', delivery: 'post', generationStatus: 'idle', createdAt: ts, updatedAt: ts }).returning().get()
const requestContext = buildAgentRequestContext({ dramaId: 1, episodeId: 1 })
requestContext.set('pipelineStage', 'sound')
requestContext.set('pipelineJobId', job.id)
const snapshot = () => [schema.storyboards, schema.soundPlans, schema.soundCues].map(table => db.select().from(table).all())
const before = snapshot()
await assert.rejects(() => (storyboardDirectorTools.saveSoundPlan as any).execute({ delivery: 'post', cues: [
  { unit_key: 'target', kind: 'ambience', from_shot_number: 2, to_shot_number: 2, description: '第二段新底噪' },
] }, { requestContext }), new RegExp(`线索 #${cue.id}.*跨越.*S02`))
assert.deepEqual(snapshot(), before)
console.log(JSON.stringify({ mode: 'cross-boundary-sound-rejected-without-writes', cueId: cue.id, planId: plan.id, counts: before.map(rows => rows.length) }))
