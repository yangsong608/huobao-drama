import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-p05al-'))
const source = path.join(os.tmpdir(), 'huobao-p05ai-q3gQ8b')
const sourceDb = new Database(path.join(source, 'test.sqlite3'), { readonly: true })
await sourceDb.backup(path.join(root, 'test.sqlite3'))
sourceDb.close()
for (const name of ['workspace', 'static']) fs.cpSync(path.join(source, name), path.join(root, name), { recursive: true })
const fixture = new Database(path.join(root, 'test.sqlite3'))
const work = fixture.prepare('SELECT * FROM crew_works WHERE id=2').get() as any
const composition = fixture.prepare("SELECT id FROM crew_work_events WHERE work_id=2 AND kind='composition' ORDER BY id DESC LIMIT 1").get() as any
fixture.prepare("UPDATE crew_works SET status='awaiting_media',artifact_json=?,review_json=NULL,revision=revision+1 WHERE id=2")
  .run(JSON.stringify({ eventId: composition.id }))
const ts = new Date().toISOString()
for (const status of ['failed', 'cancelled']) fixture.prepare('INSERT INTO sys_task(type,status,storyboard_id,drama_id,episode_id,params,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
  .run('image', status, work.storyboard_id, work.drama_id, work.episode_id, JSON.stringify({ crewWorkId: work.id, crewInputHash: work.input_hash }), ts, ts)
fixture.close()
process.env.AUDIT_RUNTIME_ROOT = root
console.log(JSON.stringify({ root, mode: 'explicit-exhausted-budget-fixture-not-workflow-history' }))
await import('../20261128-P05ad/full-runtime.mts')
