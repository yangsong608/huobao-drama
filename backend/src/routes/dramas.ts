import { Hono } from 'hono'
import { and, eq, isNull, like, desc, inArray } from 'drizzle-orm'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { db, getInsertId, schema } from '../db/index.js'
import { success, badRequest, notFound, created, now } from '../utils/response.js'
import { toSnakeCase, toSnakeCaseArray } from '../utils/transform.js'
import {
  PROJECT_SUBDIRS,
  defaultProjectStorageRoot,
  ensureStorageLayoutAt,
  getProjectStorageRoot,
  invalidateProjectStorage,
  isPathInside,
  moveProjectStorageContents,
  normCase,
  projectStorageUsage,
} from '../services/project-storage.js'
import {
  SCRIPT_MAIN_STYLES, SCRIPT_SUB_STYLES, MAX_SUB_STYLES,
  getScriptMainStyle, getScriptSubStyle, readScriptStyleSelection, resolveScriptStyle,
} from '../services/script-style-presets.js'

const app = new Hono()


// GET /dramas - List dramas
app.get('/', async (c) => {
  const page = Number(c.req.query('page') || 1)
  const pageSize = Number(c.req.query('page_size') || 20)
  const status = c.req.query('status')
  const keyword = c.req.query('keyword')

  const allRows = await db.select().from(schema.dramas)
    .where(isNull(schema.dramas.deletedAt))
    .orderBy(desc(schema.dramas.updatedAt))
  let filtered = allRows

  if (status) filtered = filtered.filter(d => d.status === status)
  if (keyword) filtered = filtered.filter(d => d.title.includes(keyword))

  const total = filtered.length
  const items = filtered.slice((page - 1) * pageSize, page * pageSize)

  // Attach episode/character/scene counts
  const enriched = await Promise.all(items.map(async (drama) => {
    const eps = await db.select().from(schema.episodes)
      .where(and(eq(schema.episodes.dramaId, drama.id), isNull(schema.episodes.deletedAt)))
    const chars = await db.select().from(schema.characters)
      .where(eq(schema.characters.dramaId, drama.id))
    const scns = await db.select().from(schema.scenes)
      .where(eq(schema.scenes.dramaId, drama.id))
    return {
      ...toSnakeCase(drama),
      tags: drama.tags ? JSON.parse(drama.tags) : [],
      total_episodes: eps.length,
      episodes: toSnakeCaseArray(eps),
      characters: toSnakeCaseArray(chars),
      scenes: toSnakeCaseArray(scns),
    }
  }))

  return success(c, {
    items: enriched,
    pagination: { page, page_size: pageSize, total, total_pages: Math.ceil(total / pageSize) },
  })
})

// POST /dramas - Create drama
app.post('/', async (c) => {
  const body = await c.req.json()
  const ts = now()
  const res = await db.insert(schema.dramas).values({
    title: body.title,
    description: body.description,
    genre: body.genre,
    style: body.style,
    background: String(body.background ?? '').trim() || null,
    visualBackground: String(body.visual_background ?? '').trim() || null,
    aspectRatio: body.aspect_ratio || '16:9',
    tags: body.tags ? JSON.stringify(body.tags) : null,
    metadata: body.metadata,
    status: 'draft',
    createdAt: ts,
    updatedAt: ts,
  })

  const [result] = await db.select().from(schema.dramas)
    .where(eq(schema.dramas.id, getInsertId(res)))

  // 不再预建集 — 用户通过「添加集」流程创建（该流程会锁定图片/视频生成配置）
  return created(c, toSnakeCase(result))
})


// GET /dramas/stats — must be before /:id
app.get('/stats', async (c) => {
  const all = await db.select().from(schema.dramas).where(isNull(schema.dramas.deletedAt))
  const byStatus = Object.entries(
    all.reduce((acc, d) => {
      acc[d.status || 'draft'] = (acc[d.status || 'draft'] || 0) + 1
      return acc
    }, {} as Record<string, number>)
  ).map(([status, count]) => ({ status, count }))
  return success(c, { total: all.length, by_status: byStatus })
})

