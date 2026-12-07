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


const Database = createRequire(path.resolve('backend/package.json'))('better-sqlite3')
const profile = path.join(process.env.APPDATA, 'HuobaoDrama')
const installed = path.join(process.env.LOCALAPPDATA, 'Programs', 'HuobaoDrama')
const backup = path.resolve(process.env.ACCEPTANCE_BACKUP || 'tmp/asset-state-preinstall-2026-11-30')
const candidate = path.resolve(process.env.ACCEPTANCE_CANDIDATE || 'desktop/release/acceptance-asset-state-final-2026-11-30')
const output = path.resolve(process.env.ACCEPTANCE_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/asset-state-2026-11-30')
const digest = value => createHash('sha256').update(value).digest('hex')
const database = new Database(path.join(profile, 'data', 'huobao.sqlite3'), { readonly: true })
const tables = ['dramas', 'episodes', 'characters', 'scenes', 'props', 'storyboards', 'storyboard_lines', 'ai_service_configs']
async function files(root) {
  const result = {}
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name)
    if (entry.isDirectory()) for (const [name, hash] of Object.entries(await files(file))) result[path.join(entry.name, name)] = hash
    else result[entry.name] = digest(await fs.readFile(file))
  }
  return result
}
await fs.mkdir(output, { recursive: true })
try {
  if (process.argv[2] === 'before') {
    await fs.mkdir(backup)
    await database.backup(path.join(backup, 'huobao.sqlite3'))
    await fs.cp(path.join(profile, 'workspace'), path.join(backup, 'workspace'), { recursive: true, errorOnExist: true, force: false })
    await fs.copyFile(path.join(installed, 'resources', 'app.asar'), path.join(backup, 'previous-app.asar'))
    const snapshot = Object.fromEntries(tables.map(table => {
      const columns = database.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name)
      const rows = database.prepare(`SELECT * FROM ${table} ORDER BY id`).all()
      return [table, { columns, count: rows.length, hash: digest(JSON.stringify(rows)) }]
    }))
    await fs.writeFile(path.join(backup, 'before.json'), JSON.stringify({ snapshot, workspace: await files(path.join(profile, 'workspace')), at: new Date().toISOString() }, null, 2))
    console.log(JSON.stringify({ backup, tables: Object.fromEntries(Object.entries(snapshot).map(([name, value]) => [name, value.count])) }))
  } else {
    const before = JSON.parse(await fs.readFile(path.join(backup, 'before.json'), 'utf8'))
    for (const table of tables) {
      const columns = before.snapshot[table].columns
      const rows = database.prepare(`SELECT ${columns.map(column => `"${column}"`).join(',')} FROM ${table} ORDER BY id`).all()
      assert.equal(digest(JSON.stringify(rows)), before.snapshot[table].hash, `${table}: old business columns preserved`)
    }
    const workspace = await files(path.join(profile, 'workspace'))
    for (const [file, hash] of Object.entries(before.workspace)) assert.equal(workspace[file], hash, `workspace/${file}`)
    const candidateHash = digest(await fs.readFile(path.join(candidate, 'win-unpacked/resources/app.asar')))
    assert.equal(digest(await fs.readFile(path.join(installed, 'resources/app.asar'))), candidateHash)
    const migrated = Object.fromEntries(['characters', 'scenes', 'props'].map(table => [table,
      database.prepare(`SELECT COUNT(*) AS total, SUM(identity_key IS NOT NULL AND canonical_name IS NOT NULL AND asset_state IS NOT NULL) AS associated FROM ${table} WHERE deleted_at IS NULL`).get()]))
    for (const stats of Object.values(migrated)) assert.equal(stats.total, stats.associated)
    const result = { at: new Date().toISOString(), backup, installed, originalBusinessDataPreserved: true, userWorkspacePreserved: true,
      migrated, candidateHash, installerHash: digest(await fs.readFile(await installerFile(candidate))) }
    await fs.writeFile(path.join(output, 'installation.json'), JSON.stringify(result, null, 2))
    console.log(JSON.stringify(result, null, 2))
  }
} finally { database.close() }
