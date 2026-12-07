import assert from 'node:assert/strict'
import fs from 'node:fs'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const root = process.argv[2]
const db = new Database(`${root}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const task = db.prepare('SELECT * FROM sys_task WHERE id=?').get(work.active_task_id) as any
  const controls = (db.prepare("SELECT payload_json FROM crew_work_events WHERE work_id=2 AND kind='automation_control' ORDER BY id").all() as any[]).map(event => JSON.parse(event.payload_json))
  assert.equal(work.status, 'submission_unknown')
  assert.equal(task.status, 'submission_unknown')
  assert.equal(task.type, 'image')
  assert.equal(task.error_code, 'submission_unknown')
  assert.deepEqual(controls.at(-1), { enabled: false, reason: 'status:submission_unknown', maxRepairRounds: 2 })
  assert.equal(fs.readFileSync(`${root}/calls.jsonl`, 'utf8').trim().split('\n').length, 1)
  assert.equal(work.reserved_attempts, 2)
  console.log(JSON.stringify({ workId: work.id, revision: work.revision, status: work.status,
    taskId: task.id, taskStatus: task.status, errorCode: task.error_code, controls,
    providerCalls: 1, mode: 'controlled-http503-full-worker' }, null, 2))
} finally { db.close() }
