/**
 * 资产包（asset_packages）：稳定身份容器，只服务资产页面。
 *
 * 设计约定（见 .workbuddy/资产模型设计-资产包与关联资产.md）：
 * - 资产表 characters/scenes/props 结构不动，包与资产靠 asset_package_members 关联；
 * - 拍摄方案 / 分镜计划 / 落镜 / 参考素材仍按资产 ID 走，**不读这两张表**；
 * - 迁移采取读取时自愈：按 identityKey 把未入包的资产补建包与成员，幂等，不改资产表。
 *
 * 一个资产至多属于一个包；包内至多一个 is_primary。
 */
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { newAssetIdentity } from './asset-state.js'

export type PackageAssetKind = 'character' | 'scene' | 'prop'

export const PACKAGE_ASSET_KINDS: PackageAssetKind[] = ['character', 'scene', 'prop']

export function parsePackageKind(value: unknown): PackageAssetKind | null {
  const kind = String(value || '').trim()
  return (PACKAGE_ASSET_KINDS as string[]).includes(kind) ? (kind as PackageAssetKind) : null
}

/** 资产身份键：沿用现有规则，保证与落镜期 groupAssetSubjects 同一口径。 */
export function packageIdentityKey(dramaId: number, kind: PackageAssetKind, row: Record<string, any>, discriminator = ''): string {
  return newAssetIdentity(dramaId, kind === 'character' ? 'characters' : kind === 'scene' ? 'scenes' : 'props', row, discriminator)
}

function assetTable(kind: PackageAssetKind) {
  return kind === 'character' ? schema.characters : kind === 'scene' ? schema.scenes : schema.props
}

function nameOf(kind: PackageAssetKind, row: Record<string, any>): string {
  return String((kind === 'scene' ? row.location : row.name) || '').trim()
}

/** 读取时自愈：把尚未入包的资产按 identityKey 补建包与成员。幂等，不改资产表。 */
export async function ensurePackagesForDrama(dramaId: number): Promise<void> {
  for (const kind of PACKAGE_ASSET_KINDS) {
    const table = assetTable(kind)
    const rows = await db.select().from(table)
      .where(and(eq(table.dramaId, dramaId), isNull(table.deletedAt)))
    if (!rows.length) continue
    const linkedRows = await db.select({ assetId: schema.assetPackageMembers.assetId })
      .from(schema.assetPackageMembers)
      .where(and(
        eq(schema.assetPackageMembers.assetKind, kind),
        isNull(schema.assetPackageMembers.deletedAt),
        inArray(schema.assetPackageMembers.assetId, rows.map(row => row.id as number)),
      ))
    const linked = new Set(linkedRows.map(row => Number(row.assetId)))
    const existingPackages = await db.select().from(schema.assetPackages)
      .where(and(eq(schema.assetPackages.dramaId, dramaId), eq(schema.assetPackages.assetKind, kind), isNull(schema.assetPackages.deletedAt)))
    const packageByKey = new Map(existingPackages.map(row => [row.identityKey || '', row]))

    const ts = new Date().toISOString()
    for (const row of rows) {
      const asset = row as Record<string, any>
      if (linked.has(Number(asset.id))) continue
      const key = String(asset.identityKey || '') || packageIdentityKey(dramaId, kind, asset, String(asset.id))
      let pack = packageByKey.get(key)
      if (!pack) {
        // 包名是身份名：优先 canonicalName（如「程铮」），退回资产名。
        const identityName = String(asset.canonicalName || nameOf(kind, asset) || '') || '未命名'
        const inserted = await db.insert(schema.assetPackages).values({
          dramaId, assetKind: kind, name: identityName,
          identityKey: key || null, canonicalName: identityName,
          sortOrder: Number(asset.sortOrder) || 0, createdAt: ts, updatedAt: ts, deletedAt: null,
        }).returning()
        pack = (Array.isArray(inserted) ? inserted[0] : inserted) as typeof schema.assetPackages.$inferSelect
        packageByKey.set(key, pack)
      }
      const isFirst = !(await db.select({ id: schema.assetPackageMembers.id }).from(schema.assetPackageMembers)
        .where(and(eq(schema.assetPackageMembers.packageId, pack.id), isNull(schema.assetPackageMembers.deletedAt))).limit(1)).length
      await db.insert(schema.assetPackageMembers).values({
        packageId: pack.id, assetKind: kind, assetId: Number(asset.id),
        isPrimary: isFirst, sortOrder: Number(asset.sortOrder) || 0,
        createdAt: ts, updatedAt: ts, deletedAt: null,
      })
    }
  }
}

