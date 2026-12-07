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
const candidate = path.resolve(
  process.env.HUOBAO_CANDIDATE_DIR || 'desktop/release/flow-cutover-2026-12-01-r3-final',
)
const backup = path.resolve(
  process.env.HUOBAO_INSTALL_BACKUP_DIR || 'tmp/asset-dedupe-preinstall-2026-12-01',
)
const output = path.resolve(
  process.env.HUOBAO_INSTALL_OUTPUT_DIR
    || 'docs/audits/2026-11-27-full-workflow/closure-ui/asset-dedupe-installed-2026-12-01',
)
const stableTables = ['dramas', 'episodes', 'storyboards', 'storyboard_lines', 'ai_service_configs']
const assetTables = ['characters', 'scenes', 'props']
const preserveColumns = {
  characters: ['image_url', 'local_path', 'final_prompt', 'voice_audio_url'],
  scenes: ['image_url', 'local_path', 'final_prompt'],
  props: ['image_url', 'local_path', 'final_prompt'],
}
const digest = value => createHash('sha256').update(value).digest('hex')

async function fileHashes(root) {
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

function tableSnapshot(database, table) {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name)
  const rows = database.prepare(
    `SELECT ${columns.map(column => `"${column}"`).join(',')} FROM ${table} ORDER BY rowid`,
  ).all()
  return {
    columns,
    rows: rows.length,
    hash: digest(JSON.stringify(rows)),
  }
}

function preservedAssetValues(database) {
  return Object.fromEntries(assetTables.map(table => {
    const columns = database.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name)
    const expressions = preserveColumns[table]
      .filter(column => columns.includes(column))
      .map(column => `'${column}', ${column}`)
    const row = expressions.length
      ? database.prepare(`SELECT json_object(${expressions.join(', ')}) AS value FROM ${table}`).all()
      : []
    const values = Object.fromEntries(preserveColumns[table].map(column => [column, new Set()]))
    for (const entry of row) {
      const record = JSON.parse(entry.value)
      for (const [column, value] of Object.entries(record)) {
        if (value !== null && value !== undefined && String(value).trim() !== '') values[column].add(String(value))
      }
    }
    return [table, Object.fromEntries(Object.entries(values).map(([column, set]) => [column, [...set].sort()]))]
  }))
}

function duplicateStats(database, table) {
  const rows = database.prepare(
    `SELECT drama_id, identity_key, asset_state, COUNT(*) AS count
     FROM ${table}
     WHERE deleted_at IS NULL AND identity_key IS NOT NULL
     GROUP BY drama_id, identity_key, asset_state
     HAVING COUNT(*) > 1`,
  ).all()
  return {
    groups: rows.length,
    duplicateRows: rows.reduce((sum, row) => sum + Number(row.count) - 1, 0),
  }
}

await fs.mkdir(output, { recursive: true })
const database = new Database(path.join(profile, 'data', 'huobao.sqlite3'), { readonly: true, fileMustExist: true })
try {
  if (process.argv[2] === 'before') {
    await fs.mkdir(backup, { recursive: true })
    await database.backup(path.join(backup, 'huobao.sqlite3'))
    await fs.cp(path.join(profile, 'workspace'), path.join(backup, 'workspace'), {
      recursive: true,
      errorOnExist: true,
      force: false,
    })
    await fs.copyFile(path.join(installed, 'resources', 'app.asar'), path.join(backup, 'previous-app.asar'))
    const before = {
      at: new Date().toISOString(),
      stableTables: Object.fromEntries(stableTables.map(table => [table, tableSnapshot(database, table)])),
      assets: preservedAssetValues(database),
      workspace: await fileHashes(path.join(profile, 'workspace')),
      databaseCounts: Object.fromEntries(assetTables.map(table => [
        table,
        database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count,
      ])),
    }
    await fs.writeFile(path.join(backup, 'before.json'), `${JSON.stringify(before, null, 2)}\n`)
    console.log(JSON.stringify({ backup, stableTables: before.stableTables, databaseCounts: before.databaseCounts }, null, 2))
  } else {
    const before = JSON.parse(await fs.readFile(path.join(backup, 'before.json'), 'utf8'))
    for (const table of stableTables) {
      const current = tableSnapshot(database, table)
      assert.deepEqual(current, before.stableTables[table], `${table}: stable business data changed`)
    }

    const currentAssets = preservedAssetValues(database)
    for (const table of assetTables) {
      for (const [column, values] of Object.entries(before.assets[table])) {
        for (const value of values) {
          assert.ok(currentAssets[table][column].includes(value), `${table}.${column}: preserved asset value missing`)
        }
      }
    }

    const duplicates = Object.fromEntries(assetTables.map(table => [table, duplicateStats(database, table)]))
    for (const table of assetTables) {
      assert.equal(duplicates[table].groups, 0, `${table}: active exact duplicate groups remain`)
      assert.equal(duplicates[table].duplicateRows, 0, `${table}: active exact duplicate rows remain`)
      assert.ok(
        database.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name=?").get(`idx_${table}_identity_state`),
        `${table}: identity-state unique index missing`,
      )
    }

    const workspace = await fileHashes(path.join(profile, 'workspace'))
    const changedWorkspace = Object.keys(before.workspace).filter(file => workspace[file] !== before.workspace[file])
    assert.deepEqual(
      changedWorkspace.filter(file => file !== path.join('knowledge', 'index.json')),
      [],
      'existing user workspace files changed',
    )
    const oldIndex = JSON.parse(await fs.readFile(path.join(backup, 'workspace', 'knowledge', 'index.json'), 'utf8'))
    const newIndex = JSON.parse(await fs.readFile(path.join(profile, 'workspace', 'knowledge', 'index.json'), 'utf8'))
    for (const item of oldIndex.items) {
      assert.deepEqual(newIndex.items.find(row => row.id === item.id), item, `knowledge item changed: ${item.id}`)
    }

    const candidateManifest = JSON.parse(await fs.readFile(
      path.join(candidate, 'win-unpacked', 'resources', 'candidate-manifest.json'),
      'utf8',
    ))
    for (const file of candidateManifest.files) {
      const content = await fs.readFile(path.join(candidate, 'win-unpacked', 'resources', file.path))
      assert.equal(content.length, file.size, `candidate manifest size mismatch: ${file.path}`)
      assert.equal(digest(content), file.sha256, `candidate manifest hash mismatch: ${file.path}`)
    }

    const candidateHash = digest(await fs.readFile(path.join(candidate, 'win-unpacked', 'resources', 'app.asar')))
    const installedHash = digest(await fs.readFile(path.join(installed, 'resources', 'app.asar')))
    assert.equal(installedHash, candidateHash, 'installed app.asar differs from candidate')
    const audit = database.prepare("SELECT value, updated_at FROM app_settings WHERE key='asset.dedupe.last'").get()
    const result = {
      at: new Date().toISOString(),
      backup,
      installed,
      stableBusinessDataPreserved: true,
      preservedAssetValues: true,
      existingWorkspacePreserved: true,
      changedWorkspace,
      duplicates,
      databaseCounts: Object.fromEntries(assetTables.map(table => [
        table,
        database.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE deleted_at IS NULL`).get().count,
      ])),
      audit: audit ? { ...JSON.parse(audit.value), updated_at: audit.updated_at } : null,
      candidateHash,
      installedHash,
      installerHash: digest(await fs.readFile(await installerFile(candidate))),
    }
    await fs.writeFile(path.join(output, 'installation.json'), `${JSON.stringify(result, null, 2)}\n`)
    console.log(JSON.stringify(result, null, 2))
  }
} finally {
  database.close()
}
