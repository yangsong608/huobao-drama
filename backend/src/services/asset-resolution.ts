import { createHash } from 'node:crypto'
import { and, eq, like } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { assetIdentityPatch, newAssetIdentity, normalizeAssetState } from './asset-state.js'

export type AssetKind = 'characters' | 'scenes' | 'props' | 'animals' | 'items' | 'systems'
const kinds = z.enum(['characters', 'scenes', 'props', 'animals', 'items', 'systems'])
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const prefix = (episodeId: number) => `asset.resolution.${episodeId}.`
const normalizedText = (value: unknown) => String(value ?? '').trim().replace(/[，。；：、,.!?！？;:「」“”"'（）()\s]/g, '').toLowerCase()

function assetStateRowRank(row: Record<string, any>) {
  return (row.imageUrl || row.image_url ? 16 : 0) + (row.finalPrompt || row.final_prompt ? 8 : 0)
    + (row.referenceImages || row.reference_images ? 4 : 0) + (row.inEpisode || row.in_episode ? 2 : 0) - Number(row.id || 0) / 1_000_000
}
// 「枪身沾土」「镜筒被袖口抹过」是这一场的临时痕迹，「枪托有磨损」属于物品固有描述；
// 都不该另建一条同主体记录，否则资产列表会长出重复条目。只有结构性变化才单独存状态。
const durableCondition = /战损|破损|损坏|断裂|报废|残缺|烧毁|焦黑|全新|完好|裂开|崩口/
export function durableStateKey(row: Record<string, any>, kind: AssetKind) {
  const state = normalizeAssetState(row, kind) as Record<string, string>
  const entries = Object.entries(state)
    .filter(([field, value]) => Boolean(value) && (field !== 'condition' || durableCondition.test(String(value))))
    .sort(([left], [right]) => left.localeCompare(right))
  return JSON.stringify(entries)
}
function scope(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  return episode
}
export function assetCategory(type: string): AssetKind {
  if (/^动物(?:\/|$)/.test(type)) return 'animals'
  if (/^物品(?:\/|$)/.test(type)) return 'items'
  if (/^系统(?:\/|$)/.test(type)) return 'systems'
  return 'props'
}
export function recordAssetAmbiguity(episodeId: number, kind: AssetKind, incoming: Record<string, unknown>, candidates: number[]) {
  const episode = scope(episodeId)
  const key = prefix(episodeId) + hash({ kind, incoming })
  const existing = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, key)).get()
  const prior = existing ? JSON.parse(existing.value) : null
  let nextRevision = (prior?.revision || 0) + 1
  if (prior?.status === 'resolved') {
    const choice = resolvedAssetChoice(episodeId, kind, incoming)
    if (choice && choice.command !== 'pending') return { key, ...prior }
    nextRevision++
  }
  if (prior?.status === 'pending' && hash(prior.candidates) === hash([...new Set(candidates)].sort((a, b) => a - b))) return { key, ...prior }
  const value = { kind, dramaId: episode.dramaId, episodeId, incoming, candidates: [...new Set(candidates)].sort((a, b) => a - b),
    status: 'pending', revision: nextRevision, previousResolution: prior?.resolution || prior?.previousResolution || null, createdAt: prior?.createdAt || new Date().toISOString() }
  db.insert(schema.appSettings).values({ key, value: JSON.stringify(value), updatedAt: new Date().toISOString() })
    .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: JSON.stringify(value), updatedAt: new Date().toISOString() } }).run()
  return { key, ...value }
}
export function listAssetResolutions(episodeId: number) {
  const episode = scope(episodeId)
  return db.select().from(schema.appSettings).where(like(schema.appSettings.key, `${prefix(episodeId)}%`)).all()
    .map(row => {
      const value = JSON.parse(row.value)
      const table = value.kind === 'characters' ? schema.characters : value.kind === 'scenes' ? schema.scenes : schema.props
      const assets = db.select().from(table).where(eq(table.dramaId, episode.dramaId)).all() as Array<Record<string, any>>
      return { key: row.key, ...value, candidateDetails: assets.filter(asset => value.candidates.includes(asset.id) && !asset.deletedAt)
        .map(asset => ({ ...asset, name: asset.name || asset.location })) }
    })
}

