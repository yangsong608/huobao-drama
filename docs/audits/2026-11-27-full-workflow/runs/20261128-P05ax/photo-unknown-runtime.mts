await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { enqueueCrewAttempt } = await import('../../../../../backend/src/services/crew-work.js')
db.update(schema.crewWorks).set({ status: 'ready' }).where(eq(schema.crewWorks.id, 2)).run()
let calls = 0
globalThis.fetch = (async () => {
  console.log(JSON.stringify({ controlledPhotoCalls: ++calls }))
  return new Response('controlled uncertain photo submission', { status: 503 })
}) as typeof fetch
await enqueueCrewAttempt(2, 13)
console.log(JSON.stringify({ mode: 'controlled-photo-503-not-real-provider' }))
