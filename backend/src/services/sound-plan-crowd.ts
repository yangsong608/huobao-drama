/**
 * 群众在场依据的单一权威判定，以及声音计划 summary 的交付声明净化。
 *
 * 背景（两处真实缺陷）：
 * 1. `storyboard-sound-design.ts` 的 crowd 兜底用宽泛关键词扫场景文本，
 *    「摊开双手」命中「摊」就会凭空补一条 crowd。群众在场是业务事实，
 *    只能来自剧本原文或分镜计划的在场主体，不能由系统猜。
 * 2. 声音计划的 cue 类型里没有 dialogue，对白由配音环节交付；但 summary
 *    会写「对白逐字沿用剧本原文，不新增、不改写」，声称自己交付了逐字对白。
 *
 * 这里只做确定性派生与净化：没有依据的 crowd 一律不成立，声称交付对白的
 * 表述改写为「对白由配音环节交付」。所有消费点共用这一份判定。
 */
import { and, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getPlanDocument } from './storyboard-plan-document.js'

/** 明确的群众主体词；地点词（街、庙会、广场、摊位）不构成在场依据。 */
const CROWD_SUBJECT_RE = /(人群|群众|围观者|围观人群|围观群众|看客|宾客|观众|观众席|路人|行人|众人|人潮|人流|村民|居民|士兵|学生|记者|摊贩|食客|香客|乘客|随从|部下|保镖|看热闹的人|满座)/
/** 同子句内的否定表达：写明没有这些人，就不构成依据。 */
const CROWD_NEGATION_RE = /(没有|并无|毫无|不见|空无|四下无人|无)[^，。；;、！？\n]{0,6}(人群|群众|围观|看客|宾客|观众|路人|行人|众人|人潮|人流|村民|居民|士兵|学生|记者|摊贩|食客|香客|乘客|随从|部下|保镖|人影|人烟|一人|旁人)/
/** 剧本对白行：角色（状态）：台词。群众主体词出现在台词里不构成在场依据。 */
const DIALOGUE_LINE_RE = /^\s*[^\s△#|｜]{1,24}(（[^）]*）)?\s*[：:]/
const ACTION_LINE_RE = /^\s*(△|▲|[-*])\s*/

export interface CrowdEvidenceShot {
  shotId: string
  sceneLabel?: string | null
  sourceExcerpt?: string | null
  reason?: string | null
  subject?: string | null
  castOnScreen?: unknown
  castOffScreen?: unknown
}

export interface CrowdEvidence {
  /** planShotId -> 原文依据引用（为空表示无依据） */
  byShot: Map<string, string[]>
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function namesOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => textOf(item).trim()).filter(Boolean)
  const single = textOf(value).trim()
  return single ? [single] : []
}

function clauses(value: string): string[] {
  return String(value || '')
    .split(/[，。；;、！？!?\n]/)
    .map(item => item.trim())
    .filter(Boolean)
}

function findCrowdEvidence(value: string): string | null {
  for (const clause of clauses(value)) {
    if (!CROWD_SUBJECT_RE.test(clause)) continue
    if (CROWD_NEGATION_RE.test(clause)) continue
    return clause.slice(0, 60)
  }
  return null
}

