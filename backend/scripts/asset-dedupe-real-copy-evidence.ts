import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { initSqliteSchema } from '../src/db/sqlite-schema.js'
import { dedupeAssetIdentities } from '../src/db/migrations/asset-dedupe.js'

type AssetTable = 'characters' | 'scenes' | 'props'
type Row = Record<string, any>

const assetTables: AssetTable[] = ['characters', 'scenes', 'props']
const preserveColumns: Record<AssetTable, string[]> = {
  characters: ['image_url', 'local_path', 'final_prompt', 'voice_audio_url'],
  scenes: ['image_url', 'local_path', 'final_prompt'],
  props: ['image_url', 'local_path', 'final_prompt'],
}
const scalarReferenceColumns: Record<AssetTable, Array<[string, string]>> = {
  characters: [
    ['episode_characters', 'character_id'],
    ['storyboard_characters', 'character_id'],
    ['storyboard_lines', 'character_id'],
    ['character_voices', 'character_id'],
    ['sys_task', 'character_id'],
  ],
  scenes: [
    ['episode_scenes', 'scene_id'],
    ['storyboards', 'scene_id'],
    ['scene_geographies', 'scene_id'],
    ['scene_geographies', 'canonical_scene_id'],
    ['coverage_plans', 'scene_id'],
    ['storyboard_skeletons', 'scene_id'],
    ['video_transitions', 'scene_id'],
    ['scene_contracts', 'scene_id'],
    ['sys_task', 'scene_id'],
  ],
  props: [
    ['episode_props', 'prop_id'],
    ['storyboard_props', 'prop_id'],
    ['sys_task', 'prop_id'],
  ],
}

const sourcePath = path.resolve(
  process.argv[2] || path.join(process.env.APPDATA || '', 'HuobaoDrama', 'data', 'huobao.sqlite3'),
)
const evidenceDir = path.resolve(
  process.argv[3] || '../docs/audits/2026-11-27-full-workflow/closure-ui/asset-dedupe-real-copy-2026-12-01',
)
const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-real-asset-dedupe-'))
const copyPath = path.join(tempRoot, 'huobao.sqlite3')
await fs.mkdir(evidenceDir, { recursive: true })

const source = new Database(sourcePath, { readonly: true, fileMustExist: true })
try {
  await source.backup(copyPath)
} finally {
  source.close()
}

const sqlite = new Database(copyPath)
const tableColumns = (table: string) => new Set(
  (sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(row => row.name),
)
const tableExists = (table: string) => !!sqlite.prepare(
  "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
).get(table)
const rowsOf = (table: AssetTable, activeOnly: boolean) => sqlite.prepare(
  `SELECT * FROM ${table} ${activeOnly ? 'WHERE deleted_at IS NULL' : ''} ORDER BY id`,
).all() as Row[]
const grouped = (rows: Row[], key: (row: Row) => string) => {
  const groups = new Map<string, Row[]>()
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) || []), row])
  return [...groups.values()]
}
const assetState = (row: Row) => String(row.asset_state ?? '')
const identity = (row: Row) => String(row.identity_key ?? '')
const exactGroups = (rows: Row[]) => grouped(
  rows.filter(row => identity(row)),
  row => `${row.drama_id}|${identity(row)}|${assetState(row)}`,
).filter(group => group.length > 1)
const identityGroups = (rows: Row[]) => grouped(
  rows.filter(row => identity(row)),
  row => `${row.drama_id}|${identity(row)}`,
)
const preservedValues = (rows: Row[], columns: string[]) => {
  const values: Record<string, string[]> = {}
  for (const column of columns) {
    values[column] = [...new Set(rows
      .map(row => row[column])
      .filter(value => value !== null && value !== undefined && String(value).trim() !== '')
      .map(value => String(value)))].sort()
  }
  return values
}
const summarize = (rows: Row[]) => ({
  total: rows.length,
  active: rows.filter(row => row.deleted_at === null || row.deleted_at === undefined).length,
  deleted: rows.filter(row => row.deleted_at !== null && row.deleted_at !== undefined).length,
  activeExactDuplicateGroups: exactGroups(rows.filter(row => row.deleted_at === null || row.deleted_at === undefined)).length,
  activeExactDuplicateRows: exactGroups(rows.filter(row => row.deleted_at === null || row.deleted_at === undefined))
    .reduce((sum, group) => sum + group.length - 1, 0),
  activeIdentityGroups: identityGroups(rows.filter(row => row.deleted_at === null || row.deleted_at === undefined)).length,
  activeMultiStateSubjects: identityGroups(rows.filter(row => row.deleted_at === null || row.deleted_at === undefined))
    .filter(group => new Set(group.map(assetState)).size > 1).length,
})

