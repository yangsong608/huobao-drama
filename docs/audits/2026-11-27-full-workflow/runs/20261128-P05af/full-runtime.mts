import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'

const existingRoot = process.env.AUDIT_RUNTIME_ROOT
const root = existingRoot || fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-p05af-'))
if (!existingRoot) {
  const source = path.join(os.tmpdir(), 'huobao-p05z-isolated')
  const sourceDb = new Database(path.join(source, 'test.sqlite3'), { readonly: true })
  await sourceDb.backup(path.join(root, 'test.sqlite3'))
  sourceDb.close()
  for (const directory of ['workspace', 'static']) fs.cpSync(path.join(source, directory), path.join(root, directory), { recursive: true })
}
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  WORKSPACE_PATH: path.join(root, 'workspace'), STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false',
  PORT: '5694', HOST: '127.0.0.1', HUOBAO_VERSION: 'audit-P05af-current-source' })
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { reserveVisualReview, visualReviewFields } = await import('../../../../../backend/src/services/crew-visual-review.js')
const { readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
if (!existingRoot) {
  assert.equal(db.select().from(schema.dramas).all().every(row => !row.storageDir), true)
  const work = readCrewWork(1)
  await reserveVisualReview(1, JSON.parse(work.artifactJson!).eventId, work.revision, 'queued')
  db.update(schema.storyboards).set({ actionStart: 'controlled changed starting state after queue' }).where(eq(schema.storyboards.id, work.storyboardId)).run()
}
const callsPath = path.join(root, 'controlled-model-calls.jsonl')
const checks = visualReviewFields.map(field => ({ field, verdict: 'pass', evidence: `controlled runtime fixture ${field}; not content acceptance` }))
globalThis.fetch = (async (input) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://example.invalid/')) throw new Error('P05ad external network disabled')
  fs.appendFileSync(callsPath, `${JSON.stringify({ pid: process.pid, controlled: true, at: new Date().toISOString() })}\n`)
  if (process.env.AUDIT_HOLD_MODEL === 'true') await new Promise(() => {})
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ checks }) } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } })
}) as typeof fetch
console.log(JSON.stringify({ root, pid: process.pid, port: 5694, before: readCrewWork(1).status,
  task: db.select().from(schema.sysTask).where(eq(schema.sysTask.id, readCrewWork(1).activeTaskId!)).get()?.status,
  mode: existingRoot ? 'restart-existing-isolated-runtime' : 'seeded-queued-before-full-index' }))
await import('../../../../../backend/src/index.js')
