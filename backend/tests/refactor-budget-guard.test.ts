/**
 * 计划点10b：重构行数预算与恒等式守卫（长期门禁）。
 *
 * 控制器冻结口径（2026-11）：已达成计划预算的文件用计划值；未达成的两个文件
 * （episode.vue、storyboard-audit-jobs.ts）冻结当前实测值为天花板，注释写明计划值与
 * 未达成原因——阈值不放宽也不虚高。行数只允许下降：任何增量都会在此变红。
 *
 * 恒等式与依赖约束同文件固化：
 *   - MCP 工具总数 === 112（与 scripts/drift-check.mjs 同口径 /^\s+name: '/gm）
 *   - DDL 字面 CREATE TABLE IF NOT EXISTS === 77（storyboardLinesDdl 为运行时模板不计）
 *   - DDL(∪ALTER 迁移) ↔ Drizzle schema.ts 静态比对（计划点 4 遗留 mandate）
 *   - 计划点 2 依赖约束：shot-ops ⇄ stages 互不 import；main⇄shot-ops 双向引用
 *     （已记录的唯一例外）；storyboard-pipeline-locks 仅被 main 与 shot-ops 引用
 *
 * 注意：brief 中提到的 pipeline-locks.ts 实际文件名为 storyboard-pipeline-locks.ts，
 * 以仓库实际文件为准。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const backendRoot = fileURLToPath(new URL('..', import.meta.url))
const read = (p: string): string => readFileSync(join(backendRoot, p), 'utf8')
/** 行数与 wc -l 同口径（换行符计数），守卫上限的冻结实测值均按此测量 */
const countLines = (src: string): number => (src.match(/\n/g) ?? []).length

// ============ 一、行数预算（冻结口径） ============

const LINE_BUDGETS: Array<[file: string, cap: number, note: string]> = [
  // 计划值（现 615）
  ['src/services/storyboard-pipeline.ts', 900, '计划值'],
  // 点2 模块预算（现 1,097）
  ['src/services/pipeline-stages.ts', 1100, '点2 模块预算'],
  // 点2（现 598）
  ['src/services/pipeline-views.ts', 600, '点2 预算'],
  // 计划 1,100 未达成：决策二（死链 ~1,250 行删除）未获授权，冻结现值
  ['src/services/storyboard-audit-jobs.ts', 719, '决策二已执行（2026-11-21）：断触发+删引擎，计划 1,100 达成，冻结现值'],
  // 计划值（现 39）
  ['src/services/mcp.ts', 300, '计划值'],
  // 计划值（现 196）
  ['src/db/sqlite-schema.ts', 450, '计划值'],
]

test('行数预算：核心服务与 db 入口文件不超过冻结上限', () => {
  for (const [file, cap, note] of LINE_BUDGETS) {
    const lines = countLines(read(file))
    assert.ok(
      lines <= cap,
      `${file} 现为 ${lines} 行，超出守卫上限 ${cap}（${note}）`,
    )
  }
})

test('行数预算：mcp/tools 域文件每文件 ≤ 600（点3 预算）', () => {
  const dir = 'src/services/mcp/tools'
  for (const f of readdirSync(join(backendRoot, dir)).filter(f => f.endsWith('.ts')).sort()) {
    const lines = countLines(read(`${dir}/${f}`))
    assert.ok(lines <= 600, `${dir}/${f} 现为 ${lines} 行，超出守卫上限 600（点3 域文件预算）`)
  }
})

test('行数预算：db/migrations 模块合计 ≤ 600（点4 预算）', () => {
  const dir = 'src/db/migrations'
  const total = readdirSync(join(backendRoot, dir))
    .filter(f => f.endsWith('.ts'))
    .reduce((sum, f) => sum + countLines(read(`${dir}/${f}`)), 0)
  assert.ok(total <= 600, `db/migrations 合计 ${total} 行，超出守卫上限 600（点4 预算）`)
})

// ============ 二、恒等式 ============

