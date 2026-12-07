/**
 * 资产包路由：人物 / 场景 / 道具的变体图管理。
 *
 * 统一挂在 `/asset-variants`，用 `kind` 区分主体类型，避免在三个路由文件里
 * 各写一份增删改查。所有写操作都校验主体存在且未删除。
 */
import { Hono } from 'hono'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, created, badRequest, notFound, now } from '../utils/response.js'
import {
  ASSET_KINDS,
  type AssetKind,
  listAssetVariants,
  parseAttributes,
  promoteVariantToPrimary,
  syncPrimaryVariant,
  toVariantView,
  type AssetVariantRow,
} from '../services/asset-variants.js'

const app = new Hono()

const KIND_LABEL: Record<AssetKind, string> = {
  character: '角色',
  scene: '场景',
  prop: '道具',
}

function parseKind(value: unknown): AssetKind | null {
  const kind = String(value || '').trim()
  return (ASSET_KINDS as string[]).includes(kind) ? (kind as AssetKind) : null
}

/** 取主体当前图片，作为主资产同步来源。 */
function loadAssetSubject(kind: AssetKind, assetId: number): { dramaId: number; imageUrl: string; name: string } | null {
  if (kind === 'character') {
    const row = db.select({
      dramaId: schema.characters.dramaId,
      imageUrl: schema.characters.imageUrl,
      name: schema.characters.name,
    }).from(schema.characters)
      .where(and(eq(schema.characters.id, assetId), isNull(schema.characters.deletedAt))).get()
    return row ? { dramaId: row.dramaId, imageUrl: row.imageUrl || '', name: row.name || '' } : null
  }
  if (kind === 'scene') {
    const row = db.select({
      dramaId: schema.scenes.dramaId,
      imageUrl: schema.scenes.imageUrl,
      name: schema.scenes.location,
    }).from(schema.scenes)
      .where(and(eq(schema.scenes.id, assetId), isNull(schema.scenes.deletedAt))).get()
    return row ? { dramaId: row.dramaId, imageUrl: row.imageUrl || '', name: row.name || '' } : null
  }
  const row = db.select({
    dramaId: schema.props.dramaId,
    imageUrl: schema.props.imageUrl,
    name: schema.props.name,
  }).from(schema.props)
    .where(and(eq(schema.props.id, assetId), isNull(schema.props.deletedAt))).get()
  return row ? { dramaId: row.dramaId, imageUrl: row.imageUrl || '', name: row.name || '' } : null
}

// GET /asset-variants/:kind/:id — 列出某个主体的全部变体（主资产排第一）
app.get('/:kind/:id', async (c) => {
  const kind = parseKind(c.req.param('kind'))
  if (!kind) return badRequest(c, '资产类型无效，可选 character / scene / prop')
  const assetId = Number(c.req.param('id'))
  if (!Number.isSafeInteger(assetId) || assetId <= 0) return badRequest(c, '资产编号无效')
  const subject = loadAssetSubject(kind, assetId)
  if (!subject) return notFound(c, `${KIND_LABEL[kind]}不存在`)
  // 主体有图但资产包还没主资产行时补一条，保证「主资产永远存在」。
  await syncPrimaryVariant({ dramaId: subject.dramaId, kind, assetId, imageUrl: subject.imageUrl })
  const map = await listAssetVariants(kind, [assetId])
  return success(c, {
    asset_kind: kind,
    asset_id: assetId,
    asset_name: subject.name,
    primary_image_url: subject.imageUrl,
    variants: map.get(assetId) || [],
  })
})

