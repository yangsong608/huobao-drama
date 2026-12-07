import fs from 'node:fs'
import assert from 'node:assert/strict'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const root = process.argv[2]
const db = new Database(`${root}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const events = (db.prepare('SELECT * FROM crew_work_events WHERE work_id=2 ORDER BY id').all() as any[])
    .map(event => ({ id: event.id, kind: event.kind, taskId: event.task_id, payload: JSON.parse(event.payload_json) }))
  const image = events.find(event => event.id === 12)!
  const review = events.find(event => event.id === 14)!
  const adoption = events.find(event => event.id === 15)!
  const task = db.prepare('SELECT params FROM sys_task WHERE id=?').get(image.taskId) as any
  const params = JSON.parse(task.params)
  assert.equal(work.status, 'adopted')
  assert.equal(work.revision, 18)
  assert.equal(work.reserved_attempts, 2)
  assert.equal(params.crewCompositionEventId, 6)
  assert.equal(params.crewImageRetryContext.reviewEventId, 11)
  assert.equal(params.crewImageRetryContext.targetEventId, 7)
  assert.equal(image.payload.compositionEventId, 6)
  assert.equal(review.payload.report.targetEventId, 12)
  assert.equal(adoption.payload.reviewEventId, 14)
  const calls = fs.readFileSync(`${root}/calls.jsonl`, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(calls.map(call => call.kind), ['image', 'vision'])
  assert.ok(JSON.stringify(calls[0].body).includes('受控图片提前摆动'))
  console.log(JSON.stringify({ root, status: work.status, revision: work.revision, photographyAttempts: work.reserved_attempts,
    retryContext: params.crewImageRetryContext, image, review, adoption, calls: calls.map(call => ({ kind: call.kind })) }, null, 2))
} finally { db.close() }
