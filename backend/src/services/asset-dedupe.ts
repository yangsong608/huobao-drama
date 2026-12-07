import type Database from 'better-sqlite3'
import { assetIdentityPatch, assetKindOf, canonicalAssetName, stateKey } from './asset-state.js'

type AssetTable = 'characters' | 'scenes' | 'props'
type AssetKind = 'characters' | 'scenes' | 'props'
type Row = Record<string, any>

export interface AssetDedupeResult {
  rekeyed: number
  merged: number
  rewrittenJsonRows: number
}

const assetTables: AssetTable[] = ['characters', 'scenes', 'props']
const indexes: Record<AssetTable, string> = {
  characters: 'idx_characters_identity_state',
  scenes: 'idx_scenes_identity_state',
  props: 'idx_props_identity_state',
}
const mergeColumns: Record<AssetTable, string[]> = {
  characters: [
    'role', 'description', 'appearance', 'styling', 'final_prompt', 'personality', 'image_url',
    'voice_audio_url', 'voice_audio_name', 'model_3d_url', 'model_3d_path', 'model_3d_status',
    'model_3d_meta', 'voice_prompt', 'voice_status', 'reference_images', 'seed_value', 'local_path',
  ],
  scenes: [
    'location', 'time', 'prompt', 'lighting', 'final_prompt', 'image_url', 'reference_images',
    'status', 'local_path',
  ],
  props: ['name', 'type', 'description', 'prompt', 'final_prompt', 'image_url', 'reference_images', 'local_path'],
}
const immutableCrewTables = new Set(['crew_work_events', 'crew_profile_versions'])

function columns(sqlite: Database.Database, table: string) {
  return new Set((sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(row => row.name))
}

function hasTable(sqlite: Database.Database, table: string) {
  return !!sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)
}

function empty(value: unknown) {
  return value === null || value === undefined || String(value).trim() === ''
}