// POST /asset-variants/:kind/:id — 手动往资产包里加一张变体图
app.post('/:kind/:id', async (c) => {
  const kind = parseKind(c.req.param('kind'))
  if (!kind) return badRequest(c, '资产类型无效，可选 character / scene / prop')
  const assetId = Number(c.req.param('id'))
  if (!Number.isSafeInteger(assetId) || assetId <= 0) return badRequest(c, '资产编号无效')
  const subject = loadAssetSubject(kind, assetId)
  if (!subject) return notFound(c, `${KIND_LABEL[kind]}不存在`)

  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  const imageUrl = String(body.image_url ?? body.imageUrl ?? '').trim()
  const label = String(body.label ?? '').trim()
  if (!imageUrl) return badRequest(c, '缺少变体图片地址 image_url')
  if (!label) return badRequest(c, '缺少变体名称 label，例如「童年」「冬装」')

  const attributes = body.attributes
  let attributesJson: string | null = null
  if (attributes && typeof attributes === 'object' && !Array.isArray(attributes)) {
    const parsed = parseAttributes(attributes)
    if (Object.keys(parsed).length) attributesJson = JSON.stringify(parsed)
  }

  const existing = db.select({ sortOrder: schema.assetVariants.sortOrder })
    .from(schema.assetVariants)
    .where(and(
      eq(schema.assetVariants.assetKind, kind),
      eq(schema.assetVariants.assetId, assetId),
      isNull(schema.assetVariants.deletedAt),
    ))
    .orderBy(asc(schema.assetVariants.sortOrder))
    .all()
  const nextSort = existing.length ? Math.max(...existing.map(row => Number(row.sortOrder) || 0)) + 1 : 1
  const timestamp = now()
  const inserted = await db.insert(schema.assetVariants).values({
    dramaId: subject.dramaId,
    assetKind: kind,
    assetId,
    label,
    attributes: attributesJson,
    imageUrl,
    localPath: body.local_path ? String(body.local_path) : null,
    // 手动新增一律不是主资产：设主资产是独立动作，避免误改默认引用。
    isPrimary: false,
    sortOrder: nextSort,
    sourceKind: body.source_kind ? String(body.source_kind) : 'manual',
    sourceTaskId: Number.isSafeInteger(Number(body.source_task_id)) ? Number(body.source_task_id) : null,
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: null,
  }).returning()
  const row = (Array.isArray(inserted) ? inserted[0] : inserted) as AssetVariantRow | undefined
  if (!row) return badRequest(c, '变体写入失败')
  return created(c, toVariantView(row))
})

// PUT /asset-variants/:kind/:id/:variantId — 改变体名称 / 属性 / 图片
app.put('/:kind/:id/:variantId', async (c) => {
  const kind = parseKind(c.req.param('kind'))
  if (!kind) return badRequest(c, '资产类型无效，可选 character / scene / prop')
  const assetId = Number(c.req.param('id'))
  const variantId = Number(c.req.param('variantId'))
  if (!Number.isSafeInteger(assetId) || assetId <= 0) return badRequest(c, '资产编号无效')
  if (!Number.isSafeInteger(variantId) || variantId <= 0) return badRequest(c, '变体编号无效')
  const [row] = await db.select().from(schema.assetVariants)
    .where(and(
      eq(schema.assetVariants.id, variantId),
      eq(schema.assetVariants.assetKind, kind),
      eq(schema.assetVariants.assetId, assetId),
      isNull(schema.assetVariants.deletedAt),
    ))
    .limit(1)
  if (!row) return notFound(c, '变体不存在')

  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  const patch: Record<string, unknown> = { updatedAt: now() }
  if (body.label !== undefined) {
    const label = String(body.label).trim()
    if (!label) return badRequest(c, '变体名称不能为空')
    patch.label = label
  }
  if (body.image_url !== undefined || body.imageUrl !== undefined) {
    const imageUrl = String(body.image_url ?? body.imageUrl ?? '').trim()
    if (!imageUrl) return badRequest(c, '变体图片地址不能为空')
    patch.imageUrl = imageUrl
  }
  if (body.attributes !== undefined) {
    if (body.attributes === null) patch.attributes = null
    else if (typeof body.attributes === 'object' && !Array.isArray(body.attributes)) {
      const parsed = parseAttributes(body.attributes)
      patch.attributes = Object.keys(parsed).length ? JSON.stringify(parsed) : null
    } else {
      return badRequest(c, 'attributes 必须是对象')
    }
  }
  if (body.sort_order !== undefined) {
    const sortOrder = Number(body.sort_order)
    if (!Number.isSafeInteger(sortOrder)) return badRequest(c, 'sort_order 必须是整数')
    patch.sortOrder = sortOrder
  }
  await db.update(schema.assetVariants).set(patch).where(eq(schema.assetVariants.id, variantId))
  const [fresh] = await db.select().from(schema.assetVariants).where(eq(schema.assetVariants.id, variantId)).limit(1)
  return success(c, toVariantView(fresh as AssetVariantRow))
})

