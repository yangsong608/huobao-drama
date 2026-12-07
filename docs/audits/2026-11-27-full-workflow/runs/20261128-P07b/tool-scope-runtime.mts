import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { buildAgentRequestContext } = await import('../../../../../backend/src/agents/context.js')
const { scriptTools } = await import('../../../../../backend/src/agents/tools/script-tools.js')
const { directorPlanTools } = await import('../../../../../backend/src/agents/tools/director-plan-tools.js')
const before = db.select().from(schema.episodes).all()
const plans = db.select().from(schema.storyboardV2Plans).all()
const requestContext = buildAgentRequestContext({ dramaId: 999999, episodeId: 1, scriptSegmentKey: 'S01', scriptBaseVersion: 0 })
for (const [name, tool, input] of [
  ['readEpisodeScript', scriptTools.readEpisodeScript, {}],
  ['rewriteToScreenplay', scriptTools.rewriteToScreenplay, {}],
  ['saveScript', scriptTools.saveScript, { content: 'controlled scope rejection' }],
  ['saveScriptSegment', scriptTools.saveScriptSegment, { content: 'controlled scope rejection' }],
  ['readDirectorSource', directorPlanTools.readDirectorSource, { stage: 'preproduction' }],
  ['saveDirectorPlan', directorPlanTools.saveDirectorPlan, { stage: 'preproduction', plan: {} }],
] as const) {
  const result = await (tool as any).execute(input, { requestContext })
  assert.match(result.error, /不属于/)
  assert.equal(result.content, undefined)
  assert.equal(result.source_content, undefined)
  console.log(JSON.stringify({ mode: 'direct-tool-mismatched-scope-rejected', tool: name, result }))
}
assert.deepEqual(db.select().from(schema.episodes).all(), before)
assert.deepEqual(db.select().from(schema.storyboardV2Plans).all(), plans)
console.log(JSON.stringify({ mode: 'episodes-and-plans-unchanged', episodes: before.length, plans: plans.length }))
