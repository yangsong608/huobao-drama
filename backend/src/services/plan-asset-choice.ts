/**
 * 落镜期同名资产记录的确定性选择（纯函数，不碰数据库）。
 * 同名多条是同一主体的「状态记录」，不是要交给用户裁决的身份歧义。
 */
export type PlanAssetKind = 'characters' | 'props'

export interface PlanAssetCandidate {
  id: number
  name?: string | null
  canonicalName?: string | null
  identityKey?: string | null
  imageUrl?: string | null
  finalPrompt?: string | null
  referenceImages?: string | null
}

export interface PlanAssetResolution {
  assetId?: number
  candidates: number[]
  /** 存在多条同名记录或冲突绑定，系统已按确定性规则选定。 */
  ambiguity: boolean
  source: 'binding' | 'exact' | 'near' | 'none'
  note: string
}

export function normalizePlanAssetName(raw: string | null | undefined): string {
  return String(raw ?? '').trim().replace(/^@+/, '')
}

function comparableName(row: PlanAssetCandidate): string {
  return String(row.canonicalName || row.name || '').trim()
}

function baseName(name: string): string {
  return name.replace(/[（(][^）)]*[）)]/g, '').trim() || name
}

/** 分值只用于同一主体内的记录排序，不用它判定身份是否相同。 */
export function planAssetScore(row: PlanAssetCandidate, usedIds: Set<number>): number {
  return (usedIds.has(row.id) ? 64 : 0)
    + (row.imageUrl ? 32 : 0)
    + (row.finalPrompt ? 16 : 0)
    + (row.referenceImages ? 8 : 0)
    - Number(row.id || 0) / 1_000_000
}

export function choosePlanAsset(
  candidates: PlanAssetCandidate[],
  usedIds: Set<number>,
  boundIds: number[] = [],
  name = '',
): PlanAssetResolution {
  const bound = [...new Set(boundIds.filter(id => Number.isFinite(id) && id > 0))]
  const exact = name ? candidates.filter(row => comparableName(row) === name) : []
  const near = name ? candidates.filter(row => baseName(comparableName(row)) === baseName(name)) : []
  const pool = exact.length ? exact : near
  if (!pool.length) {
    // 指向已删除/失效资产的旧绑定不再阻断落镜；能按名字找到主体就继续。
    return { candidates: candidates.map(row => row.id), ambiguity: false, source: 'none',
      note: '没有匹配的资产记录，按未绑定资产落镜' }
  }
  // 同一 identityKey 的多条记录是同一主体的不同状态：绑定只是弱信号，
  // 本集关联、参考图、定稿决定哪条是主体。不同身份同名时，绑定才是强信号。
  const sameSubject = pool.length > 1 && pool.every(row => row.identityKey && row.identityKey === pool[0].identityKey)
  const bindingBonus = sameSubject ? 8 : 64
  const score = (row: PlanAssetCandidate) => planAssetScore(row, usedIds) + (bound.includes(row.id) ? bindingBonus : 0)
  const sorted = [...pool].sort((left, right) => {
    const diff = score(right) - score(left)
    return diff !== 0 ? diff : left.id - right.id
  })
  const chosen = sorted[0]
  const source: PlanAssetResolution['source'] = bound.includes(chosen.id) ? 'binding' : (exact.length ? 'exact' : 'near')
  const ambiguity = sorted.length > 1
  const note = ambiguity
    ? `同名主体有 ${sorted.length} 条记录（${sorted.map(row => row.id).join('、')}），已按本集关联/参考图/定稿确定性选用 #${chosen.id}；无需人工确认`
    : `按已确认身份或唯一同名记录选用 #${chosen.id}`
  return { assetId: chosen.id, candidates: sorted.map(row => row.id), ambiguity, source, note }
}
