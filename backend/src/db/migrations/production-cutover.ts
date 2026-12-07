import type Database from 'better-sqlite3'
import { addColumnsIfMissing, tableColumns } from './helpers.js'

/**
 * Plan-stage sound cues must exist before storyboards do. Older databases
 * declared from_shot_id/to_shot_id NOT NULL, so a pure ALTER cannot relax the
 * constraint. Rebuild that one table in a transaction while preserving every
 * historical value.
 */
export function migrateProductionCutoverContracts(sqlite: Database.Database) {
  const columns = tableColumns(sqlite, 'sound_cues')
  addColumnsIfMissing(sqlite, 'sound_cues', columns, {
    plan_shot_id: 'TEXT',
    to_plan_shot_id: 'TEXT',
    from_shot_number: 'INTEGER',
    to_shot_number: 'INTEGER',
    start_ms: 'INTEGER',
    end_ms: 'INTEGER',
    intensity: 'TEXT',
    entry: 'TEXT',
    exit: 'TEXT',
    delivery: "TEXT DEFAULT 'native'",
    sort_order: 'INTEGER NOT NULL DEFAULT 0',
    asset_id: 'INTEGER',
    generation_status: "TEXT DEFAULT 'idle'",
    generation_error: 'TEXT',
    generated_at: 'TEXT',
  })
  const info = sqlite.prepare('PRAGMA table_info(sound_cues)').all() as Array<{ name: string; notnull: number }>
  const from = info.find(column => column.name === 'from_shot_id')
  const to = info.find(column => column.name === 'to_shot_id')
  if (from?.notnull || to?.notnull) {
    sqlite.pragma('foreign_keys = OFF')
    try {
      sqlite.transaction(() => {
        sqlite.exec('ALTER TABLE sound_cues RENAME TO sound_cues_cutover_legacy')
        sqlite.exec(`CREATE TABLE sound_cues (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          plan_id INTEGER NOT NULL,
          unit_key TEXT NOT NULL,
          unit_label TEXT,
          kind TEXT NOT NULL,
          plan_shot_id TEXT,
          to_plan_shot_id TEXT,
          from_shot_id INTEGER,
          to_shot_id INTEGER,
          from_shot_number INTEGER,
          to_shot_number INTEGER,
          start_ms INTEGER,
          end_ms INTEGER,
          description TEXT NOT NULL,
          intensity TEXT,
          entry TEXT,
          exit TEXT,
          delivery TEXT DEFAULT 'native',
          sort_order INTEGER NOT NULL DEFAULT 0,
          asset_id INTEGER,
          generation_status TEXT DEFAULT 'idle',
          generation_error TEXT,
          generated_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`)
        const current = tableColumns(sqlite, 'sound_cues_cutover_legacy')
        const value = (name: string, fallback: string) => current.has(name) ? name : fallback
        sqlite.exec(`INSERT INTO sound_cues (
          id, plan_id, unit_key, unit_label, kind, plan_shot_id, to_plan_shot_id, from_shot_id, to_shot_id,
          from_shot_number, to_shot_number, start_ms, end_ms, description, intensity, entry, exit,
          delivery, sort_order, asset_id, generation_status, generation_error, generated_at,
          created_at, updated_at
        ) SELECT
          id, plan_id, unit_key, unit_label, kind,
          ${value('plan_shot_id', 'NULL')}, ${value('to_plan_shot_id', 'NULL')}, from_shot_id, to_shot_id,
          ${value('from_shot_number', 'NULL')}, ${value('to_shot_number', 'NULL')},
          ${value('start_ms', 'NULL')}, ${value('end_ms', 'NULL')},
          description, ${value('intensity', 'NULL')}, ${value('entry', 'NULL')}, ${value('exit', 'NULL')},
          ${value('delivery', `'native'`)}, ${value('sort_order', '0')},
          ${value('asset_id', 'NULL')}, ${value('generation_status', `'idle'`)},
          ${value('generation_error', 'NULL')}, ${value('generated_at', 'NULL')},
          created_at, updated_at
        FROM sound_cues_cutover_legacy`)
        sqlite.exec('DROP TABLE sound_cues_cutover_legacy')
        sqlite.exec('CREATE INDEX IF NOT EXISTS idx_sound_cues_plan ON sound_cues (plan_id, kind, sort_order)')
      })()
    } finally {
      sqlite.pragma('foreign_keys = ON')
    }
  }
  addColumnsIfMissing(sqlite, 'plan_pair_reviews', tableColumns(sqlite, 'plan_pair_reviews'), {
    plan_input_hash: 'TEXT',
    sound_input_hash: 'TEXT',
    storyboard_profile_version_id: 'INTEGER',
    sound_profile_version_id: 'INTEGER',
    review_task_id: 'INTEGER',
    review_result_json: 'TEXT',
  })
}
