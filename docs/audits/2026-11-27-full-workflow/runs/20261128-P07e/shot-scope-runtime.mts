import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { storyboardTools, storyboardDirectorTools } = await import('../../../../../backend/src/agents/tools/storyboard-tools.js')
const { buildAgentRequestContext } = await import('../../../../../backend/src/agents/context.js')
const requestContext = buildAgentRequestContext({ dramaId: 999999, episodeId: 1 })
const snapshot = () => [schema.storyboards, schema.storyboardCharacters, schema.storyboardProps, schema.soundPlans].map(table => db.select().from(table).all())
const before = snapshot()
for (const [name, tool, input] of [
  ['readStoryboardContext', storyboardTools.readStoryboardContext, {}],
  ['saveStoryboards', storyboardTools.saveStoryboards, { storyboards: [], replace_existing: true }],
  ['updateStoryboard', storyboardTools.updateStoryboard, { storyboard_id: 1, title: 'forbidden' }],
  ['readStoryboardPipelineContext', storyboardDirectorTools.readStoryboardPipelineContext, {}],
  ['saveStoryboardSkeletons', storyboardDirectorTools.saveStoryboardSkeletons, { skeletons: [] }],
  ['saveRepairedStoryboard', storyboardDirectorTools.saveRepairedStoryboard, { skeleton_id: 1, description: 'still', video_prompt: 'still' }],
  ['saveSoundPlan', storyboardDirectorTools.saveSoundPlan, { delivery: 'post', cues: [] }],
] as const) {
  const result = await (tool as any).execute(input, { requestContext })
  assert.match(result.error, /不属于/)
  assert.deepEqual(snapshot(), before)
  console.log(JSON.stringify({ mode: 'shot-tool-project-scope-rejected', name, result }))
}
console.log(JSON.stringify({ mode: 'shots-links-and-sound-plans-unchanged', counts: before.map(rows => rows.length) }))
