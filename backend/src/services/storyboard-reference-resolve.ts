/**
 * 分镜参考图的**唯一解析口径**（服务端）。
 *
 * 前端 `getShotReferenceEntries` 与这里必须给出同一份顺序与同一份图：
 * 场景 → 画面内人物 → 道具 → 显式末帧 → 上一镜末帧 → 人工钉图。
 * 任何一侧单独改顺序都会让「@图片N」编号与实际图片错位，模型会认错参考图。
 *
 * 与既有约定的关系：
 * - 画外人物不送参考图（口径同 `filterOffscreenCharacterReferences`）；
 * - `cast_on_screen` 为空时不过滤（旧数据不猜）；
 * - 资产包变体只换「同一主体的哪张图」，不改变任何在场/道具判定；
 * - 变体解析失败一律回退主资产，并在 `fallback_reason` 里说明，供界面提示。
 */
import { and, desc, eq, inArray, isNull, lt } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import {
  type AssetKind,
  type ReferenceOverrides,
  assetKey,
  parseReferenceOverrides,
  resolveAssetImage,
  resolvePinnedReferences,
} from './asset-variants.js'

export interface ResolvedReferenceEntry {
  /** 1 起的位次，对应提示词里的 @图片N */
  index: number
  name: string
  url: string
  /** scene | character | prop | frame | previous_shot | pinned */
  role: string
  asset_kind: AssetKind | null
  asset_id: number | null
  /** 被换成其他素材前的原主体身份；未替换时与 asset_kind/asset_id 相同 */
  original_asset_kind?: AssetKind | null
  original_asset_id?: number | null
  /** 实际采用的变体；null = 主资产 */
  variant_id: number | null
  variant_label: string | null
  /** 请求的变体没生效时的原因 */
  fallback_reason: string | null
}

/** 编号前的条目：位次在全部收集完、截断之后统一分配。 */
type PendingReferenceEntry = Omit<ResolvedReferenceEntry, 'index'>

function text(value: unknown): string {
  return String(value ?? '').trim()
}

function parseCastIds(value: unknown): number[] {
  if (value == null) return []
  if (Array.isArray(value)) return value.map(Number).filter(Number.isFinite)
  try {
    const parsed = JSON.parse(String(value))
    return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : []
  } catch {
    return []
  }
}

/** 校验覆盖内容；返回给用户看的中文问题列表，空数组表示通过。 */
export function validateReferenceOverrides(overrides: ReferenceOverrides): string[] {
  const problems: string[] = []
  for (const [key, variantId] of Object.entries(overrides.variants)) {
    const [kind, rawId] = key.split(':')
    if (kind !== 'character' && kind !== 'scene' && kind !== 'prop') {
      problems.push(`资产类型无效：${key}`)
      continue
    }
    const assetId = Number(rawId)
    if (!Number.isSafeInteger(assetId) || assetId <= 0) {
      problems.push(`资产编号无效：${key}`)
      continue
    }
    if (!Number.isSafeInteger(variantId) || variantId <= 0) {
      problems.push(`变体编号无效：${key} → ${variantId}`)
    }
  }
  for (const [key, replacement] of Object.entries(overrides.replacements || {})) {
    const [kind] = key.split(':')
    if (kind !== 'character' && kind !== 'scene' && kind !== 'prop') {
      problems.push(`替换素材的原引用无效：${key}`)
      continue
    }
    if (!replacement || (replacement.kind !== 'character' && replacement.kind !== 'scene' && replacement.kind !== 'prop')) {
      problems.push(`替换素材类型无效：${key}`)
      continue
    }
    if (!Number.isSafeInteger(replacement.asset_id) || replacement.asset_id <= 0) {
      problems.push(`替换素材编号无效：${key}`)
    }
  }
  const seen = new Set<string>()
  for (const item of overrides.pinned) {
    if (!text(item.url)) problems.push('钉图缺少图片地址')
    if (seen.has(text(item.url))) problems.push(`钉图重复：${text(item.url)}`)
    seen.add(text(item.url))
  }
  return problems
}

/**
 * 解析本镜实际生效的参考图列表。
 *
 * 顺序与前端严格一致；`limit` 用于在超上限时截断（截断发生在最后的人工钉图，
 * 计划引用永远优先，不会因为钉图太多而丢掉人物或场景）。
 */
