import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-studio-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
const { db, schema } = await import('../src/db/index.ts')
const studio = await import('../src/services/novel-studio.ts')
after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})
async function apply(input: unknown) {
  const hash = studio.previewStudioImport(input).source_hash
  return studio.applyStudioImport({ ...(input as object), source_hash: hash })
}
function sync(input: unknown) {
  const hash = studio.previewStudioImport(input).source_hash
  return studio.applyStudioSync({ ...(input as object), source_hash: hash })
}
const source = (id: string, content = '雨夜追查。') => ({
  id,
  title: '雨夜行',
  chapters: [{ index: 1, title: '雨夜', content }],
  story_bible: { coreSeed: '追查失踪案', worldBuilding: '民国雨夜' },
})
test('preview stages source temporarily and apply reuses persistent source/import mappings', async () => {
  const before = db.select().from(schema.novels).all().length
  const preview = studio.previewStudioImport({
    source: source('book-a'),
    options: { split_mode: 'chapter' },
  })
  assert.equal(preview.novel_id, null)
  assert.equal(preview.preview.episode_count, 1)
  assert.equal(db.select().from(schema.novels).all().length, before)
  const created = await apply({
    source: source('book-a'),
    options: { split_mode: 'chapter' },
  })
  const again = await apply({
    source: source('book-a'),
    options: { split_mode: 'chapter' },
  })
  assert.equal(again.novel_id, created.novel_id)
  assert.equal(again.import_id, created.import_id)
  assert.equal(again.existing, true)
  assert.equal(db.select().from(schema.novels).all().length, before + 1)
  const drama = db
    .select()
    .from(schema.dramas)
    .where(eq(schema.dramas.id, created.drama_id))
    .get()!
  assert.equal(JSON.parse(drama.storyBible!).coreSeed, '追查失踪案')
})
test('sync preview has no cache writes and sync protects manually edited drama episodes', async () => {
  const created = await apply({
    source: source('book-b'),
    options: { split_mode: 'chapter' },
  })
  const episode = db
    .select()
    .from(schema.episodes)
    .where(eq(schema.episodes.dramaId, created.drama_id))
    .get()!
  db.update(schema.episodes)
    .set({ content: '人工短剧稿。' })
    .where(eq(schema.episodes.id, episode.id))
    .run()
  const changed = {
    source: source('book-b', '新版小说原稿。'),
    import_id: created.import_id,
  }
  const preview = studio.previewStudioSync(changed)
  assert.equal(preview.preview.counts.conflict, 1)
  const cached = db
    .select()
    .from(schema.novelChapters)
    .where(eq(schema.novelChapters.novelId, created.novel_id))
    .get()!
  assert.equal(cached.content, '雨夜追查。')
  const result = sync(changed)
  assert.equal(result.skipped, 1)
  assert.equal(
    db
      .select()
      .from(schema.episodes)
      .where(eq(schema.episodes.id, episode.id))
      .get()!.content,
    '人工短剧稿。',
  )
  assert.throws(
    () => sync({ ...changed, sync: { overwrite_conflicts: true } }),
    /人工|覆盖/,
  )
})
test('sync updates clean episodes and rejects other-source import IDs atomically', async () => {
  const first = await apply({
    source: source('book-c'),
    options: { split_mode: 'chapter' },
  })
  const second = await apply({
    source: source('book-d'),
    options: { split_mode: 'chapter' },
  })
  assert.throws(
    () =>
      sync({
        source: source('book-c', '不应保存'),
        import_id: second.import_id,
      }),
    /映射|属于/,
  )
  assert.equal(
    db
      .select()
      .from(schema.novelChapters)
      .where(eq(schema.novelChapters.novelId, first.novel_id))
      .get()!.content,
    '雨夜追查。',
  )
  const synced = sync({
    source: source('book-c', '正式新版。'),
    import_id: first.import_id,
  })
  assert.equal(synced.updated, 1)
  assert.equal(
    db
      .select()
      .from(schema.episodes)
      .where(eq(schema.episodes.dramaId, first.drama_id))
      .get()!.content,
    '正式新版。',
  )
})
test('validation rejects duplicate chapter numbers and AI background work before writes', async () => {
  assert.throws(
    () =>
      studio.previewStudioImport({
        source: {
          ...source('invalid'),
          chapters: [
            { index: 1, content: '甲' },
            { index: 1, content: '乙' },
          ],
        },
      }),
    /重复/,
  )
  await assert.rejects(
    studio.applyStudioImport({
      source: source('no-model'),
      options: { background_mode: 'ai' },
    }),
    /AI|模型/,
  )
  assert.equal(studio.getStudioSource('no-model'), null)
})

test('source_hash rejects source changes since preview without persisting source or short-drama changes', async () => {
  const input = { source: source('book-lock') }
  const hash = studio.previewStudioImport(input).source_hash
  await assert.rejects(
    studio.applyStudioImport({
      source: source('book-lock', '预览后的新稿'),
      source_hash: hash,
    }),
    /预览|变化/,
  )
  assert.equal(studio.getStudioSource('book-lock'), null)
  const result = await studio.applyStudioImport({
    ...input,
    source_hash: hash,
  })
  const original = studio.previewStudioSync({
    ...input,
    import_id: result.import_id,
  }).source_hash
  assert.throws(
    () =>
      studio.applyStudioSync({
        source: source('book-lock', '再次新稿'),
        import_id: result.import_id,
        source_hash: original,
      }),
    /预览|变化/,
  )
  assert.equal(
    db
      .select()
      .from(schema.novelChapters)
      .where(eq(schema.novelChapters.novelId, result.novel_id))
      .get()!.content,
    '雨夜追查。',
  )
})
test('bridge accepts explicit false automatic flags for all actions and rejects enabled flags', async () => {
  const input = {
    source: source('book-flags'),
    options: { auto_extract: false, auto_pipeline: false },
  }
  const preview = studio.previewStudioImport(input)
  const created = await studio.applyStudioImport({
    ...input,
    source_hash: preview.source_hash,
  })
  const syncInput = { ...input, import_id: created.import_id }
  studio.previewStudioSync(syncInput)
  studio.applyStudioSync({ ...syncInput, source_hash: preview.source_hash })
  for (const action of [
    studio.previewStudioImport,
    studio.previewStudioSync,
    studio.applyStudioSync,
  ])
    for (const flag of [true, 'false', 1])
      assert.throws(() =>
        action({ ...syncInput, options: { auto_extract: flag } }),
      )
  await assert.rejects(
    studio.applyStudioImport({ ...input, options: { auto_pipeline: true } }),
  )
})
