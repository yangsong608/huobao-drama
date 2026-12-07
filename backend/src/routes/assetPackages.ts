/**
 * 资产包路由：资产页面专用的身份容器管理。
 *
 * 资产表（characters/scenes/props）结构不动，新增资产仍写这三张表；
 * 资产包只做「同一身份下多个资产」的分组，靠 asset_package_members 关联。
 * 拍摄方案 / 分镜计划 / 落镜 / 参考素材不读这两张表，口径完全不变。
 */
import { Hono } from 'hono'
import { and, eq, isNull } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { success, created, badRequest, notFound, now } from '../utils/response.js'
import {
  PACKAGE_ASSET_KINDS,
  type PackageAssetKind,
  parsePackageKind,
  packageIdentityKey,
  listPackages,
  getPackage,
  createPackage,
  addPackageMember,
  setPrimaryMember,
  findAssetPackageMember,
} from '../services/asset-packages.js'

const app = new Hono()

const KIND_LABEL: Record<PackageAssetKind, string> = {
  character: '角色', scene: '场景', prop: '道具',
}

function parseId(value: unknown): number | null {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function text(body: Record<string, unknown>, key: string): string {
  return String(body[key] ?? '').trim()
}

/** 在资产表插入一条资产（结构不动），返回新资产 ID。 */
async function insertAsset(kind: PackageAssetKind, dramaId: number, body: Record<string, unknown>, identityKey: string): Promise<number | null> {
  const ts = now()
  if (kind === 'character') {
    const name = text(body, 'name')
    if (!name) return null
    const res = await db.insert(schema.characters).values({
      dramaId, name, role: text(body, 'role'), description: text(body, 'description'),
      appearance: text(body, 'appearance'), styling: text(body, 'styling'),
      voicePrompt: text(body, 'voice_prompt') || null,
      finalPrompt: text(body, 'final_prompt') || null,
      identityKey, canonicalName: text(body, 'canonical_name') || name,
      createdAt: ts, updatedAt: ts,
    })
    return getInsertId(res)
  }
  if (kind === 'scene') {
    const location = text(body, 'location')
    if (!location) return null
    const res = await db.insert(schema.scenes).values({
      dramaId, location, time: text(body, 'time'), prompt: text(body, 'prompt'),
      lighting: text(body, 'lighting'), identityKey,
      finalPrompt: text(body, 'final_prompt') || null,
      canonicalName: text(body, 'canonical_name') || location,
      createdAt: ts, updatedAt: ts,
    })
    return getInsertId(res)
  }
  const name = text(body, 'name')
  if (!name) return null
  const res = await db.insert(schema.props).values({
    dramaId, name, type: text(body, 'type'), description: text(body, 'description'),
    prompt: text(body, 'prompt'), identityKey,
    finalPrompt: text(body, 'final_prompt') || null,
    canonicalName: text(body, 'canonical_name') || name,
    createdAt: ts, updatedAt: ts,
  })
  return getInsertId(res)
}

/** 资产行字段更新（结构不动）。 */
async function updateAsset(kind: PackageAssetKind, assetId: number, body: Record<string, unknown>): Promise<void> {
  const patch: Record<string, unknown> = { updatedAt: now() }
  const fields = kind === 'character'
    ? ['name', 'role', 'description', 'appearance', 'styling']
    : kind === 'scene'
      ? ['location', 'time', 'prompt', 'lighting']
      : ['name', 'type', 'description', 'prompt']
  for (const field of fields) {
    if (body[field] !== undefined) patch[field] = text(body, field)
  }
  // 最终提示词与音色：角色/场景/道具三表都有，编辑器需要能存回
  if (body.final_prompt !== undefined) patch.finalPrompt = text(body, 'final_prompt') || null
  if (body.voice_prompt !== undefined && kind === 'character') patch.voicePrompt = text(body, 'voice_prompt') || null
  const table = kind === 'character' ? schema.characters : kind === 'scene' ? schema.scenes : schema.props
  await db.update(table).set(patch).where(eq(table.id, assetId))
}

// GET /asset-packages?drama_id=&kind= — 项目资产包列表（读时自愈补建旧资产的包）
app.get('/', async (c) => {
  const dramaId = parseId(c.req.query('drama_id'))
  if (!dramaId) return badRequest(c, 'drama_id 必填')
  const rawKind = c.req.query('kind')
  const kind = rawKind ? parsePackageKind(rawKind) : null
  if (rawKind && !kind) return badRequest(c, `资产类型无效，可选 ${PACKAGE_ASSET_KINDS.join(' / ')}`)
  const [drama] = await db.select().from(schema.dramas).where(and(eq(schema.dramas.id, dramaId), isNull(schema.dramas.deletedAt))).limit(1)
  if (!drama) return notFound(c, '项目不存在')
  return success(c, { drama_id: dramaId, packages: await listPackages(dramaId, kind || undefined) })
})

// GET /asset-packages/:id — 包详情
app.get('/:id', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '资产包编号无效')
  const pack = await getPackage(id)
  if (!pack) return notFound(c, '资产包不存在')
  return success(c, pack)
})