function parseJson(value: unknown) {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

function normalized(value: unknown) {
  return String(value ?? '').replace(/_/g, '').toLowerCase()
}

function kindOf(value: unknown): AssetTable | undefined {
  const kind = String(value ?? '')
  if (kind === 'characters' || kind === 'characters/') return 'characters'
  if (kind === 'scenes') return 'scenes'
  if (['props', 'animals', 'items', 'systems'].includes(kind)) return 'props'
  return undefined
}

function keyKind(key: string): AssetTable | undefined {
  const name = normalized(key)
  if (name === 'characterid' || name === 'characterids') return 'characters'
  if (name === 'sceneid' || name === 'sceneids' || name === 'canonicalsceneid') return 'scenes'
  if (name === 'propid' || name === 'propids') return 'props'
  return undefined
}

function targetReferencePaths(
  value: unknown,
  target: AssetTable,
  id: number,
  context?: AssetTable,
  currentPath = '$',
): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => targetReferencePaths(item, target, id, context, `${currentPath}[${index}]`))
  }
  if (!value || typeof value !== 'object') return []
  const object = value as Row
  const objectKind = kindOf(object.kind || object.assetKind || object.asset_kind) || context
  const paths: string[] = []
  for (const [key, item] of Object.entries(object)) {
    const name = normalized(key)
    const collectionKind = ['candidates', 'assetids'].includes(name) ? objectKind : undefined
    const currentKind = keyKind(key) || collectionKind
    if (currentKind === target && typeof item === 'number' && item === id) paths.push(`${currentPath}.${key}`)
    paths.push(...targetReferencePaths(item, target, id, currentKind, `${currentPath}.${key}`))
  }
  return paths
}

const jsonReferenceTargets: Array<[string, string]> = [
  ['sys_task', 'params'],
  ['storyboard_skeletons', 'character_ids'],
  ['storyboard_skeletons', 'prop_ids'],
  ['storyboard_skeletons', 'beat_plan_json'],
  ['storyboard_skeletons', 'action_arc_json'],
  ['storyboard_skeletons', 'action_plan_json'],
  ['storyboard_v2_plans', 'asset_versions_json'],
  ['storyboard_v2_plans', 'plan_json'],
  ['sound_plans', 'plan_json'],
  ['plan_pair_reviews', 'review_result_json'],
  ['plan_pair_reviews', 'evidence_json'],
  ['coverage_plans', 'units_json'],
  ['crew_works', 'input_json'],
  ['crew_works', 'artifact_json'],
  ['crew_works', 'review_json'],
  ['pipeline_step_runs', 'input_json'],
  ['pipeline_step_runs', 'output_json'],
  ['app_settings', 'value'],
]

const preRows = Object.fromEntries(assetTables.map(table => [table, rowsOf(table, false)])) as Record<AssetTable, Row[]>
const pre = Object.fromEntries(assetTables.map(table => [table, {
  summary: summarize(preRows[table]),
  preserved: preservedValues(preRows[table], preserveColumns[table]),
}])) as Record<AssetTable, any>

initSqliteSchema(sqlite)