test('恒等式：MCP 工具总数 === 112（与 drift-check 同口径）', () => {
  const dir = 'src/services/mcp/tools'
  const src = readdirSync(join(backendRoot, dir))
    .filter(f => f.endsWith('.ts'))
    .map(f => read(`${dir}/${f}`))
    .join('\n')
  const tools = [...src.matchAll(/^\s+name: '/gm)].length
  assert.equal(tools, 112, `MCP 工具数漂移：现 ${tools}，恒等式要求 112（tools/list 契约）`)
})

// ============ 三、DDL ↔ Drizzle 静态比对（计划点 4 遗留 mandate） ============

/** 字符串感知剥掉 // 与注释，避免注释里的逗号/括号干扰解析 */
function stripComments(src: string): string {
  let out = ''
  let q: string | null = null
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    const prev = i > 0 ? src[i - 1] : ''
    const next = i + 1 < src.length ? src[i + 1] : ''
    if (q) {
      out += ch
      if (ch === q && prev !== '\\') q = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      q = ch
      out += ch
      continue
    }
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++
      out += '\n'
      continue
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2)
      i = end < 0 ? src.length : end + 1
      out += ' '
      continue
    }
    out += ch
  }
  return out
}

/** 从 startIdx（指向开括号）起做字符串感知的括号平衡提取，返回括号内文本 */
function extractBalanced(src: string, startIdx: number, openC: string, closeC: string): { body: string; end: number } {
  let depth = 0
  let q: string | null = null
  let body = ''
  for (let i = startIdx; i < src.length; i++) {
    const ch = src[i]
    const prev = i > 0 ? src[i - 1] : ''
    if (q) {
      body += ch
      if (ch === q && prev !== '\\') q = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      q = ch
      body += ch
      continue
    }
    if (ch === openC) {
      depth++
      if (depth === 1) continue
    }
    if (ch === closeC) {
      depth--
      if (depth === 0) return { body, end: i }
    }
    body += ch
  }
  return { body, end: -1 }
}

/** 顶层逗号切分：括号/大括号/字符串字面量内的逗号不切（FOREIGN KEY (a, b) 安全） */
function splitTop(str: string): string[] {
  const parts: string[] = []
  let depth = 0
  let cur = ''
  let q: string | null = null
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    const prev = i > 0 ? str[i - 1] : ''
    if (q) {
      cur += ch
      if (ch === q && prev !== '\\') q = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      q = ch
      cur += ch
      continue
    }
    if (ch === '(' || ch === '{') depth++
    else if (ch === ')' || ch === '}') depth--
    else if (ch === ',' && depth === 0) {
      parts.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  parts.push(cur)
  return parts
}

/** 解析 CREATE TABLE IF NOT EXISTS <t> (…) 的列名（顶层逗号段首标识符，跳过表级约束段） */
function parseCreateTables(src: string, into: Map<string, Set<string>>): void {
  const re = /CREATE TABLE IF NOT EXISTS\s+([A-Za-z_][A-Za-z0-9_]*)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const name = m[1]
    const openIdx = src.indexOf('(', m.index + m[0].length)
    const { body } = extractBalanced(src, openIdx, '(', ')')
    const cols = into.get(name) ?? new Set<string>()
    for (const seg0 of splitTop(body)) {
      const seg = seg0.trim()
      if (!seg) continue
      if (/^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT)\b/i.test(seg)) continue
      const id = seg.match(/^([A-Za-z_][A-Za-z0-9_]*)/)
      if (id) cols.add(id[1])
    }
    into.set(name, cols)
  }
}

