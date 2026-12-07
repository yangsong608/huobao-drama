import { createRequire } from 'node:module'
const require = createRequire(new URL('../backend/package.json', import.meta.url))
const Database = require('better-sqlite3')
const database = new Database(process.env.HUOBAO_INSPECT_DB || 'C:/Users/Administrator/AppData/Roaming/HuobaoDrama/data/huobao.sqlite3', { readonly: true })
for (const [label, sql] of [
  ['tasks', 'SELECT id,type,stage,status,episode_id,config_id,model,error_msg,created_at,updated_at FROM sys_task ORDER BY id DESC LIMIT 55'],
  ['imageFailures', "SELECT id,config_id,model,params,error_msg,created_at,updated_at FROM sys_task WHERE type='image' AND status='failed' ORDER BY id DESC LIMIT 20"],
  ['identities', "SELECT key,value FROM app_settings WHERE key LIKE 'asset.resolution.5.%' ORDER BY updated_at DESC LIMIT 18"],
  ['reviews', "SELECT key,substr(value,1,9000) AS value FROM app_settings WHERE key LIKE 'crew.stage.review.%' OR key LIKE 'crew.automation.warning.%' ORDER BY updated_at DESC LIMIT 14"],
  ['tables', "SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%asset%' OR name LIKE '%extract%' OR name LIKE '%animal%' OR name LIKE '%item%' OR name LIKE '%system%')"],
]) console.log(JSON.stringify({ label, rows: database.prepare(sql).all() }, null, 2))
for (const table of ['characters', 'scenes', 'props', 'animals', 'items', 'systems', 'extraction_jobs']) {
  if (database.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(table)) console.log(JSON.stringify({ table, rows: database.prepare(`SELECT * FROM ${table} ORDER BY id DESC LIMIT 60`).all() }, null, 2))
}
database.close()
