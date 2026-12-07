import type Database from 'better-sqlite3'
import { legacyAssetIdentity, assetIdentityPatch, newAssetIdentity } from '../../services/asset-state.js'
export function backfillAssetIdentities(sqlite: Database.Database) {
  sqlite.transaction(() => {
    for (const table of ['characters', 'scenes', 'props'] as const) {
      const rows = sqlite.prepare(`SELECT * FROM ${table} WHERE deleted_at IS NULL ORDER BY id`).all() as Record<string, any>[]
      const update = sqlite.prepare(`UPDATE ${table} SET canonical_name = ?, identity_key = ?, asset_state = ? WHERE id = ?`)
      for (const row of rows) {
        const { input, canonical } = legacyAssetIdentity(row, table)
        const identity = row.identity_key || newAssetIdentity(row.drama_id, table, input, String(row.id))
        const normalizedState = assetIdentityPatch(input, table).assetState
        if (!row.canonical_name || !row.identity_key || String(row.asset_state || '') !== normalizedState) {
          update.run(canonical, identity, normalizedState, row.id)
        }
      }
    }
  })()
}
