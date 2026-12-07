import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'

const root = path.join(os.tmpdir(), 'huobao-p05z-isolated')
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  WORKSPACE_PATH: path.join(root, 'workspace'), STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false' })
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const sharp = (await import('../../../../../backend/node_modules/sharp/lib/index.js')).default
const { reserveCrewAttempt } = await import('../../../../../backend/src/services/crew-work.js')
const { recordCrewImageCandidate, recoverCompletedCrewImages } = await import('../../../../../backend/src/services/crew-results.js')
const { CrewInputReadConflict } = await import('../../../../../backend/src/services/crew-input.js')
const attempt = await reserveCrewAttempt(1, 0)
const work = db.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, 1)).get()!
const bytes = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#206b53' } }).png().toBuffer()
await fs.writeFile(path.join(root, 'static', 'controlled-recovery.png'), bytes)
const ts = new Date().toISOString()
db.update(schema.sysTask).set({ status: 'completed' }).where(eq(schema.sysTask.id, attempt.activeTaskId!)).run()
const task = db.insert(schema.sysTask).values({ type: 'image', status: 'completed', dramaId: work.dramaId,
  episodeId: work.episodeId, storyboardId: work.storyboardId, localPath: 'static/controlled-recovery.png',
  params: JSON.stringify({ frameType: 'composed', crewWorkId: work.id, crewInputHash: work.inputHash }),
  createdAt: ts, updatedAt: ts }).returning().get()
db.update(schema.crewWorks).set({ activeTaskId: task.id }).where(eq(schema.crewWorks.id, work.id)).run()
await assert.rejects(recordCrewImageCandidate(work.id, task.id, false, async () => {
  throw new CrewInputReadConflict('controlled input read conflict')
}), CrewInputReadConflict)
assert.equal(db.select().from(schema.sysTask).where(eq(schema.sysTask.id, task.id)).get()!.status, 'completed')
let networkCalls = 0
globalThis.fetch = (async () => { networkCalls += 1; throw new Error('network disabled') }) as typeof fetch
const recovery = await recoverCompletedCrewImages()
assert.equal(recovery.recovered, 1)
assert.deepEqual(recovery.failed, [])
assert.equal((await recoverCompletedCrewImages()).recovered, 0)
assert.equal(networkCalls, 0)
assert.equal(db.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, work.id)).get()!.status, 'awaiting_visual_review')
console.log(JSON.stringify({ root, workId: work.id, taskId: task.id, recovery, networkCalls, fixture: 'solid-color-test-image-not-production' }))
;(db as any).$client.close()