// GET /dramas/script-style-presets - 主风格（单选）+ 小风格（可叠加），必须在 /:id 之前注册
app.get('/script-style-presets', async (c) => {
  return success(c, {
    max_subs: MAX_SUB_STYLES,
    main_styles: SCRIPT_MAIN_STYLES.map(item => ({
      id: item.id,
      label: item.label,
      emotion: item.emotionLabel,
      tone: item.tone,
      register: item.register,
      density: item.densityLabel,
      conflict_shape: item.conflictShape,
      pacing: item.pacing,
      ending_style: item.endingStyle,
      hook_beats: item.hookBeats,
      max_chars_per_line: item.maxCharsPerLine,
      chars_per_second: item.charsPerSecond,
      unit_seconds: item.unitSeconds,
      fallback: item.fallback,
      genre_keywords: item.genreKeywords,
    })),
    sub_styles: SCRIPT_SUB_STYLES.map(item => ({
      id: item.id,
      label: item.label,
      flavor: item.flavor,
      constraints: item.constraints,
      genre_keywords: item.genreKeywords,
    })),
  })
})

// PUT /dramas/:id/script-style - 设置项目剧本风格档位
// main: 主风格 id = 启用；'none' = 显式关闭；null = 清除显式选择，回到按题材推断
// subs: 小风格 id 数组，最多 MAX_SUB_STYLES 个；main 为 none/null 时忽略
app.put('/:id/script-style', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  // 兼容旧字段 preset
  const rawMain = body.main !== undefined ? body.main : body.preset
  const mainId = rawMain === null ? null : (String(rawMain ?? '').trim() || 'none')
  if (mainId !== null && mainId !== 'none' && !getScriptMainStyle(mainId)) {
    return badRequest(c, `未知主风格：${mainId}；可选 ${SCRIPT_MAIN_STYLES.map(item => item.id).join('、')}、none 或 null`)
  }
  const rawSubs = Array.isArray(body.subs) ? body.subs : []
  const subIds: string[] = []
  for (const raw of rawSubs) {
    const subId = String(raw ?? '').trim()
    if (!subId) continue
    if (!getScriptSubStyle(subId)) {
      return badRequest(c, `未知小风格：${subId}；可选 ${SCRIPT_SUB_STYLES.map(item => item.id).join('、')}`)
    }
    if (subIds.includes(subId)) continue
    subIds.push(subId)
  }
  if (subIds.length > MAX_SUB_STYLES) {
    return badRequest(c, `小风格最多叠加 ${MAX_SUB_STYLES} 种，当前 ${subIds.length} 种`)
  }
  const row = db.select({ genre: schema.dramas.genre, style: schema.dramas.style, metadata: schema.dramas.metadata })
    .from(schema.dramas).where(eq(schema.dramas.id, id)).get()
  if (!row) return notFound(c, '项目不存在')
  let metadata: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(String(row.metadata || '{}'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) metadata = parsed as Record<string, unknown>
  } catch {
    metadata = {}
  }
  // 旧字段一律清掉，避免两套口径并存
  delete metadata.scriptStylePreset
  if (mainId === null) {
    delete metadata.scriptStyleMain
    delete metadata.scriptStyleSubs
  } else {
    metadata.scriptStyleMain = mainId
    if (subIds.length) metadata.scriptStyleSubs = subIds
    else delete metadata.scriptStyleSubs
  }
  const nextMetadata = JSON.stringify(metadata)
  await db.update(schema.dramas).set({ metadata: nextMetadata, updatedAt: now() }).where(eq(schema.dramas.id, id))
  const resolved = resolveScriptStyle({ genre: row.genre, style: row.style, metadata: nextMetadata })
  return success(c, {
    main: mainId,
    subs: subIds,
    resolved_main: resolved.main?.id || null,
    resolved_subs: resolved.subs.map(item => item.id),
    inferred: resolved.inferred,
  })
})

