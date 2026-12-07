import { createHash } from 'node:crypto'
import { z } from 'zod'

export const assetStateSchema = z.object({
  age: z.string().optional(), time: z.string().optional(), decoration: z.string().optional(),
  usageDuration: z.string().optional(), growthStage: z.string().optional(), environment: z.string().optional(),
  condition: z.string().optional(),
})
export type AssetKind = 'characters' | 'scenes' | 'props' | 'animals' | 'items' | 'systems'
export const extractedIdentityFields = {
  canonicalName: z.string().optional().describe('稳定主体名称，不带年龄、时段、装饰、使用年限等状态后缀；不能删除本体身份特征'),
  identityKey: z.string().optional().describe('已有主体的identityKey；同主体不同状态必须复用。不同主体不能仅因同名共用此键'),
  state: assetStateSchema.optional().describe('本次源文明确的状态：人物年龄、场景时段、道具武器装饰及使用年限、动物生长期、系统环境；未知留空，禁止编造'),
}

function trimmed(value: unknown) {
  const text = String(value ?? '').trim()
  return text || undefined
}

function canonicalTime(value: unknown) {
  const text = trimmed(value)
  if (!text) return undefined
  if (/黄昏|傍晚|日落|夕阳|落日|擦黑/.test(text)) return '黄昏'
  if (/晨|清晨|早上|早晨|拂晓|黎明/.test(text) && !/黎明前/.test(text)) return '晨'
  if (/夜|晚|午夜|凌晨|黎明前/.test(text)) return '夜'
  if (/昼|白天|白日|日间|午后|下午|中午|正午|晌午/.test(text)) return '昼'
  return text
}

export function assetKindOf(row: Record<string, any>): AssetKind {
  const explicit = String(row.kind || row.assetKind || row.asset_kind || '')
  if (['characters', 'scenes', 'props', 'animals', 'items', 'systems'].includes(explicit)) return explicit as AssetKind
  if (row.location !== undefined) return 'scenes'
  if (row.role !== undefined || row.appearance !== undefined || row.styling !== undefined || row.voiceAudioUrl !== undefined || row.voice_audio_url !== undefined) return 'characters'
  const type = String(row.type || '')
  if (/^动物(?:\/|$)/.test(type)) return 'animals'
  if (/^物品(?:\/|$)/.test(type)) return 'items'
  if (/^系统(?:\/|$)/.test(type)) return 'systems'
  if (/[（(](?:\d+岁|幼年|少年|青年|中年|老年|幼体|成体|成年)[）)]$/u.test(String(row.name || ''))) return 'characters'
  return 'props'
}

/**
 * Only durable differences may form a permanent asset state. Episode-specific
 * action, current position and temporary surroundings stay in the shot plan.
 */
export function normalizeAssetState(row: Record<string, any>, kind = assetKindOf(row)): z.infer<typeof assetStateSchema> {
  const parsed = assetStateSchema.parse(row.state && typeof row.state === 'object' ? row.state : (() => {
    try { return JSON.parse(row.assetState || row.asset_state || '{}') } catch { return {} }
  })())
  const suffix = String(row.name || row.location || '').match(/[（(]([^（）()]+)[）)]$/u)?.[1] || ''
  const inferred = { ...parsed }
  if (!inferred.age && /^\d+岁$|^(幼年|少年|青年|中年|老年)$/.test(suffix)) inferred.age = suffix
  if (!inferred.growthStage && /^(幼体|成体|成年)$/.test(suffix)) inferred.growthStage = suffix
  if (!inferred.time && /^(夜晚|白天|黄昏|清晨)$/.test(suffix)) inferred.time = suffix
  if (!inferred.condition && /^(战损|全新)$/.test(suffix)) inferred.condition = suffix

  const allowed: Record<AssetKind, Array<keyof typeof assetStateSchema.shape>> = {
    characters: ['age', 'growthStage', 'decoration', 'condition'],
    scenes: ['time'],
    props: ['decoration', 'usageDuration', 'condition'],
    animals: ['growthStage', 'condition'],
    items: ['decoration', 'usageDuration', 'condition'],
    systems: ['environment', 'condition'],
  }
  const state: z.infer<typeof assetStateSchema> = {}
  for (const field of allowed[kind]) {
    const value = field === 'time' ? canonicalTime(inferred[field]) : trimmed(inferred[field])
    if (value) state[field] = value
  }
  return state
}

