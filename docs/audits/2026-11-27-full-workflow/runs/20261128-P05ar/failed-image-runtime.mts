await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { generateCrewOpeningImage } = await import('../../../../../backend/src/services/crew-execution.js')
const fixtureFetch = globalThis.fetch
let failOnce = true
globalThis.fetch = (async (input, init) => {
  if (failOnce && String(input).includes('/images/')) { failOnce = false; return new Response('controlled explicit rejection', { status: 422 }) }
  return fixtureFetch(input, init)
}) as typeof fetch
const id = await generateCrewOpeningImage(2, 13, true)
for (let attempt = 0; attempt < 200; attempt++) {
  const work = db.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, 2)).get()!
  if (work.status === 'failed') { console.log(JSON.stringify({ failedTaskId: id, revision: work.revision, mode: 'actual-controlled-422-rejection' })); break }
  if (attempt === 199) throw new Error('failed image did not settle')
  await new Promise(resolve => setTimeout(resolve, 25))
}