// GET /dramas/:id - Get drama detail
app.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, id))
  if (!drama) return notFound(c, '剧本不存在')

  const eps = await db.select().from(schema.episodes)
    .where(and(eq(schema.episodes.dramaId, id), isNull(schema.episodes.deletedAt)))
  const chars = await db.select().from(schema.characters)
    .where(and(eq(schema.characters.dramaId, id), isNull(schema.characters.deletedAt)))
  const scns = await db.select().from(schema.scenes)
    .where(and(eq(schema.scenes.dramaId, id), isNull(schema.scenes.deletedAt)))
  const prps = await db.select().from(schema.props)
    .where(and(eq(schema.props.dramaId, id), isNull(schema.props.deletedAt)))
  const sourceNovel = drama.sourceNovelId
    ? db.select({ id: schema.novels.id, title: schema.novels.title })
        .from(schema.novels)
        .where(eq(schema.novels.id, drama.sourceNovelId))
        .get() ?? null
    : null

  const styleSelection = readScriptStyleSelection(drama.metadata)
  const styleResolved = resolveScriptStyle({ genre: drama.genre, style: drama.style, metadata: drama.metadata })
  return success(c, {
    ...toSnakeCase(drama),
    source_novel: sourceNovel,
    tags: drama.tags ? JSON.parse(drama.tags) : [],
    // 剧本风格档位：selection = 显式选择（main 为 null 未选 / 'none' 关闭）；resolved = 实际生效（含题材推断）
    script_style_selection: styleSelection.main,
    script_style_subs: styleSelection.subs,
    script_style_resolved: styleResolved.main?.id || null,
    script_style_resolved_subs: styleResolved.subs.map(item => item.id),
    script_style_inferred: styleResolved.inferred,
    episodes: toSnakeCaseArray(eps),
    characters: toSnakeCaseArray(chars),
    scenes: toSnakeCaseArray(scns),
    props: toSnakeCaseArray(prps),
  })
})

// GET /dramas/:id/storage — 项目媒体存储目录与占用
app.get('/:id/storage', async (c) => {
  const id = Number(c.req.param('id'))
  const info = await storageInfoFor(id)
  if (!info) return notFound(c, '剧本不存在')
  return success(c, info)
})

// PUT /dramas/:id/storage — 设置项目媒体存储目录（null / 空串 = 恢复默认）
app.put('/:id/storage', async (c) => {
  const id = Number(c.req.param('id'))
  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, id))
  if (!drama || drama.deletedAt) return notFound(c, '剧本不存在')

  const body = await c.req.json().catch(() => ({}))
  const raw = body.storage_dir ?? body.storageDir
  const target = raw === null || raw === undefined || String(raw).trim() === '' ? null : String(raw).trim()
  if (target && !path.isAbsolute(target)) return badRequest(c, '存储目录必须是绝对路径')
  const resolved = target ? path.resolve(target) : null
  if (resolved && resolved === path.parse(resolved).root) return badRequest(c, '不能选择磁盘根目录')

  const oldRoot = getProjectStorageRoot(id)
  const newRoot = resolved ?? defaultProjectStorageRoot(id)
  const sameRoot = normCase(oldRoot) === normCase(newRoot)

  // 与其他项目目录互相包含会造成文件归属混乱，直接拒绝
  const others = await db.select({ id: schema.dramas.id, storageDir: schema.dramas.storageDir })
    .from(schema.dramas).where(isNull(schema.dramas.deletedAt))
  for (const other of others) {
    if (other.id === id) continue
    const otherRoot = other.storageDir && path.isAbsolute(other.storageDir)
      ? path.resolve(other.storageDir)
      : defaultProjectStorageRoot(other.id)
    if (isPathInside(otherRoot, newRoot) || isPathInside(newRoot, otherRoot)) {
      return badRequest(c, '该目录与其他项目的存储目录重叠，请换一个独立目录')
    }
  }
  if (!sameRoot && (isPathInside(oldRoot, newRoot) || isPathInside(newRoot, oldRoot))) {
    return badRequest(c, '新旧存储目录不能互相包含')
  }

  const active = await db.select({ id: schema.sysTask.id }).from(schema.sysTask)
    .where(and(eq(schema.sysTask.dramaId, id), inArray(schema.sysTask.status, ['pending', 'processing'])))
  if (active.length) return badRequest(c, '该项目还有进行中的生成任务，请等待完成后再切换存储目录')
  const merging = await db.select({ id: schema.videoMerges.id }).from(schema.videoMerges)
    .where(and(eq(schema.videoMerges.dramaId, id), eq(schema.videoMerges.status, 'processing')))
  if (merging.length) return badRequest(c, '该项目正在拼接成片，请等待完成后再切换存储目录')

  try {
    await ensureStorageLayoutAt(newRoot)
    await assertDirectoryWritable(newRoot)
  } catch (error: any) {
    return badRequest(c, `目标目录不可用：${error?.message || error}`)
  }

  let moved = false
  try {
    if (!sameRoot) {
      await moveProjectStorageContents(oldRoot, newRoot)
      moved = true
    }
    await db.update(schema.dramas).set({ storageDir: resolved, updatedAt: now() })
      .where(eq(schema.dramas.id, id))
  } catch (error: any) {
    // 搬移成功但写库失败：把文件搬回去，避免「文件在新目录、数据库还指向旧目录」
    if (moved) await moveProjectStorageContents(newRoot, oldRoot).catch(() => {})
    return badRequest(c, `切换存储目录失败：${error?.message || error}`)
  }

  invalidateProjectStorage(id)
  await ensureStorageLayoutAt(newRoot)
  const info = await storageInfoFor(id)
  return success(c, info)
})

