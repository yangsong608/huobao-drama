import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { createOpeningCrewWork, reserveCrewAttempt, readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
const { recordCrewComposition, listCrewWorkEvents } = await import('../../../../../backend/src/services/crew-results.js')
const { setCrewAutomation, crewAutomationState } = await import('../../../../../backend/src/services/crew-automation.js')
const { crewRepairAttemptQuota } = await import('../../../../../backend/src/services/crew-repair-budget.js')
const { visualReviewFields } = await import('../../../../../backend/src/services/crew-visual-review.js')
const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, 2)).get()!
db.update(schema.storyboards).set({ description: shot.description, videoPrompt: shot.videoPrompt, firstFrameImage: null }).where(eq(schema.storyboards.id, 3)).run()
const work = await createOpeningCrewWork(3, 'two-round-controlled-20261128')
assert.equal(crewRepairAttemptQuota(3, work.inputHash).used, 0)
const reserved = await reserveCrewAttempt(work.id, work.revision)
await recordCrewComposition(work.id, reserved.activeTaskId!, { composition: 'Controlled opening composition; protocol fixture only', missing: [], verdict: 'ready' })
const fixtureFetch = globalThis.fetch
let images = 0
let reviews = 0
globalThis.fetch = (async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if (url.includes('/images/')) { images++; return fixtureFetch(input, init) }
  if (!url.startsWith('https://example.invalid/')) throw new Error('external network disabled')
  reviews++
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ checks: visualReviewFields.map(field => ({ field,
    verdict: reviews <= 2 && field === 'starting_state' ? 'reject' : 'pass', evidence: `controlled review ${reviews}; not content acceptance` })) }) } }] }), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch
const ready = readCrewWork(work.id)
setCrewAutomation(work.id, ready.revision, true)
for (let attempt = 0; attempt < 600; attempt++) {
  if (readCrewWork(work.id).status === 'signed' && crewAutomationState(work.id)?.enabled === false) break
  if (attempt === 599) throw new Error(`two rounds did not finish: ${readCrewWork(work.id).status}`)
  await new Promise(resolve => setTimeout(resolve, 50))
}
const final = readCrewWork(work.id)
const quota = crewRepairAttemptQuota(3, work.inputHash)
const events = listCrewWorkEvents(work.id)
assert.equal(images, 3)
assert.equal(reviews, 3)
assert.equal(quota.used, 2)
assert.equal(events.filter(event => event.kind === 'visual_review' && JSON.parse(event.payloadJson).report.verdict === 'reject').length, 2)
assert.equal(events.filter(event => event.kind === 'adoption').length, 0)
assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, 3)).get()!.firstFrameImage, null)
const tasks = db.select().from(schema.sysTask).all().filter(task => task.storyboardId === 3)
assert.equal(tasks.filter(task => task.stage === 'crew_photography').length, 1)
console.log(JSON.stringify({ mode: 'new-work-two-actual-image-repairs-controlled-providers-seeded-composition', workId: work.id,
  status: final.status, revision: final.revision, images, reviews, quota, automaticAdoption: false,
  events: events.map(event => ({ id: event.id, kind: event.kind, taskId: event.taskId })),
  tasks: tasks.map(task => ({ id: task.id, type: task.type, stage: task.stage, status: task.status })) }))
