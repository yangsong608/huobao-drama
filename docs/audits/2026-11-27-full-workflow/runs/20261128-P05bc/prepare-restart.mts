import fs from 'node:fs'
import path from 'node:path'
await import('../20261128-P05am/image-retry-runtime.mts')
const { stopCrewWorker } = await import('../../../../../backend/src/services/crew-worker.js')
const { readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
const { setCrewAutomation } = await import('../../../../../backend/src/services/crew-automation.js')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
stopCrewWorker()
const work = readCrewWork(2)
setCrewAutomation(2, work.revision, true)
if (process.argv.includes('--unknown')) {
  db.update(schema.crewWorks).set({ status: 'submission_unknown' }).where(eq(schema.crewWorks.id, 2)).run()
}
const root = path.dirname(process.env.SQLITE_PATH!)
fs.writeFileSync(path.resolve('tmp/p05bc-root.json'), JSON.stringify({ root, mode: process.argv.includes('--unknown') ? 'unknown' : 'resume', pid: process.pid }))
console.log(JSON.stringify({ preparedRoot: root, work: readCrewWork(2), mode: 'automation-persisted-before-process-exit' }))
;(db as any).$client.close()
process.exit(0)
