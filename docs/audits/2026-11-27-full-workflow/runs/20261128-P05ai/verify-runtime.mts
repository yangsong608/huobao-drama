import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'

const root = process.argv[2]
assert.ok(root)
const db = new Database(path.join(root, 'test.sqlite3'), { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const shot = db.prepare('SELECT * FROM storyboards WHERE id=2').get() as any
  const untouched = db.prepare('SELECT first_frame_image FROM storyboards WHERE id=1').get() as any
  const events = (db.prepare('SELECT * FROM crew_work_events WHERE work_id=2 ORDER BY id').all() as any[])
    .map(event => ({ id: event.id, kind: event.kind, taskId: event.task_id, payload: JSON.parse(event.payload_json) }))
  const composition = events.find(event => event.kind === 'composition')!
  const image = events.find(event => event.kind === 'image_candidate')!
  const review = events.find(event => event.kind === 'visual_review')!
  const adoption = events.find(event => event.kind === 'adoption')!
  const imageTask = db.prepare('SELECT params FROM sys_task WHERE id=?').get(image.taskId) as any
  assert.equal(work.status, 'adopted')
  assert.equal(work.revision, 8)
  assert.equal(JSON.parse(imageTask.params).crewCompositionEventId, composition.id)
  assert.equal(image.payload.compositionEventId, composition.id)
  assert.equal(review.payload.report.compositionProven, true)
  assert.equal(review.payload.report.targetEventId, image.id)
  assert.equal(adoption.payload.targetEventId, image.id)
  assert.equal(adoption.payload.reviewEventId, review.id)
  assert.equal(shot.first_frame_image, image.payload.url)
  assert.equal(untouched.first_frame_image, null)
  const mediaPath = path.join(root, image.payload.url)
  assert.equal(createHash('sha256').update(fs.readFileSync(mediaPath)).digest('hex'), image.payload.mediaSha256)
  const calls = fs.readFileSync(path.join(root, 'calls.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(calls.map(call => call.kind), ['photography', 'image', 'vision'])
  console.log(JSON.stringify({ root, status: work.status, revision: work.revision, firstFrame: shot.first_frame_image,
    firstFrameRevision: shot.first_frame_revision, untouchedShotFirstFrame: untouched.first_frame_image, events, calls }, null, 2))
} finally { db.close() }
