import assert from 'node:assert/strict'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const db = new Database(`${process.argv[2]}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const task = db.prepare('SELECT * FROM sys_task WHERE id=?').get(work.active_task_id) as any
  const events = db.prepare("SELECT * FROM crew_work_events WHERE work_id=2 AND kind='submission_reconciliation' ORDER BY id").all() as any[]
  const decisions = events.map(event => JSON.parse(event.payload_json))
  assert.equal(work.status, 'cancelled')
  assert.equal(work.revision, 16)
  assert.equal(work.reserved_attempts, 2)
  assert.equal(task.id, 8)
  assert.equal(task.status, 'submission_unknown')
  assert.equal(db.prepare('SELECT count(*) AS n FROM sys_task').get().n, 8)
  assert.equal(events.length, 2)
  assert.deepEqual(decisions.map(item => item.decision), ['keep_unknown', 'abandon_work'])
  for (const [index, event] of events.entries()) {
    assert.equal(event.task_id, task.id)
    assert.equal(decisions[index].source, 'human')
    assert.ok(decisions[index].note.length >= 5)
    assert.equal(decisions[index].upstreamCancellationConfirmed, false)
    assert.equal(decisions[index].evidence.status, 'submission_unknown')
  }
  console.log(JSON.stringify({ workId: 2, status: work.status, revision: work.revision, photoAttempts: work.reserved_attempts,
    taskId: task.id, upstreamStatus: task.status, taskCount: 8, decisions }, null, 2))
} finally { db.close() }