type IdentityDecision = { command: 'reuse' | 'create'; assetId?: number; parentAssetId?: number; note: string }

/**
 * 资产身份是数据结构问题，不是创作问题，所以用确定性规则判定，不交给人也不交给模型：
 * 同项目、同类别、稳定名称相同（或提取时已绑定同一 identityKey）就是同一主体——
 * 状态一致复用该条记录，状态不同建该主体的关联状态。描述措辞、类型细分写法、集数、
 * 站位、有无图片都只是这一次提取的文本差异，不能当成"另一个主体"的证据。
 */
export function decideAssetIdentity(row: Record<string, any>): IdentityDecision | null {
  const kind = row.kind as AssetKind
  const incoming = (row.incoming || {}) as Record<string, any>
  const candidates = ((row.candidateDetails || []) as Array<Record<string, any>>)
    .filter(candidate => !candidate.deletedAt
      && (kind === 'characters' || kind === 'scenes' || assetCategory(String(candidate.type || '')) === kind))
  if (!candidates.length) return null
  const incomingName = normalizedText(incoming.name || incoming.location)
  const nameOf = (candidate: Record<string, any>) => normalizedText(candidate.name || candidate.location)
  // 1) 提取时已绑定 identityKey 的候选最可信；2) 否则取规范化名称完全相同的候选；
  // 3) 再否则就是本次匹配给出的近似候选，按"同名主体"处理。
  const bound = incoming.identityKey ? candidates.filter(candidate => candidate.identityKey === incoming.identityKey) : []
  const sameName = incomingName ? candidates.filter(candidate => nameOf(candidate) === incomingName) : []
  const pool = bound.length ? bound : sameName.length ? sameName : candidates
  return decideWithin(kind, incoming, pool)
}

function decideWithin(kind: AssetKind, incoming: Record<string, any>, pool: Array<Record<string, any>>): IdentityDecision {
  const ranked = [...pool].sort((left, right) => assetStateRowRank(right) - assetStateRowRank(left))
  const incomingState = durableStateKey(incoming, kind)
  // 状态已在库里出现过：直接复用那条状态记录，不重复建。
  const sameState = incomingState === '[]' ? null : ranked.find(candidate => durableStateKey(candidate, kind) === incomingState)
  if (sameState) return { command: 'reuse', assetId: sameState.id, note: '同项目、同类别、同名主体且状态一致，复用已有资产并保留全部状态素材' }
  const subject = ranked[0]
  // 本次没有新的持久状态（只有临时使用痕迹，或压根没提）：就是同一主体，复用主体记录。
  if (incomingState === '[]') return { command: 'reuse', assetId: subject.id, note: '同项目、同类别、同名主体，本次没有新的持久状态，复用已有资产' }
  return { command: 'create', parentAssetId: subject.id, note: '同项目、同类别、同名主体，状态不同；创建该主体的关联状态，不创建独立主体' }
}