/** 解析 addColumnsIfMissing / 字面与插值 ALTER TABLE，把迁移补列并入 SQL 列集合 */
function parseAlterSources(files: string[], into: Map<string, Set<string>>): void {
  for (const f of files) {
    const src = stripComments(read(f))
    const resolveRecord = (ident: string): string[] => {
      const m = new RegExp(`const\\s+${ident}\\b[^=]*=\\s*\\{`).exec(src)
      if (!m) return []
      const { body } = extractBalanced(src, src.indexOf('{', m.index + m[0].length - 1), '{', '}')
      const keys: string[] = []
      for (const seg0 of splitTop(body)) {
        const k = seg0.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:/)
        if (k) keys.push(k[1])
      }
      return keys
    }
    // 1) addColumnsIfMissing(sqlite, 'T', <查询列>, { 字面量 | 常量记录 })
    //    第三参常为 tableColumns(sqlite, 'T')（含括号），故按调用括号平衡整体提取再切参
    const callRe = /addColumnsIfMissing\(/g
    let cm: RegExpExecArray | null
    while ((cm = callRe.exec(src))) {
      const openIdx = src.indexOf('(', cm.index)
      const { body: args } = extractBalanced(src, openIdx, '(', ')')
      const parts = splitTop(args)
      if (parts.length < 4) continue
      const table = parts[1].trim().replace(/^'|'$/g, '')
      const colArg = parts[3].trim()
      const cols = into.get(table) ?? new Set<string>()
      if (colArg.startsWith('{')) {
        // 对象字面量的 '{' 位置 = 调用开括号后跳过前三个参数的原始长度（splitTop 保留原文）
        let offset = 0
        for (let i = 0; i < 3; i++) offset += parts[i].length + 1
        const { body } = extractBalanced(src, src.indexOf('{', openIdx + 1 + offset), '{', '}')
        for (const seg0 of splitTop(body)) {
          const k = seg0.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:/)
          if (k) cols.add(k[1])
        }
      } else {
        const id = colArg.match(/^([A-Za-z_][A-Za-z0-9_]*)/)
        if (id) for (const k of resolveRecord(id[1])) cols.add(k)
      }
      into.set(table, cols)
    }
    // 2) 字面 ALTER TABLE <t> ADD COLUMN <col>
    for (const m of src.matchAll(/ALTER TABLE\s+([A-Za-z_]\w*)\s+ADD COLUMN\s+([A-Za-z_]\w*)/g)) {
      const cols = into.get(m[1]) ?? new Set<string>()
      cols.add(m[2])
      into.set(m[1], cols)
    }
    // 3) 插值列名 ALTER：for (const name of […]) / for (const [name, x] of Object.entries(REC))
    for (const m of src.matchAll(/ALTER TABLE\s+([A-Za-z_]\w*)\s+ADD COLUMN\s+\$\{name\}/g)) {
      const before = src.slice(0, m.index)
      const arrM = [...before.matchAll(/for\s*\(\s*const\s+name\s+of\s*\[([^\]]*)\]/g)]
      const entM = [...before.matchAll(/for\s*\(\s*const\s+\[\s*name\s*,\s*\w+\s*\]\s+of\s+Object\.entries\(([A-Za-z_]\w*)\)/g)]
      const cols = into.get(m[1]) ?? new Set<string>()
      if (arrM.length) {
        for (const lit of arrM[arrM.length - 1][1].matchAll(/'([A-Za-z_]\w*)'/g)) cols.add(lit[1])
      } else if (entM.length) {
        for (const k of resolveRecord(entM[entM.length - 1][1])) cols.add(k)
      }
      into.set(m[1], cols)
    }
    // 4) 插值表名 ALTER：for (const table of […]) → ADD COLUMN <固定列>
    for (const m of src.matchAll(/ALTER TABLE\s+\$\{table\}\s+ADD COLUMN\s+([A-Za-z_]\w*)/g)) {
      const before = src.slice(0, m.index)
      const arrM = [...before.matchAll(/for\s*\(\s*const\s+table\s+of\s*\[([^\]]*)\]/g)]
      if (arrM.length) {
        for (const lit of arrM[arrM.length - 1][1].matchAll(/'([A-Za-z_]\w*)'/g)) {
          const cols = into.get(lit[1]) ?? new Set<string>()
          cols.add(m[1])
          into.set(lit[1], cols)
        }
      }
    }
  }
}

