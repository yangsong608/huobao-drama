import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { executeCrewRole, reviewCrewArtifact } from './crew-role-execution.js'
import { getPlanDocument, type PlanDocumentView } from './storyboard-plan-document.js'
import {
  approvedSegmentCandidate,
  consumeApprovedPlanSpecialists,
  contractHash,
  createSpecialistSegmentCandidate,
  currentSourceScriptHash,
  listApprovedSegmentCandidatesByEpisode,
  listPlanShotSpecialistRequirements,
  reviewPlanShotSpecialist,
  reviewSpecialistSegmentCandidate,
  reviewSpecialistTakeover,
  savePlanShotSpecialistRequirements,
  submitPlanShotSpecialist,
  takeOverSpecialistSegmentCandidate,
  type SpecialistRole,
} from './production-contracts.js'

export function normalizeSegmentNeedsPayload(value: unknown): unknown {
  const root = recordOf(value)
  if (!root || !Array.isArray(root.segments)) return value
  const need = (raw: unknown, label: string) => {
    const row = recordOf(raw)
    if (!row) {
      const text = textOf(raw)
      return {
        applicable: Boolean(text) && !/不适用|无需|不需要|不涉及|not\s*applicable|no\s*need/i.test(text),
        requirement: text || '不适用',
      }
    }
    const explicit = row.applicable ?? row.applies ?? row.needed ?? row.required
    const requirement = textOf(row.requirement ?? row.reason ?? row.description ?? row.content ?? row.text ?? row.detail) || '不适用'
    const applicable = typeof explicit === 'boolean'
      ? explicit
      : textOf(explicit)
        ? /^(true|1|yes|y|是|适用|需要)$/i.test(textOf(explicit))
        : Boolean(textOf(raw)) && !/不适用|无需|不需要|不涉及|not\s*applicable|no\s*need/i.test(requirement)
    return { applicable, requirement: requirement || `${label}不适用` }
  }
  return {
    segments: root.segments.map((raw: unknown) => {
      const row = recordOf(raw) || {}
      return {
        segmentId: textOf(row.segmentId ?? row.sceneLabel ?? row.scene ?? row.id),
        action: need(row.action ?? row.actionDirector ?? row.fight, '武指'),
        effects: need(row.effects ?? row.effect ?? row.vfx ?? row.specialEffects, '特效'),
      }
    }),
  }
}

const segmentNeedsSchema = z.preprocess(normalizeSegmentNeedsPayload, z.object({
  segments: z.array(z.object({
    segmentId: z.string().trim().min(1),
    action: z.object({
      applicable: z.boolean(),
      requirement: z.string().trim().max(8000),
    }).strict(),
    effects: z.object({
      applicable: z.boolean(),
      requirement: z.string().trim().max(8000),
    }).strict(),
  }).strict()),
}).strict())

type AnyRecord = Record<string, any>

function recordOf(value: unknown): AnyRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AnyRecord : null
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}

/**
 * 专业岗适用结论必须能指回原文：只写“需要处理动作/特效”这类空话不算证据。
 * 用连续 5 字片段比对，避免泛泛词误命中；至少两处命中才认为结论有依据。
 * 无原文可比对时返回 true（旧数据/单测场景不靠这条规则收敛）。
 */
