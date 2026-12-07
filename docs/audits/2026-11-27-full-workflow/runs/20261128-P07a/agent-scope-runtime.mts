import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { default: route } = await import('../../../../../backend/src/routes/agent.js')
const before = db.select().from(schema.episodes).all()
const count = db.select().from(schema.sysTask).all().length
for (const type of ['script_rewriter', 'director_planner', 'extractor', 'prompt_generator']) {
  const response = await route.request(`/${type}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ drama_id: 999999, episode_id: 1, message: 'controlled mismatched project; must not call model' }) })
  const body = await response.json() as any
  assert.equal(response.status, 400)
  assert.match(body.message, /不属于/)
  console.log(JSON.stringify({ mode: 'actual-chat-route-scope-rejection', type, status: response.status, body }))
}
assert.deepEqual(db.select().from(schema.episodes).all(), before)
assert.equal(db.select().from(schema.sysTask).all().length, count)
console.log(JSON.stringify({ mode: 'episode-rows-and-task-count-unchanged', episodeIds: before.map(row => row.id), taskCount: count }))
