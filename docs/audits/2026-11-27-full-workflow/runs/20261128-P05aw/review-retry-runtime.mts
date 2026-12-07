await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { reserveVisualReview, visualReviewFields } = await import('../../../../../backend/src/services/crew-visual-review.js')
db.update(schema.crewWorks).set({ status: 'awaiting_visual_review' }).where(eq(schema.crewWorks.id, 2)).run()
let calls = 0
globalThis.fetch = (async () => {
  calls++
  console.log(JSON.stringify({ controlledVisualCalls: calls }))
  return new Response(JSON.stringify({ choices: [{ message: { content: calls === 1 ? 'invalid controlled output'
    : JSON.stringify({ checks: visualReviewFields.map(field => ({ field, verdict: 'pass', evidence: 'controlled protocol only' })) }) } }] }))
}) as typeof fetch
const work = db.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, 2)).get()!
await reserveVisualReview(2, JSON.parse(work.artifactJson!).eventId, work.revision, 'queued')
console.log(JSON.stringify({ mode: 'controlled-review-failure-then-ui-retry' }))
