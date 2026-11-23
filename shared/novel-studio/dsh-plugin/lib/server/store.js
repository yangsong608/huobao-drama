// SPDX-License-Identifier: AGPL-3.0-or-later
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  statSync,
} from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { normalizeAttitudes } from './attitudes.js'
import { schema, columns } from './data-schema.js'

export function fail(status, detail) {
  const error = new Error(detail)
  error.status = status
  error.statusCode = status
  throw error
}
export function json(value, fallback = {}) {
  if (typeof value !== 'string') return value ?? fallback
  try {
    return JSON.parse(value)
  } catch {
    fail(500, '保存的 JSON 数据损坏')
  }
}
export function id(prefix) {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`
}
export const chineseCount = (text) =>
  (String(text).match(/[\u4e00-\u9fff]/g) || []).length
const HEADER = '***本小说由 AI 基于世界演化记录自动转化而成***',
  FOOTER = '（全篇完）'
export function splitContent(content = '') {
  return content
    .trim()
    .replace(HEADER, '')
    .replace(/（全篇完）\s*$/, '')
    .trim()
    .split(/\n\s*---\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean)
}
export function chapterTitle(text, index) {
  const line = text.split('\n').find((s) => s.trim().startsWith('#'))
  return (
    line
      ?.replace(/^\s*#+\s*/, '')
      .replace(/^第[一二三四五六七八九十百千0-9]+章\s*/, '')
      .trim() || `第${index}章`
  )
}
export function renderContent(chapters) {
  return `${HEADER}\n\n\n\n---\n\n${chapters.map(({ index, content }) => content.trim().replace(/^#\s*(?:第[一二三四五六七八九十百千0-9]+章\s*)?/, `# 第${index}章 `)).join('\n\n---\n\n')}\n\n${FOOTER}\n`
}
export function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${randomUUID()}.tmp`
  writeFileSync(temporary, text, 'utf8')
  renameSync(temporary, path)
}
export function createStore({ workshop, databasePath, workDir }) {
  const root = join(workshop, 'reference', 'yinghui')
  const database =
    databasePath ||
    process.env.NOVEL_STUDIO_DATABASE ||
    join(root, 'data', 'app.db')
  mkdirSync(dirname(database), { recursive: true })
  const db = new DatabaseSync(database)
  db.exec(
    'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;',
  )
  db.exec(schema)
  db.exec("CREATE TABLE IF NOT EXISTS studio_instance (singleton INTEGER PRIMARY KEY CHECK(singleton=1), instance_id TEXT NOT NULL)")
  db.prepare("INSERT OR IGNORE INTO studio_instance(singleton,instance_id) VALUES(1,?)").run(randomUUID())
  const instanceId = db.prepare("SELECT instance_id FROM studio_instance WHERE singleton=1").get().instance_id
  for (const [table, column, definition] of columns)
    if (
      !db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .some((c) => c.name === column)
    )
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  const one = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const transaction = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      if (result?.then)
        throw new Error('SQLite transaction must be synchronous')
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  const getWorld = (worldId) =>
    one('SELECT * FROM worlds WHERE world_id=? AND is_deleted=0', worldId) ||
    fail(404, '世界不存在')
  const characters = (worldId) =>
    all(
      'SELECT * FROM world_characters WHERE world_id=? ORDER BY sort_order',
      worldId,
    )
  const worldPlanning = (worldId) => {
    const current = json(getWorld(worldId).meta, {})
    const meta = current && typeof current === 'object' && !Array.isArray(current) ? { ...current } : {}
    for (const novel of all('SELECT novel_id,world_snapshot FROM novels WHERE world_id=? AND is_deleted=0 ORDER BY created_at DESC,rowid DESC', worldId)) {
      let snapshot
      try { snapshot = JSON.parse(novel.world_snapshot || '{}') } catch { continue }
      const source = snapshot.meta || snapshot.world?.meta
      if (!source || typeof source !== 'object' || Array.isArray(source)) continue
      const fields = Object.keys(source).filter(key => !Object.hasOwn(meta, key) && !['__proto__', 'constructor', 'prototype'].includes(key))
      for (const key of fields) meta[key] = structuredClone(source[key])
      if (fields.length) return { meta, recovery: { source_novel_id: novel.novel_id, fields } }
    }
    return { meta, recovery: null }
  }
  const worldConfig = (worldId) => {
    const w = getWorld(worldId)
    return {
      world: {
        name: w.name,
        description: w.description,
        world_history: w.world_history,
        rules: json(w.rules, []),
      },
      characters: characters(worldId).map((c) => ({
        ...c,
        attitudes: normalizeAttitudes(c.attitudes),
      })),
      initial_event: json(w.initial_event, {}),
      meta: worldPlanning(worldId).meta,
    }
  }
  const getEvolution = (evolutionId, userId) => {
    const row =
      one(
        'SELECT * FROM world_evolutions WHERE evolution_id=? AND is_deleted=0',
        evolutionId,
      ) || fail(404, '演化不存在')
    if (userId && row.user_id !== userId) fail(403, '无权访问该演化')
    return row
  }
  const getNovel = (novelId) =>
    one('SELECT * FROM novels WHERE novel_id=? AND is_deleted=0', novelId) ||
    fail(404, '小说不存在')
  const latestTask = (novelId) =>
    one(
      'SELECT * FROM novel_tasks WHERE novel_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1',
      novelId,
    )
  const taskDir = (taskId) => {
    if (!/^[a-zA-Z0-9_-]+$/.test(taskId)) fail(400, '非法任务编号')
    return join(
      resolve(
        workDir ||
          process.env.NOVEL_STUDIO_WORK_DIR ||
          join(root, 'data', 'work'),
      ),
      taskId,
    )
  }
  const chapterFiles = (taskId) => {
    const dir = join(taskDir(taskId), 'chapters')
    return !existsSync(dir)
      ? []
      : readdirSync(dir)
          .filter((n) => /^ch_\d+\.md$/.test(n))
          .map((name) => ({
            index: Number(name.match(/\d+/)[0]),
            path: join(dir, name),
          }))
          .sort((a, b) => a.index - b.index)
  }
  const readChapters = (novelId) => {
    const novel = getNovel(novelId),
      task = latestTask(novelId),
      files = task ? chapterFiles(task.task_id) : []
    return files.length
      ? files.map((file) => ({
          ...file,
          content: readFileSync(file.path, 'utf8'),
          updated_at: statSync(file.path).mtimeMs,
        }))
      : splitContent(novel.content).map((content, i) => ({
          index: i + 1,
          content,
        }))
  }
  const detail = (chapter) => ({
    index: chapter.index,
    title: chapterTitle(chapter.content, chapter.index),
    char_count: chineseCount(chapter.content),
    ...(chapter.updated_at
      ? { updated_at: Math.floor(chapter.updated_at) }
      : {}),
    content: chapter.content,
  })
  const listChapters = (novelId) => ({
    chapters: readChapters(novelId).map((ch) => {
      const { content, ...summary } = detail(ch)
      return summary
    }),
  })
  const getChapter = (novelId, index) =>
    detail(
      readChapters(novelId).find((ch) => ch.index === Number(index)) ||
        fail(404, '章节不存在'),
    )
  const saveChapter = (novelId, index, content) => {
    if (!Number.isInteger(Number(index)) || Number(index) < 1)
      fail(422, '章节编号必须是正整数')
    const text = String(content ?? '').trim()
    if (!text) fail(422, '章节正文不能为空')
    if (text.length > 120000) fail(422, '章节正文过长')
    const chapters = readChapters(novelId),
      chapter = chapters.find((ch) => ch.index === Number(index))
    if (!chapter) fail(404, '章节不存在')
    if (chapter.path) {
      writeAtomic(chapter.path, text)
      const task = latestTask(novelId)
      const manifestPath = join(
        taskDir(task.task_id),
        'chapters',
        '.scene-sync.json',
      )
      let manifest = { version: 1, chapters: {} }
      if (existsSync(manifestPath))
        manifest = json(readFileSync(manifestPath, 'utf8'))
      manifest.chapters ||= {}
      delete manifest.chapters[String(index)]
      writeAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
    }
    chapter.content = text
    db.prepare('UPDATE novels SET content=? WHERE novel_id=?').run(
      renderContent(chapters),
      novelId,
    )
    return getChapter(novelId, index)
  }
  const indexMemory = (memoryId, content) => {
    db.prepare('DELETE FROM story_memory_bm25 WHERE memory_id=?').run(memoryId)
    const counts = new Map()
    const chars = Array.from(String(content).toLowerCase())
    for (let i = 0; i < chars.length; i++) {
      if (!/[\p{L}\p{N}]/u.test(chars[i])) continue
      for (const token of [chars[i], chars.slice(i, i + 2).join('')])
        counts.set(token, (counts.get(token) || 0) + 1)
    }
    const put = db.prepare(
      'INSERT INTO story_memory_bm25(memory_id,token,term_frequency) VALUES (?,?,?)',
    )
    for (const [token, count] of counts) put.run(memoryId, token, count)
  }
  return {
    db,
    databasePath: database,
    dataDir: resolve(dirname(database)),
    instanceId,
    close: () => db.close(),
    one,
    all,
    transaction,
    getWorld,
    worldPlanning,
    characters,
    worldConfig,
    getEvolution,
    getNovel,
    latestTask,
    taskDir,
    chapterFiles,
    readChapters,
    listChapters,
    getChapter,
    saveChapter,
    indexMemory,
    json,
    id,
  }
}
