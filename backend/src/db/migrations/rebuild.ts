/**
 * 重建类迁移（计划点 4：自 sqlite-schema.ts 原样下沉）。
 */
import type Database from 'better-sqlite3'
import { storyboardLinesDdl } from '../ddl/sound-dubbing.js'

/**
 * SQLite 不能直接移除 NOT NULL：按官方流程在事务内重建 storyboard_lines。
 * 只在旧库的 storyboard_id 仍为 NOT NULL 时执行；行数不一致或外键校验失败即回滚。
 */
export function rebuildStoryboardLinesIfNeeded(sqlite: Database.Database) {
  const columns = sqlite.prepare('PRAGMA table_info(storyboard_lines)').all() as { name: string; notnull: number }[]
  const storyboardId = columns.find((column) => column.name === 'storyboard_id')
  if (!storyboardId || storyboardId.notnull === 0) return

  const names = columns.map((column) => `"${column.name}"`)
  const before = Number((sqlite.prepare('SELECT COUNT(*) AS count FROM storyboard_lines').get() as { count: number }).count)
  sqlite.pragma('foreign_keys = OFF')
  try {
    sqlite.transaction(() => {
      sqlite.exec('DROP TABLE IF EXISTS storyboard_lines_rebuild')
      sqlite.exec(storyboardLinesDdl('storyboard_lines_rebuild').replace('CREATE TABLE IF NOT EXISTS', 'CREATE TABLE'))
      sqlite.exec(`INSERT INTO storyboard_lines_rebuild (${names.join(', ')}) SELECT ${names.join(', ')} FROM storyboard_lines`)
      sqlite.exec('DROP TABLE storyboard_lines')
      sqlite.exec('ALTER TABLE storyboard_lines_rebuild RENAME TO storyboard_lines')
      sqlite.exec('CREATE INDEX IF NOT EXISTS idx_lines_storyboard ON storyboard_lines (storyboard_id, line_no)')
      sqlite.exec('CREATE INDEX IF NOT EXISTS idx_lines_episode ON storyboard_lines (episode_id, start_ms)')
      const after = Number((sqlite.prepare('SELECT COUNT(*) AS count FROM storyboard_lines').get() as { count: number }).count)
      if (after !== before) throw new Error(`storyboard_lines 重建前后行数不一致：${before} → ${after}`)
    })()
    const violations = sqlite.prepare('PRAGMA foreign_key_check').all()
    if (violations.length > 0) throw new Error('storyboard_lines 重建后外键校验失败')
  } finally {
    sqlite.pragma('foreign_keys = ON')
  }
}