export interface PackageMemberView {
  id: number
  package_id: number
  asset_kind: PackageAssetKind
  asset_id: number
  is_primary: boolean
  sort_order: number
  name: string
  image_url: string
  final_prompt: string
  asset_state: string | null
  role: string
  type: string
  description: string
  /** 属性字段：与资产表同名，供详情两列卡片与编辑弹层回填 */
  appearance: string
  styling: string
  prompt: string
  lighting: string
  time: string
  voice_prompt: string
}

/** 读出包内全部成员（含资产的关键字段），供资产详情两列卡片展示。 */
export async function listPackageMembers(packageId: number): Promise<PackageMemberView[]> {
  const members = await db.select().from(schema.assetPackageMembers)
    .where(and(eq(schema.assetPackageMembers.packageId, packageId), isNull(schema.assetPackageMembers.deletedAt)))
    .orderBy(asc(schema.assetPackageMembers.sortOrder), asc(schema.assetPackageMembers.id))
  const out: PackageMemberView[] = []
  for (const member of members) {
    const kind = parsePackageKind(member.assetKind)
    if (!kind) continue
    const table = assetTable(kind)
    const [asset] = await db.select().from(table)
      .where(and(eq(table.id, member.assetId), isNull(table.deletedAt))).limit(1)
    if (!asset) continue
    const row = asset as Record<string, any>
    out.push({
      id: member.id,
      package_id: member.packageId,
      asset_kind: kind,
      asset_id: member.assetId,
      is_primary: Boolean(member.isPrimary),
      sort_order: member.sortOrder,
      name: nameOf(kind, row),
      image_url: String(row.imageUrl || ''),
      final_prompt: String(row.finalPrompt || ''),
      asset_state: row.assetState ? String(row.assetState) : null,
      role: String(row.role || ''),
      type: String(row.type || ''),
      description: String(row.description || ''),
      appearance: String(row.appearance || ''),
      styling: String(row.styling || ''),
      prompt: String(row.prompt || ''),
      lighting: String(row.lighting || ''),
      time: String(row.time || ''),
      voice_prompt: String(row.voicePrompt || ''),
    })
  }
  return out
}

export interface PackageView {
  id: number
  drama_id: number
  asset_kind: PackageAssetKind
  name: string
  identity_key: string | null
  canonical_name: string | null
  sort_order: number
  primary_image_url: string
  member_count: number
  members: PackageMemberView[]
}

async function toPackageView(pack: typeof schema.assetPackages.$inferSelect): Promise<PackageView> {
  const members = await listPackageMembers(pack.id)
  const primary = members.find(item => item.is_primary) || members[0]
  return {
    id: pack.id,
    drama_id: pack.dramaId,
    asset_kind: (parsePackageKind(pack.assetKind) || 'prop') as PackageAssetKind,
    name: pack.name,
    identity_key: pack.identityKey,
    canonical_name: pack.canonicalName,
    sort_order: pack.sortOrder,
    primary_image_url: primary?.image_url || '',
    member_count: members.length,
    members,
  }
}

