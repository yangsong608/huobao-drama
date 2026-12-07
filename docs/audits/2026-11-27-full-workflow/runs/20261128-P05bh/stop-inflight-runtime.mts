import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
const { setCrewAutomation, crewAutomationState } = await import('../../../../../backend/src/services/crew-automation.js')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const fixtureFetch = globalThis.fetch
let images = 0
let reviews = 0
let stoppedRevision = 0
globalThis.fetch = (async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if (url.includes('/images/')) {
    images++
    const work = readCrewWork(2)
    stoppedRevision = setCrewAutomation(2, work.revision, false).revision
    assert.throws(() => setCrewAutomation(2, work.revision, true), /版本已变化/)
  } else reviews++
  return fixtureFetch(input, init)
}) as typeof fetch
const work = readCrewWork(2)
setCrewAutomation(2, work.revision, true)
for (let attempt = 0; attempt < 300; attempt++) {
  if (readCrewWork(2).status === 'awaiting_visual_review') break
  if (attempt === 299) throw new Error('in-flight completion did not settle')
  await new Promise(resolve => setTimeout(resolve, 25))
}
await new Promise(resolve => setTimeout(resolve, 3500))
const final = readCrewWork(2)
assert.equal(final.status, 'awaiting_visual_review')
assert.equal(crewAutomationState(2)?.enabled, false)
assert.equal(images, 1)
assert.equal(reviews, 0)
assert.ok(final.revision > stoppedRevision)
const task = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, final.activeTaskId!)).get()!
assert.equal(task.status, 'completed')
console.log(JSON.stringify({ mode: 'controlled-stop-during-fetch-not-provider-cancellation', status: final.status,
  revision: final.revision, stoppedRevision, images, reviews, taskId: task.id, taskStatus: task.status,
  control: crewAutomationState(2), staleEnableRejected: true }))