async function assertDirectoryWritable(dir: string): Promise<void> {
  const probe = path.join(dir, `.huobao-probe-${Date.now()}`)
  await fsp.writeFile(probe, 'ok')
  await fsp.rm(probe, { force: true })
}

async function storageInfoFor(dramaId: number) {
  if (!Number.isSafeInteger(dramaId) || dramaId <= 0) return null
  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId))
  if (!drama) return null
  const raw = String(drama.storageDir || '').trim()
  const setting = raw && path.isAbsolute(raw) ? path.resolve(raw) : null
  const effective = setting ?? defaultProjectStorageRoot(dramaId)
  const usage = await projectStorageUsage(dramaId)
  const active = await db.select({ id: schema.sysTask.id }).from(schema.sysTask)
    .where(and(eq(schema.sysTask.dramaId, dramaId), inArray(schema.sysTask.status, ['pending', 'processing'])))
  return {
    storage_dir: setting,
    default_dir: defaultProjectStorageRoot(dramaId),
    effective_dir: effective,
    is_custom: !!setting,
    subdirs: PROJECT_SUBDIRS.map(name => ({
      name,
      bytes: usage.subdirs.find(item => item.name === name)?.bytes || 0,
    })),
    total_bytes: usage.total,
    active_tasks: active.length,
  }
}

// PUT /dramas/:id - Update drama
app.put('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const updates: Record<string, any> = { updatedAt: now() }
  if (body.title !== undefined) updates.title = body.title
  if (body.description !== undefined) updates.description = body.description
  if (body.genre !== undefined) updates.genre = body.genre
  if (body.style !== undefined) updates.style = body.style
  // 背景为空串 = 清空；保留原始换行，注入提示词时才做归一化
  if (body.background !== undefined) {
    const raw = String(body.background ?? '').trim()
    updates.background = raw ? raw : null
  }
  if (body.visual_background !== undefined) {
    const raw = String(body.visual_background ?? '').trim()
    updates.visualBackground = raw ? raw : null
  }
  if (body.aspect_ratio !== undefined) updates.aspectRatio = body.aspect_ratio
  if (body.narration_form !== undefined) {
    const form = String(body.narration_form || '')
    if (form !== 'dialogue' && form !== 'narration') return badRequest(c, '旁白形态只能是 dialogue 或 narration')
    updates.narrationForm = form
  }
  if (body.status !== undefined) updates.status = body.status
  if (body.tags !== undefined) updates.tags = JSON.stringify(body.tags)
  if (body.metadata !== undefined) updates.metadata = body.metadata
  await db.update(schema.dramas).set(updates).where(eq(schema.dramas.id, id))
  return success(c)
})

// DELETE /dramas/:id - Soft delete
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  await db.update(schema.dramas).set({ deletedAt: now() }).where(eq(schema.dramas.id, id))
  return success(c)
})

// PUT /dramas/:id/characters - Save characters
app.put('/:id/characters', async (c) => {
  const dramaId = Number(c.req.param('id'))
  const body = await c.req.json()
  const chars = body.characters || []
  const ts = now()

  for (const char of chars) {
    if (char.id) {
      await db.update(schema.characters).set({ ...char, updatedAt: ts }).where(eq(schema.characters.id, char.id))
    } else {
      await db.insert(schema.characters).values({ ...char, dramaId, createdAt: ts, updatedAt: ts })
    }
  }
  return success(c)
})

// PUT /dramas/:id/episodes - Save episodes
app.put('/:id/episodes', async (c) => {
  const dramaId = Number(c.req.param('id'))
  const body = await c.req.json()
  const episodes = body.episodes || []
  const ts = now()

  for (const ep of episodes) {
    if (ep.id) {
      await db.update(schema.episodes).set({ ...ep, updatedAt: ts }).where(eq(schema.episodes.id, ep.id))
    } else {
      await db.insert(schema.episodes).values({
        ...ep,
        dramaId,
        episodeNumber: ep.episode_number || ep.episodeNumber || 1,
        title: ep.title || '未命名',
        createdAt: ts,
        updatedAt: ts,
      })
    }
  }
  return success(c)
})

export default app