export async function listPackages(dramaId: number, kind?: PackageAssetKind): Promise<PackageView[]> {
  await ensurePackagesForDrama(dramaId)
  const rows = await db.select().from(schema.assetPackages)
    .where(kind
      ? and(eq(schema.assetPackages.dramaId, dramaId), eq(schema.assetPackages.assetKind, kind), isNull(schema.assetPackages.deletedAt))
      : and(eq(schema.assetPackages.dramaId, dramaId), isNull(schema.assetPackages.deletedAt)))
    .orderBy(asc(schema.assetPackages.sortOrder), asc(schema.assetPackages.id))
  return Promise.all(rows.map(toPackageView))
}

export async function getPackage(packageId: number): Promise<PackageView | null> {
  const [pack] = await db.select().from(schema.assetPackages)
    .where(and(eq(schema.assetPackages.id, packageId), isNull(schema.assetPackages.deletedAt))).limit(1)
  return pack ? toPackageView(pack) : null
}

/** 建包并写入首个资产成员。调用方负责建资产行（表不动）。 */
export async function createPackage(input: {
  dramaId: number
  kind: PackageAssetKind
  name: string
  identityKey?: string | null
  canonicalName?: string | null
}): Promise<typeof schema.assetPackages.$inferSelect> {
  const ts = new Date().toISOString()
  const inserted = await db.insert(schema.assetPackages).values({
    dramaId: input.dramaId,
    assetKind: input.kind,
    name: input.name,
    identityKey: input.identityKey || null,
    canonicalName: input.canonicalName || input.name,
    sortOrder: 0,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
  }).returning()
  return (Array.isArray(inserted) ? inserted[0] : inserted) as typeof schema.assetPackages.$inferSelect
}

export async function addPackageMember(input: {
  packageId: number
  kind: PackageAssetKind
  assetId: number
  isPrimary?: boolean
}): Promise<typeof schema.assetPackageMembers.$inferSelect> {
  const ts = new Date().toISOString()
  const [existing] = await db.select().from(schema.assetPackageMembers)
    .where(and(
      eq(schema.assetPackageMembers.packageId, input.packageId),
      eq(schema.assetPackageMembers.assetKind, input.kind),
      eq(schema.assetPackageMembers.assetId, input.assetId),
      isNull(schema.assetPackageMembers.deletedAt),
    )).limit(1)
  if (existing) return existing
  const count = (await db.select({ id: schema.assetPackageMembers.id }).from(schema.assetPackageMembers)
    .where(and(eq(schema.assetPackageMembers.packageId, input.packageId), isNull(schema.assetPackageMembers.deletedAt)))).length
  const inserted = await db.insert(schema.assetPackageMembers).values({
    packageId: input.packageId,
    assetKind: input.kind,
    assetId: input.assetId,
    isPrimary: input.isPrimary ? true : count === 0,
    sortOrder: count,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
  }).returning()
  return (Array.isArray(inserted) ? inserted[0] : inserted) as typeof schema.assetPackageMembers.$inferSelect
}

export async function setPrimaryMember(packageId: number, memberId: number): Promise<boolean> {
  const [target] = await db.select().from(schema.assetPackageMembers)
    .where(and(eq(schema.assetPackageMembers.id, memberId), eq(schema.assetPackageMembers.packageId, packageId), isNull(schema.assetPackageMembers.deletedAt))).limit(1)
  if (!target) return false
  const ts = new Date().toISOString()
  await db.update(schema.assetPackageMembers).set({ isPrimary: false, updatedAt: ts })
    .where(and(eq(schema.assetPackageMembers.packageId, packageId), isNull(schema.assetPackageMembers.deletedAt)))
  await db.update(schema.assetPackageMembers).set({ isPrimary: true, updatedAt: ts })
    .where(eq(schema.assetPackageMembers.id, memberId))
  return true
}

export async function findAssetPackageMember(kind: PackageAssetKind, assetId: number) {
  const [row] = await db.select().from(schema.assetPackageMembers)
    .where(and(
      eq(schema.assetPackageMembers.assetKind, kind),
      eq(schema.assetPackageMembers.assetId, assetId),
      isNull(schema.assetPackageMembers.deletedAt),
    )).limit(1)
  return row || null
}
