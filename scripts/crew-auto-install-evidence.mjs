import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

// 安装包文件名带版本号，按目录扫描取最新，避免每次升级都要改脚本。
async function installerFile(candidate) {
  const names = (await fs.readdir(candidate)).filter(name => /^HuobaoDrama Setup .*\.exe$/.test(name)).sort()
  assert.ok(names.length, `未找到安装包: ${candidate}`)
  return path.join(candidate, names.at(-1))
}


const require = createRequire(path.resolve('backend/package.json'))
const Database = require('better-sqlite3')
const profile = path.join(process.env.APPDATA, 'HuobaoDrama')
const installed = path.join(process.env.LOCALAPPDATA, 'Programs', 'HuobaoDrama')
const candidate = path.resolve('desktop/release/acceptance-crew-auto-2026-11-30')
const backup = path.resolve('tmp/crew-auto-preinstall-2026-11-30')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/installed-crew-auto-2026-11-30')
const digest = value => createHash('sha256').update(value).digest('hex')
async function files(root) {
  const result = {}
  async function walk(folder) {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name)
      if (entry.isDirectory()) await walk(file)
      else result[path.relative(root, file)] = digest(await fs.readFile(file))
    }
  }
  await walk(root)
  return result
}
const database = new Database(path.join(profile, 'data', 'huobao.sqlite3'), { readonly: true })
const tables = ['dramas', 'episodes', 'characters', 'scenes', 'props', 'storyboards', 'storyboard_lines', 'ai_service_configs']
const snapshot = Object.fromEntries(tables.map(table => {
  const rows = database.prepare(`SELECT * FROM ${table} ORDER BY id`).all()
  return [table, { rows: rows.length, hash: digest(JSON.stringify(rows)) }]
}))
await fs.mkdir(output, { recursive: true })
if (process.argv[2] === 'before') {
  await fs.mkdir(backup, { recursive: true })
  await database.backup(path.join(backup, 'huobao.sqlite3'))
  await fs.cp(path.join(profile, 'workspace'), path.join(backup, 'workspace'), { recursive: true, errorOnExist: true, force: false })
  await fs.copyFile(path.join(installed, 'resources', 'app.asar'), path.join(backup, 'previous-app.asar'))
  await fs.writeFile(path.join(backup, 'before.json'), JSON.stringify({ snapshot, workspace: await files(path.join(profile, 'workspace')), at: new Date().toISOString() }, null, 2))
  console.log(JSON.stringify({ backup, tables: snapshot }))
} else {
  const before = JSON.parse(await fs.readFile(path.join(backup, 'before.json'), 'utf8'))
  assert.deepEqual(snapshot, before.snapshot, 'existing business data and AI services must remain unchanged')
  const currentFiles = await files(path.join(profile, 'workspace'))
  const changedWorkspace = Object.keys(before.workspace).filter(file => currentFiles[file] !== before.workspace[file])
  assert.deepEqual(changedWorkspace.filter(file => file !== path.join('knowledge', 'index.json')), [], 'existing user workspace files must remain unchanged')
  const oldIndex = JSON.parse(await fs.readFile(path.join(backup, 'workspace', 'knowledge', 'index.json'), 'utf8'))
  const newIndex = JSON.parse(await fs.readFile(path.join(profile, 'workspace', 'knowledge', 'index.json'), 'utf8'))
  for (const item of oldIndex.items) assert.deepEqual(newIndex.items.find(row => row.id === item.id), item)
  const addedKnowledge = newIndex.items.filter(item => !oldIndex.items.some(row => row.id === item.id)).map(item => item.id)
  const candidateHash = digest(await fs.readFile(path.join(candidate, 'win-unpacked', 'resources', 'app.asar')))
  const installedHash = digest(await fs.readFile(path.join(installed, 'resources', 'app.asar')))
  assert.equal(installedHash, candidateHash)
  const installerHash = digest(await fs.readFile(await installerFile(candidate)))
  const result = { at: new Date().toISOString(), backup, installed, snapshot, businessDataUnchanged: true,
    changedWorkspace, addedKnowledge, existingWorkspacePreserved: true, candidateHash, installedHash, installerHash,
    publishedRoles: database.prepare('SELECT agent_type, version_id FROM crew_profile_heads ORDER BY agent_type').all() }
  await fs.writeFile(path.join(output, 'preservation.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
}
database.close()