// POST /asset-variants/:kind/:id/:variantId/promote — 设为该主体的主资产
app.post('/:kind/:id/:variantId/promote', async (c) => {
  const kind = parseKind(c.req.param('kind'))
  if (!kind) return badRequest(c, '资产类型无效，可选 character / scene / prop')
  const assetId = Number(c.req.param('id'))
  const variantId = Number(c.req.param('variantId'))
  if (!Number.isSafeInteger(assetId) || assetId <= 0) return badRequest(c, '资产编号无效')
  if (!Number.isSafeInteger(variantId) || variantId <= 0) return badRequest(c, '变体编号无效')
  const promoted = await promoteVariantToPrimary(kind, assetId, variantId)
  if (!promoted) return notFound(c, '变体不存在')
  // 主资产是主体 image_url 的镜像：换主资产必须同步主体，否则未指定变体的镜头会继续用旧图。
  const timestamp = now()
  if (kind === 'character') {
    await db.update(schema.characters).set({ imageUrl: promoted.imageUrl, updatedAt: timestamp })
      .where(eq(schema.characters.id, assetId))
  } else if (kind === 'scene') {
    await db.update(schema.scenes).set({ imageUrl: promoted.imageUrl, updatedAt: timestamp })
      .where(eq(schema.scenes.id, assetId))
  } else {
    await db.update(schema.props).set({ imageUrl: promoted.imageUrl, updatedAt: timestamp })
      .where(eq(schema.props.id, assetId))
  }
  return success(c, { variant: toVariantView(promoted), primary_image_url: promoted.imageUrl })
})

// DELETE /asset-variants/:kind/:id/:variantId — 移除变体（软删，保留历史引用可追溯）
app.delete('/:kind/:id/:variantId', async (c) => {
  const kind = parseKind(c.req.param('kind'))
  if (!kind) return badRequest(c, '资产类型无效，可选 character / scene / prop')
  const assetId = Number(c.req.param('id'))
  const variantId = Number(c.req.param('variantId'))
  if (!Number.isSafeInteger(assetId) || assetId <= 0) return badRequest(c, '资产编号无效')
  if (!Number.isSafeInteger(variantId) || variantId <= 0) return badRequest(c, '变体编号无效')
  const [row] = await db.select().from(schema.assetVariants)
    .where(and(
      eq(schema.assetVariants.id, variantId),
      eq(schema.assetVariants.assetKind, kind),
      eq(schema.assetVariants.assetId, assetId),
      isNull(schema.assetVariants.deletedAt),
    ))
    .limit(1)
  if (!row) return notFound(c, '变体不存在')
  if (row.isPrimary) {
    // 主资产不能单独删：删掉它会让主体丢图，违反「主资产永远存在」。
    return badRequest(c, '主资产不能移除；请先把另一张变体设为主资产')
  }
  await db.update(schema.assetVariants)
    .set({ deletedAt: now(), updatedAt: now() })
    .where(eq(schema.assetVariants.id, variantId))
  return success(c, { id: variantId, deleted: true })
})

export default app