// POST /asset-packages — 新建包 + 首个资产（资产表结构不动）
app.post('/', async (c) => {
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  const dramaId = parseId(body.drama_id)
  const kind = parsePackageKind(body.kind)
  if (!dramaId) return badRequest(c, 'drama_id 必填')
  if (!kind) return badRequest(c, `资产类型无效，可选 ${PACKAGE_ASSET_KINDS.join(' / ')}`)
  const nameField = kind === 'scene' ? 'location' : 'name'
  const packageName = text(body, 'package_name') || text(body, nameField)
  if (!packageName) return badRequest(c, '资产包名称必填')
  if (!text(body, nameField)) return badRequest(c, `${KIND_LABEL[kind]}名称必填`)
  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId)).limit(1)
  if (!drama || drama.deletedAt) return notFound(c, '项目不存在')

  const identityKey = text(body, 'identity_key') || packageIdentityKey(dramaId, kind, { ...body, name: packageName })
  const pack = await createPackage({ dramaId, kind, name: packageName, identityKey, canonicalName: packageName })
  const assetId = await insertAsset(kind, dramaId, body, identityKey)
  if (!assetId) return badRequest(c, `${KIND_LABEL[kind]}写入失败，请检查名称字段`)
  await addPackageMember({ packageId: pack.id, kind, assetId, isPrimary: true })
  return created(c, await getPackage(pack.id))
})

// POST /asset-packages/:id/members — 包下新增关联资产
app.post('/:id/members', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '资产包编号无效')
  const pack = await getPackage(id)
  if (!pack) return notFound(c, '资产包不存在')
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  const kind = pack.asset_kind
  const nameField = kind === 'scene' ? 'location' : 'name'
  if (!text(body, nameField)) return badRequest(c, `${KIND_LABEL[kind]}名称必填，例如「${pack.name}18岁」`)
  const assetId = await insertAsset(kind, pack.drama_id, body, pack.identity_key || packageIdentityKey(pack.drama_id, kind, { name: pack.name }))
  if (!assetId) return badRequest(c, `${KIND_LABEL[kind]}写入失败`)
  await addPackageMember({ packageId: id, kind, assetId })
  return created(c, await getPackage(id))
})

// PUT /asset-packages/:id — 改包名
app.put('/:id', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '资产包编号无效')
  const [pack] = await db.select().from(schema.assetPackages)
    .where(and(eq(schema.assetPackages.id, id), isNull(schema.assetPackages.deletedAt))).limit(1)
  if (!pack) return notFound(c, '资产包不存在')
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  const patch: Record<string, unknown> = { updatedAt: now() }
  if (body.name !== undefined) {
    const name = text(body, 'name')
    if (!name) return badRequest(c, '资产包名称不能为空')
    patch.name = name
  }
  if (body.canonical_name !== undefined) patch.canonicalName = text(body, 'canonical_name') || null
  await db.update(schema.assetPackages).set(patch).where(eq(schema.assetPackages.id, id))
  return success(c, await getPackage(id))
})

// PUT /asset-packages/:id/members/:memberId — 改成员资产字段 / 设主
app.put('/:id/members/:memberId', async (c) => {
  const id = parseId(c.req.param('id'))
  const memberId = parseId(c.req.param('memberId'))
  if (!id || !memberId) return badRequest(c, '参数无效')
  const pack = await getPackage(id)
  if (!pack) return notFound(c, '资产包不存在')
  const member = pack.members.find(item => item.id === memberId)
  if (!member) return notFound(c, '资产包成员不存在')
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  if (body.is_primary === true) await setPrimaryMember(id, memberId)
  if (Object.keys(body).some(key => ['name', 'role', 'description', 'appearance', 'styling', 'location', 'time', 'prompt', 'lighting', 'type', 'final_prompt', 'voice_prompt'].includes(key))) {
    await updateAsset(member.asset_kind, member.asset_id, body)
  }
  return success(c, await getPackage(id))
})

// DELETE /asset-packages/:id/members/:memberId — 移出资产（软删关联 + 软删资产行）
app.delete('/:id/members/:memberId', async (c) => {
  const id = parseId(c.req.param('id'))
  const memberId = parseId(c.req.param('memberId'))
  if (!id || !memberId) return badRequest(c, '参数无效')
  const pack = await getPackage(id)
  if (!pack) return notFound(c, '资产包不存在')
  const member = pack.members.find(item => item.id === memberId)
  if (!member) return notFound(c, '资产包成员不存在')
  // 允许移出最后一个成员：包变空后可再删包。否则「删包前先清空」与「至少留一个」互相死锁。
  if (pack.member_count === 0) return badRequest(c, '资产包已空')
  const ts = now()
  await db.update(schema.assetPackageMembers).set({ deletedAt: ts, updatedAt: ts, isPrimary: false })
    .where(eq(schema.assetPackageMembers.id, memberId))
  const table = member.asset_kind === 'character' ? schema.characters : member.asset_kind === 'scene' ? schema.scenes : schema.props
  await db.update(table).set({ deletedAt: ts, updatedAt: ts }).where(eq(table.id, member.asset_id))
  // 删掉主资产后把剩下的第一个设为主
  if (member.is_primary) {
    const rest = (await getPackage(id))?.members || []
    if (rest.length) await setPrimaryMember(id, rest[0].id)
  }
  return success(c, { id: memberId, deleted: true })
})

// DELETE /asset-packages/:id — 删空包（还有成员时拒绝）
app.delete('/:id', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '资产包编号无效')
  const pack = await getPackage(id)
  if (!pack) return notFound(c, '资产包不存在')
  if (pack.member_count > 0) return badRequest(c, `资产包内还有 ${pack.member_count} 个资产，请先移出`)
  const ts = now()
  await db.update(schema.assetPackages).set({ deletedAt: ts, updatedAt: ts }).where(eq(schema.assetPackages.id, id))
  return success(c, { id, deleted: true })
})

export default app
