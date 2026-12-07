import assert from 'node:assert/strict'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const db = new Database(`${process.argv[2]}/test.sqlite3`, { readonly: true })
try {
  const work = db.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
  const task = db.prepare('SELECT * FROM sys_task WHERE id=?').get(work.active_task_id) as any
  const params = JSON.parse(task.params)
  assert.equal(work.status, 'failed')
  assert.equal(task.status, 'failed')
  assert.match(task.error_msg, /模型配置已变化或缺少快照/)
  assert.match(params.modelFingerprint, /^[a-f0-9]{64}$/)
  assert.ok(!task.params.includes('apiKey'))
  console.log(JSON.stringify({ workId: work.id, revision: work.revision, status: work.status,
    taskId: task.id, taskStatus: task.status, error: task.error_msg, configId: task.config_id,
    provider: task.provider, model: task.model, modelFingerprint: params.modelFingerprint,
    evidenceMode: 'controlled-worker-config-drift-before-provider-call' }, null, 2))
} finally { db.close() }