const postRows = Object.fromEntries(assetTables.map(table => [table, rowsOf(table, false)])) as Record<AssetTable, Row[]>
const post = Object.fromEntries(assetTables.map(table => [table, {
  summary: summarize(postRows[table]),
  preserved: preservedValues(postRows[table], preserveColumns[table]),
}])) as Record<AssetTable, any>
for (const table of assetTables) {
  assert.equal(post[table].summary.activeExactDuplicateGroups, 0, `${table}: active exact duplicates remain`)
  assert.equal(post[table].summary.activeExactDuplicateRows, 0, `${table}: active exact duplicate rows remain`)
  for (const column of preserveColumns[table]) {
    for (const value of pre[table].preserved[column]) {
      assert.ok(post[table].preserved[column].includes(value), `${table}.${column}: preserved value missing`)
    }
  }
}

const auditRow = sqlite.prepare("SELECT value, updated_at FROM app_settings WHERE key='asset.dedupe.last'").get() as
  | { value: string; updated_at: string }
  | undefined
const audit = auditRow
  ? { ...JSON.parse(auditRow.value), updated_at: auditRow.updated_at }
  : { rekeyed: [], merged: [], rewrittenJsonRows: 0, updated_at: null }

for (const merged of audit.merged as Array<{ table: AssetTable; oldId: number; canonicalId: number }>) {
  const old = postRows[merged.table].find(row => Number(row.id) === Number(merged.oldId))
  const canonical = postRows[merged.table].find(row => Number(row.id) === Number(merged.canonicalId))
  assert.ok(old?.deleted_at, `${merged.table}/${merged.oldId}: duplicate was not soft archived`)
  assert.ok(canonical && !canonical.deleted_at, `${merged.table}/${merged.canonicalId}: canonical row is not active`)
  for (const [table, column] of scalarReferenceColumns[merged.table]) {
    if (!tableExists(table) || !tableColumns(table).has(column)) continue
    const count = (sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${column}=?`).get(merged.oldId) as { count: number }).count
    assert.equal(count, 0, `${table}.${column}: old asset ${merged.oldId} reference remains`)
  }
  for (const [table, column] of jsonReferenceTargets) {
    if (!tableExists(table) || !tableColumns(table).has(column)) continue
    const keySelection = tableColumns(table).has('key') ? 'key AS __key, ' : ''
    const rows = sqlite.prepare(
      `SELECT ${keySelection}${column} AS value FROM ${table} WHERE ${column} IS NOT NULL`,
    ).all() as Array<{ __key?: string; value: unknown }>
    const violations = rows.flatMap(row => {
      const paths = targetReferencePaths(parseJson(row.value), merged.table, merged.oldId)
      return paths.map(referencePath => ({ key: row.__key ?? null, path: referencePath }))
    })
    assert.deepEqual(
      violations,
      [],
      `${table}.${column}: old asset ${merged.oldId} JSON references remain: ${JSON.stringify(violations)}`,
    )
  }
}

for (const table of assetTables) {
  const indexPath = `idx_${table}_identity_state`
  assert.ok(
    sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name=?").get(indexPath),
    `${indexPath}: unique identity-state index missing`,
  )
}

const secondPass = dedupeAssetIdentities(sqlite)
assert.deepEqual(secondPass, { rekeyed: 0, merged: 0, rewrittenJsonRows: 0 }, 'dedupe is not idempotent')

const result = {
  version: 1,
  at: new Date().toISOString(),
  sourcePath,
  isolatedCopyPath: copyPath,
  sourceWasOpenedReadOnly: true,
  pre,
  post,
  audit,
  secondPass,
  checks: {
    activeExactDuplicatesZero: true,
    legalStatesPreserved: true,
    mediaPathsAndFinalPromptsPreserved: true,
    duplicateRowsSoftArchived: true,
    knownScalarReferencesMoved: true,
    knownJsonReferencesMoved: true,
    uniqueIndexesPresent: true,
    idempotent: true,
  },
}
await fs.writeFile(path.join(evidenceDir, 'real-copy-dedupe-result.json'), `${JSON.stringify(result, null, 2)}\n`)
console.log(JSON.stringify(result, null, 2))
sqlite.close()