const resolutionTails = new Map<number, Promise<unknown>>()
/** 本集资产身份自动核对（可指定类别）；同一集的请求串行执行，避免同一记录被并发处置。 */
export function resolveEpisodeAssetsAutomatically(episodeId: number, kind?: AssetKind) {
  const previous = resolutionTails.get(episodeId) || Promise.resolve()
  const task = previous.catch(() => {}).then(() => resolvePendingAssets(episodeId, kind))
  resolutionTails.set(episodeId, task)
  void task.finally(() => { if (resolutionTails.get(episodeId) === task) resolutionTails.delete(episodeId) }).catch(() => {})
  return task
}
/** 兼容旧调用名：身份核对已完全规则化，不再调用模型。 */
export const resolveEpisodeAssetsWithAI = resolveEpisodeAssetsAutomatically
async function resolvePendingAssets(episodeId: number, kind?: AssetKind) {
  const warnings: string[] = []
  let resolved = 0
  scope(episodeId)
  // 身份判定不调模型：它只需要"同项目/同类别/同名 → 同一主体"这一条稳定规则。
  // 交给模型会让一次超时或一次不合法的工具参数把资产卡在"待确认"，用户被迫手工裁决。
  const pending = () => listAssetResolutions(episodeId).filter(row => row.status === 'pending' && (!kind || row.kind === kind))
  const settle = (row: Record<string, any>) => {
    const decision = decideAssetIdentity(row) || {
      command: 'create' as const,
      note: '没有可核对的同名候选，系统按本次提取新建独立身份，后续可在资产页合并',
    }
    resolveAssetAmbiguity(episodeId, { key: row.key, revision: row.revision, kind: row.kind, ...decision })
    resolved++
  }
  for (const row of pending()) {
    try { settle(row) } catch (error) { warnings.push(String(error)) }
  }
  // 收尾再扫一遍：revision 在此期间变化等罕见情况也不能留下"要用户确认"的记录。
  for (const row of pending()) {
    try { settle(row) } catch (error) { warnings.push(String(error)) }
  }
  return { resolved, remaining: pending().length, warnings }
}

