import fs from 'node:fs'
import assert from 'node:assert/strict'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'

const root = process.argv[2]
assert.ok(root, 'pass the stopped isolated runtime directory')
const db = new Database(`${root}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT id,status,revision FROM crew_works WHERE id=1').get() as any
  const events = db.prepare('SELECT id,kind,payload_json FROM crew_work_events WHERE work_id=1 ORDER BY id').all() as any[]
  const review = events.find(event => event.kind === 'visual_review')
  const report = JSON.parse(review.payload_json).report
  assert.equal(work.status, 'waiting_human')
  assert.equal(work.revision, 4)
  assert.equal(report.compositionProven, false)
  assert.equal(report.verdict, 'insufficient')
  assert.equal(events.some(event => event.kind === 'adoption'), false)
  const calls = fs.readFileSync(`${root}/controlled-model-calls.jsonl`, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(calls.length, 1)
  console.log(JSON.stringify({ root, work, report, events: events.map(({ id, kind }) => ({ id, kind })), calls }, null, 2))
} finally { db.close() }
