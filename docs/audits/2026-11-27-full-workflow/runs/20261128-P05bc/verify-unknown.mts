import assert from 'node:assert/strict'
import fs from 'node:fs'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const root = process.argv[2]
const db = new Database(`${root}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const events = db.prepare("SELECT * FROM crew_work_events WHERE work_id=2 AND kind='automation_control' ORDER BY id").all() as any[]
  const controls = events.map(event => JSON.parse(event.payload_json))
  assert.equal(work.status, 'submission_unknown')
  assert.equal(controls.length, 2)
  assert.equal(controls[1].enabled, false)
  assert.equal(controls[1].reason, 'status:submission_unknown')
  assert.equal(fs.existsSync(`${root}/calls.jsonl`), false)
  console.log(JSON.stringify({ workId: work.id, revision: work.revision, status: work.status, controls,
    providerCalls: 0, mode: 'independent-restart-unknown-submission-fixture' }, null, 2))
} finally { db.close() }
