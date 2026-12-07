import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
await import('../20261128-P07v/v3-drift-runtime.mts')
const { eq } = createRequire(new URL('../../../../../backend/package.json', import.meta.url))('drizzle-orm')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { saveScriptForEpisode, scriptRewriteInputFingerprint } = await import('../../../../../backend/src/services/script-adaptation.js')
const ep = db.select().from(schema.episodes).where(eq(schema.episodes.id, 2)).get()!
const token = scriptRewriteInputFingerprint(ep.id)
db.update(schema.episodes).set({ content: ep.content + '\n用户在编剧执行期间补充原文。' }).where(eq(schema.episodes.id, ep.id)).run()
const snapshot = () => [schema.episodes, schema.scriptAdaptations, schema.storyboards].map(table => db.select().from(table).all())
const before = snapshot()
assert.throws(() => saveScriptForEpisode({ episodeId: ep.id, script: ep.scriptContent!, inputFingerprint: token }), /依据已变化|批准 D0/)
assert.deepEqual(snapshot(), before)
console.log(JSON.stringify({ mode: 'writer-input-drift-blocked', episodeId: ep.id, supplierCalls: 0, tablesUnchanged: 3 }))