export async function resolveStoryboardReferenceEntries(
  storyboardId: number,
  options: { limit?: number } = {},
): Promise<ResolvedReferenceEntry[]> {
  const [shot] = await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, storyboardId)).limit(1)
  if (!shot) return []
  // storyboards 没有 dramaId，替换素材的归属校验要从剧集反查。
  const [episode] = await db.select({ dramaId: schema.episodes.dramaId })
    .from(schema.episodes).where(eq(schema.episodes.id, shot.episodeId)).limit(1)
  const dramaId = Number(episode?.dramaId || 0)
  const overrides = parseReferenceOverrides(shot.referenceOverrides)
  const limit = Number.isSafeInteger(options.limit) && Number(options.limit) > 0 ? Number(options.limit) : 0

  const entries: PendingReferenceEntry[] = []
  const seen = new Set<string>()
  const push = (entry: PendingReferenceEntry) => {
    const url = text(entry.url)
    if (!url || seen.has(url)) return
    seen.add(url)
    entries.push({ ...entry, url })
  }

  /**
   * 把某个参考位换成同项目的其他素材。只换图片与主体身份，不改变位次与角色：
   * 这样「@图片N」编号不会错位。跨项目 / 已删除 / 不存在的素材一律保留原图并给原因。
   */
  const resolveReplacement = (kind: AssetKind, originalId: number) => {
    const replacement = (overrides.replacements || {})[assetKey(kind, originalId)]
    if (!replacement) return null
    const invalid = { id: originalId, name: '', url: '', problem: '替换素材不存在、无图片或不属于本项目，已用原素材' }
    if (replacement.kind !== kind) return invalid
    if (kind === 'character') {
      const row = db.select({ id: schema.characters.id, name: schema.characters.name, url: schema.characters.imageUrl })
        .from(schema.characters).where(and(
          eq(schema.characters.id, replacement.asset_id),
          eq(schema.characters.dramaId, dramaId),
          isNull(schema.characters.deletedAt),
        )).get()
      return row && text(row.url) ? { id: row.id, name: text(row.name), url: text(row.url), problem: null } : invalid
    }
    if (kind === 'scene') {
      const row = db.select({ id: schema.scenes.id, name: schema.scenes.location, url: schema.scenes.imageUrl })
        .from(schema.scenes).where(and(
          eq(schema.scenes.id, replacement.asset_id),
          eq(schema.scenes.dramaId, dramaId),
          isNull(schema.scenes.deletedAt),
        )).get()
      return row && text(row.url) ? { id: row.id, name: text(row.name), url: text(row.url), problem: null } : invalid
    }
    const row = db.select({ id: schema.props.id, name: schema.props.name, url: schema.props.imageUrl })
      .from(schema.props).where(and(
        eq(schema.props.id, replacement.asset_id),
        eq(schema.props.dramaId, dramaId),
        isNull(schema.props.deletedAt),
      )).get()
    return row ? { id: row.id, name: text(row.name), url: text(row.url), problem: null } : invalid
  }

  // 1) 场景
  const [scene] = shot.sceneId
    ? await db.select().from(schema.scenes).where(eq(schema.scenes.id, shot.sceneId)).limit(1)
    : []
  if (scene) {
    const replacement = resolveReplacement('scene', scene.id)
    const replaced = Boolean(replacement && !replacement.problem)
    const assetId = replaced ? replacement!.id : scene.id
    const resolved = await resolveAssetImage({
      kind: 'scene',
      assetId,
      assetName: (replaced ? replacement!.name : text(scene.location)) || '场景',
      primaryUrl: replaced ? replacement!.url : text(scene.imageUrl),
      requestedVariantId: overrides.variants[assetKey('scene', assetId)] ?? null,
    })
    push({
      name: resolved.name,
      url: resolved.url,
      role: 'scene',
      asset_kind: 'scene',
      asset_id: assetId,
      original_asset_kind: 'scene',
      original_asset_id: scene.id,
      variant_id: resolved.variantId,
      variant_label: resolved.variantLabel,
      fallback_reason: replacement?.problem || resolved.fallbackReason,
    })
  }

  // 2) 画面内人物（画外不送；cast_on_screen 为空时不过滤）
  const charLinks = await db.select().from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboardId))
  if (charLinks.length) {
    const characters = await db.select().from(schema.characters)
      .where(inArray(schema.characters.id, charLinks.map(link => link.characterId)))
    const onScreenIds = parseCastIds(shot.castOnScreen)
    const castKnown = shot.castOnScreen != null
    const ordered = [...characters].sort((a, b) => a.id - b.id)
    for (const row of ordered) {
      // 画内过滤始终按计划绑定的原主体判定；替换只换这张参考图用谁。
      if (castKnown && !onScreenIds.includes(row.id)) continue
      const replacement = resolveReplacement('character', row.id)
      const replaced = Boolean(replacement && !replacement.problem)
      const assetId = replaced ? replacement!.id : row.id
      const resolved = await resolveAssetImage({
        kind: 'character',
        assetId,
        assetName: (replaced ? replacement!.name : text(row.name)) || '人物',
        primaryUrl: replaced ? replacement!.url : text(row.imageUrl),
        requestedVariantId: overrides.variants[assetKey('character', assetId)] ?? null,
      })
      push({
        name: resolved.name,
        url: resolved.url,
        role: 'character',
        asset_kind: 'character',
        asset_id: assetId,
        original_asset_kind: 'character',
        original_asset_id: row.id,
        variant_id: resolved.variantId,
        variant_label: resolved.variantLabel,
        fallback_reason: replacement?.problem || resolved.fallbackReason,
      })
    }
  }

  // 3) 道具
  const propLinks = await db.select().from(schema.storyboardProps)
    .where(eq(schema.storyboardProps.storyboardId, storyboardId))
  if (propLinks.length) {
    const props = await db.select().from(schema.props)
      .where(inArray(schema.props.id, propLinks.map(link => link.propId)))
    const ordered = [...props].sort((a, b) => a.id - b.id)
    for (const row of ordered) {
      const replacement = resolveReplacement('prop', row.id)
      const replaced = Boolean(replacement && !replacement.problem)
      const assetId = replaced ? replacement!.id : row.id
      const resolved = await resolveAssetImage({
        kind: 'prop',
        assetId,
        assetName: (replaced ? replacement!.name : text(row.name)) || '道具',
        primaryUrl: replaced ? replacement!.url : text(row.imageUrl),
        requestedVariantId: overrides.variants[assetKey('prop', assetId)] ?? null,
      })
      push({
        name: resolved.name,
        url: resolved.url,
        role: 'prop',
        asset_kind: 'prop',
        asset_id: assetId,
        original_asset_kind: 'prop',
        original_asset_id: row.id,
        variant_id: resolved.variantId,
        variant_label: resolved.variantLabel,
        fallback_reason: replacement?.problem || resolved.fallbackReason,
      })
    }
  }

  // 4) 帧资产（显式引用的末帧 / 上一镜末帧）
  try {
    const frameAssets = await db.select().from(schema.assets)
      .where(and(
        eq(schema.assets.category, 'storyboard_frame'),
        eq(schema.assets.storyboardId, storyboardId),
        isNull(schema.assets.deletedAt),
      ))
      .orderBy(desc(schema.assets.id))
    for (const row of frameAssets) {
      push({
        name: text(row.name) || '末帧',
        url: text(row.url),
        role: 'frame',
        asset_kind: null,
        asset_id: null,
        variant_id: null,
        variant_label: null,
        fallback_reason: null,
      })
    }
  } catch { /* 资产表不可用时不影响主流程 */ }

  // 5) 上一镜末帧（同场、有共同画面内人物、上一镜已出片）
  const previousTail = await resolvePreviousTailReference(shot)
  if (previousTail) {
    push({
      name: previousTail.name,
      url: previousTail.url,
      role: 'previous_shot',
      asset_kind: null,
      asset_id: null,
      variant_id: null,
      variant_label: null,
      fallback_reason: null,
    })
  }

  // 6) 人工钉图：排最后，超上限时先被截断
  for (const item of resolvePinnedReferences(overrides)) {
    push({
      name: item.name,
      url: item.url,
      role: 'pinned',
      asset_kind: null,
      asset_id: null,
      variant_id: null,
      variant_label: null,
      fallback_reason: null,
    })
  }

  const limited = limit > 0 ? entries.slice(0, limit) : entries
  return limited.map((entry, index) => ({ ...entry, index: index + 1 }))
}

