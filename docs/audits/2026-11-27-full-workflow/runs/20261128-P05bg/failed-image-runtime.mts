import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { generateCrewOpeningImage } = await import('../../../../../backend/src/services/crew-execution.js')
const { reserveCrewAttempt, readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
const { crewWorkReadiness } = await import('../../../../../backend/src/services/crew-readiness.js')
db.update(schema.crewWorks).set({ status: 'awaiting_media', artifactJson: JSON.stringify({ eventId: 6 }), reviewJson: null }).where(eq(schema.crewWorks.id, 2)).run()
let calls = 0
globalThis.fetch = (async () => { calls++; return new Response('controlled explicit rejection', { status: 422 }) }) as typeof fetch
const taskId = await generateCrewOpeningImage(2, 13)
for (let attempt = 0; attempt < 200; attempt++) {
  if (readCrewWork(2).status === 'failed') break
  if (attempt === 199) throw new Error('image failure did not settle')
  await new Promise(resolve => setTimeout(resolve, 25))
}
const work = readCrewWork(2)
const before = db.select().from(schema.sysTask).all().length
await assert.rejects(reserveCrewAttempt(2, work.revision), /图片生成失败/)
assert.equal(db.select().from(schema.sysTask).all().length, before)
const readiness = await crewWorkReadiness(2)
assert.equal(readiness.retryableImageTaskId, taskId)
assert.match(readiness.photographyBlockedReason!, /图片生成失败/)
assert.equal(calls, 1)
console.log(JSON.stringify({ mode: 'controlled-initial-image-422-not-real-provider', workId: 2, status: work.status,
  revision: work.revision, taskId, tasksUnchanged: true, providerCalls: calls, readiness }))
