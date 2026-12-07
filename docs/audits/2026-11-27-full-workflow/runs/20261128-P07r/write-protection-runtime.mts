import assert from 'node:assert/strict'
await import('../20261128-P07p/manual-pause-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { storyboardTools, storyboardDirectorTools } = await import('../../../../../backend/src/agents/tools/storyboard-tools.js')
const { buildAgentRequestContext } = await import('../../../../../backend/src/agents/context.js')
const { optimizeStoryboardShot } = await import('../../../../../backend/src/services/pipeline-shot-ops.js')
const shot = db.select().from(schema.storyboards).all().find(row => row.title === '第一集保留段人工镜头')!
const snapshot = () => [schema.storyboards, schema.storyboardLines, schema.storyboardCharacters,
  schema.storyboardProps, schema.assets, schema.storyboardPipelineJobs, schema.storyboardSkeletons].map(table => db.select().from(table).all())
const before = snapshot()
const requestContext = buildAgentRequestContext({ dramaId: 1, episodeId: 1 })
const actions = [
  ['update', () => (storyboardTools.updateStoryboard as any).execute({ storyboard_id: shot.id, title: 'forbidden' }, { requestContext })],
  ['upsert-batch', () => (storyboardTools.saveStoryboards as any).execute({ storyboards: [
    { shot_number: 99, title: 'must not insert', description: 'An empty room.', duration: 6 },
    { shot_number: shot.storyboardNumber, title: 'forbidden', description: 'An empty room.', duration: 6 },
  ] }, { requestContext })],
  ['repair', () => {
    requestContext.set('pipelineStage', 'repair')
    requestContext.set('pipelineShotNumber', shot.storyboardNumber)
    requestContext.set('pipelineSkeleton', { id: 777, episodeId: 1, storyboardNumber: shot.storyboardNumber } as any)
    return (storyboardDirectorTools.saveRepairedStoryboard as any).execute({ skeleton_id: 777, description: 'forbidden', video_prompt: 'forbidden' }, { requestContext })
  }],
  ['optimize', () => optimizeStoryboardShot(shot.id, { runners: { repair: async () => { throw new Error('must not call runner') } } as any })],
] as const
for (const [action, execute] of actions) {
  await assert.rejects(execute, /人工覆盖提示词/)
  assert.deepEqual(snapshot(), before)
  console.log(JSON.stringify({ mode: 'manual-write-protection', action, shotId: shot.id, counts: before.map(rows => rows.length) }))
}