/** 只取剧本里的在场描述：场头与动作行；对白行不作为群众在场依据。 */
export function crowdEvidenceFromScript(script: string, sceneKey: string): string[] {
  const normalized = String(script || '').replace(/\r\n?/g, '\n')
  if (!normalized.trim()) return []
  const lines = normalized.split('\n')
  const headers: number[] = []
  lines.forEach((line, index) => {
    if (/^#{1,4}\s*(S\s*\d+|第\s*\d+\s*场)/i.test(line.trim())) headers.push(index)
  })
  if (!headers.length) return findCrowdEvidenceInLines(lines)
  const target = headers.findIndex((index) => {
    const header = lines[index] || ''
    const first = header.replace(/^#+\s*/, '').split(/[|｜]/)[0]?.trim() || ''
    const s = first.match(/\bS\s*0*(\d+)\b/i)
    if (s) return `S${String(Number(s[1])).padStart(2, '0')}` === sceneKey
    const cn = first.match(/第\s*(\d+)\s*场/)
    return cn ? `第${Number(cn[1])}场` === sceneKey : false
  })
  if (target < 0) return []
  const start = headers[target]
  const end = target + 1 < headers.length ? headers[target + 1] : lines.length
  return findCrowdEvidenceInLines(lines.slice(start, end))
}

function findCrowdEvidenceInLines(lines: string[]): string[] {
  const found: string[] = []
  for (const raw of lines) {
    const line = String(raw || '').trim()
    if (!line) continue
    const isHeader = /^#{1,4}\s/.test(line)
    const isAction = ACTION_LINE_RE.test(line)
    // 非场头、非动作行按对白行处理：台词里的「众人」不构成在场依据。
    if (!isHeader && !isAction && DIALOGUE_LINE_RE.test(line)) continue
    const evidence = findCrowdEvidence(line)
    if (evidence && !found.includes(evidence)) found.push(evidence)
  }
  return found
}

/**
 * 派生每个计划镜的群众在场依据：分镜计划的在场主体字段优先，
 * 其次是本镜原文摘录，最后是同场次剧本的在场描述。
 */
export function deriveCrowdEvidence(input: {
  script?: string | null
  shots: CrowdEvidenceShot[]
}): CrowdEvidence {
  const byShot = new Map<string, string[]>()
  const script = textOf(input.script)
  const sceneCache = new Map<string, string[]>()
  for (const shot of input.shots || []) {
    const evidence: string[] = []
    for (const name of [...namesOf(shot.castOnScreen), ...namesOf(shot.castOffScreen), ...namesOf(shot.subject)]) {
      const hit = findCrowdEvidence(name)
      if (hit && !evidence.includes(hit)) evidence.push(`在场主体：${hit}`)
    }
    // 原文摘录可能是台词行（「郑铎（摊开双手）：你们众人别管我」），按行判定，
    // 台词里的群众词不构成在场依据。
    for (const hit of findCrowdEvidenceInLines([
      textOf(shot.sourceExcerpt),
      textOf(shot.reason),
    ])) {
      if (!evidence.includes(hit)) evidence.push(hit)
    }
    const sceneKey = textOf(shot.sceneLabel).trim()
    if (!evidence.length && sceneKey) {
      if (!sceneCache.has(sceneKey)) sceneCache.set(sceneKey, crowdEvidenceFromScript(script, sceneKey))
      for (const hit of sceneCache.get(sceneKey) || []) {
        if (!evidence.includes(hit)) evidence.push(hit)
      }
    }
    byShot.set(shot.shotId, evidence)
  }
  return { byShot }
}

/** cue 覆盖区间内至少一个计划镜有依据，crowd 才成立。 */
export function crowdCueSupported(
  evidence: CrowdEvidence,
  fromShotId: string | null | undefined,
  toShotId: string | null | undefined,
): boolean {
  if (!fromShotId || !toShotId) return false
  const keys = [...evidence.byShot.keys()]
  const from = keys.indexOf(fromShotId)
  const to = keys.indexOf(toShotId)
  if (from < 0 || to < 0) return false
  for (let index = Math.min(from, to); index <= Math.max(from, to); index += 1) {
    if ((evidence.byShot.get(keys[index]) || []).length) return true
  }
  return false
}

/** summary 是否声明不设 crowd。 */
export function summaryDeclaresNoCrowd(summary: string): boolean {
  const value = String(summary || '')
  if (!/crowd|群众|人群/.test(value)) return false
  return /(删除|移除|去掉|不设|不含|不再|无)[^。；;]{0,40}(crowd|群众|人群)|(crowd|群众|人群)[^。；;]{0,40}(删除|移除|去掉|不设|不再)/.test(value)
}

const DIALOGUE_SUBJECT_RE = /(对白|台词)/
/** 声称「声音计划交付/保留逐字对白」的措辞；不含「保留」这类会误伤 BGM 子句的泛词。 */
const DIALOGUE_DELIVERY_RE = /(逐字|原文|沿用|不改写|不新增|未改写|未新增)/
const DIALOGUE_REPLACEMENT = '对白由配音环节按剧本原文逐字交付，声音计划不承载对白线索，只标注对白窗避让'
/** 自修留痕标记；已带标记的 summary 视为已处理，保证读取期自愈幂等。 */
export const SELF_HEAL_MARK = '系统自修'

export interface SanitizedSummary {
  summary: string
  changed: boolean
  notes: string[]
}

/**
 * summary 只能声明声音线索范围内的交付。声称「对白逐字沿用剧本原文」属于
 * 越权声明（cue 类型里没有 dialogue），改写为配音环节交付并留痕。
 *
 * 只剥离「对白/台词 + 交付措辞」的子句，其余内容原样保留；
 * 紧跟在被剥离子句后的「未改写、未新增」这类无主语续写一并剥离。
 */
export function sanitizeSoundPlanSummary(raw: string, limit = 2000): SanitizedSummary {
  const value = String(raw || '')
  if (!value.trim()) return { summary: value, changed: false, notes: [] }
  // 幂等：已自修过的 summary 不再重复改写、也不再追加留痕。
  if (value.includes(SELF_HEAL_MARK) || value.includes(DIALOGUE_REPLACEMENT)) {
    return { summary: value, changed: false, notes: [] }
  }
  const sentences = value.split(/([。；;])/)
  let changed = false
  const rebuilt = sentences.map((sentence, index) => {
    // 偶数位是正文，奇数位是分隔符。
    if (index % 2 === 1 || !sentence.trim()) return sentence
    const clauses = sentence.split(/([，、])/)
    let inDialogueClaim = false
    let dropped = false
    const kept: string[] = []
    for (let cursor = 0; cursor < clauses.length; cursor += 2) {
      const clause = clauses[cursor] || ''
      const separator = clauses[cursor + 1] || ''
      const claimsDialogue = DIALOGUE_SUBJECT_RE.test(clause) && DIALOGUE_DELIVERY_RE.test(clause)
      // 已被剥离的对白声明，其后的「未改写」「未新增」等无主语续写一并剥离。
      const continuesClaim = inDialogueClaim
        && !DIALOGUE_SUBJECT_RE.test(clause)
        && DIALOGUE_DELIVERY_RE.test(clause)
      if (claimsDialogue || continuesClaim) {
        dropped = true
        if (claimsDialogue) inDialogueClaim = true
        continue
      }
      if (DIALOGUE_SUBJECT_RE.test(clause)) inDialogueClaim = false
      kept.push(clause, separator)
    }
    if (!dropped) return sentence
    changed = true
    const body = kept.join('').replace(/[，、]+$/, '').trim()
    return body ? `${body}，${DIALOGUE_REPLACEMENT}` : DIALOGUE_REPLACEMENT
  }).join('')
  if (!changed) return { summary: value, changed: false, notes: [] }
  const notes = ['已改写「声音计划交付逐字对白」的越权声明']
  const suffix = `（${SELF_HEAL_MARK}：${notes.join('；')}）`
  const merged = `${rebuilt.replace(/[；;。]+$/, '')}；${suffix}`
  return { summary: merged.slice(0, limit), changed: true, notes }
}

export interface SoundPlanCrowdContext {
  evidence: CrowdEvidence
  summary: string
  declaresNoCrowd: boolean
}

/** 按 planId 载入群众在场依据；计划不可读时返回空依据（crowd 一律不成立）。 */
export function loadCrowdContext(planId: number, summary = ''): SoundPlanCrowdContext {
  const view = (() => {
    try {
      return getPlanDocument(planId)
    } catch {
      return null
    }
  })()
  const shots = (view?.document.layers.shotPlan.shots || []) as CrowdEvidenceShot[]
  const script = view
    ? db.select({ script: schema.episodes.scriptContent, content: schema.episodes.content })
      .from(schema.episodes)
      .where(and(eq(schema.episodes.id, view.episode_id)))
      .get()
    : null
  return {
    evidence: deriveCrowdEvidence({
      script: script?.script || script?.content || '',
      shots,
    }),
    summary,
    declaresNoCrowd: summaryDeclaresNoCrowd(summary),
  }
}

export interface CrowdCueLike {
  kind: string
  planShotId?: string | null
  toPlanShotId?: string | null
}

/** 兼容 planJson（snake_case）与 sound_cues 行（camelCase）两种线索形态。 */
export interface StoredCrowdCueLike {
  kind: string
  planShotId?: string | null
  toPlanShotId?: string | null
  plan_shot_id?: string | null
  to_plan_shot_id?: string | null
}

function normalizeCue<T extends StoredCrowdCueLike>(cue: T): T & CrowdCueLike {
  return {
    ...cue,
    planShotId: cue.planShotId ?? cue.plan_shot_id ?? null,
    toPlanShotId: cue.toPlanShotId ?? cue.to_plan_shot_id ?? null,
  }
}

/**
 * 过滤无依据的 crowd：summary 声明不设，或覆盖区间没有任何群众在场依据。
 * 返回保留的线索与被移除的条数，供调用方留痕。
 */
export function filterUnsupportedCrowd<T extends StoredCrowdCueLike>(
  cues: T[],
  context: { evidence: CrowdEvidence; declaresNoCrowd: boolean },
): { kept: T[]; removed: T[] } {
  const kept: T[] = []
  const removed: T[] = []
  for (const raw of cues) {
    const cue = normalizeCue(raw)
    if (cue.kind !== 'crowd') {
      kept.push(raw)
      continue
    }
    if (context.declaresNoCrowd || !crowdCueSupported(context.evidence, cue.planShotId, cue.toPlanShotId)) {
      removed.push(raw)
      continue
    }
    kept.push(raw)
  }
  return { kept, removed }
}

export interface HealedSoundPlan<T> {
  summary: string
  cues: T[]
  removedCrowd: number
  notes: string[]
}

/**
 * 单条线索的生成/入轨守卫：无群众在场依据的 crowd 不得生成素材或加入音轨。
 * 返回可执行的拒绝原因；依据成立或非 crowd 时返回 null。
 */
export function unsupportedCrowdReason(cue: {
  kind: string
  planId: number
  planShotId?: string | null
  toPlanShotId?: string | null
}): string | null {
  if (cue.kind !== 'crowd') return null
  const row = db.select({ planJson: schema.soundPlans.planJson })
    .from(schema.soundPlans)
    .where(eq(schema.soundPlans.id, cue.planId))
    .get()
  let planId: number | null = null
  let summary = ''
  try {
    const parsed = JSON.parse(row?.planJson || '{}')
    planId = Number(parsed.planId) || null
    summary = String(parsed.summary || '')
  } catch {
    planId = null
  }
  const context = planId
    ? loadCrowdContext(planId, summary)
    : { evidence: { byShot: new Map<string, string[]>() }, declaresNoCrowd: summaryDeclaresNoCrowd(summary) }
  if (!context.declaresNoCrowd && crowdCueSupported(context.evidence, cue.planShotId, cue.toPlanShotId)) {
    return null
  }
  return '该群众声线索在剧本与分镜计划中没有群众在场依据，已由系统自修停用；请重新生成声音计划。'
}

/**
 * 读取期自愈：历史计划里残留的无依据 crowd 与越权对白声明，在任何消费点
 * （抽屉、生成、混音、合审、审核岗位输入）都按同一判定过滤/改写，不改用户库。
 */
export function healSoundPlanForRead<T extends StoredCrowdCueLike>(input: {
  planId: number | null | undefined
  summary: string
  cues: T[]
}): HealedSoundPlan<T> {
  const summary = String(input.summary || '')
  const context = input.planId
    ? loadCrowdContext(Number(input.planId), summary)
    : { evidence: { byShot: new Map<string, string[]>() }, declaresNoCrowd: summaryDeclaresNoCrowd(summary) }
  const { kept, removed } = filterUnsupportedCrowd(input.cues, context)
  const sanitized = sanitizeSoundPlanSummary(summary)
  const notes: string[] = []
  if (removed.length) notes.push(`已按群众在场依据移除 ${removed.length} 条无依据的 crowd 线索`)
  notes.push(...sanitized.notes)
  return {
    summary: sanitized.summary,
    cues: kept,
    removedCrowd: removed.length,
    notes,
  }
}
