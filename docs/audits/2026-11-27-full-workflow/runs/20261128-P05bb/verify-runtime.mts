import assert from 'node:assert/strict'
import fs from 'node:fs'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const db = new Database(`${process.argv[2]}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const events = db.prepare('SELECT * FROM crew_work_events WHERE work_id=2 ORDER BY id').all() as any[]
  const controls = events.filter(event => event.kind === 'automation_control').map(event => JSON.parse(event.payload_json))
  assert.equal(work.status, 'signed')
  assert.equal(work.reserved_attempts, 2)
  assert.equal(controls.length, 2)
  assert.equal(controls[0].enabled, true)
  assert.deepEqual(controls[1], { enabled: false, reason: 'status:signed', maxRepairRounds: 2 })
  const shot = db.prepare('SELECT first_frame_image, first_frame_revision FROM storyboards WHERE id=2').get() as any
  assert.equal(shot.first_frame_image, null)
  assert.equal(events.filter(event => event.kind === 'adoption' && event.id > events.find(event => event.kind === 'automation_control')!.id).length, 0)
  const calls = fs.readFileSync(`${process.argv[2]}/calls.jsonl`, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(calls.map(call => call.kind), ['image', 'vision'])
  console.log(JSON.stringify({ status: work.status, revision: work.revision, reservedAttempts: work.reserved_attempts,
    controls, calls: calls.map(call => call.kind), selectedFirstFrame: shot, mode: 'controlled-protocol-not-content-acceptance' }, null, 2))
} finally { db.close() }
