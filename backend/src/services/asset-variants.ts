/**
 * 资产包：同一主体的不同年龄 / 穿着 / 状态共用一个资产，各带一张图。
 *
 * 设计约束（与其他模块的约定）：
 * 1. **主资产永远存在**：`characters.image_url` / `scenes.image_url` / `props.image_url`
 *    仍是主资产口径。资产包变体表里 `isPrimary=1` 的那行与它镜像同步，
 *    因此「删掉所有变体」不会让任何镜头丢参考图。
 * 2. **回退是硬规则**：分镜指定 `variantId` 时优先取变体；未指定、变体已软删、
 *    变体图缺失或不属于该主体，一律回退主资产。资产包只能让引用更精确，
 *    绝不能让参考图变空或串到别的资产上。
 * 3. **变体不改判定**：变体只是同一主体的另一张图，不参与人物在场、道具清单、
 *    画外过滤等任何判定——那些仍只看主体绑定关系。
 */
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

export type AssetKind = 'character' | 'scene' | 'prop'

export const ASSET_KINDS: AssetKind[] = ['character', 'scene', 'prop']

export interface AssetVariantRow {
  id: number
  dramaId: number
  assetKind: AssetKind
  assetId: number
  label: string
  attributes: string | null
  imageUrl: string
  localPath: string | null
  isPrimary: boolean
  sortOrder: number
  sourceKind: string | null
  sourceTaskId: number | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface AssetVariantView {
  id: number
  asset_kind: AssetKind
  asset_id: number
  label: string
  attributes: Record<string, string>
  image_url: string
  local_path: string | null
  is_primary: boolean
  sort_order: number
  source_kind: string | null
  created_at: string
  updated_at: string
}

/** 分镜级参考素材覆盖：换变体 + 换成其他主体素材 + 额外钉图。 */
export interface ReferenceOverrides {
  /** `{ "character:12": 34 }` —— 为已绑定主体指定变体 */
  variants: Record<string, number>
  /** 额外钉进本镜的参考图，按数组顺序排在计划引用之后 */
  pinned: PinnedReference[]
  /** `{ "character:12": { kind: "character", asset_id: 15 } }` —— 把某个参考位换成同项目的其他素材 */
  replacements: Record<string, ReferenceReplacement>
}

export interface ReferenceReplacement {
  /** 保留原值到校验层：非法 kind 必须被拒，不能在解析层静默丢弃 */
  kind: AssetKind | string
  asset_id: number
}

export interface PinnedReference {
  kind: AssetKind | 'custom'
  asset_id?: number | null
  variant_id?: number | null
  url: string
  name?: string
}

export interface ResolvedAssetImage {
  url: string
  name: string
  /** 实际采用的变体；null 表示回退主资产 */
  variantId: number | null
  variantLabel: string | null
  /** 请求的变体没生效时的原因，供界面提示 */
  fallbackReason: string | null
}

export function assetKey(kind: AssetKind | string, assetId: number): string {
  return `${kind}:${assetId}`
}

function text(value: unknown): string {
  return String(value ?? '').trim()
}

export function parseAttributes(value: unknown): Record<string, string> {
  if (!value) return {}
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [key, item] of Object.entries(parsed as Record<string, unknown>)) {
      const cleanKey = text(key)
      // 只接受字符串值：数字/布尔会被 String() 悄悄转成 "1"/"true"，
      // 让「年龄: 12」看起来像合法属性，实际是脏数据。
      if (!cleanKey || typeof item !== 'string') continue
      const cleanValue = text(item)
      if (cleanValue) out[cleanKey] = cleanValue
    }
    return out
  } catch {
    return {}
  }
}