/** 把本集所有待确认的资产身份一次处理完；供提取结束后与界面打开时自愈调用。 */
export function autoResolveEpisodeAssets(episodeId: number) {
  return resolveEpisodeAssetsAutomatically(episodeId)
}
export function resolveAssetAmbiguity(episodeId: number, raw: unknown) {
  const input = z.object({ key: z.string(), revision: z.number().int().positive(), kind: kinds,
    command: z.enum(['reuse', 'create', 'dismiss']), assetId: z.number().int().positive().optional(),
    parentAssetId: z.number().int().positive().optional(),
    note: z.string().trim().min(5).max(2000) }).strict().parse(raw)
  return db.transaction(tx => {
    const episode = scope(episodeId)
    if (!input.key.startsWith(prefix(episodeId))) throw new Error('歧义记录不属于本集')
    const stored = tx.select().from(schema.appSettings).where(eq(schema.appSettings.key, input.key)).get()
    const row = stored ? JSON.parse(stored.value) : null
    if (!row || row.status !== 'pending' || row.revision !== input.revision || row.kind !== input.kind) throw new Error('歧义记录已变化，请刷新')
    const incoming = row.incoming as Record<string, any>
    let assetId = input.command === 'reuse' ? input.assetId : undefined
    const table = input.kind === 'characters' ? schema.characters : input.kind === 'scenes' ? schema.scenes : schema.props
    let identity = { ...assetIdentityPatch(incoming, input.kind), identityKey: newAssetIdentity(episode.dramaId, input.kind, incoming, input.key) }
    if (input.parentAssetId) {
      if (!row.candidates.includes(input.parentAssetId)) throw new Error('状态主体必须来自本次身份候选')
      const parent = tx.select().from(table).where(and(eq(table.id, input.parentAssetId), eq(table.dramaId, episode.dramaId))).get()
      if (!parent || parent.deletedAt) throw new Error('状态主体不存在')
      if (input.kind !== 'characters' && input.kind !== 'scenes' && assetCategory((parent as any).type || '') !== input.kind) throw new Error('状态不能关联其他类别主体')
      identity.identityKey = parent.identityKey || newAssetIdentity(episode.dramaId, input.kind, parent)
      identity.canonicalName = parent.canonicalName || ('name' in parent ? parent.name : parent.location)
      if (!parent.identityKey) tx.update(table).set({ identityKey: identity.identityKey, canonicalName: identity.canonicalName }).where(eq(table.id, parent.id)).run()
      const variants = tx.select().from(table).where(eq(table.dramaId, episode.dramaId)).all()
        .filter(asset => !asset.deletedAt && asset.identityKey === identity.identityKey && durableStateKey(asset, input.kind) === durableStateKey(incoming, input.kind))
      if (variants.length === 1) assetId = variants[0].id
    }
    const ts = new Date().toISOString()
    if (input.command === 'reuse') {
      if (!assetId || !row.candidates.includes(assetId)) throw new Error('请选择记录中的候选身份')
      const table = input.kind === 'characters' ? schema.characters : input.kind === 'scenes' ? schema.scenes : schema.props
      const asset = tx.select().from(table).where(and(eq(table.id, assetId), eq(table.dramaId, episode.dramaId))).get()
      if (!asset || asset.deletedAt) throw new Error('资产已删除或归属不一致')
      if (input.kind !== 'characters' && input.kind !== 'scenes' && assetCategory((asset as any).type || '') !== input.kind) throw new Error('不能跨资产类别复用')
      // 只有持久状态不同才必须另存状态；「枪身沾土」这类临时痕迹不阻止复用主体。
      const incomingDurable = durableStateKey(incoming, input.kind)
      if (incomingDurable !== '[]' && incomingDurable !== durableStateKey(asset, input.kind)) throw new Error('不同状态必须创建关联状态，不能覆盖原状态')
    } else if (input.command === 'create' && !assetId) {
      if (input.kind === 'characters') assetId = tx.insert(schema.characters).values({ dramaId: episode.dramaId, ...identity,
        name: identity.canonicalName || String(incoming.name), role: incoming.role || '', description: incoming.description || '', appearance: incoming.appearance || '',
        styling: incoming.styling || '', createdAt: ts, updatedAt: ts }).returning().get()!.id
      else if (input.kind === 'scenes') assetId = tx.insert(schema.scenes).values({ dramaId: episode.dramaId, ...identity,
        location: identity.canonicalName || String(incoming.location), time: incoming.time || '', prompt: incoming.prompt || incoming.description || '',
        lighting: incoming.lighting || '', createdAt: ts, updatedAt: ts }).returning().get()!.id
      else assetId = tx.insert(schema.props).values({ dramaId: episode.dramaId, ...identity, name: identity.canonicalName || String(incoming.name),
        type: incoming.type || '', description: incoming.description || '', createdAt: ts, updatedAt: ts }).returning().get()!.id
    }
    if (input.command !== 'dismiss') {
      if (input.kind === 'characters') tx.insert(schema.episodeCharacters).values({ episodeId, characterId: assetId!, createdAt: ts }).onConflictDoNothing().run()
      else if (input.kind === 'scenes') tx.insert(schema.episodeScenes).values({ episodeId, sceneId: assetId!, createdAt: ts }).onConflictDoNothing().run()
      else tx.insert(schema.episodeProps).values({ episodeId, propId: assetId!, createdAt: ts }).onConflictDoNothing().run()
      const bindingKey = `asset.binding.${episodeId}.${input.kind}.${hash(String(incoming.name || incoming.location || '').trim())}`
      tx.insert(schema.appSettings).values({ key: bindingKey, value: JSON.stringify({ kind: input.kind, name: incoming.name || incoming.location, assetId, resolutionKey: input.key, note: input.note, at: ts }), updatedAt: ts })
        .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: JSON.stringify({ kind: input.kind, name: incoming.name || incoming.location, assetId, resolutionKey: input.key, note: input.note, at: ts }), updatedAt: ts } }).run()
    }
    const value = { ...row, status: 'resolved', revision: row.revision + 1, resolution: { command: input.command, assetId: assetId || null,
      parentAssetId: input.parentAssetId || null, note: input.note, at: ts } }
    tx.update(schema.appSettings).set({ value: JSON.stringify(value), updatedAt: ts }).where(eq(schema.appSettings.key, input.key)).run()
    return { key: input.key, ...value }
  }, { behavior: 'immediate' })
}

