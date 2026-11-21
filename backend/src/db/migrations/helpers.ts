/**
 * SQLite 迁移共享辅助（计划点 4 裁决 B：列存在性查询等共享逻辑归属一处，
 * 由各迁移函数 import，不得复制逻辑）。
 */
import type Database from 'better-sqlite3'

/** 读取表的现有列名集合（PRAGMA table_info），供迁移函数判断是否补列 */
export function tableColumns(sqlite: Database.Database, table: string): Set<string> {
  return new Set((sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name))
}

/**
 * 幂等补列：只加缺失列，不改旧列；补列后同步回写 existing 集合，
 * 与原实现中「ALTER 后 add 回集合」的循环语义一致。
 */
export function addColumnsIfMissing(
  sqlite: Database.Database,
  table: string,
  existing: Set<string>,
  columns: Record<string, string>,
): void {
  for (const [name, type] of Object.entries(columns)) {
    if (!existing.has(name)) {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`)
      existing.add(name)
    }
  }
}
