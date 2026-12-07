import assert from 'node:assert/strict'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const db = new Database(`${process.argv[2]}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const task = db.prepare('SELECT * FROM sys_task WHERE id=?').get(work.active_task_id) as any
  assert.equal(work.status, 'submission_unknown')
  assert.equal(task.provider, 'openai')
  assert.equal(task.model, 'gpt-4o')
  assert.equal(task.config_id, 1)
  assert.match(JSON.parse(task.params).modelFingerprint, /^[a-f0-9]{64}$/)
  assert.ok(!task.params.includes('apiKey'))
  console.log(JSON.stringify({ workId: work.id, revision: work.revision, status: work.status, taskId: task.id,
    provider: task.provider, model: task.model, configId: task.config_id,
    modelFingerprint: JSON.parse(task.params).modelFingerprint }, null, 2))
} finally { db.close() }
