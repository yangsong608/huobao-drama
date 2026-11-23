/** Single-source adapter: Studio owns manuscripts; these rows are import caches only. */
import { and, eq, notInArray, sql } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { contentHash, countWords } from '../utils/text-hash.js'
import { buildStoryBible, type StoryBible } from './drama-story-bible.js'
import {
  NovelImportError,
  commitNovelImport,
  listNovelImports,
  previewNovelImport,
  previewNovelImportSync,
  syncNovelImport,
  type NovelImportInput,
  type NovelSyncApplyInput,
} from './novel-import.js'

export interface StudioSource {
  id: string
  title: string
  chapters: {
    index: number
    title?: string
    content: string
    status?: 'draft' | 'final'
  }[]
  story_bible?: StoryBible
  version?: string
}
export interface StudioImportInput {
  source: StudioSource
  options?: NovelImportInput
  import_id?: number
  source_hash?: string
  sync?: NovelSyncApplyInput
}
interface Mapping {
  source_id: string
  novel_id: number
  source_hash: string
  source_version: string | null
}
const busy = new Set<string>()
function ensureMappingTable() {
  db.run(sql`CREATE TABLE IF NOT EXISTS novel_studio_sources (
    source_id TEXT PRIMARY KEY,
    novel_id INTEGER NOT NULL UNIQUE REFERENCES novels(id),
    source_hash TEXT NOT NULL,
    source_version TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`)
}
function mapping(sourceId: string): Mapping | null {
  return (
    db.get<Mapping>(
      sql`SELECT source_id,novel_id,source_hash,source_version FROM novel_studio_sources WHERE source_id=${sourceId}`,
    ) || null
  )
}
export function getStudioSource(sourceId: string): Mapping | null {
  ensureMappingTable()
  return mapping(sourceId)
}
export function getStudioSourceByNovel(novelId: number): Mapping | null {
  ensureMappingTable()
  return (
    db.get<Mapping>(
      sql`SELECT source_id,novel_id,source_hash,source_version FROM novel_studio_sources WHERE novel_id=${novelId}`,
    ) || null
  )
}
function text(
  value: unknown,
  label: string,
  max: number,
  optional = false,
): string {
  if (value === undefined && optional) return ''
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new NovelImportError(`${label} 必须为非空文本，且不超过 ${max} 字符`)
  return value.trim()
}
export function normalizeStudioInput(raw: unknown): StudioImportInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new NovelImportError('请求体必须是对象')
  const input = raw as Record<string, unknown>,
    value = input.source as Partial<StudioSource>
  if (!value || typeof value !== 'object')
    throw new NovelImportError('缺少小说工坊 source')
  if (
    !Array.isArray(value.chapters) ||
    !value.chapters.length ||
    value.chapters.length > 2000
  )
    throw new NovelImportError('source.chapters 必须包含 1-2000 章')
  const seen = new Set<number>()
  const chapters = value.chapters
    .map((chapter) => {
      if (
        !chapter ||
        !Number.isSafeInteger(chapter.index) ||
        chapter.index <= 0
      )
        throw new NovelImportError('章节 index 必须是正整数')
      if (seen.has(chapter.index)) throw new NovelImportError('章节编号重复')
      seen.add(chapter.index)
      if (
        chapter.status !== undefined &&
        !['draft', 'final'].includes(chapter.status)
      )
        throw new NovelImportError('章节 status 无效')
      return {
        index: chapter.index,
        title:
          chapter.title === undefined
            ? `第${chapter.index}章`
            : text(chapter.title, '章节标题', 200),
        content: text(chapter.content, '章节正文', 1_000_000),
        status: chapter.status || ('final' as 'draft' | 'final'),
      }
    })
    .sort((a, b) => a.index - b.index)
  const source: StudioSource = {
    id: text(value.id, 'source.id', 256),
    title: text(value.title, 'source.title', 120),
    chapters,
    story_bible: buildStoryBible(value.story_bible || {}),
  }
  if (value.version !== undefined)
    source.version = text(value.version, 'source.version', 256)
  const options =
    input.options === undefined ? {} : (input.options as NovelImportInput)
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new NovelImportError('options 必须是对象')
  if (options.background_mode === 'ai')
    throw new NovelImportError(
      '该导入桥不运行 AI 背景生成，请使用 rule 或 none',
    )
  if (
    options.background_mode !== undefined &&
    !['rule', 'none'].includes(options.background_mode)
  )
    throw new NovelImportError('background_mode 只能为 rule 或 none')
  if (
    ['auto_extract', 'auto_pipeline'].some(
      (key) =>
        key in options && (options as Record<string, unknown>)[key] !== false,
    )
  )
    throw new NovelImportError('导入不会自动启动模型提取或制作流水线')
  if (options.request_id !== undefined)
    text(options.request_id, 'request_id', 128)
  if (
    options.chapter_nos !== undefined &&
    (!Array.isArray(options.chapter_nos) ||
      options.chapter_nos.some((n) => !Number.isSafeInteger(n) || n <= 0))
  )
    throw new NovelImportError('chapter_nos 必须是正整数数组')
  if (
    options.target_words !== undefined &&
    !Number.isFinite(options.target_words)
  )
    throw new NovelImportError('target_words 必须为有限数字')
  for (const key of ['title', 'style', 'aspect_ratio', 'split_mode'] as const)
    if (options[key] !== undefined)
      text(options[key], key, key === 'title' ? 120 : 80)
  if (
    options.split_mode !== undefined &&
    !['words', 'chapter'].includes(options.split_mode)
  )
    throw new NovelImportError('split_mode 只能为 words 或 chapter')
  if (
    options.include_draft !== undefined &&
    typeof options.include_draft !== 'boolean'
  )
    throw new NovelImportError('include_draft 必须是布尔值')
  let importId: number | undefined
  if (input.import_id !== undefined) {
    importId = Number(input.import_id)
    if (!Number.isSafeInteger(importId) || importId <= 0)
      throw new NovelImportError('import_id 必须是正整数')
  }
  const sync =
    input.sync === undefined ? {} : (input.sync as NovelSyncApplyInput)
  if (!sync || typeof sync !== 'object' || Array.isArray(sync))
    throw new NovelImportError('sync 必须是对象')
  if (sync.items !== undefined && !Array.isArray(sync.items))
    throw new NovelImportError('sync.items 必须是数组')
  if (
    sync.overwrite_conflicts === true ||
    sync.items?.some((item) => item?.action === 'overwrite')
  )
    throw new NovelImportError('人工修改的短剧集受保护，不能覆盖冲突')
  return {
    source,
    options: { ...options, background_mode: options.background_mode || 'rule' },
    import_id: importId,
    sync,
    source_hash:
      input.source_hash === undefined
        ? undefined
        : text(input.source_hash, 'source_hash', 128),
  }
}
function assertPreview(input: StudioImportInput) {
  if (
    !input.source_hash ||
    input.source_hash !== contentHash(JSON.stringify(input.source))
  )
    throw new NovelImportError(
      '小说原稿在预览后发生变化或缺少 source_hash，请重新预览后应用',
      409,
    )
}
function stageSource(source: StudioSource) {
  const current = mapping(source.id),
    hash = contentHash(JSON.stringify(source)),
    ts = now()
  if (current) {
    const novel = db
      .select()
      .from(schema.novels)
      .where(eq(schema.novels.id, current.novel_id))
      .get()
    if (!novel || novel.deletedAt)
      throw new NovelImportError('原稿缓存已删除，不能自动恢复映射', 409)
    if (current.source_hash === hash) return current
  }
  const fields = {
    coreSeed: '',
    characterDynamics: '',
    worldBuilding: '',
    plotArchitecture: '',
    characterState: '',
    title: source.title,
    numberOfChapters: source.chapters.length,
    ...buildStoryBible(source.story_bible || {}),
    status: 'completed',
    contentUpdatedAt: ts,
    updatedAt: ts,
  }
  const novelId =
    current?.novel_id ||
    getInsertId(
      db
        .insert(schema.novels)
        .values({ ...fields, createdAt: ts })
        .run(),
    )
  if (current)
    db.update(schema.novels)
      .set(fields)
      .where(eq(schema.novels.id, novelId))
      .run()
  for (const chapter of source.chapters) {
    const old = db
      .select()
      .from(schema.novelChapters)
      .where(
        and(
          eq(schema.novelChapters.novelId, novelId),
          eq(schema.novelChapters.chapterNo, chapter.index),
        ),
      )
      .get()
    const values = {
      title: chapter.title,
      content: chapter.content,
      wordCount: countWords(chapter.content),
      contentHash: contentHash(chapter.content),
      status: chapter.status,
      updatedAt: ts,
    }
    if (old)
      db.update(schema.novelChapters)
        .set(values)
        .where(eq(schema.novelChapters.id, old.id))
        .run()
    else
      db.insert(schema.novelChapters)
        .values({ ...values, novelId, chapterNo: chapter.index, createdAt: ts })
        .run()
  }
  db.delete(schema.novelChapters)
    .where(
      and(
        eq(schema.novelChapters.novelId, novelId),
        notInArray(
          schema.novelChapters.chapterNo,
          source.chapters.map((c) => c.index),
        ),
      ),
    )
    .run()
  db.run(
    sql`INSERT INTO novel_studio_sources(source_id,novel_id,source_hash,source_version,created_at,updated_at) VALUES (${source.id},${novelId},${hash},${source.version || null},${ts},${ts}) ON CONFLICT(source_id) DO UPDATE SET source_hash=excluded.source_hash,source_version=excluded.source_version,updated_at=excluded.updated_at`,
  )
  return {
    source_id: source.id,
    novel_id: novelId,
    source_hash: hash,
    source_version: source.version || null,
  }
}
class PreviewRollback<T> {
  constructor(readonly value: T) {}
}
function previewStage<T>(source: StudioSource, run: (row: Mapping) => T): T {
  ensureMappingTable()
  try {
    db.transaction(() => {
      throw new PreviewRollback(run(stageSource(source)))
    })
  } catch (error) {
    if (error instanceof PreviewRollback) return error.value as T
    throw error
  }
  throw new Error('预览事务未回滚')
}
function requireImport(row: Mapping, importId?: number): number {
  if (!importId) throw new NovelImportError('同步必须指定 import_id')
  const record = db
    .select()
    .from(schema.novelImports)
    .where(eq(schema.novelImports.id, importId))
    .get()
  if (!record || record.novelId !== row.novel_id || record.status !== 'active')
    throw new NovelImportError('导入映射不属于这部小说或已移除', 404)
  return importId
}
export function previewStudioImport(raw: unknown) {
  const input = normalizeStudioInput(raw)
  ensureMappingTable()
  const current = mapping(input.source.id)
  return previewStage(input.source, (row) => ({
    source_id: row.source_id,
    source_hash: row.source_hash,
    novel_id: current?.novel_id || null,
    preview: {
      ...previewNovelImport(row.novel_id, input.options),
      novel_id: current?.novel_id || null,
    },
    imports: current ? listNovelImports(current.novel_id) : [],
  }))
}
export async function applyStudioImport(raw: unknown) {
  const input = normalizeStudioInput(raw)
  assertPreview(input)
  ensureMappingTable()
  if (busy.has(input.source.id))
    throw new NovelImportError('该小说正在导入，请稍后重试', 409)
  busy.add(input.source.id)
  try {
    const row = db.transaction(() => stageSource(input.source))
    const options = {
      ...input.options,
      request_id:
        input.options?.request_id ||
        `novel-studio:${contentHash(input.source.id)}`,
    }
    const result = await commitNovelImport(row.novel_id, options)
    return {
      source_id: row.source_id,
      source_hash: row.source_hash,
      novel_id: row.novel_id,
      ...result,
      imports: listNovelImports(row.novel_id),
    }
  } finally {
    busy.delete(input.source.id)
  }
}
export function previewStudioSync(raw: unknown) {
  const input = normalizeStudioInput(raw)
  ensureMappingTable()
  const current = mapping(input.source.id)
  if (!current) throw new NovelImportError('该小说还没有导入短剧', 404)
  const importId = requireImport(current, input.import_id)
  return previewStage(input.source, (row) => ({
    source_id: row.source_id,
    source_hash: row.source_hash,
    novel_id: row.novel_id,
    preview: previewNovelImportSync(row.novel_id, importId),
    imports: listNovelImports(row.novel_id),
  }))
}
export function applyStudioSync(raw: unknown) {
  const input = normalizeStudioInput(raw)
  assertPreview(input)
  ensureMappingTable()
  if (busy.has(input.source.id))
    throw new NovelImportError('该小说正在导入，请稍后重试', 409)
  const current = mapping(input.source.id)
  if (!current) throw new NovelImportError('该小说还没有导入短剧', 404)
  const importId = requireImport(current, input.import_id)
  return db.transaction(() => {
    const row = stageSource(input.source)
    const result = syncNovelImport(row.novel_id, importId, input.sync)
    return {
      source_id: row.source_id,
      source_hash: row.source_hash,
      novel_id: row.novel_id,
      ...result,
      imports: listNovelImports(row.novel_id),
    }
  })
}
