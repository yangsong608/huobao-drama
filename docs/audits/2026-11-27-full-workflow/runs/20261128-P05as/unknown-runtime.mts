await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { markInterruptedCrewWorks } = await import('../../../../../backend/src/services/crew-work.js')
const ts = new Date().toISOString()
const task = db.insert(schema.sysTask).values({ type: 'text', stage: 'crew_photography', status: 'processing',
  dramaId: 1, episodeId: 1, storyboardId: 2, provider: 'openai', model: 'controlled-only',
  params: JSON.stringify({ workId: 2 }), createdAt: ts, updatedAt: ts }).returning().get()
db.update(schema.crewWorks).set({ status: 'running', activeTaskId: task.id, revision: 13 }).where(eq(schema.crewWorks.id, 2)).run()
markInterruptedCrewWorks()
console.log(JSON.stringify({ mode: 'explicit-interrupted-task-fixture', taskId: task.id, workId: 2 }))