function normalizeText(value: unknown) {
  return String(value ?? '').trim().replace(/[，。；：、,.!?！？;:「」“”"'（）()\s]/g, '').toLowerCase()
}

function normalizedType(value: unknown) {
  return normalizeText(String(value ?? '').replace(/^(道具|动物|物品|系统)\//, ''))
}

function canonicalName(row: Row) {
  return canonicalAssetName(row.canonical_name || row.name || row.location)
}

function rowIdentity(row: Row) {
  return String(row.identity_key || `row:${row.id}`)
}

function rowRank(row: Row) {
  return (row.image_url ? 32 : 0) + (row.final_prompt ? 16 : 0) + (row.reference_images ? 8 : 0)
    + (row.voice_audio_url ? 8 : 0) + (row.local_path ? 4 : 0) - Number(row.id || 0) / 1_000_000
}

function representative(rows: Row[]) {
  return [...rows].sort((left, right) => rowRank(right) - rowRank(left) || Number(left.id) - Number(right.id))[0]
}

function canonicalRow(rows: Row[]) {
  const withPrimaryMedia = rows.filter(row => row.image_url || row.local_path)
  const pool = withPrimaryMedia.length ? withPrimaryMedia : rows
  return [...pool].sort((left, right) => Number(left.id) - Number(right.id))[0]
}

function persistentSubjectMatch(table: AssetTable, left: Row, right: Row) {
  if (normalizeText(canonicalName(left)) !== normalizeText(canonicalName(right))) return false
  if (table === 'characters') {
    const fields = ['role', 'appearance', 'styling'] as const
    const compared = fields.filter(field => normalizeText(left[field]) && normalizeText(right[field]))
    if (compared.some(field => normalizeText(left[field]) !== normalizeText(right[field]))) return false
    return compared.length > 0 || normalizeText(left.description) === normalizeText(right.description)
  }
  if (table === 'scenes') {
    const fields = ['prompt', 'lighting'] as const
    return fields.every(field => normalizeText(left[field]) && normalizeText(right[field])
      && normalizeText(left[field]) === normalizeText(right[field]))
  }
  return !!normalizeText(left.description) && normalizedType(left.type) === normalizedType(right.type)
    && normalizeText(left.description) === normalizeText(right.description)
}

function readActiveRows(sqlite: Database.Database, table: AssetTable) {
  return sqlite.prepare(`SELECT * FROM ${table} WHERE deleted_at IS NULL ORDER BY id`).all() as Row[]
}

function groupRows(rows: Row[], key: (row: Row) => string) {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const value = key(row)
    groups.set(value, [...(groups.get(value) || []), row])
  }
  return groups
}

function rekeySubjectGroups(sqlite: Database.Database, table: AssetTable, rows: Row[], at: string) {
  const rekeyed: Array<Record<string, unknown>> = []
  const names = groupRows(rows, row => `${row.drama_id}|${normalizeText(canonicalName(row))}`)
  const update = sqlite.prepare(`UPDATE ${table} SET identity_key = ?, canonical_name = ?, updated_at = ? WHERE id = ?`)
  for (const named of names.values()) {
    const identities = [...groupRows(named, rowIdentity).entries()]
      .sort(([, left], [, right]) => right.reduce((sum, row) => sum + rowRank(row), 0) - left.reduce((sum, row) => sum + rowRank(row), 0))
    if (identities.length < 2) continue
    const [canonicalKey, canonicalRows] = identities[0]
    if (canonicalKey.startsWith('row:')) continue
    const canonical = representative(canonicalRows)
    for (const [key, candidates] of identities.slice(1)) {
      const candidate = representative(candidates)
      if (!persistentSubjectMatch(table, canonical, candidate)) continue
      for (const row of candidates) {
        update.run(canonicalKey, canonicalName(canonical), at, row.id)
        rekeyed.push({ table, oldIdentityKey: key, identityKey: canonicalKey, oldId: row.id, canonicalId: canonical.id })
      }
    }
  }
  return rekeyed
}

function mergeMissingFields(
  sqlite: Database.Database,
  table: string,
  canonical: Row,
  duplicate: Row,
  fields: string[],
  existingColumns: Set<string>,
) {
  const patch: Row = {}
  for (const field of fields) {
    if (existingColumns.has(field) && empty(canonical[field]) && !empty(duplicate[field])) patch[field] = duplicate[field]
  }
  if (existingColumns.has('storyboard_count')) {
    const canonicalCount = Number(canonical.storyboard_count || 0)
    const duplicateCount = Number(duplicate.storyboard_count || 0)
    if (duplicateCount > canonicalCount) patch.storyboard_count = duplicateCount
  }
  if (existingColumns.has('sort_order')) {
    const current = Number(canonical.sort_order)
    const incoming = Number(duplicate.sort_order)
    if (Number.isFinite(incoming) && (!Number.isFinite(current) || incoming < current)) patch.sort_order = incoming
  }
  if (existingColumns.has('created_at') && duplicate.created_at && String(duplicate.created_at) < String(canonical.created_at || '')) {
    patch.created_at = duplicate.created_at
  }
  if (existingColumns.has('updated_at') && duplicate.updated_at && String(duplicate.updated_at) > String(canonical.updated_at || '')) {
    patch.updated_at = duplicate.updated_at
  }
  if (!Object.keys(patch).length) return
  const assignments = Object.keys(patch).map(field => `${field} = ?`).join(', ')
  sqlite.prepare(`UPDATE ${table} SET ${assignments} WHERE id = ?`).run(...Object.values(patch), canonical.id)
  Object.assign(canonical, patch)
}

function updateScalar(sqlite: Database.Database, table: string, column: string, from: number, to: number) {
  if (!hasTable(sqlite, table) || !columns(sqlite, table).has(column)) return
  sqlite.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(to, from)
}

function mergeEpisodeLink(sqlite: Database.Database, table: string, column: string, from: number, to: number) {
  if (!hasTable(sqlite, table)) return
  const info = columns(sqlite, table)
  if (!info.has('episode_id') || !info.has(column) || !info.has('created_at')) return
  sqlite.prepare(`INSERT INTO ${table} (episode_id, ${column}, created_at)
    SELECT episode_id, ?, MIN(created_at) FROM ${table} AS old
    WHERE old.${column} = ? AND NOT EXISTS (
      SELECT 1 FROM ${table} AS current WHERE current.episode_id = old.episode_id AND current.${column} = ?
    ) GROUP BY episode_id`).run(to, from, to)
  sqlite.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(from)
}

function mergePrimaryKeyLink(sqlite: Database.Database, table: string, column: string, from: number, to: number) {
  if (!hasTable(sqlite, table) || !columns(sqlite, table).has(column)) return
  sqlite.prepare(`UPDATE OR IGNORE ${table} SET ${column} = ? WHERE ${column} = ?`).run(to, from)
  sqlite.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(from)
}

function mergeSceneContract(sqlite: Database.Database, from: number, to: number) {
  if (!hasTable(sqlite, 'scene_contracts')) return
  const info = columns(sqlite, 'scene_contracts')
  const old = sqlite.prepare('SELECT * FROM scene_contracts WHERE scene_id = ? ORDER BY id LIMIT 1').get(from) as Row | undefined
  if (!old) return
  const current = sqlite.prepare('SELECT * FROM scene_contracts WHERE scene_id = ? ORDER BY id LIMIT 1').get(to) as Row | undefined
  if (!current) {
    sqlite.prepare('UPDATE scene_contracts SET scene_id = ? WHERE id = ?').run(to, old.id)
    return
  }
  mergeMissingFields(sqlite, 'scene_contracts', current, old, [
    'scene_name', 'location', 'time', 'screen_left', 'screen_right', 'axis_side',
    'landmark_side', 'geography_json', 'source_type', 'source_job_id', 'source_episode_id',
    'source_shot_number', 'version', 'status',
  ], info)
  sqlite.prepare('DELETE FROM scene_contracts WHERE id = ?').run(old.id)
}

function moveAssetReferences(sqlite: Database.Database, table: AssetTable, from: number, to: number) {
  if (table === 'characters') {
    mergeEpisodeLink(sqlite, 'episode_characters', 'character_id', from, to)
    mergePrimaryKeyLink(sqlite, 'storyboard_characters', 'character_id', from, to)
    updateScalar(sqlite, 'storyboard_lines', 'character_id', from, to)
    updateScalar(sqlite, 'character_voices', 'character_id', from, to)
    updateScalar(sqlite, 'sys_task', 'character_id', from, to)
    return
  }
  if (table === 'scenes') {
    mergeEpisodeLink(sqlite, 'episode_scenes', 'scene_id', from, to)
    updateScalar(sqlite, 'storyboards', 'scene_id', from, to)
    updateScalar(sqlite, 'scene_geographies', 'scene_id', from, to)
    updateScalar(sqlite, 'scene_geographies', 'canonical_scene_id', from, to)
    updateScalar(sqlite, 'coverage_plans', 'scene_id', from, to)
    updateScalar(sqlite, 'storyboard_skeletons', 'scene_id', from, to)
    updateScalar(sqlite, 'video_transitions', 'scene_id', from, to)
    updateScalar(sqlite, 'sys_task', 'scene_id', from, to)
    mergeSceneContract(sqlite, from, to)
    return
  }
  mergeEpisodeLink(sqlite, 'episode_props', 'prop_id', from, to)
  mergePrimaryKeyLink(sqlite, 'storyboard_props', 'prop_id', from, to)
  updateScalar(sqlite, 'sys_task', 'prop_id', from, to)
}

function deleteExactDuplicates(
  sqlite: Database.Database,
  table: AssetTable,
  rows: Row[],
  at: string,
) {
  const merged: Array<Record<string, unknown>> = []
  const existingColumns = columns(sqlite, table)
  const exact = groupRows(rows, row => `${row.drama_id}|${String(row.identity_key || '')}|${stateKey(row, assetKindOf(row))}`)
  for (const group of exact.values()) {
    if (group.length < 2) continue
    const canonical = canonicalRow(group)
    const identity = assetIdentityPatch({ ...canonical, identityKey: canonical.identity_key }, assetKindOf(canonical)).assetState
    sqlite.prepare(`UPDATE ${table} SET canonical_name = ?, asset_state = ?, updated_at = ? WHERE id = ?`)
      .run(canonicalName(canonical), identity, at, canonical.id)
    canonical.asset_state = identity
    for (const duplicate of group.filter(row => row.id !== canonical.id)) {
      mergeMissingFields(sqlite, table, canonical, duplicate, mergeColumns[table], existingColumns)
      moveAssetReferences(sqlite, table, Number(duplicate.id), Number(canonical.id))
      sqlite.prepare(`UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE id = ?`).run(at, at, duplicate.id)
      merged.push({
        table, oldId: duplicate.id, canonicalId: canonical.id,
        identityKey: canonical.identity_key, stateKey: stateKey(canonical, assetKindOf(canonical)),
      })
    }
  }
  return merged
}

type ReplacementMaps = Record<AssetKind, Map<number, number>>

function kindFromName(value: unknown): AssetKind | null {
  const kind = String(value || '')
  if (kind === 'characters') return 'characters'
  if (kind === 'scenes') return 'scenes'
  if (['props', 'animals', 'items', 'systems'].includes(kind)) return 'props'
  return null
}

function replacementFor(maps: ReplacementMaps, id: number, kind?: unknown) {
  const normalized = kindFromName(kind)
  if (normalized) return maps[normalized].get(id)
  const matches = (Object.keys(maps) as AssetKind[]).filter(key => maps[key].has(id))
  return matches.length === 1 ? maps[matches[0]].get(id) : undefined
}

function scalarKind(key: string, value: Row, contextKind?: AssetKind) {
  const normalized = key.replace(/_/g, '').toLowerCase()
  if (normalized === 'characterid' || normalized === 'characterids') return 'characters'
  if (normalized === 'sceneid' || normalized === 'sceneids' || normalized === 'canonicalsceneid') return 'scenes'
  if (normalized === 'propid' || normalized === 'propids') return 'props'
  if (normalized === 'leftid') return kindFromName(value.leftKind || value.left_kind) || contextKind
  if (normalized === 'rightid') return kindFromName(value.rightKind || value.right_kind) || contextKind
  return kindFromName(value.kind || value.assetKind || value.asset_kind) || contextKind
}

function rewriteJsonValue(value: unknown, maps: ReplacementMaps, parentKey = '', contextKind?: AssetKind): { value: unknown; changed: boolean } {
  if (Array.isArray(value)) {
    let changed = false
    const arrayKey = parentKey.replace(/_/g, '').toLowerCase()
    const arrayKind = ['candidates', 'assetids', 'characterids', 'sceneids', 'propids'].includes(arrayKey)
      ? scalarKind(parentKey, {}, contextKind)
      : undefined
    const next = value.map(item => {
      if (typeof item === 'number' && ['candidates', 'assetids', 'characterids', 'sceneids', 'propids'].includes(arrayKey)) {
        const replacement = replacementFor(maps, item, arrayKind)
        if (replacement !== undefined && replacement !== item) { changed = true; return replacement }
      }
      const result = rewriteJsonValue(item, maps, '', arrayKind || contextKind)
      changed ||= result.changed
      return result.value
    })
    return { value: changed ? [...new Set(next)] : value, changed }
  }
  if (!value || typeof value !== 'object') return { value, changed: false }
  const source = value as Row
  const objectKind = kindFromName(source.kind || source.assetKind || source.asset_kind) || contextKind
  let changed = false
  const next: Row = {}
  for (const [key, item] of Object.entries(source)) {
    const normalized = key.replace(/_/g, '').toLowerCase()
    const kind = scalarKind(key, source, objectKind)
    const scalarId = ['assetid', 'parentassetid', 'characterid', 'sceneid', 'propid', 'canonicalsceneid', 'leftid', 'rightid'].includes(normalized)
    if (scalarId && typeof item === 'number' && kind) {
      const replacement = replacementFor(maps, item, kind)
      next[key] = replacement ?? item
      changed ||= replacement !== undefined && replacement !== item
      continue
    }
    if (Array.isArray(item) && ['candidates', 'assetids', 'characterids', 'sceneids', 'propids'].includes(normalized)) {
      const result = rewriteJsonValue(item, maps, key, kind || objectKind)
      next[key] = result.value
      changed ||= result.changed
      continue
    }
    const result = rewriteJsonValue(item, maps, key, objectKind)
    next[key] = result.value
    changed ||= result.changed
  }
  return { value: changed ? next : value, changed }
}

function rewriteJsonText(text: string, maps: ReplacementMaps, parentKey = '', contextKind?: AssetKind) {
  try {
    const parsed = JSON.parse(text)
    const result = rewriteJsonValue(parsed, maps, parentKey, contextKind)
    return result.changed ? { changed: true, value: JSON.stringify(result.value) } : { changed: false, value: text }
  } catch {
    return { changed: false, value: text }
  }
}

function jsonColumnKind(column: string) {
  const key = column.replace(/_/g, '').toLowerCase()
  if (key.includes('characterid')) return 'characters' as const
  if (key.includes('sceneid') || key.includes('canonicalsceneid')) return 'scenes' as const
  if (key.includes('propid')) return 'props' as const
  return undefined
}

function rewriteKnownJson(sqlite: Database.Database, maps: ReplacementMaps) {
  let rowsChanged = 0
  const targets: Array<[string, string[]]> = [
    ['app_settings', ['value']],
    ['sys_task', ['params']],
    ['storyboard_skeletons', ['character_ids', 'prop_ids', 'beat_plan_json', 'action_arc_json', 'action_plan_json', 'issues_json', 'repair_log_json']],
    ['storyboard_v2_plans', ['asset_versions_json', 'plan_json', 'issues_json']],
    ['sound_plans', ['plan_json', 'validation_json']],
    ['plan_pair_reviews', ['review_result_json', 'evidence_json']],
    ['script_adaptations', ['coverage_json', 'issues_json']],
    ['coverage_plans', ['units_json', 'summary_json']],
    ['scene_contracts', ['geography_json']],
    ['scene_geographies', ['layout_json', 'landmarks_json', 'camera_sides_json']],
    ['crew_works', ['input_json', 'artifact_json', 'review_json']],
    ['pipeline_step_runs', ['input_json', 'output_json', 'issues_json']],
    ['acceptance_reports', ['checks_json', 'issues_json', 'evidence_json', 'audio_json']],
    ['visual_preflight_reports', ['checks_json', 'issues_json', 'evidence_json']],
    ['storyboard_pipeline_jobs', ['parameters_json', 'snapshot_json', 'state_json']],
    ['storyboard_audit_jobs', ['issues_json', 'windows_json', 'shot_status_json', 'summary_json', 'snapshot_json', 'repair_log_json', 'fingerprints_json', 'policy_json']],
    ['episode_edit_drafts', ['plan_json']],
    ['edit_revisions', ['plan_json']],
    ['mix_revisions', ['plan_json']],
    ['video_batch_items', ['request_json']],
    ['video_swap_runs', ['analysis_json', 'final_prompt_json', 'params_json', 'edl_json']],
    ['video_swap_shots', ['final_prompt_json']],
  ]
  for (const [table, candidates] of targets) {
    if (!hasTable(sqlite, table) || immutableCrewTables.has(table)) continue
    const existing = columns(sqlite, table)
    for (const column of candidates.filter(name => existing.has(name))) {
      const rows = sqlite.prepare(`SELECT rowid AS __rowid, ${column} AS value FROM ${table} WHERE ${column} IS NOT NULL`).all() as Array<{ __rowid: number; value: unknown }>
      for (const row of rows) {
        if (typeof row.value !== 'string') continue
        const rewritten = rewriteJsonText(row.value, maps, column, jsonColumnKind(column))
        if (!rewritten.changed) continue
        sqlite.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`).run(rewritten.value, row.__rowid)
        rowsChanged++
      }
    }
  }
  return rowsChanged
}

function createUniqueIndexes(sqlite: Database.Database) {
  for (const table of assetTables) {
    sqlite.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${indexes[table]}
      ON ${table} (drama_id, identity_key, asset_state)
      WHERE deleted_at IS NULL AND identity_key IS NOT NULL`)
  }
}

function writeAudit(
  sqlite: Database.Database,
  at: string,
  rekeyed: Array<Record<string, unknown>>,
  merged: Array<Record<string, unknown>>,
  rewrittenJsonRows: number,
) {
  if (!rekeyed.length && !merged.length && !rewrittenJsonRows) return
  const value = JSON.stringify({
    version: 1, at, rekeyed, merged, rewrittenJsonRows,
    policy: 'durable-subject-state; non-destructive soft archive for duplicate asset rows; media files retained',
  })
  sqlite.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .run('asset.dedupe.last', value, at)
}

export function dedupeAssetIdentities(sqlite: Database.Database): AssetDedupeResult {
  const at = new Date().toISOString()
  let result: AssetDedupeResult = { rekeyed: 0, merged: 0, rewrittenJsonRows: 0 }
  sqlite.transaction(() => {
    for (const table of assetTables) sqlite.exec(`DROP INDEX IF EXISTS ${indexes[table]}`)
    const rekeyed: Array<Record<string, unknown>> = []
    for (const table of assetTables) rekeyed.push(...rekeySubjectGroups(sqlite, table, readActiveRows(sqlite, table), at))

    const merged: Array<Record<string, unknown>> = []
    for (const table of assetTables) merged.push(...deleteExactDuplicates(sqlite, table, readActiveRows(sqlite, table), at))

    const maps: ReplacementMaps = { characters: new Map(), scenes: new Map(), props: new Map() }
    for (const item of merged) maps[item.table as AssetTable].set(Number(item.oldId), Number(item.canonicalId))
    const rewrittenJsonRows = maps.characters.size || maps.scenes.size || maps.props.size ? rewriteKnownJson(sqlite, maps) : 0
    createUniqueIndexes(sqlite)
    writeAudit(sqlite, at, rekeyed, merged, rewrittenJsonRows)
    result = { rekeyed: rekeyed.length, merged: merged.length, rewrittenJsonRows }
  })()
  return result
}