export function toVariantView(row: AssetVariantRow): AssetVariantView {
  return {
    id: row.id,
    asset_kind: row.assetKind,
    asset_id: row.assetId,
    label: row.label,
    attributes: parseAttributes(row.attributes),
    image_url: row.imageUrl,
    local_path: row.localPath,
    is_primary: Boolean(row.isPrimary),
    sort_order: row.sortOrder,
    source_kind: row.sourceKind,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

/** 读取分镜覆盖；任何异常都退化成「无覆盖」，绝不阻断出片。 */
export function parseReferenceOverrides(value: unknown): ReferenceOverrides {
  const empty: ReferenceOverrides = { variants: {}, pinned: [], replacements: {} }
  if (!value) return empty
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty
    const raw = parsed as Record<string, unknown>
    const variants: Record<string, number> = {}
    if (raw.variants && typeof raw.variants === 'object' && !Array.isArray(raw.variants)) {
      for (const [key, id] of Object.entries(raw.variants as Record<string, unknown>)) {
        const numeric = Number(id)
        if (text(key) && Number.isSafeInteger(numeric) && numeric > 0) variants[text(key)] = numeric
      }
    }
    const pinned: PinnedReference[] = []
    if (Array.isArray(raw.pinned)) {
      for (const item of raw.pinned) {
        if (!item || typeof item !== 'object') continue
        const entry = item as Record<string, unknown>
        const kind = text(entry.kind)
        // 空 url **保留**到校验层拒绝：解析层提前丢弃会让 PUT 静默接受脏数据，
        // 用户以为钉上了图，实际什么都没发生。
        pinned.push({
          kind: kind === 'character' || kind === 'scene' || kind === 'prop' ? kind : 'custom',
          asset_id: Number.isSafeInteger(Number(entry.asset_id)) ? Number(entry.asset_id) : null,
          variant_id: Number.isSafeInteger(Number(entry.variant_id)) ? Number(entry.variant_id) : null,
          url: text(entry.url),
          name: text(entry.name) || undefined,
        })
      }
    }
    const replacements: Record<string, ReferenceReplacement> = {}
    if (raw.replacements && typeof raw.replacements === 'object' && !Array.isArray(raw.replacements)) {
      for (const [key, item] of Object.entries(raw.replacements as Record<string, unknown>)) {
        if (!text(key) || !item || typeof item !== 'object') continue
        const entry = item as Record<string, unknown>
        // 与钉图空 url 同理：非法项保留到校验层拒绝，不能静默丢弃后让 PUT 假装成功。
        replacements[text(key)] = { kind: text(entry.kind), asset_id: Number(entry.asset_id) }
      }
    }
    return { variants, pinned, replacements }
  } catch {
    return empty
  }
}

export function serializeReferenceOverrides(overrides: ReferenceOverrides): string | null {
  const hasVariants = Object.keys(overrides.variants).length > 0
  const hasPinned = overrides.pinned.length > 0
  // 兼容旧调用方构造的两字段对象：历史数据里没有 replacements。
  const replacements = overrides.replacements || {}
  const hasReplacements = Object.keys(replacements).length > 0
  if (!hasVariants && !hasPinned && !hasReplacements) return null
  return JSON.stringify({
    variants: overrides.variants,
    pinned: overrides.pinned,
    replacements,
  })
}

/** 列出一批主体的全部变体（主资产排第一，其余按 sortOrder）。 */
export async function listAssetVariants(
  kind: AssetKind,
  assetIds: number[],
): Promise<Map<number, AssetVariantView[]>> {
  const result = new Map<number, AssetVariantView[]>()
  const ids = [...new Set(assetIds.filter(id => Number.isSafeInteger(id) && id > 0))]
  if (!ids.length) return result
  const rows = await db.select().from(schema.assetVariants)
    .where(and(
      eq(schema.assetVariants.assetKind, kind),
      inArray(schema.assetVariants.assetId, ids),
      isNull(schema.assetVariants.deletedAt),
    ))
    .orderBy(asc(schema.assetVariants.sortOrder), asc(schema.assetVariants.id))
  for (const row of rows) {
    const list = result.get(row.assetId) || []
    list.push(toVariantView(row as AssetVariantRow))
    result.set(row.assetId, list)
  }
  for (const list of result.values()) {
    list.sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) || a.sort_order - b.sort_order || a.id - b.id)
  }
  return result
}

/** 取主资产图：变体表里 is_primary 的那张优先，缺失则回退主体自身的 image_url。 */
export async function resolvePrimaryImage(kind: AssetKind, assetId: number, fallbackUrl: string): Promise<string> {
  const [row] = await db.select().from(schema.assetVariants)
    .where(and(
      eq(schema.assetVariants.assetKind, kind),
      eq(schema.assetVariants.assetId, assetId),
      eq(schema.assetVariants.isPrimary, true),
      isNull(schema.assetVariants.deletedAt),
    ))
    .orderBy(asc(schema.assetVariants.id))
    .limit(1)
  return text(row?.imageUrl) || text(fallbackUrl)
}

/**
 * 解析一个主体在本镜该用哪张图。
 *
 * `requestedVariantId` 为空 → 主资产；非空但不合法（不存在 / 已删 / 不属于该主体 /
 * 图缺失）→ 主资产并给出 `fallbackReason`，界面据此提示「已回退主资产」。
 */
