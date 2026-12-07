import assert from 'node:assert/strict'
import fs from 'node:fs'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const root = process.argv[2]
const db = new Database(`${root}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const control = db.prepare("SELECT payload_json FROM crew_work_events WHERE work_id=2 AND kind='automation_control' ORDER BY id DESC LIMIT 1").get() as any
  assert.equal(work.status, 'rejected')
  assert.equal(JSON.parse(control.payload_json).reason, 'repair_limit')
  assert.equal(JSON.parse(control.payload_json).enabled, false)
  assert.equal(fs.existsSync(`${root}/calls.jsonl`), false)
  console.log(JSON.stringify({ status: work.status, revision: work.revision, control: JSON.parse(control.payload_json),
    providerCalls: 0, mode: 'exhausted-fixture-not-continuous-two-round-run' }, null, 2))
} finally { db.close() }
