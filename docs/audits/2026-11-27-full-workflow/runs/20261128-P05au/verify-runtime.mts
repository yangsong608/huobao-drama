import assert from 'node:assert/strict'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const db = new Database(`${process.argv[2]}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const task = db.prepare('SELECT * FROM sys_task WHERE id=?').get(work.active_task_id) as any
  assert.equal(work.status, 'submission_unknown')
  assert.equal(work.revision, 15)
  assert.equal(work.reserved_attempts, 2)
  assert.equal(task.stage, 'crew_visual_review')
  assert.equal(task.status, 'submission_unknown')
  assert.equal(task.error_code, 'submission_unknown')
  assert.equal(db.prepare('SELECT count(*) AS n FROM sys_task').get().n, 8)
  assert.equal(db.prepare('SELECT count(*) AS n FROM crew_work_events WHERE work_id=2').get().n, 10)
  assert.equal(db.prepare('SELECT first_frame_image AS frame FROM storyboards WHERE id=2').get().frame, null)
  console.log(JSON.stringify({ workId: work.id, revision: work.revision, status: work.status, taskId: task.id,
    stage: task.stage, taskStatus: task.status, errorCode: task.error_code, photoAttempts: work.reserved_attempts,
    taskCount: 8, eventCount: 10, selectedFrame: null }, null, 2))
} finally { db.close() }