export function parseAssetState(row: Record<string, any>): z.infer<typeof assetStateSchema> {
  return normalizeAssetState(row)
}

export function canonicalAssetName(value: unknown): string {
  return String(value || '').trim().replace(/^@+/, '').replace(/\s+/g, ' ')
    .replace(/[（(](?:\d+岁|幼年|少年|青年|中年|老年|幼体|成体|成年|夜晚|白天|黄昏|清晨|战损|全新|旧版|新版|主角|配角)[）)]$/u, '').trim()
}

export function stateKey(row: Record<string, any>, kind?: AssetKind): string {
  const state = normalizeAssetState(row, kind)
  if (!state.time && row.time) state.time = String(row.time)
  if (state.time) state.time = canonicalTime(state.time)
  return JSON.stringify(Object.entries(state).filter(([, value]) => value?.trim()).sort(([a], [b]) => a.localeCompare(b)))
}

export function assetIdentityPatch(row: Record<string, any>, explicitKind?: AssetKind) {
  const name = canonicalAssetName(row.canonicalName || row.name || row.location)
  const kind = explicitKind || assetKindOf(row)
  const state = normalizeAssetState(row, kind)
  if (kind === 'scenes' && row.time && !state.time) state.time = canonicalTime(row.time)
  return { canonicalName: name, ...(row.identityKey ? { identityKey: String(row.identityKey) } : {}), assetState: JSON.stringify(state) }
}

export function assetIdentityInput<T extends Record<string, any>>(row: T, kind?: AssetKind) {
  return { ...row, state: normalizeAssetState(row, kind || assetKindOf(row)) }
}

export function preserveAssetIdentity(existing: Record<string, any>, incoming: Record<string, any>, kind?: AssetKind) {
  const next = assetIdentityPatch(incoming, kind)
  next.canonicalName = existing.canonicalName || canonicalAssetName(existing.name || existing.location)
  if (existing.assetState && (stateKey(existing, kind) === stateKey(incoming, kind) || (stateKey(incoming, kind) === '[]'))) next.assetState = existing.assetState
  return next
}

export function newAssetIdentity(dramaId: number, kind: string, row: Record<string, any>, discriminator = '') {
  const canonical = canonicalAssetName(row.canonicalName || row.name || row.location)
  const normalizedType = String(row.type || '').trim().replace(/^(道具|动物|物品|系统)\//, '').replace(/\s+/g, ' ')
  const stableSubject = kind === 'characters'
    ? [row.role || '']
    : kind === 'scenes'
      ? []
      : [normalizedType]
  return `asset-${createHash('sha256').update(JSON.stringify([dramaId, kind, canonical, stableSubject, discriminator])).digest('hex').slice(0, 24)}`
}

export function legacyAssetIdentity(row: Record<string, any>, table: string) {
  const input = { ...row, assetState: row.asset_state, canonicalName: row.canonical_name, identityKey: row.identity_key }
  const canonical = row.canonical_name || canonicalAssetName(row.name || row.location)
  const signature = JSON.stringify([row.drama_id, canonical, stateKey(input),
    ...(table === 'characters' ? [row.role, row.description, row.appearance, row.styling]
      : table === 'scenes' ? [row.prompt, row.lighting] : [row.type, row.description])])
  return { input, canonical, signature }
}

export function assetStateLabel(row: Record<string, any>): string {
  return Object.values(parseAssetState(row)).filter(Boolean).join(' · ') || String(row.time || '')
}

export const assetIdentityContract = '名称只写稳定主体名，年龄、时间、装饰、使用年限/时间、生长期、环境及损坏状态写state，不拼进名称。同一主体不同状态复用identityKey、分别保存状态参考图；不能覆盖其他状态。同名不等于同主体，身份和状态都相同才复用。优先读取已有资产，规范名不得抹掉区别不同主体的真实身份特征（例如不同所有者的武器）。未知年龄/年限保持未知，不猜数字。'
