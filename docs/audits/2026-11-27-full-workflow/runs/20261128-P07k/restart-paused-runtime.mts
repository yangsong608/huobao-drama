import assert from 'node:assert/strict'
import path from 'node:path'
const root = process.argv[2]
if (!root || !path.isAbsolute(root)) throw new Error('absolute isolated fixture root required')
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  WORKSPACE_PATH: path.join(root, 'workspace'), STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false', HOST: '127.0.0.1', PORT: '5694' })
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const snapshot = () => [schema.storyboardPipelineJobs, schema.storyboardSkeletons, schema.storyboards,
  schema.soundPlans, schema.soundCues].map(table => db.select().from(table).all())
const before = snapshot()
const job = before[0]!.find((row: any) => row.id === 1) as any
assert.equal(job.status, 'interrupted')
assert.equal(job.stage, 'repair')
assert.match(job.errorMsg, /跨越 S02/)
assert.ok(before[2]!.some((row: any) => row.status === 'staging'))
let requests = 0
globalThis.fetch = (async () => { requests++; throw new Error('external network disabled for paused restart verification') }) as typeof fetch
await import('../../../../../backend/src/index.js')
assert.deepEqual(snapshot(), before)
assert.equal(requests, 0)
console.log(JSON.stringify({ mode: 'independent-paused-restart-preserved', root, pid: process.pid, jobId: job.id,
  status: job.status, stage: job.stage, error: job.errorMsg, counts: before.map(rows => rows.length), requests }))
