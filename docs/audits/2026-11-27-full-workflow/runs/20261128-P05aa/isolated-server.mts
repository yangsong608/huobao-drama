import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { serve } from '../../../../../backend/node_modules/@hono/node-server/dist/index.mjs'
import { serveStatic } from '../../../../../backend/node_modules/@hono/node-server/dist/serve-static.mjs'
import { Hono } from '../../../../../backend/node_modules/hono/dist/index.js'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-p05aa-'))
const source = path.join(os.tmpdir(), 'huobao-p05z-isolated')
const original = new Database(path.join(source, 'test.sqlite3'), { readonly: true })
await original.backup(path.join(root, 'test.sqlite3'))
original.close()
for (const directory of ['workspace', 'static']) fs.cpSync(path.join(source, directory), path.join(root, directory), { recursive: true })
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  WORKSPACE_PATH: path.join(root, 'workspace'), STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false' })
let networkCalls = 0
globalThis.fetch = (async () => { networkCalls += 1; throw new Error('P05aa network disabled') }) as typeof fetch
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { reserveVisualReview, recordVisualReview, recoverReceivedVisualReviews, visualReviewFields } = await import('../../../../../backend/src/services/crew-visual-review.js')
const { CrewInputReadConflict } = await import('../../../../../backend/src/services/crew-input.js')
const { markInterruptedCrewWorks, readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
const work = readCrewWork(1)
const reservation = await reserveVisualReview(1, JSON.parse(work.artifactJson!).eventId, work.revision)
const checks = visualReviewFields.map(field => ({ field, verdict: 'pass', evidence: `controlled protocol fixture: ${field}; not content approval` }))
await assert.rejects(recordVisualReview(1, reservation.task.id, { checks }, async () => {
  throw new CrewInputReadConflict('controlled receipt conflict')
}), CrewInputReadConflict)
assert.equal(markInterruptedCrewWorks(), 1)
assert.equal(readCrewWork(1).status, 'submission_unknown')
const recovery = await recoverReceivedVisualReviews()
assert.equal(recovery.recovered, 1)
assert.deepEqual(recovery.failed, [])
assert.equal((await recoverReceivedVisualReviews()).recovered, 0)
assert.equal(readCrewWork(1).status, 'signed')
assert.equal(networkCalls, 0)
const app = new Hono()
for (const [prefix, module] of [
  ['/episodes', 'episodes'], ['/dramas', 'dramas'], ['/storyboards', 'storyboards'], ['', 'crewWorks'], ['/ai-configs', 'aiConfigs'],
]) app.route(`/api/v1${prefix}`, (await import(`../../../../../backend/src/routes/${module}.js`)).default)
app.get('/audit/identity', c => c.json({ root, pid: process.pid, networkCalls, recovery, fixture: 'controlled-review-not-content-approval' }))
app.get('/api/*', c => c.json({ code: 200, data: [] }))
app.use('/static/*', serveStatic({ root }))
const frontendRoot = process.env.FRONTEND_DIST || path.resolve('frontend/.output/public')
app.use('/*', serveStatic({ root: frontendRoot }))
app.get('*', c => c.html(fs.readFileSync(path.join(frontendRoot, 'index.html'), 'utf8')))
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 5693 })
console.log(JSON.stringify({ root, pid: process.pid, port: 5693, recovery, networkCalls, status: readCrewWork(1).status, frontendRoot }))
process.on('SIGINT', () => { server.close(); (db as any).$client.close(); process.exit(0) })