export function episodeAssetBinding(episodeId: number, kind: AssetKind, name: string, planUnitId?: string | null): number | null {
  if (planUnitId) {
    const scoped = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, `asset.binding.${episodeId}.unit.${hash({ planUnitId, kind, name: name.trim() })}`)).get()
    if (scoped) return Number(JSON.parse(scoped.value).assetId) || null
  }
  const row = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, `asset.binding.${episodeId}.${kind}.${hash(name.trim())}`)).get()
  return row ? Number(JSON.parse(row.value).assetId) || null : null
}

export function bindShotAssetIdentity(episodeId: number, planUnitId: string, kind: AssetKind, name: string, assetId: number, note: string) {
  const key = `asset.binding.${episodeId}.unit.${hash({ planUnitId, kind, name: name.trim() })}`
  const at = new Date().toISOString()
  const value = JSON.stringify({ planUnitId, kind, name: name.trim(), assetId, note, at })
  db.insert(schema.appSettings).values({ key, value, updatedAt: at }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedAt: at } }).run()
}

export function recordCrossCategoryIdentity(episodeId: number, raw: unknown) {
  const input = z.object({ leftKind: kinds, leftId: z.number().int().positive(), rightKind: kinds, rightId: z.number().int().positive(),
    note: z.string().trim().min(5).max(2000) }).strict().parse(raw)
  return db.transaction(tx => {
    const episode = scope(episodeId)
    if (input.leftKind === input.rightKind) throw new Error('此入口仅记录跨类别实体关系')
    for (const [kind, id] of [[input.leftKind, input.leftId], [input.rightKind, input.rightId]] as const) {
      const table = kind === 'characters' ? schema.characters : kind === 'scenes' ? schema.scenes : schema.props
      const asset = tx.select().from(table).where(eq(table.id, id)).get()
      if (!asset || asset.deletedAt || asset.dramaId !== episode.dramaId || (kind !== 'characters' && kind !== 'scenes' && assetCategory((asset as any).type || '') !== kind)) throw new Error('关联资产不存在或类别/项目不符')
    }
    const at = new Date().toISOString()
    const key = `asset.identity.${episodeId}.${hash(input)}`
    tx.insert(schema.appSettings).values({ key, value: JSON.stringify({ ...input, episodeId, dramaId: episode.dramaId, at }), updatedAt: at }).onConflictDoNothing().run()
    return { key, ...input, at }
  }, { behavior: 'immediate' })
}

export function listCrossCategoryIdentities(episodeId: number) {
  scope(episodeId)
  return db.select().from(schema.appSettings).where(like(schema.appSettings.key, `asset.identity.${episodeId}.%`)).all().map(row => ({ key: row.key, ...JSON.parse(row.value) }))
}

export function resolvedAssetChoice(episodeId: number, kind: AssetKind, incoming: Record<string, unknown>) {
  const key = prefix(episodeId) + hash({ kind, incoming })
  const row = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, key)).get()
  const value = row ? JSON.parse(row.value) : null
  if (value?.status === 'pending') return { command: 'pending', assetId: null }
  if (value?.status !== 'resolved') {
    // A shot binding identifies a name in a plan; it cannot confirm a new extraction's identity.
    return null
  }
  const choice = value.resolution as { command: string; assetId: number | null }
  if (choice.command === 'dismiss') return choice
  const episode = scope(episodeId)
  const table = kind === 'characters' ? schema.characters : kind === 'scenes' ? schema.scenes : schema.props
  const asset = choice.assetId ? db.select().from(table).where(eq(table.id, choice.assetId)).get() : null
  if (asset && !asset.deletedAt && asset.dramaId === episode.dramaId && (kind === 'characters' || kind === 'scenes' || assetCategory((asset as any).type || '') === kind)) return choice
  const reopened = { ...value, status: 'pending', revision: value.revision + 1, previousResolution: choice, resolution: null,
    reason: '原确认身份已删除或类别/项目变化，须重新确认' }
  db.update(schema.appSettings).set({ value: JSON.stringify(reopened), updatedAt: new Date().toISOString() }).where(eq(schema.appSettings.key, key)).run()
  return { command: 'pending', assetId: null }
}
