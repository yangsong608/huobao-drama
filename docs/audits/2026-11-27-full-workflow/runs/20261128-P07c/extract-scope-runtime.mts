import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { buildAgentRequestContext } = await import('../../../../../backend/src/agents/context.js')
const { extractTools } = await import('../../../../../backend/src/agents/tools/extract-tools.js')
const snapshot = () => [schema.characters, schema.scenes, schema.props, schema.episodeCharacters,
  schema.episodeScenes, schema.episodeProps, schema.sysTask].map(table => db.select().from(table).all())
const before = snapshot()
const requestContext = buildAgentRequestContext({ dramaId: 999999, episodeId: 1 })
for (const [name, tool, input] of [
  ['readScriptForExtraction', extractTools.readScriptForExtraction, {}],
  ['readExistingCharacters', extractTools.readExistingCharacters, {}],
  ['readExistingScenes', extractTools.readExistingScenes, {}],
  ['readExistingProps', extractTools.readExistingProps, {}],
  ['saveDedupCharacters', extractTools.saveDedupCharacters, { characters: [{ name: 'forbidden character' }], generate_assets: false }],
  ['saveDedupScenes', extractTools.saveDedupScenes, { scenes: [{ location: 'forbidden location', time: 'night' }] }],
  ['saveDedupProps', extractTools.saveDedupProps, { props: [{ name: 'forbidden prop' }] }],
] as const) {
  const result = await (tool as any).execute(input, { requestContext })
  assert.match(result.error, /不属于/)
  console.log(JSON.stringify({ mode: 'extract-tool-scope-rejection', name, result }))
}
assert.deepEqual(snapshot(), before)
console.log(JSON.stringify({ mode: 'assets-links-and-tasks-unchanged', counts: before.map(rows => rows.length) }))
