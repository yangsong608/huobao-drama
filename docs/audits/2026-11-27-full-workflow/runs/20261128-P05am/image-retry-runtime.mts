import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
import sharp from '../../../../../backend/node_modules/sharp/lib/index.js'
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-p05am-'))
const source = path.join(os.tmpdir(), 'huobao-p05ai-q3gQ8b')
const sourceDb = new Database(path.join(source, 'test.sqlite3'), { readonly: true })
await sourceDb.backup(path.join(root, 'test.sqlite3')); sourceDb.close()
for (const name of ['workspace', 'static']) fs.cpSync(path.join(source, name), path.join(root, name), { recursive: true })
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root, WORKSPACE_PATH: path.join(root, 'workspace'),
  STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false', HOST: '127.0.0.1', PORT: '5694' })
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { visualReviewFields } = await import('../../../../../backend/src/services/crew-visual-review.js')
const old = db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, 9)).get()!
const payload = JSON.parse(old.payloadJson)
payload.report.verdict = 'reject'
payload.report.checks.find((check: any) => check.field === 'starting_state').verdict = 'reject'
payload.report.checks.find((check: any) => check.field === 'starting_state').evidence = '受控图片提前摆动，保持既有构图并恢复静止'
const rejection = db.insert(schema.crewWorkEvents).values({ workId: 2, taskId: old.taskId, kind: 'visual_review',
  eventKey: 'controlled-image-rejection', payloadJson: JSON.stringify(payload), createdAt: new Date().toISOString() }).returning().get()
db.update(schema.crewWorks).set({ status: 'rejected', reviewJson: JSON.stringify({ eventId: rejection.id }), revision: 13 }).where(eq(schema.crewWorks.id, 2)).run()
db.update(schema.storyboards).set({ firstFrameImage: null, firstFrameRevision: 0 }).where(eq(schema.storyboards.id, 2)).run()
const png = await sharp({ create: { width: 640, height: 360, channels: 3, background: '#367aa6' } }).png().toBuffer()
globalThis.fetch = (async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://example.invalid/')) throw new Error('external network disabled')
  const kind = url.includes('/images/') ? 'image' : 'vision'
  fs.appendFileSync(path.join(root, 'calls.jsonl'), `${JSON.stringify({ kind, body: JSON.parse(String(init?.body || '{}')) })}\n`)
  return new Response(JSON.stringify(kind === 'image' ? { data: [{ b64_json: png.toString('base64') }] }
    : { choices: [{ message: { content: JSON.stringify({ checks: visualReviewFields.map(field => ({ field, verdict: 'pass', evidence: 'controlled protocol fixture only' })) }) } }] }),
  { headers: { 'content-type': 'application/json' } })
}) as typeof fetch
console.log(JSON.stringify({ root, pid: process.pid, mode: 'explicit-visual-rejection-fixture-not-content-acceptance' }))
await import('../../../../../backend/src/index.js')
