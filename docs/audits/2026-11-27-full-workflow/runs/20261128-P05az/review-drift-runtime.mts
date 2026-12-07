await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { reserveVisualReview } = await import('../../../../../backend/src/services/crew-visual-review.js')
db.update(schema.crewWorks).set({ status: 'awaiting_visual_review' }).where(eq(schema.crewWorks.id, 2)).run()
globalThis.fetch = (async () => { throw new Error('unexpected provider request in drift fixture') }) as typeof fetch
const work = db.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, 2)).get()!
const reserved = await reserveVisualReview(2, JSON.parse(work.artifactJson!).eventId, work.revision, 'queued')
db.update(schema.aiServiceConfigs).set({ baseUrl: 'https://changed.invalid' }).where(eq(schema.aiServiceConfigs.id, reserved.task.configId!)).run()
console.log(JSON.stringify({ mode: 'controlled-review-config-drift-zero-request', taskId: reserved.task.id }))