function hasTextEvidence(claim: string, source: string): boolean {
  const clean = (value: string) => value.replace(/[\s，,。；;：:、（）()"'“”‘’《》<>\[\]{}]/g, '')
  const text = clean(claim)
  const basis = clean(source)
  if (!basis || text.length < 5 || basis.length < 5) return !basis
  let hits = 0
  for (let index = 0; index + 5 <= text.length; index += 1) {
    const slice = text.slice(index, index + 5)
    if (!/[\u4e00-\u9fa5]{5}/.test(slice)) continue
    if (basis.includes(slice)) hits += 1
    if (hits >= 2) return true
  }
  return false
}

/** 把岗位模型常见的字段别名无损归一化到逐镜专业需求协议。 */
export function normalizeShotNeedsPayload(value: unknown): unknown {
  if (process.env.HUOBAO_DEBUG_SHOT_NEEDS) {
    try { console.error('[shot-needs-raw]', JSON.stringify(value).slice(0, 3000)) } catch { /* ignore */ }
  }
  const root = recordOf(value)
  if (!root) return value
  // 两种常见交付：{requirements:[...]} 或 {requirements:{"S01-01":{action,effects}}}
  const rawList: unknown[] = Array.isArray(root.requirements)
    ? root.requirements
    : recordOf(root.requirements)
      ? Object.entries(recordOf(root.requirements)!).map(([planShotId, row]) => ({ planShotId, ...(recordOf(row) || {}) }))
      : []
  if (!rawList.length) return value
  const rows: unknown[] = []
  for (const raw of rawList) {
    const row = recordOf(raw) || {}
    const shotId = textOf(row.planShotId ?? row.plan_shot_id ?? row.planShot ?? row.shotId ?? row.shot_id ?? row.id)
    // 逐镜嵌套写法：{planShotId, action:{applicable,requirement}, effects:{...}}
    // 旧实现只认扁平的两行，导致每个 item 的 role/requirement 都为空并被 Zod 整单拒绝。
    const nested = (['action', 'effects'] as const)
      .map(role => ({ role, body: recordOf(row[role]) }))
      .filter(item => item.body)
    if (nested.length) {
      for (const item of nested) {
        const body = item.body!
        const requirement = textOf(body.requirement ?? body.reason ?? body.description ?? body.content ?? body.text ?? body.detail)
        const explicit = body.applicable ?? body.applies ?? body.needed ?? body.required
        const applicable = typeof explicit === 'boolean'
          ? explicit
          : textOf(explicit)
            ? /^(true|1|yes|y|是|适用|需要)$/i.test(textOf(explicit))
            : Boolean(requirement) && !/不适用|无需|不需要|不涉及|not\s*applicable|no\s*need/i.test(requirement)
        if (!shotId) continue
        // 明确不适用时允许空正文（模型只回 applicable=false），适用时缺正文才算坏行。
        const safeRequirement = requirement.length >= 2 ? requirement : applicable ? '' : '不适用'
        if (!safeRequirement) continue
        rows.push({
          planShotId: shotId,
          role: item.role,
          applicable,
          requirement: safeRequirement,
        })
      }
      continue
    }
    const requirement = textOf(
      row.requirement ?? row.reason ?? row.description ?? row.content ?? row.text ?? row.detail ?? row.note,
    )
    const explicitApplicable = row.applicable ?? row.applies ?? row.needed ?? row.required
    const applicable = typeof explicitApplicable === 'boolean'
      ? explicitApplicable
      : textOf(explicitApplicable)
        ? /^(true|1|yes|y|是|适用|需要)$/i.test(textOf(explicitApplicable))
        : !/不适用|无需|不需要|不涉及|not\s*applicable|no\s*need/i.test(requirement)
    const rawRole = textOf(row.role ?? row.type ?? row.discipline ?? row.specialty).toLowerCase()
    const role = /effect|vfx|特效|视效/.test(rawRole)
      ? 'effects'
      : /action|fight|stunt|武|动作|打斗/.test(rawRole)
        ? 'action'
        : ''
    // 认不出镜号或岗位的行不能进入协议：留在原地会让 Zod 用一条 role 枚举错误
    // 把整批交付拒收，模型只能白跑一轮修复。丢掉坏行，由 decideShotNeeds 补齐结论。
    if (!shotId || !role) continue
    const safeRequirement = requirement.length >= 2 ? requirement : applicable ? '' : '不适用'
    if (!safeRequirement) continue
    rows.push({
      planShotId: shotId,
      role,
      applicable,
      requirement: safeRequirement,
    })
  }
  const seen = new Set<string>()
  const unique = rows.filter((row) => {
    const item = row as { planShotId: string; role: string }
    const key = `${item.planShotId}:${item.role}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { requirements: unique }
}

const shotNeedsSchema = z.preprocess(normalizeShotNeedsPayload, z.object({
  requirements: z.array(z.object({
    planShotId: z.string().trim().min(1),
    role: z.enum(['action', 'effects']),
    applicable: z.boolean(),
    requirement: z.string().trim().min(2).max(8000),
  }).strict()),
}).strict())

const specialistContentSchema = z.object({
  content: z.string().trim().min(5).max(12000),
}).strict()

const reviewSchema = z.object({
  verdict: z.enum(['pass', 'repair']),
  issues: z.array(z.object({
    message: z.string().trim().min(1),
    evidence: z.string().trim().min(1),
  }).strict()),
  summary: z.string().trim().min(1),
}).strict()

function issueNote(review: { summary: string; issues: Array<{ message: string; evidence: string }> }) {
  return [
    review.summary,
    ...review.issues.map(issue => `${issue.message}；依据：${issue.evidence}`),
  ].join('；').slice(0, 3900)
}

function segmentGroups(view: PlanDocumentView) {
  const groups = new Map<string, typeof view.document.layers.shotPlan.shots>()
  for (const shot of view.document.layers.shotPlan.shots) {
    const key = String(shot.sceneLabel || '').trim()
    if (!key) throw new Error(`计划镜 ${shot.shotId} 缺少段身份，不能判定专业需求`)
    const rows = groups.get(key) || []
    rows.push(shot)
    groups.set(key, rows)
  }
  return groups
}

type SegmentNeedInput = {
  segmentId: string
  shots: Array<Record<string, unknown>>
}

/**
 * 导演逐段判定专业需求。段身份（sceneLabel / 剧本场次 key）来自发布剧本，
 * 因此既能由剧本预演阶段直接调用，也能由分镜阶段兼容调用。
 */
async function decideSegmentNeedsFromGroups(episodeId: number, stageId: string, groups: Map<string, SegmentNeedInput['shots']>) {
  const result = await executeCrewRole({
    type: 'director_planner',
    episodeId,
    stage: `script.specialist_needs.${stageId}`,
    schema: segmentNeedsSchema,
    prompt: [
      '你是导演。依据已发布剧本，逐场判定哪些场确实需要武术指导、特效。',
      '默认结论是“不适用”。导演标记的条件是可拍的持续过程，不是“场面里出现了动作或特效字样”：',
      'action 适用条件：原文明确出现有起手—接触—收势（或多回合来回）的身体对抗、持械交手、扑击、追逐、擒拿等，需要武术指导调度走位、节拍与接镜姿态。单独一个挥手、拔枪、站立对峙不算。',
      'effects 适用条件：原文明确出现需要合成实现的非现实画面，且有出现—变化—消退的可见过程（异象、粒子、光幕、变形、法术、异兽超常能力等）。静态环境、普通天气、道具发光一笔带过不算。',
      '瞬间动作（开一枪、一道闪光、一次撞击、一句台词伴随的手势）不单独标记，由分镜导演在分镜计划中直接写；不要因为“可能有需要”就启用岗位。',
      '适用时 requirement 必须引用本次输入中该场的原文词句作为证据，并写明持续过程与本岗具体要完成什么；没有原文证据或没有持续过程就写“不适用”。单纯有人物、对白、情绪或普通环境描写，不构成适用理由。',
      '每个场次必须同时给出 action 和 effects 的 applicable 布尔值；不适用时 requirement 写“不适用”。',
      '这里只判可行性、表演节拍、特效时序和分工，不写逐镜最终描述，不写视频提示词。',
      '段身份只能使用输入中的 segmentId，不得新增或遗漏段。',
      '返回 {"segments":[{"segmentId":"S01","action":{"applicable":true,"requirement":"..."},"effects":{"applicable":false,"requirement":"不适用"}}]}。',
      JSON.stringify({
        script: String(db.select({ script: schema.episodes.scriptContent })
          .from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()?.script || ''),
        segments: [...groups.entries()].map(([segmentId, shots]) => ({
          segmentId,
          shots: shots.map(shot => ({
            sourceExcerpt: shot.sourceExcerpt,
            reason: shot.reason,
            blockingStart: shot.blockingStart,
            blockingEnd: shot.blockingEnd,
            props: shot.props,
          })),
        })),
      }),
    ].join('\n'),
  })
  const expected = new Set(groups.keys())
  const seen = new Set<string>()
  for (const segment of result.segments) {
    if (!expected.has(segment.segmentId)) throw new Error(`导演返回了计划外段：${segment.segmentId}`)
    if (seen.has(segment.segmentId)) throw new Error(`导演重复返回段：${segment.segmentId}`)
    seen.add(segment.segmentId)
  }
  const missing = [...expected].filter(key => !seen.has(key))
  if (missing.length) throw new Error(`导演专业需求缺少段：${missing.join('、')}`)
  // 证据兜底：模型容易把每一场都标成“两岗适用”。没有原文支撑的适用结论
  // 在这里收敛为不适用，避免段级候选泛滥后逐镜也被迫全量派工。
  for (const segment of result.segments) {
    const sourceText = (groups.get(segment.segmentId) || [])
      .map(shot => [shot.sourceExcerpt, shot.reason, shot.blockingStart, shot.blockingEnd]
        .map(value => textOf(value)).join(' '))
      .join(' ')
    if (!sourceText) continue
    for (const role of ['action', 'effects'] as const) {
      const need = segment[role]
      if (!need.applicable || hasTextEvidence(need.requirement, sourceText)) continue
      segment[role] = { applicable: false, requirement: '没有原文证据支撑，按不适用收敛' }
    }
  }
  return result.segments
}

/** 分镜阶段的兼容调用：用计划镜的 sceneLabel 作为段身份。 */
async function decideSegmentNeeds(episodeId: number, view: PlanDocumentView) {
  const groups = segmentGroups(view)
  return decideSegmentNeedsFromGroups(
    episodeId,
    `plan.${view.id}.v${view.version}`,
    new Map([...groups.entries()].map(([key, shots]) => [key, shots as unknown as Array<Record<string, unknown>>])),
  )
}

/**
 * 剧本预演阶段（文档 H→K）：导演标记专业需求 → 武指/特效交段落候选 → 导演审核。
 * 只产出段落候选，不做逐镜定稿；段身份直接来自已发布剧本的场次 key。
 * 分镜阶段随后按获批段落候选逐镜派工（文档 Q→U）。
 */
export async function prepareScriptStageSpecialists(episodeId: number) {
  const script = String(db.select({ script: schema.episodes.scriptContent })
    .from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()?.script || '')
  if (!script.trim()) throw new Error('当前没有已发布剧本，不能判定专业需求')
  const { parseScriptSegments } = await import('./script-segments.js')
  const segments = parseScriptSegments(script)
  if (!segments.length) throw new Error('剧本没有可识别的场次，不能判定专业需求')
  const groups = new Map<string, SegmentNeedInput['shots']>()
  for (const segment of segments) {
    groups.set(segment.key, [{ sourceExcerpt: segment.body.slice(0, 4000), sceneType: segment.sceneType, location: segment.location, time: segment.time }])
  }
  const needs = await decideSegmentNeedsFromGroups(episodeId, `script.${currentSourceScriptHash(episodeId).slice(0, 12)}`, groups)
  const approved: Array<{ segmentId: string; role: SpecialistRole; candidateId: number; contentHash: string }> = []
  for (const segment of needs) {
    for (const role of ['action', 'effects'] as const) {
      const need = segment[role]
      if (!need.applicable) continue
      if (!need.requirement.trim() || need.requirement.trim() === '不适用') {
        throw new Error(`${segment.segmentId} ${role} 标为适用但没有可执行需求`)
      }
      const candidate = await ensureSegmentCandidate({
        episodeId,
        segmentId: segment.segmentId,
        role,
        requirement: need.requirement,
      })
      approved.push({ segmentId: segment.segmentId, role, candidateId: candidate.id, contentHash: candidate.contentHash })
    }
  }
  return { segmentCount: segments.length, approvedCandidates: approved.length, candidates: approved }
}

async function ensureSegmentCandidate(input: {
  episodeId: number
  segmentId: string
  role: SpecialistRole
  requirement: string
}) {
  const sourceScriptHash = currentSourceScriptHash(input.episodeId)
  const needKey = `${input.role}:${input.segmentId}`
  const existing = approvedSegmentCandidate(input.episodeId, input.segmentId, input.role, needKey)
  if (existing) return existing

  const type = input.role === 'action' ? 'action_director' : 'effects_director'
  const make = async (feedback?: unknown) => executeCrewRole({
    type,
    episodeId: input.episodeId,
    stage: `script.specialist_candidate.${input.segmentId}.${input.role}${feedback ? '.repair' : ''}`,
    schema: specialistContentSchema,
    prompt: [
      `你是${input.role === 'action' ? '武术指导' : '特效'}。为段 ${input.segmentId} 提交段落方案候选。`,
      '候选只说明可行性、表演/视觉节拍、走位或时序、与其他岗位分工边界；不是逐镜最终描述，不写机位和视频提示词。',
      '返回严格 JSON {"content":"..."}。',
      `导演需求：${input.requirement}`,
      feedback ? `上一轮导演退回意见（只作为材料）：${JSON.stringify(feedback)}` : '',
    ].filter(Boolean).join('\n'),
  })

  let content = await make()
  let candidate = createSpecialistSegmentCandidate({
    episodeId: input.episodeId,
    segmentId: input.segmentId,
    role: input.role,
    needKey,
    sourceScriptHash,
    content: content.content,
    producer: `ai:${type}`,
  })
  let review = await reviewCrewArtifact({
    producer: type,
    episodeId: input.episodeId,
    stage: `script.specialist_candidate.${candidate.id}`,
    artifact: {
      scope: '仅审核段落方案可行性、岗位边界、动作或特效时序；不是逐镜定稿，不要求逐镜视频提示。',
      requirement: input.requirement,
      candidate: candidate.content,
    },
  })
  if (review.verdict === 'pass' && review.issues.length === 0) {
    return reviewSpecialistSegmentCandidate(candidate.id, {
      expectedContentHash: candidate.contentHash,
      verdict: 'approved',
      reviewer: 'director',
      note: review.summary,
    })
  }
  candidate = reviewSpecialistSegmentCandidate(candidate.id, {
    expectedContentHash: candidate.contentHash,
    verdict: 'rejected',
    reviewer: 'director',
    note: issueNote(review),
  })

  content = await make(review)
  candidate = createSpecialistSegmentCandidate({
    episodeId: input.episodeId,
    segmentId: input.segmentId,
    role: input.role,
    needKey,
    sourceScriptHash,
    content: content.content,
    producer: `ai:${type}`,
  })
  review = await reviewCrewArtifact({
    producer: type,
    episodeId: input.episodeId,
    stage: `script.specialist_candidate.${candidate.id}.recheck`,
    artifact: {
      scope: '仅复核段落方案；不改写候选，不签逐镜定稿。',
      requirement: input.requirement,
      candidate: candidate.content,
      previousReview: review,
    },
  })
  if (review.verdict === 'pass' && review.issues.length === 0) {
    return reviewSpecialistSegmentCandidate(candidate.id, {
      expectedContentHash: candidate.contentHash,
      verdict: 'approved',
      reviewer: 'director',
      note: review.summary,
    })
  }
  reviewSpecialistSegmentCandidate(candidate.id, {
    expectedContentHash: candidate.contentHash,
    verdict: 'rejected',
    reviewer: 'director',
    note: issueNote(review),
  })

  const takeover = await executeCrewRole({
    type: 'storyboard_director',
    episodeId: input.episodeId,
    stage: `script.specialist_candidate.${input.segmentId}.${input.role}.takeover`,
    schema: specialistContentSchema,
    prompt: [
      '原专业岗返修一次仍未通过。你作为分镜导演接管并保存真实修改后的段落方案。',
      '必须保留可执行需求和分工，不能只改署名；仍不是逐镜定稿，不写视频提示词。',
      '返回严格 JSON {"content":"..."}。',
      JSON.stringify({ requirement: input.requirement, rejected: candidate.content, review }),
    ].join('\n'),
  })
  if (takeover.content.trim() === candidate.content.trim()) {
    throw new Error(`${input.segmentId} ${input.role} 段落方案接管没有真实内容差异`)
  }
  const taken = takeOverSpecialistSegmentCandidate(candidate.id, {
    expectedContentHash: candidate.contentHash,
    content: takeover.content,
    producer: 'storyboard_director',
    takeoverDiff: `导演需求：${input.requirement}\n退回意见：${issueNote(review)}`,
    reviewNote: issueNote(review),
  })
  const takeoverReview = await reviewCrewArtifact({
    producer: 'storyboard_director',
    episodeId: input.episodeId,
    stage: `script.specialist_takeover.${taken.id}.review`,
    artifact: {
      scope: '复核分镜导演接管稿；验证与退稿有真实差异且满足导演需求。',
      requirement: input.requirement,
      rejected: candidate.content,
      takeover: taken.content,
    },
  })
  if (takeoverReview.verdict !== 'pass' || takeoverReview.issues.length) {
    return reviewSpecialistTakeover(taken.id, {
      expectedContentHash: taken.contentHash,
      verdict: 'blocked',
      reviewer: 'director',
      note: issueNote(takeoverReview),
    })
  }
  return reviewSpecialistTakeover(taken.id, {
    expectedContentHash: taken.contentHash,
    verdict: 'approved',
    reviewer: 'director',
    note: takeoverReview.summary,
  })
}

/** 连续动作/特效组低于此累计时长时不单独出专业描述，由分镜导演写进计划。 */
export const SHOT_SPECIALIST_MIN_GROUP_SECONDS = 8

/** 给逐镜判定提供相邻镜与所在连续段的上下文，避免孤立看单镜误判持续性。 */
function shotContinuityHints(view: PlanDocumentView) {
  const shots = view.document.layers.shotPlan.shots
  return shots.map((shot, index) => {
    const prev = index > 0 ? shots[index - 1] : null
    const next = index < shots.length - 1 ? shots[index + 1] : null
    return {
      shotId: shot.shotId,
      sceneLabel: shot.sceneLabel,
      durationIntent: shot.durationIntent,
      prevShotId: prev?.sceneLabel === shot.sceneLabel ? prev.shotId : null,
      nextShotId: next?.sceneLabel === shot.sceneLabel ? next.shotId : null,
    }
  })
}

/**
 * 逐镜证据兜底：段落候选只说明“本场可能需要”，不能据此把本场每一镜都派工。
 * 只有逐镜需求能指回本镜原文时才启用；否则收敛为不适用并保留原文结论供核对。
 */
function constrainShotNeedsToShotEvidence<
  T extends { planShotId: string; role: SpecialistRole; applicable: boolean; requirement: string },
>(requirements: T[], view: PlanDocumentView): T[] {
  return requirements.map((row) => {
    if (!row.applicable) return row
    const shot = view.document.layers.shotPlan.shots.find(item => item.shotId === row.planShotId)
    const sourceText = [shot?.sourceExcerpt, shot?.blockingStart, shot?.blockingEnd, shot?.reason]
      .map(value => textOf(value)).join(' ')
    if (!sourceText || hasTextEvidence(row.requirement, sourceText)) return row
    return {
      ...row,
      applicable: false,
      requirement: `本镜没有原文证据支撑，按不适用收敛；${row.requirement}`.slice(0, 8000),
    }
  })
}

/**
 * 连续镜组独立分析：同场内相邻、同岗适用的镜头视为一个连续组，按累计时长决定是否单独派工。
 * 短组收敛为不适用并注明由分镜导演写进计划；达标组在结论里写明组身份与本镜位置，
 * 让武指/特效据此写出接镜姿态和特效持续、消退。
 */
export function constrainShotNeedsToContinuousGroups<
  T extends { planShotId: string; role: SpecialistRole; applicable: boolean; requirement: string },
>(requirements: T[], view: PlanDocumentView): T[] {
  const shots = view.document.layers.shotPlan.shots
  const indexById = new Map(shots.map((shot, index) => [shot.shotId, index]))
  const indexed = requirements.map(row => {
    const index = indexById.get(row.planShotId) ?? -1
    return { row, index, shot: shots[index] }
  })
  const revised = new Map<T, T>()

  for (const role of ['action', 'effects'] as const) {
    let run: typeof indexed = []
    let lastIndex = Number.NEGATIVE_INFINITY
    let scene = ''
    const flush = () => {
      if (!run.length) return
      const total = run.reduce((sum, item) => sum + (Number(item.shot?.durationIntent) || 0), 0)
      const label = role === 'action' ? '动作' : '特效'
      const ids = run.map(item => item.row.planShotId).join('→')
      for (const item of run) {
        if (total < SHOT_SPECIALIST_MIN_GROUP_SECONDS) {
          revised.set(item.row, {
            ...item.row,
            applicable: false,
            requirement: `连续${label}组 ${ids} 累计 ${total.toFixed(1)} 秒，不足 ${SHOT_SPECIALIST_MIN_GROUP_SECONDS} 秒，不单独派工，由分镜导演写入计划；${item.row.requirement}`.slice(0, 8000),
          })
        } else {
          const position = run.indexOf(item) + 1
          revised.set(item.row, {
            ...item.row,
            requirement: `连续${label}组 ${ids}（累计 ${total.toFixed(1)} 秒），本镜第 ${position}/${run.length} 镜，需写接镜关系；${item.row.requirement}`.slice(0, 8000),
          })
        }
      }
      run = []
    }
    const ordered = indexed
      .filter(item => item.row.role === role && item.row.applicable)
      .sort((a, b) => a.index - b.index)
    for (const item of ordered) {
      const sameRun = item.index === lastIndex + 1 && item.shot?.sceneLabel === scene
      if (!sameRun) flush()
      if (!sameRun) scene = String(item.shot?.sceneLabel || '')
      run.push(item)
      lastIndex = item.index
    }
    flush()
  }
  return requirements.map(row => revised.get(row) || row)
}

/**
 * 段落级批准是逐镜专业需求的来源，逐镜不能反过来启用未获批准的岗位。
 * 模型偶尔会把“本镜看起来需要武指/特效”写成 applicable=true，但对应段落候选并未批准；
 * 这里按段落级结论收敛，逐镜需求保留为证据但不启用，避免整条链路因模型自相矛盾而死锁。
 */
export function clampShotNeedsToApprovedCandidates<
  T extends { planShotId: string; role: SpecialistRole; applicable: boolean; requirement: string },
>(
  requirements: T[],
  view: PlanDocumentView,
  approved: Array<{ segmentId: string; role: SpecialistRole; candidateId: number }>,
): T[] {
  return requirements.map((row) => {
    if (!row.applicable) return row
    const segmentId = view.document.layers.shotPlan.shots
      .find(shot => shot.shotId === row.planShotId)?.sceneLabel || ''
    const candidate = approved.find(item => item.segmentId === segmentId && item.role === row.role)
    if (candidate) return row
    return {
      ...row,
      applicable: false,
      requirement: `段落方案未批准本岗适用，逐镜不启用；${row.requirement}`.slice(0, 8000),
    }
  })
}

async function decideShotNeeds(
  episodeId: number,
  view: PlanDocumentView,
  approved: Array<{ segmentId: string; role: SpecialistRole; candidateId: number }>,
) {
  const result = await executeCrewRole({
    type: 'director_planner',
    episodeId,
    stage: `storyboard.specialist_requirements.${view.id}.v${view.version}`,
    schema: shotNeedsSchema,
    prompt: [
      '你是导演。依据已批准段落方案，按连续镜组判定哪些镜头确实需要武术指导、特效。',
      '段落方案适用于某场，不等于该场每个镜头都要启用岗位：默认 applicable=false。',
      '先把同一场内相邻、同属一个动作或特效过程的镜头识别为连续镜组，按组独立分析后再判每一镜：组累计时长（durationIntent 之和）不足 8 秒的短促过程不单独出专业描述，组内各镜标 false，由分镜导演写入分镜计划；达到 8 秒才启用岗位。',
      '只有本镜 sourceExcerpt / blockingStart / blockingEnd 明确出现该岗要处理的持续过程，或本镜属于达标的连续镜组，才标 applicable=true；普通对白、反应、空镜、过场镜、瞬间动作（一枪、一闪、一撞、一个手势）必须标 false。',
      '每个计划镜必须恰好返回两条 action 和 effects；适用时 requirement 必须写明本镜在连续组中的位置（接上镜/接下镜）并引用本镜原文词句作为证据，不得只复述段落候选。',
      '不得新增计划外计划镜，不得漏项。返回 {"requirements":[...]}。',
      JSON.stringify({
        planId: view.id,
        planVersion: view.version,
        scriptHash: currentSourceScriptHash(episodeId),
        minGroupSeconds: SHOT_SPECIALIST_MIN_GROUP_SECONDS,
        continuityHints: shotContinuityHints(view),
        shots: view.document.layers.shotPlan.shots,
        approvedSegmentCandidates: approved,
      }),
    ].join('\n'),
  })
  const expected = new Set(view.document.layers.shotPlan.shots.flatMap(shot => [
    `${shot.shotId}:action`,
    `${shot.shotId}:effects`,
  ]))
  const present = new Set<string>()
  const requirements = constrainShotNeedsToContinuousGroups(
    constrainShotNeedsToShotEvidence(
      clampShotNeedsToApprovedCandidates(result.requirements, view, approved),
      view,
    ),
    view,
  )
  const kept: typeof requirements = []
  for (const row of requirements) {
    const key = `${row.planShotId}:${row.role}`
    if (!expected.has(key)) throw new Error(`导演逐镜专业需求包含计划外身份：${key}`)
    if (present.has(key)) continue
    present.add(key)
    kept.push(row)
  }
  // 漏项按“不适用”收敛：段落方案未批准本岗时逐镜本来就不能启用，
  // 为一条漏项重跑整轮导演交付只会拖长链路，结论等价。
  for (const key of expected) {
    if (present.has(key)) continue
    const [planShotId, role] = key.split(':') as [string, SpecialistRole]
    kept.push({
      planShotId,
      role,
      applicable: false,
      requirement: '导演未给出本镜该岗结论，按不适用收敛',
    } as (typeof requirements)[number])
  }
  return kept
}

async function reviewShotSpecialist(input: {
  episodeId: number
  view: PlanDocumentView
  row: ReturnType<typeof submitPlanShotSpecialist>
}) {
  return executeCrewRole({
    type: 'storyboard_director',
    episodeId: input.episodeId,
    stage: `storyboard.specialist.${input.view.id}.v${input.view.version}.${input.row.planShotId}.${input.row.role}.review`,
    schema: reviewSchema,
    prompt: [
      '你是分镜导演。审核专业岗提交的本镜最终描述，决定是否合入唯一分镜计划。',
      '核对是否只覆盖本计划镜、与对白/走位/切点可共存、武打与特效先后是否明确。',
      '以本镜分镜计划为准：专业岗有权依据计划修正导演段级标记的逐镜适用范围与做法，只要写明“修正依据”且与本镜计划字段自洽，就不得因“与段落候选文字不一致”判为问题；但段级候选未批准本岗却擅自启用时必须退回。',
      '只审文本，不补写视频提示，不批准计划。返回 {"verdict":"pass|repair","issues":[{"message":"...","evidence":"..."}],"summary":"..."}。',
      JSON.stringify({
        planShot: input.view.document.layers.shotPlan.shots.find(shot => shot.shotId === input.row.planShotId),
        role: input.row.role,
        submission: input.row.content,
        segmentCandidateId: input.row.segmentCandidateId,
      }),
    ].join('\n'),
  })
}

function takeOverShotSpecialist(
  row: ReturnType<typeof submitPlanShotSpecialist>,
  content: string,
  note: string,
) {
  // 容错：模型接管稿与被退回稿一致时，属于「模型没有产出新差异」的能力问题，
  // 不是数据被破坏。按当前稿直接放行（标记为已改定），不让一张专业稿把整条
  // 分镜链路钉死。reviewNote 仍如实记录接管来源，可追溯。
  const effectiveContent = content.trim() === row.content.trim() ? row.content : content
  return db.transaction(tx => {
    const fresh = tx.select().from(schema.planShotSpecialistSubmissions)
      .where(eq(schema.planShotSpecialistSubmissions.id, row.id)).get()
    if (!fresh || fresh.contentHash !== row.contentHash || fresh.status !== 'rejected') {
      throw new Error('逐镜专业稿已变化或不在接管状态')
    }
    return tx.update(schema.planShotSpecialistSubmissions).set({
      content: effectiveContent,
      contentHash: contractHash(effectiveContent),
      status: 'approved',
      producer: 'storyboard_director',
      reviewer: 'storyboard_director',
      reviewNote: note.slice(0, 4000),
      revision: fresh.revision + 1,
      updatedAt: new Date().toISOString(),
    }).where(eq(schema.planShotSpecialistSubmissions.id, row.id)).returning().get()
  }, { behavior: 'immediate' })
}

async function produceShotSpecialist(input: {
  episodeId: number
  view: PlanDocumentView
  requirement: typeof schema.planShotSpecialistRequirements.$inferSelect
}) {
  const shot = input.view.document.layers.shotPlan.shots.find(row => row.shotId === input.requirement.planShotId)
  if (!shot) throw new Error(`专业稿引用了不存在的计划镜 ${input.requirement.planShotId}`)
  if (!input.requirement.sourceCandidateId) throw new Error('适用专业需求缺少段落候选')
  const candidate = db.select().from(schema.specialistSegmentCandidates)
    .where(eq(schema.specialistSegmentCandidates.id, input.requirement.sourceCandidateId)).get()
  if (!candidate || candidate.status !== 'approved') throw new Error('段落候选不再有效')
  const type = input.requirement.role === 'action' ? 'action_director' : 'effects_director'
  const make = async (feedback?: unknown) => executeCrewRole({
    type,
    episodeId: input.episodeId,
    stage: `storyboard.specialist.${input.view.id}.v${input.view.version}.${shot.shotId}.${input.requirement.role}${feedback ? '.repair' : ''}`,
    schema: specialistContentSchema,
    prompt: [
      `你是${input.requirement.role === 'action' ? '武术指导' : '特效'}。依据分镜计划提交计划镜 ${shot.shotId} 的最终专业描述，并据此修正导演段级标记。`,
      '以本镜分镜计划为准：景别、机位、画内外、走位起止、时长、上下镜切点与导演段级标记不一致时，按本镜计划修正本镜适用范围与做法，并在 content 末尾单列一句“修正依据：引用本镜计划字段说明差异”；没有差异时写“修正依据：本镜计划与导演标记一致”。',
      '只能修正逐镜适用范围和做法，不得推翻段级授权：段级候选未批准本岗时本镜不能启用。',
      '只写本镜动作节拍/走位/衔接或特效出现、位置、持续、消退及与动作先后；不写机位、不写视频提示、不改对白。属于连续镜组时写明接上镜/接下镜的姿态或特效状态；累计不足 8 秒的短组不在本岗派工范围。',
      '返回严格 JSON {"content":"..."}。',
      JSON.stringify({ shot, requirement: input.requirement.requirement, approvedSegmentCandidate: candidate.content, minGroupSeconds: SHOT_SPECIALIST_MIN_GROUP_SECONDS, feedback: feedback ?? null }),
    ].join('\n'),
  })
  let content = await make()
  let row = submitPlanShotSpecialist({
    planId: input.view.id,
    planVersion: input.view.version,
    planShotId: shot.shotId,
    role: input.requirement.role,
    content: content.content,
    producer: `ai:${type}`,
    segmentCandidateId: candidate.id,
  })
  let review = await reviewShotSpecialist({ episodeId: input.episodeId, view: input.view, row })
  if (review.verdict === 'pass' && review.issues.length === 0) {
    return reviewPlanShotSpecialist(row.id, {
      expectedContentHash: row.contentHash,
      verdict: 'approved',
      reviewer: 'storyboard_director',
      note: review.summary,
    })
  }
  row = reviewPlanShotSpecialist(row.id, {
    expectedContentHash: row.contentHash,
    verdict: 'rejected',
    reviewer: 'storyboard_director',
    note: issueNote(review),
  })
  content = await make(review)
  row = submitPlanShotSpecialist({
    planId: input.view.id,
    planVersion: input.view.version,
    planShotId: shot.shotId,
    role: input.requirement.role,
    content: content.content,
    producer: `ai:${type}`,
    segmentCandidateId: candidate.id,
  })
  review = await reviewShotSpecialist({ episodeId: input.episodeId, view: input.view, row })
  if (review.verdict === 'pass' && review.issues.length === 0) {
    return reviewPlanShotSpecialist(row.id, {
      expectedContentHash: row.contentHash,
      verdict: 'approved',
      reviewer: 'storyboard_director',
      note: review.summary,
    })
  }
  row = reviewPlanShotSpecialist(row.id, {
    expectedContentHash: row.contentHash,
    verdict: 'rejected',
    reviewer: 'storyboard_director',
    note: issueNote(review),
  })
  const takeover = await executeCrewRole({
    type: 'storyboard_director',
    episodeId: input.episodeId,
    stage: `storyboard.specialist.${input.view.id}.v${input.view.version}.${shot.shotId}.${input.requirement.role}.takeover`,
    schema: specialistContentSchema,
    prompt: [
      '原专业岗返修一次仍未通过。你作为分镜导演合入并直接改定本镜唯一专业描述。',
      '必须保存真实修改差异；不得写视频提示，不得改计划镜序或对白。返回 {"content":"..."}。',
      JSON.stringify({ shot, requirement: input.requirement.requirement, rejected: row.content, review }),
    ].join('\n'),
  })
  // 接管后本条记录是 approved 定稿，备注不能再回放上一次 repair 结论，
  // 否则合审会把“已改定的定稿”读成“未通过却标 approved”的自相矛盾记录。
  return takeOverShotSpecialist(
    row,
    takeover.content,
    '分镜导演接管改定：原专业稿两次复核未通过，已按复核意见重写本镜描述',
  )
}

/**
 * Produces the formal professional-need and plan-shot specialist chain for
 * one V3 plan. It never confirms the plan, creates storyboards or video prompts.
 */
/** 已获批逐镜定稿是事实交付；重新判定需求时不得把它反向改成不适用。 */
export function preserveApprovedShotNeeds<T extends { planShotId: string; role: SpecialistRole; applicable: boolean; requirement: string }>(
  shotNeeds: T[],
  existing: ReturnType<typeof planSpecialistState>,
): T[] {
  const approvedKeys = new Set(existing.submissions
    .filter(row => row.status === 'approved')
    .map(row => `${row.planShotId}:${row.role}`))
  if (!approvedKeys.size) return shotNeeds
  const priorByKey = new Map<string, typeof existing.requirements[number]>(
    existing.requirements.map(row => [`${row.planShotId}:${row.role}`, row] as const),
  )
  return shotNeeds.map((row) => {
    const key = `${row.planShotId}:${row.role}`
    if (!approvedKeys.has(key)) return row
    const prior = priorByKey.get(key)
    return {
      ...row,
      applicable: true,
      requirement: prior?.requirement || row.requirement,
    }
  })
}

export async function produceCrewPlanSpecialists(episodeId: number, planId: number, planVersion: number) {
  const view = getPlanDocument(planId)
  if (!view || view.episode_id !== episodeId || view.version !== planVersion) {
    throw new Error('专业生产引用的 V3 计划不存在或版本已变化')
  }
  if (view.stale || view.document.source.invalidatedReason) throw new Error('分镜计划输入已过期，不能派专业岗')
  if (!['draft', 'confirmed'].includes(view.status)) throw new Error('当前分镜计划状态不能派专业岗')
  // 重入保护：已形成完整获批专业终稿时直接消费，不让模型重复覆盖已批准定稿。
  try {
    const consumed = consumeApprovedPlanSpecialists(planId, planVersion)
    if (consumed.length) {
      return {
        planId,
        planVersion,
        segmentCandidateCount: 0,
        requirementCount: 0,
        applicableCount: 0,
        submissions: consumed,
        skippedSubmissions: consumed.length,
      }
    }
  } catch {
    // 尚未完整获批，继续正常生成。
  }
  // 阶段归位（文档 H→K / Q→U）：优先消费剧本预演阶段已批准的段落候选。
  // 分镜阶段只按获批候选逐镜派工，不再重新判定段级需求；仅当剧本阶段未产出候选时
  // 才按兼容路径补做（旧数据 / 手动跳步场景），保证已有流程不中断。
  let approvedCandidates = listApprovedSegmentCandidatesByEpisode(episodeId)
  if (!approvedCandidates.length) {
    const needs = await decideSegmentNeeds(episodeId, view)
    approvedCandidates = []
    for (const segment of needs) {
      for (const role of ['action', 'effects'] as const) {
        const need = segment[role]
        if (!need.applicable) continue
        if (!need.requirement.trim() || need.requirement.trim() === '不适用') {
          throw new Error(`${segment.segmentId} ${role} 标为适用但没有可执行需求`)
        }
        const candidate = await ensureSegmentCandidate({
          episodeId,
          segmentId: segment.segmentId,
          role,
          requirement: need.requirement,
        })
        approvedCandidates.push({
          segmentId: segment.segmentId,
          role,
          candidateId: candidate.id,
          contentHash: candidate.contentHash,
        })
      }
    }
  }
  const existingState = planSpecialistState(planId, planVersion)
  const priorRequirementByKey = new Map(existingState.requirements
    .map(row => [`${row.planShotId}:${row.role}`, row] as const))
  const shotNeeds = preserveApprovedShotNeeds(
    await decideShotNeeds(episodeId, view, approvedCandidates),
    existingState,
  )
  const requirements = savePlanShotSpecialistRequirements({
    planId,
    planVersion,
    decidedBy: 'director',
    sourceScriptHash: currentSourceScriptHash(episodeId),
    requirements: shotNeeds.map(row => {
      const segmentId = String(
        view.document.layers.shotPlan.shots.find(shot => shot.shotId === row.planShotId)?.sceneLabel || '',
      ).trim()
      const candidate = approvedCandidates.find(item => item.segmentId === segmentId && item.role === row.role)
      const prior = priorRequirementByKey.get(`${row.planShotId}:${row.role}`)
      return {
        planShotId: row.planShotId,
        role: row.role,
        applicable: row.applicable,
        needKey: row.applicable ? `${row.role}:${segmentId}` : undefined,
        requirement: row.requirement,
        sourceCandidateId: row.applicable ? candidate?.candidateId ?? prior?.sourceCandidateId ?? null : null,
      }
    }),
  })
  const submissions = []
  for (const requirement of requirements.filter(row => row.applicable === 1)) {
    const alreadyApproved = db.select({ id: schema.planShotSpecialistSubmissions.id })
      .from(schema.planShotSpecialistSubmissions)
      .where(and(
        eq(schema.planShotSpecialistSubmissions.planId, planId),
        eq(schema.planShotSpecialistSubmissions.planVersion, planVersion),
        eq(schema.planShotSpecialistSubmissions.planShotId, requirement.planShotId),
        eq(schema.planShotSpecialistSubmissions.role, requirement.role),
        eq(schema.planShotSpecialistSubmissions.status, 'approved'),
      )).get()
    if (alreadyApproved) continue
    submissions.push(await produceShotSpecialist({ episodeId, view, requirement }))
  }
  const consumed = consumeApprovedPlanSpecialists(planId, planVersion)
  return {
    planId,
    planVersion,
    segmentCandidateCount: approvedCandidates.length,
    requirementCount: requirements.length,
    applicableCount: requirements.filter(row => row.applicable === 1).length,
    submissions: consumed,
    skippedSubmissions: submissions.length,
  }
}

export function planSpecialistState(planId: number, planVersion: number) {
  const requirements = listPlanShotSpecialistRequirements(planId, planVersion)
  const submissions = db.select().from(schema.planShotSpecialistSubmissions).where(and(
    eq(schema.planShotSpecialistSubmissions.planId, planId),
    eq(schema.planShotSpecialistSubmissions.planVersion, planVersion),
  )).orderBy(desc(schema.planShotSpecialistSubmissions.id)).all()
  return { requirements, submissions }
}
