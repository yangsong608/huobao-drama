import assert from 'node:assert/strict'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const root = process.argv[2]
const db = new Database(`${root}/test.sqlite3`, { readonly: true })
try {
  const shot = db.prepare('SELECT first_frame_image, first_frame_revision FROM storyboards WHERE id=2').get() as any
  const work = db.prepare('SELECT status, revision, reserved_attempts FROM crew_works WHERE id=2').get() as any
  assert.equal(shot.first_frame_image, null)
  assert.equal(shot.first_frame_revision, 2)
  assert.equal(work.status, 'rejected')
  assert.equal(work.revision, 13)
  assert.equal(work.reserved_attempts, 2)
  console.log(JSON.stringify({ root, shot, work, verified: 'legacy selection did not mutate frame or work' }, null, 2))
} finally { db.close() }
