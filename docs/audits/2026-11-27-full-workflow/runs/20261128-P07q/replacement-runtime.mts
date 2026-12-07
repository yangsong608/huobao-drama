import assert from 'node:assert/strict'
await import('../20261128-P07p/manual-pause-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { storyboardTools } = await import('../../../../../backend/src/agents/tools/storyboard-tools.js')
const { buildAgentRequestContext } = await import('../../../../../backend/src/agents/context.js')
const snapshot = () => [schema.storyboards, schema.storyboardLines, schema.storyboardCharacters, schema.storyboardProps, schema.assets].map(table => db.select().from(table).all())
const before = snapshot()
const requestContext = buildAgentRequestContext({ dramaId: 1, episodeId: 1 })
await assert.rejects(() => (storyboardTools.saveStoryboards as any).execute({ replace_existing: true,
  storyboards: [{ shot_number: 1, title: 'forbidden replacement', description: 'An empty room.', duration: 6 }] }, { requestContext }), /人工台词/)
assert.deepEqual(snapshot(), before)
console.log(JSON.stringify({ mode: 'whole-episode-tool-manual-protection', counts: before.map(rows => rows.length) }))
