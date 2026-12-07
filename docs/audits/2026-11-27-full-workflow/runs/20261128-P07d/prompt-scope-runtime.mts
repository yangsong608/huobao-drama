import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { imagePromptTools } = await import('../../../../../backend/src/agents/tools/image-prompt-tools.js')
const { buildAgentRequestContext } = await import('../../../../../backend/src/agents/context.js')
const ts = new Date().toISOString()
const other = db.insert(schema.dramas).values({ title: 'controlled foreign project', createdAt: ts, updatedAt: ts }).returning().get()
const context = { requestContext: buildAgentRequestContext({ dramaId: 1, episodeId: 1 }) }
for (const [table, tool, key, values] of [
  [schema.characters, imagePromptTools.saveCharacterFinalPrompt, 'character_id', { name: 'foreign character' }],
  [schema.scenes, imagePromptTools.saveSceneFinalPrompt, 'scene_id', { location: 'foreign location', time: 'night', prompt: 'controlled room' }],
  [schema.props, imagePromptTools.savePropFinalPrompt, 'prop_id', { name: 'foreign prop' }],
] as const) {
  const row = db.insert(table).values({ ...values, dramaId: other.id, finalPrompt: 'original controlled prompt', createdAt: ts, updatedAt: ts }).returning().get()
  const result = await (tool as any).execute({ [key]: row.id, prompt: 'forbidden replacement' }, context)
  assert.match(result.error, /不属于/)
  const current = db.select().from(table).all().find(item => item.id === row.id)
  assert.deepEqual(current, row)
  console.log(JSON.stringify({ mode: 'foreign-asset-prompt-refused-unchanged', key, id: row.id, result }))
}
