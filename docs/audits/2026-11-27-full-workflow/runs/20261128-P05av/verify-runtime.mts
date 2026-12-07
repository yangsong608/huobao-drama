import assert from 'node:assert/strict'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const db = new Database(`${process.argv[2]}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const task = db.prepare('SELECT * FROM sys_task WHERE id=?').get(work.active_task_id) as any
  const params = JSON.parse(task.params)
  assert.equal(work.status, 'failed')
  assert.equal(work.revision, 15)
  assert.equal(work.reserved_attempts, 2)
  assert.equal(task.status, 'failed')
  assert.equal(task.provider, params.provider)
  assert.equal(task.model, params.model)
  assert.equal(task.config_id, params.configId)
  assert.match(task.error_msg, /未返回合法 JSON/)
  assert.equal(db.prepare('SELECT count(*) AS n FROM sys_task').get().n, 8)
  assert.equal(db.prepare('SELECT count(*) AS n FROM crew_work_events WHERE work_id=2').get().n, 10)
  console.log(JSON.stringify({ workId: work.id, status: work.status, revision: work.revision, taskId: task.id,
    provider: task.provider, model: task.model, configId: task.config_id, photoAttempts: work.reserved_attempts,
    taskCount: 8, eventCount: 10 }, null, 2))
} finally { db.close() }
