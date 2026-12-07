import assert from 'node:assert/strict'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const db = new Database(`${process.argv[2]}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const task = db.prepare('SELECT * FROM sys_task WHERE id=?').get(work.active_task_id) as any
  const params = JSON.parse(task.params)
  assert.equal(work.status, 'signed')
  assert.equal(work.revision, 17)
  assert.equal(work.reserved_attempts, 2)
  assert.equal(task.status, 'completed')
  assert.equal(params.failedReviewTaskId, 8)
  assert.equal(params.eventId, 7)
  assert.equal(db.prepare('SELECT first_frame_image AS frame FROM storyboards WHERE id=2').get().frame, null)
  assert.equal(db.prepare("SELECT count(*) AS n FROM sys_task WHERE storyboard_id=2 AND stage='crew_visual_review'").get().n, 3)
  console.log(JSON.stringify({ workId: work.id, status: work.status, revision: work.revision, taskId: task.id,
    failedReviewTaskId: params.failedReviewTaskId, candidateEventId: params.eventId, photoAttempts: work.reserved_attempts,
    reviewAttempts: 3, selectedFrame: null }, null, 2))
} finally { db.close() }