export async function resolveAssetImage(input: {
  kind: AssetKind
  assetId: number
  assetName: string
  primaryUrl: string
  requestedVariantId?: number | null
}): Promise<ResolvedAssetImage> {
  const primaryUrl = await resolvePrimaryImage(input.kind, input.assetId, input.primaryUrl)
  const base: ResolvedAssetImage = {
    url: primaryUrl,
    name: input.assetName,
    variantId: null,
    variantLabel: null,
    fallbackReason: null,
  }
  const requested = Number(input.requestedVariantId)
  if (!Number.isSafeInteger(requested) || requested <= 0) return base
  if (!primaryUrl) {
    return { ...base, fallbackReason: '主资产与变体都没有可用图片' }
  }
  const [row] = await db.select().from(schema.assetVariants)
    .where(and(
      eq(schema.assetVariants.id, requested),
      eq(schema.assetVariants.assetKind, input.kind),
      eq(schema.assetVariants.assetId, input.assetId),
      isNull(schema.assetVariants.deletedAt),
    ))
    .limit(1)
  if (!row) {
    return { ...base, fallbackReason: '所选变体已不存在或不属于该资产，已回退主资产' }
  }
  const url = text(row.imageUrl)
  if (!url) {
    return { ...base, fallbackReason: `变体「${text(row.label) || requested}」没有图片，已回退主资产` }
  }
  return {
    url,
    name: input.assetName,
    variantId: row.id,
    variantLabel: text(row.label) || null,
    fallbackReason: null,
  }
}

/** 把「钉图」解析成去重后的参考图条目；url 为空的直接丢弃。 */
export function resolvePinnedReferences(overrides: ReferenceOverrides): Array<{ name: string; url: string }> {
  const seen = new Set<string>()
  const out: Array<{ name: string; url: string }> = []
  for (const item of overrides.pinned) {
    const url = text(item.url)
    if (!url || seen.has(url)) continue
    seen.add(url)
    out.push({ name: text(item.name) || '补充参考', url })
  }
  return out
}

/** 取某个主体当前的主资产行 id（没有则 null）。 */
export async function findPrimaryVariant(kind: AssetKind, assetId: number): Promise<AssetVariantRow | null> {
  const [row] = await db.select().from(schema.assetVariants)
    .where(and(
      eq(schema.assetVariants.assetKind, kind),
      eq(schema.assetVariants.assetId, assetId),
      eq(schema.assetVariants.isPrimary, true),
      isNull(schema.assetVariants.deletedAt),
    ))
    .orderBy(asc(schema.assetVariants.id))
    .limit(1)
  return (row as AssetVariantRow) || null
}

/**
 * 把主体自身的 image_url 同步进资产包，作为主资产行。
 *
 * 幂等：已有主资产行时只更新图片，不改 label / attributes / sortOrder，
 * 避免覆盖用户手工填写的属性。
 */
export async function syncPrimaryVariant(input: {
  dramaId: number
  kind: AssetKind
  assetId: number
  imageUrl: string
  label?: string
}): Promise<void> {
  const url = text(input.imageUrl)
  const existing = await findPrimaryVariant(input.kind, input.assetId)
  const now = new Date().toISOString()
  if (existing) {
    if (text(existing.imageUrl) === url) return
    await db.update(schema.assetVariants)
      .set({ imageUrl: url, updatedAt: now })
      .where(eq(schema.assetVariants.id, existing.id))
    return
  }
  if (!url) return
  await db.insert(schema.assetVariants).values({
    dramaId: input.dramaId,
    assetKind: input.kind,
    assetId: input.assetId,
    label: text(input.label) || '主资产',
    attributes: null,
    imageUrl: url,
    localPath: null,
    isPrimary: true,
    sortOrder: 0,
    sourceKind: 'primary_sync',
    sourceTaskId: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  })
}

/** 设为主资产：同主体其余变体全部取消主资产标记。 */
export async function promoteVariantToPrimary(kind: AssetKind, assetId: number, variantId: number): Promise<AssetVariantRow | null> {
  const [target] = await db.select().from(schema.assetVariants)
    .where(and(
      eq(schema.assetVariants.id, variantId),
      eq(schema.assetVariants.assetKind, kind),
      eq(schema.assetVariants.assetId, assetId),
      isNull(schema.assetVariants.deletedAt),
    ))
    .limit(1)
  if (!target) return null
  const now = new Date().toISOString()
  await db.update(schema.assetVariants)
    .set({ isPrimary: false, updatedAt: now })
    .where(and(
      eq(schema.assetVariants.assetKind, kind),
      eq(schema.assetVariants.assetId, assetId),
      isNull(schema.assetVariants.deletedAt),
    ))
  await db.update(schema.assetVariants)
    .set({ isPrimary: true, updatedAt: now })
    .where(eq(schema.assetVariants.id, variantId))
  return { ...(target as AssetVariantRow), isPrimary: true, updatedAt: now }
}
