await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { reserveVisualReview } = await import('../../../../../backend/src/services/crew-visual-review.js')
db.update(schema.crewWorks).set({ status: 'awaiting_visual_review' }).where(eq(schema.crewWorks.id, 2)).run()
globalThis.fetch = (async () => new Response('controlled uncertain visual submission', { status: 503 })) as typeof fetch
const work = db.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, 2)).get()!
const reserved = await reserveVisualReview(2, JSON.parse(work.artifactJson!).eventId, work.revision, 'queued')
console.log(JSON.stringify({ mode: 'controlled-visual-503-not-real-provider', taskId: reserved.task.id }))
