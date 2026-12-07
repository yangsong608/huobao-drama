import assert from 'node:assert/strict'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const db = new Database(`${process.argv[2]}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const task = db.prepare('SELECT * FROM sys_task WHERE id=?').get(work.active_task_id) as any
  const params = JSON.parse(task.params)
  const image = db.prepare('SELECT * FROM crew_work_events WHERE id=12').get() as any
  const shot = db.prepare('SELECT first_frame_image FROM storyboards WHERE id=2').get() as any
  assert.equal(work.status, 'awaiting_visual_review')
  assert.equal(work.revision, 17)
  assert.equal(work.reserved_attempts, 2)
  assert.equal(params.crewFailedImageTaskId, 8)
  assert.equal(params.crewCompositionEventId, 6)
  assert.equal(params.crewImageRetryContext.reviewEventId, 11)
  assert.equal(JSON.parse(image.payload_json).compositionEventId, 6)
  assert.equal(shot.first_frame_image, null)
  console.log(JSON.stringify({ workId: 2, status: work.status, revision: work.revision, photoAttempts: work.reserved_attempts,
    failedTaskId: params.crewFailedImageTaskId, compositionEventId: params.crewCompositionEventId,
    reviewEventId: params.crewImageRetryContext.reviewEventId, imageEventId: image.id, selectedFrame: shot.first_frame_image }, null, 2))
} finally { db.close() }