/**
 * 上一镜末帧是否带入：与前端 `getShotReferenceEntries` 同一口径。
 * 本镜无画面内人物、主体不同、上一镜是 insert、或上一镜未出片时一律不带。
 */
async function resolvePreviousTailReference(shot: typeof schema.storyboards.$inferSelect): Promise<{ name: string; url: string } | null> {
  const onScreenIds = parseCastIds(shot.castOnScreen)
  if (!onScreenIds.length) return null
  if (text(shot.firstFrameImage)) return null
  const [previous] = await db.select().from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.episodeId, shot.episodeId),
      isNull(schema.storyboards.deletedAt),
      lt(schema.storyboards.storyboardNumber, shot.storyboardNumber),
    ))
    .orderBy(desc(schema.storyboards.storyboardNumber))
    .limit(1)
  if (!previous || !text(previous.videoUrl)) return null
  if (String(previous.sceneId ?? '') !== String(shot.sceneId ?? '')) return null
  const previousOnScreen = parseCastIds(previous.castOnScreen)
  const previousUsable = previousOnScreen.length
    ? onScreenIds.some(id => previousOnScreen.includes(id))
    : String(previous.shotType || '').trim().toLowerCase() !== 'insert'
  if (!previousUsable) return null
  const [tail] = await db.select().from(schema.assets)
    .where(and(
      eq(schema.assets.category, 'storyboard_frame'),
      eq(schema.assets.storyboardId, previous.id),
      eq(schema.assets.sourceKind, 'extracted_tail'),
      isNull(schema.assets.deletedAt),
    ))
    .orderBy(desc(schema.assets.id))
    .limit(1)
  if (!tail || !text(tail.url)) return null
  return { name: text(tail.name) || `镜头${previous.storyboardNumber}末帧`, url: text(tail.url) }
}