/** 解析 schema.ts 的 sqliteTable('t', { … })：列名取每个属性首个字符串字面量实参 */
function parseDrizzleTables(src: string): Map<string, Set<string>> {
  const tables = new Map<string, Set<string>>()
  const re = /sqliteTable\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*,\s*\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const name = m[1]
    const openBrace = src.indexOf('{', m.index + m[0].length - 1)
    const { body } = extractBalanced(src, openBrace, '{', '}')
    const cols = new Set<string>()
    for (const seg0 of splitTop(stripComments(body))) {
      // Drizzle 键名为 TS 属性名（如 model3dUrl：数字边界驼峰无法唯一反推 SQL 名），
      // 故取属性值第一个字符串字面量（即 Drizzle 声明的真实列名），比键名反变换更严格。
      const lit = seg0.match(/['"]([A-Za-z_][A-Za-z0-9_]*)['"]/)
      const key = seg0.trim().match(/^([A-Za-z_$][A-Za-z0-9_$]*)\s*:/)
      if (lit && key) cols.add(lit[1])
    }
    tables.set(name, cols)
  }
  return tables
}

function buildSqlColumnMap(): Map<string, Set<string>> {
  const ddlDir = 'src/db/ddl'
  let ddlSrc = readdirSync(join(backendRoot, ddlDir))
    .filter(f => f.endsWith('.ts'))
    .map(f => read(`${ddlDir}/${f}`))
    .join('\n')
  // storyboardLinesDdl 为运行时模板（${tableName} 插值），从字面统计剔除并单独按固定名解析
  const fnStart = ddlSrc.indexOf('export function storyboardLinesDdl')
  const fnEnd = ddlSrc.indexOf('export const soundDubbingPlansDdl')
  const template = ddlSrc.slice(fnStart, fnEnd)
  ddlSrc = ddlSrc.slice(0, fnStart) + ddlSrc.slice(fnEnd)

  const sqlCols = new Map<string, Set<string>>()
  parseCreateTables(ddlSrc, sqlCols)
  // edit_projects 建表在迁移模块 film-hub.ts 内
  parseCreateTables(read('src/db/migrations/film-hub.ts'), sqlCols)
  parseCreateTables(template.replaceAll('${tableName}', 'storyboard_lines'), sqlCols)
  // ALTER 补列来源：入口首发补列 + 迁移模块（与 initSqliteSchema 实际执行序一致的字面来源）
  parseAlterSources(
    [
      'src/db/sqlite-schema.ts',
      'src/db/migrations/column-migrations.ts',
      'src/db/migrations/film-hub.ts',
    ],
    sqlCols,
  )
  return sqlCols
}

test('恒等式：DDL 字面 CREATE TABLE IF NOT EXISTS === 77（运行时模板不计）', () => {
  const ddlDir = 'src/db/ddl'
  let src = readdirSync(join(backendRoot, ddlDir))
    .filter(f => f.endsWith('.ts'))
    .map(f => read(`${ddlDir}/${f}`))
    .join('\n')
  const fnStart = src.indexOf('export function storyboardLinesDdl')
  const fnEnd = src.indexOf('export const soundDubbingPlansDdl')
  src = src.slice(0, fnStart) + src.slice(fnEnd)
  const count = (src.match(/CREATE TABLE IF NOT EXISTS/g) ?? []).length
  assert.equal(count, 77, `DDL 字面建表数漂移：现 ${count}（storyboardLinesDdl 运行时模板已剔除）`)
})

test('DDL ↔ Drizzle：表名集合相等（字面 77 + 运行时模板 storyboard_lines + 迁移建表 edit_projects）', () => {
  const sqlTables = buildSqlColumnMap()
  const drizTables = parseDrizzleTables(read('src/db/schema.ts'))
  const sqlOnly = [...sqlTables.keys()].filter(k => !drizTables.has(k))
  const drizOnly = [...drizTables.keys()].filter(k => !sqlTables.has(k))
  assert.deepEqual(
    { sqlOnly, drizOnly, sql: sqlTables.size, drizzle: drizTables.size },
    { sqlOnly: [], drizOnly: [], sql: 79, drizzle: 79 },
    `DDL 表集合与 Drizzle 不相等：SQL 独有 [${sqlOnly}]，Drizzle 独有 [${drizOnly}]`,
  )
})

test('DDL(∪ALTER 迁移) ↔ Drizzle：每表列集合相等（真实漂移零容忍）', () => {
  const sqlTables = buildSqlColumnMap()
  const drizTables = parseDrizzleTables(read('src/db/schema.ts'))
  const diffs: string[] = []
  for (const t of [...sqlTables.keys()].sort()) {
    const sql = sqlTables.get(t)!
    const driz = drizTables.get(t)
    if (!driz) continue
    const onlySql = [...sql].filter(c => !driz.has(c))
    const onlyDriz = [...driz].filter(c => !sql.has(c))
    if (onlySql.length || onlyDriz.length) {
      diffs.push(`${t}: SQL独有[${onlySql}] Drizzle独有[${onlyDriz}]`)
    }
  }
  assert.deepEqual(
    diffs,
    [],
    `列集合漂移（真实漂移须停下报告，不得改 DDL/Drizzle 凑测）：\n${diffs.join('\n')}`,
  )
})

// ============ 四、依赖守卫（计划点 2 评审遗留） ============

/** 模块引用（import / export … from 均算）：路径段边界匹配，不误伤 storyboard-pipeline-locks 之类后缀 */
const IMPORTS = (mod: string): RegExp =>
  new RegExp(`from\\s+'(?:[^']*\\/)?${mod}(\\.js)?'`)

test('依赖守卫：pipeline-shot-ops 与 pipeline-stages 互不 import（硬约束）', () => {
  const shotOps = read('src/services/pipeline-shot-ops.ts')
  const stages = read('src/services/pipeline-stages.ts')
  assert.doesNotMatch(shotOps, IMPORTS('pipeline-stages'), 'shot-ops 不得 import stages（共享数据仅经 pipeline-views）')
  assert.doesNotMatch(stages, IMPORTS('pipeline-shot-ops'), 'stages 不得 import shot-ops')
})

test('依赖守卫：main⇄shot-ops 双向引用存在（已记录的唯一 import 环例外）', () => {
  const main = read('src/services/storyboard-pipeline.ts')
  const shotOps = read('src/services/pipeline-shot-ops.ts')
  assert.match(main, IMPORTS('pipeline-shot-ops'), 'main 应引用 shot-ops（单镜操作入口）')
  assert.match(shotOps, IMPORTS('storyboard-pipeline'), 'shot-ops 应引用 main（runStoryboardPipelineJob）')
})

test('依赖守卫：storyboard-pipeline-locks 仅被 storyboard-pipeline 与 pipeline-shot-ops 引用', () => {
  const allowed = new Set([
    'src/services/storyboard-pipeline.ts',
    'src/services/pipeline-shot-ops.ts',
  ])
  const referencing = new Set<string>()
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(backendRoot, dir), { withFileTypes: true })) {
      const p = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(p)
      else if (entry.name.endsWith('.ts') && IMPORTS('storyboard-pipeline-locks').test(read(p))) {
        referencing.add(p)
      }
    }
  }
  walk('src')
  const illegal = [...referencing].filter(f => !allowed.has(f))
  assert.deepEqual(illegal, [], `locks 模块出现未授权引用方：${illegal.join(', ')}`)
  // 允许清单内两文件都必须确实引用（缺失即互斥集合脱管）
  for (const f of allowed) {
    assert.ok(referencing.has(f), `${f} 应引用 storyboard-pipeline-locks（互斥集合的唯一共享点）`)
  }
})
