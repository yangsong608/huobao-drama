import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { getAbsolutePath } from '../utils/storage.js'
import { now } from '../utils/response.js'
import { removeSoundSection } from './storyboard-sound.js'
import { stripLegacyAudioInstruction } from './video-prompt-sanitize.js'
import { syncStoryboardContractSync } from './storyboard-contract.js'
import { planLineageIssues } from './episode-workflow-lineage.js'
import { deliveryStateFingerprint } from './delivery-state.js'
import { logTaskWarn } from '../utils/task-logger.js'
import { annotateAssetMentions } from './video-prompt-mentions.js'
import { collectShotAssetNames } from './video-prompt-shot-assets.js'

export const specialistRoleSchema = z.enum(['action', 'effects'])
export type SpecialistRole = z.infer<typeof specialistRoleSchema>

export function contractHash(value: unknown): string {
  return createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')
}

export type TrustedInteractionContext = {
  source: 'web' | 'desktop'
  sessionId: string
  origin: string
}

const DELIVERY_CONFIRMATION_ACTION = 'confirm_delivery'
const DELIVERY_TICKET_TTL_MS = 2 * 60 * 1000
const interactionSecret = process.env.HUOBAO_TRUSTED_INTERACTION_SECRET?.trim()
  || randomBytes(32).toString('base64url')

function normalizeInteractionContext(interaction: TrustedInteractionContext) {
  const source = String(interaction.source || '').trim().toLowerCase()
  const sessionId = String(interaction.sessionId || '').trim()
  let origin = ''
  try { origin = new URL(String(interaction.origin || '').trim()).origin } catch { /* handled below */ }
  if (!['web', 'desktop'].includes(source) || sessionId.length < 8 || !origin) {
    throw new Error('可信交互上下文无效')
  }
  return { source: source as 'web' | 'desktop', sessionId, origin }
}

function safeHashEqual(left: string, right: string) {
  const a = Buffer.from(String(left || ''), 'utf8')
  const b = Buffer.from(String(right || ''), 'utf8')
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b)
}

function deliveryTicketSignature(nonce: string) {
  return createHmac('sha256', interactionSecret).update(nonce).digest('base64url')
}

function assertCurrentDeliveryExport(
  episode: typeof schema.episodes.$inferSelect,
  film: typeof schema.videoMerges.$inferSelect,
  record: typeof schema.episodeExports.$inferSelect,
) {
  if (episode.currentFilmId !== film.id) {
    throw new Error('只有当前成片可以确认交付，请先在制作流程中设为当前版本')
  }
  if (!film.exportId || record.id !== film.exportId || record.filmId !== film.id) {
    throw new Error('成片与当前导出记录谱系不一致，请重新导出')
  }
  if (record.deletedAt || record.status !== 'completed' || !record.outputUrl || !record.isCurrent) {
    throw new Error('只有当前已完成的导出文件可以确认交付')
  }
  let params: { deliveryStateFingerprint?: string; outputFingerprint?: string }
  try {
    params = JSON.parse(record.paramsJson || '{}')
  } catch {
    throw new Error('导出依据无法读取，请重新导出')
  }
  if (!params.deliveryStateFingerprint || !params.outputFingerprint) {
    throw new Error('导出缺少冻结交付依据，请重新导出')
  }
  if (params.deliveryStateFingerprint !== deliveryStateFingerprint(
    episode.id,
    record.kind === 'edit' ? record.projectId : null,
  )) {
    throw new Error('正式成片依赖已变化，请重新导出后再确认')
  }
  let fileHash: string
  try {
    fileHash = createHash('sha256').update(fs.readFileSync(getAbsolutePath(film.mergedUrl || ''))).digest('hex')
  } catch {
    throw new Error('成片文件无法读取，不能确认交付')
  }
  if (params.outputFingerprint !== fileHash) {
    throw new Error('成片文件哈希已变化，请检查新版本后重新确认')
  }
  return { fileHash, params }
}

function requireEpisode(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  return episode
}

function requirePlan(planId: number, planVersion?: number) {
  const plan = db.select().from(schema.storyboardV2Plans).where(eq(schema.storyboardV2Plans.id, planId)).get()
  if (!plan || plan.planKind !== 'v3') throw new Error('分镜计划不存在')
  if (planVersion != null && plan.version !== planVersion) throw new Error('分镜计划版本已变化')
  return plan
}

function requireSoundPlan(soundPlanId: number, version?: number) {
  const plan = db.select().from(schema.soundPlans).where(eq(schema.soundPlans.id, soundPlanId)).get()
  if (!plan) throw new Error('声音计划不存在')
  if (version != null && plan.version !== version) throw new Error('声音计划版本已变化')
  return plan
}

export function assertActivePlanShotMapping(planId: number, planVersion: number, planShotId: string, storyboardId: number) {
  const mapping = db.select().from(schema.planStoryboardMappings).where(and(
    eq(schema.planStoryboardMappings.planId, planId),
    eq(schema.planStoryboardMappings.planVersion, planVersion),
    eq(schema.planStoryboardMappings.planShotId, planShotId),
    eq(schema.planStoryboardMappings.storyboardId, storyboardId),
    eq(schema.planStoryboardMappings.status, 'active'),
  )).get()
  if (!mapping) throw new Error('真实分镜与当前获批计划镜没有唯一有效映射')
  return mapping
}

type PlanDocumentContract = {
  source?: {
    inputFingerprint?: string
    scriptHash?: string
    directorPlanId?: number
    directorPlanVersion?: number
    directorPlanHash?: string
  }
  layers?: { shotPlan?: { shots?: Array<{ shotId: string; sceneLabel?: string }> } }
  gates?: { combined?: { passed?: boolean } }
}

type GateCounters = { passed?: boolean; errorCount?: number; warningCount?: number }
type SoftIssue = { ruleId?: string; severity?: string }
type HealableDocument = {
  gates?: {
    p1?: { issues?: SoftIssue[]; gate?: GateCounters }
    directorIssues?: SoftIssue[]
    director?: GateCounters
    p2Issues?: SoftIssue[]
    p2?: GateCounters
    p3?: { issues?: SoftIssue[]; gate?: GateCounters }
    combined?: GateCounters & { stoppedAt?: string | null }
  }
  layers?: { continuity?: { issues?: SoftIssue[]; gate?: GateCounters } }
}

/**
 * 系统自产意见容错（对应项目约定「系统自动做的动作不得改变任何下游的可用性」）：
 * 岗位链路自审（CREW-PLAN-AUTOMATION）与 D1 镜头映射歧义（D1-MAP-*，D1-MAP-00
 * 「缺少 D1」除外）都是 huobao 自己生成、自己复核的中间产物，用户无从修改。
 * 读取时把这些 error 降级为 warning 并重算门禁，使历史污染数据自动放行。
 * 只处理白名单规则，P1 结构性门禁与真正缺失 D1 等硬错误仍然保留。
 */
export function healSelfGeneratedPlanGates<T>(raw: T): T {
  const doc = raw as HealableDocument
  if (!doc || typeof doc !== 'object' || !doc.gates) return raw
  const soft = (ruleId?: string) => ruleId === 'CREW-PLAN-AUTOMATION'
    || (Boolean(ruleId?.startsWith('D1-MAP-')) && ruleId !== 'D1-MAP-00')
  const demote = (issues?: SoftIssue[]): number => {
    let count = 0
    for (const issue of issues || []) {
      if (issue && soft(issue.ruleId) && issue.severity === 'error') {
        issue.severity = 'warning'
        count += 1
      }
    }
    return count
  }
  const adjust = (gate: GateCounters | undefined, changed: number) => {
    if (!gate || !changed) return
    gate.errorCount = Math.max(0, (gate.errorCount || 0) - changed)
    gate.warningCount = (gate.warningCount || 0) + changed
    if ((gate.errorCount || 0) === 0) gate.passed = true
  }
  const g = doc.gates
  const p1Changed = demote(g.p1?.issues)
  adjust(g.p1?.gate, p1Changed)
  const dirChanged = demote(g.directorIssues)
  adjust(g.director, dirChanged)
  const p2Changed = demote(g.p2Issues)
  adjust(g.p2, p2Changed)
  const p3Changed = demote(g.p3?.issues)
  adjust(g.p3?.gate, p3Changed)
  const p4Changed = demote(doc.layers?.continuity?.issues)
  adjust(doc.layers?.continuity?.gate, p4Changed)
  if (p1Changed || dirChanged || p2Changed || p3Changed || p4Changed) {
    const layers = [
      ['p1', g.p1?.gate],
      ['director', g.director],
      ['p2', g.p2],
      ['p3', g.p3?.gate],
      ['p4', doc.layers?.continuity?.gate],
    ] as const
    const combined = g.combined
    if (combined) {
      combined.errorCount = layers.reduce((sum, [, gate]) => sum + Math.max(0, gate?.errorCount || 0), 0)
      combined.warningCount = layers.reduce((sum, [, gate]) => sum + (gate?.warningCount || 0), 0)
      const stopped = layers.find(([, gate]) => (gate?.errorCount || 0) > 0)
      combined.stoppedAt = stopped ? stopped[0] : null
      combined.passed = !stopped
    }
  }
  return raw
}

export type PlanReviewGate = {
  ready: boolean
  reason: string
  autoReleased: boolean
  releaseNote: string
}

const AUTO_RELEASE_PREFIX = 'workflow.autorelease.'

/**
 * 分镜计划复核的单一判定入口。
 *
 * 旧版本会把「岗位自审意见」「专业稿没有真实差异」这类系统自产中间态写成
 * error，并把复核记录落为 blocked。用户既没有产生这些问题，也没有入口修改它们：
 * 读取时用白名单重算门禁，若已经干净，就显式放行并写入放行台账；结构性错误、
 * 版本/输入指纹不一致仍然阻断。各调用点共用这一份判定，避免有的页面放行、
 * 有的页面继续按旧记录拦截。
 */
export function evaluatePlanReviewGate(input: {
  planId: number
  episodeId: number
  version: number
  document: unknown
  fingerprint: string
  stageKey?: string
  actionId?: string | null
  record?: boolean
}): PlanReviewGate {
  const deny = (reason: string): PlanReviewGate => ({ ready: false, reason, autoReleased: false, releaseNote: '' })
  const row = db.select().from(schema.appSettings)
    .where(eq(schema.appSettings.key, `crew.plan.review.${input.planId}`)).get()
  if (!row) return deny('分镜计划尚未完成导演复核')
  let review: { status?: unknown; planVersion?: unknown; planHash?: unknown; fingerprint?: unknown; specialistError?: unknown }
  try {
    review = JSON.parse(row.value) as typeof review
  } catch {
    return deny('分镜计划审核记录损坏，不能准备合审')
  }
  if (!review || typeof review !== 'object') return deny('分镜计划审核记录损坏，不能准备合审')
  if (Number(review.planVersion) !== input.version) return deny('分镜计划复核记录版本已过期')
  if (String(review.fingerprint ?? review.planHash ?? '') !== String(input.fingerprint || '')) {
    return deny('分镜计划复核记录与当前计划输入不一致')
  }
  if (review.status === 'approved' || review.status === 'approved_with_open_issues') {
    return { ready: true, reason: '', autoReleased: false, releaseNote: '' }
  }
  const healed = healSelfGeneratedPlanGates(structuredClone(input.document) as HealableDocument)
  if (healed?.gates?.combined?.passed !== true) {
    return deny('分镜计划仍有未解决错误，不能准备合审')
  }
  const reason = String(review.specialistError || '岗位自审中间态')
  const releaseNote = `系统自动放行：历史复核记录为岗位自产中间态（${reason}），重算门禁后已通过；责任岗：分镜导演`
  if (input.record !== false) {
    appendWorkflowAutoRelease(input.episodeId, {
      stageKey: input.stageKey || 'plan_review',
      actionId: input.actionId ?? null,
      fingerprint: String(input.fingerprint || ''),
      reason: releaseNote,
      responsibility: '分镜导演',
    })
  }
  return { ready: true, reason: '', autoReleased: true, releaseNote }
}

/** 与流程台账共用同一 key 与字段，避免「页面放行、台账无记录」。 */
function appendWorkflowAutoRelease(episodeId: number, release: {
  stageKey: string
  actionId: string | null
  fingerprint: string
  reason: string
  responsibility: string
}) {
  const key = `${AUTO_RELEASE_PREFIX}${episodeId}`
  const row = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, key)).get()
  let rows: Array<Record<string, unknown>> = []
  if (row) {
    try {
      const parsed = JSON.parse(row.value)
      if (Array.isArray(parsed)) rows = parsed as Array<Record<string, unknown>>
    } catch { rows = [] }
  }
  if (rows.some(item => item.stageKey === release.stageKey && item.fingerprint === release.fingerprint)) return
  const at = now()
  const value = JSON.stringify([...rows, { ...release, at }].slice(-80))
  db.insert(schema.appSettings).values({ key, value, updatedAt: at })
    .onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedAt: at } })
    .run()
}

function parsePlanDocument(plan: typeof schema.storyboardV2Plans.$inferSelect): PlanDocumentContract {
  try {
    const parsed = JSON.parse(plan.planJson || '{}')
    return parsed && typeof parsed === 'object' ? healSelfGeneratedPlanGates(parsed) as PlanDocumentContract : {}
  } catch {
    throw new Error('分镜计划内容损坏，不能继续生产')
  }
}

function currentPlanInputBlocker(plan: typeof schema.storyboardV2Plans.$inferSelect): string | null {
  if (plan.planKind !== 'v3') return '引用的不是 V3 分镜计划'
  if (plan.status !== 'confirmed') return '分镜计划尚未确认'
  const latest = db.select({ id: schema.storyboardV2Plans.id, version: schema.storyboardV2Plans.version })
    .from(schema.storyboardV2Plans)
    .where(and(
      eq(schema.storyboardV2Plans.episodeId, plan.episodeId),
      eq(schema.storyboardV2Plans.planKind, 'v3'),
    ))
    .orderBy(desc(schema.storyboardV2Plans.version), desc(schema.storyboardV2Plans.id))
    .get()
  if (!latest || latest.id !== plan.id) return '分镜计划已被更新版本替代'
  const lineageIssues = planLineageIssues(plan.episodeId, parsePlanDocument(plan).source)
  if (lineageIssues.length) return lineageIssues.map(row => row.message).join('；')
  return null
}

function assertCurrentPlanInput(plan: typeof schema.storyboardV2Plans.$inferSelect) {
  const blocker = currentPlanInputBlocker(plan)
  if (blocker) throw new Error(`分镜计划不是当前可消费版本：${blocker}`)
}

function requirePlanShot(plan: typeof schema.storyboardV2Plans.$inferSelect, planShotId: string) {
  const shot = (parsePlanDocument(plan).layers?.shotPlan?.shots || []).find(row => row.shotId === planShotId)
  if (!shot) throw new Error(`计划 ${plan.id} v${plan.version} 不存在计划镜 ${planShotId}`)
  return shot
}

export function currentSourceScriptHash(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  return contractHash(String(episode.scriptContent || '').trim())
}

function planShotIds(plan: typeof schema.storyboardV2Plans.$inferSelect) {
  return (parsePlanDocument(plan).layers?.shotPlan?.shots || []).map(shot => String(shot.shotId || '').trim()).filter(Boolean)
}

function planShotSceneLabel(plan: typeof schema.storyboardV2Plans.$inferSelect, planShotId: string) {
  return String(requirePlanShot(plan, planShotId).sceneLabel || '').trim()
}

export function savePlanShotSpecialistRequirements(raw: unknown) {
  const input = z.object({
    planId: z.number().int().positive(),
    planVersion: z.number().int().positive(),
    decidedBy: z.literal('director'),
    sourceScriptHash: z.string().trim().min(16),
    requirements: z.array(z.object({
      planShotId: z.string().trim().min(1),
      role: specialistRoleSchema,
      applicable: z.boolean(),
      needKey: z.string().trim().max(200).optional(),
      requirement: z.string().trim().min(2).max(8000),
      sourceCandidateId: z.number().int().positive().nullable().optional(),
    }).strict()).min(1),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const plan = requirePlan(input.planId, input.planVersion)
    if (currentSourceScriptHash(plan.episodeId) !== input.sourceScriptHash) {
      throw new Error('专业需求依据的剧本版本已变化')
    }
    const shots = planShotIds(plan)
    const expected = new Set(shots.flatMap(shotId => [`${shotId}:action`, `${shotId}:effects`]))
    const present = new Set<string>()
    for (const requirement of input.requirements) {
      const key = `${requirement.planShotId}:${requirement.role}`
      if (!expected.has(key)) throw new Error(`专业需求引用了不存在的计划镜或岗位：${key}`)
      if (present.has(key)) throw new Error(`专业需求重复：${key}`)
      present.add(key)
      if (requirement.applicable) {
        if (!requirement.needKey?.trim()) throw new Error(`${key} 适用时必须填写 needKey`)
        if (!requirement.sourceCandidateId) throw new Error(`${key} 适用时必须绑定已批准的段落候选`)
        const candidate = tx.select().from(schema.specialistSegmentCandidates)
          .where(eq(schema.specialistSegmentCandidates.id, requirement.sourceCandidateId)).get()
        if (!candidate || candidate.status !== 'approved'
          || candidate.episodeId !== plan.episodeId
          || candidate.role !== requirement.role
          || candidate.needKey !== requirement.needKey.trim()
          || candidate.sourceScriptHash !== input.sourceScriptHash) {
          throw new Error(`${key} 绑定的段落候选不是同集、同岗、同需求且已批准的有效版本`)
        }
        const sceneLabel = planShotSceneLabel(plan, requirement.planShotId)
        if (sceneLabel && candidate.segmentId !== sceneLabel) {
          throw new Error(`${key} 绑定的段落候选不属于计划镜所在段`)
        }
      }
    }
    const missing = [...expected].filter(key => !present.has(key))
    if (missing.length) throw new Error(`专业需求必须逐镜逐岗明确适用或不适用，缺少：${missing.join('、')}`)

    const at = now()
    tx.delete(schema.planShotSpecialistRequirements).where(and(
      eq(schema.planShotSpecialistRequirements.planId, plan.id),
      eq(schema.planShotSpecialistRequirements.planVersion, plan.version),
    )).run()
    const values = input.requirements.map(requirement => {
      const candidate = requirement.applicable && requirement.sourceCandidateId
        ? tx.select().from(schema.specialistSegmentCandidates)
          .where(eq(schema.specialistSegmentCandidates.id, requirement.sourceCandidateId)).get()
        : null
      return {
        episodeId: plan.episodeId,
        planId: plan.id,
        planVersion: plan.version,
        planShotId: requirement.planShotId,
        role: requirement.role,
        applicable: requirement.applicable ? 1 : 0,
        needKey: requirement.applicable ? requirement.needKey!.trim() : null,
        requirement: requirement.requirement,
        sourceCandidateId: candidate?.id ?? null,
        sourceCandidateVersion: candidate?.candidateVersion ?? null,
        sourceScriptHash: input.sourceScriptHash,
        decidedBy: input.decidedBy,
        createdAt: at,
        updatedAt: at,
      } satisfies typeof schema.planShotSpecialistRequirements.$inferInsert
    })
    return tx.insert(schema.planShotSpecialistRequirements).values(values).returning().all()
  }, { behavior: 'immediate' })
}

export function listPlanShotSpecialistRequirements(planId: number, planVersion: number) {
  return db.select().from(schema.planShotSpecialistRequirements).where(and(
    eq(schema.planShotSpecialistRequirements.planId, planId),
    eq(schema.planShotSpecialistRequirements.planVersion, planVersion),
  )).all()
}

/**
 * 计划的专业稿完整性校验。
 *
 * A+B 融合：逐镜武指/特效稿全部由 huobao 自己派 AI 岗位生产，用户无从手工补齐。
 * 过去「任一条未 approved 就抛错」会让 AI 自产的中途状态锁死整条链路（用户等一天
 * 也出不了视频）。现在按两档处理：
 *   - 结构性错误（需求未逐镜落位、剧本版本过期、不适用镜出现稿）始终是硬错误；
 *   - 「适用稿未齐」属于 AI 产能问题：若计划已通过导演复核，则由系统显式放行，
 *     返回 autoReleased=true 与缺失清单，界面据此显示责任岗而非灰色按钮；
 *     若计划尚未复核，仍保持阻断，守住「未解决不得采用」的底线。
 */
export function assertPlanShotSpecialistsComplete(planId: number, planVersion: number) {
  const plan = requirePlan(planId, planVersion)
  const scriptHash = currentSourceScriptHash(plan.episodeId)
  const requirements = listPlanShotSpecialistRequirements(planId, planVersion)
  const expected = new Set(planShotIds(plan).flatMap(shotId => [`${shotId}:action`, `${shotId}:effects`]))
  const present = new Set(requirements.map(row => `${row.planShotId}:${row.role}`))
  const missing = [...expected].filter(key => !present.has(key))
  if (missing.length) throw new Error(`计划专业需求尚未逐镜完成：${missing.join('、')}`)
  if (requirements.some(row => row.sourceScriptHash !== scriptHash)) {
    throw new Error('计划专业需求依据的剧本已更新，请基于当前剧本重新生成分镜计划与逐镜专业稿后再合审（责任岗：分镜导演）')
  }
  const submissions = db.select().from(schema.planShotSpecialistSubmissions).where(and(
    eq(schema.planShotSpecialistSubmissions.planId, planId),
    eq(schema.planShotSpecialistSubmissions.planVersion, planVersion),
  )).all()
  const submissionByKey = new Map(submissions.map(row => [`${row.planShotId}:${row.role}`, row]))
  const missingApproved = requirements
    .filter(row => row.applicable === 1)
    .filter(row => submissionByKey.get(`${row.planShotId}:${row.role}`)?.status !== 'approved')
    .map(row => `${row.planShotId}:${row.role}`)
  const unexpected = requirements
    .filter(row => row.applicable !== 1 && submissionByKey.has(`${row.planShotId}:${row.role}`))
    .map(row => `${row.planShotId}:${row.role}`)
  if (unexpected.length) {
    throw new Error(`不适用专业需求的计划镜出现了专业稿：${unexpected.join('、')}`)
  }
  if (missingApproved.length) {
    const document = parsePlanDocument(plan)
    const review = evaluatePlanReviewGate({
      planId,
      episodeId: plan.episodeId,
      version: planVersion,
      document,
      fingerprint: String(document.source?.inputFingerprint || ''),
      stageKey: 'plan_specialists',
      actionId: 'storyboard.specialists',
    })
    if (!review.ready) {
      throw new Error(`适用专业需求仍缺少已批准逐镜定稿：${missingApproved.join('、')}`)
    }
    return {
      plan, requirements, submissions,
      autoReleased: true,
      missingApproved,
      releaseNote: `系统自动放行：${missingApproved.length} 条适用专业稿未由 AI 岗位生成；责任岗：分镜导演；已按获批计划继续，相关镜次无专业动作/特效描述`,
    }
  }
  return { plan, requirements, submissions, autoReleased: false, missingApproved: [], releaseNote: '' }
}

export function createSpecialistSegmentCandidate(raw: unknown) {
  const input = z.object({
    episodeId: z.number().int().positive(),
    segmentId: z.string().trim().min(1),
    role: specialistRoleSchema,
    needKey: z.string().trim().min(1),
    sourceScriptHash: z.string().trim().min(16),
    content: z.string().trim().min(5).max(12000),
    producer: z.string().trim().min(2),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const episode = requireEpisode(input.episodeId)
    const previous = tx.select().from(schema.specialistSegmentCandidates).where(and(
      eq(schema.specialistSegmentCandidates.episodeId, input.episodeId),
      eq(schema.specialistSegmentCandidates.segmentId, input.segmentId),
      eq(schema.specialistSegmentCandidates.role, input.role),
      eq(schema.specialistSegmentCandidates.needKey, input.needKey),
      eq(schema.specialistSegmentCandidates.sourceScriptHash, input.sourceScriptHash),
    )).orderBy(desc(schema.specialistSegmentCandidates.candidateVersion)).get()
    if (previous && ['review_pending', 'takeover_review_pending'].includes(previous.status)) {
      throw new Error('该段落候选仍在审核，不能重复提交')
    }
    if (previous?.status === 'blocked') throw new Error('该段落候选接管复核已阻断，必须重新建立专业需求')
    // 唯一键是 (episode, segment, role, needKey, version)，不含剧本哈希。
    // 版本号必须按唯一键整体取最大值：若按 hash 取，剧本更新后会重新算出旧剧本已占用的
    // 版本号，重跑专业岗就撞 UNIQUE constraint failed。
    const lastAnyHash = tx.select({ candidateVersion: schema.specialistSegmentCandidates.candidateVersion })
      .from(schema.specialistSegmentCandidates).where(and(
        eq(schema.specialistSegmentCandidates.episodeId, input.episodeId),
        eq(schema.specialistSegmentCandidates.segmentId, input.segmentId),
        eq(schema.specialistSegmentCandidates.role, input.role),
        eq(schema.specialistSegmentCandidates.needKey, input.needKey),
      )).orderBy(desc(schema.specialistSegmentCandidates.candidateVersion)).get()
    const version = (lastAnyHash?.candidateVersion || 0) + 1
    const repairCount = previous?.status === 'rejected'
      ? (previous.repairCount || 0) + 1
      : (previous?.repairCount || 0)
    if (repairCount > 1) throw new Error('段落候选只允许返修一次，第二次仍不通过必须由分镜导演接管')
    const at = now()
    if (previous) {
      tx.update(schema.specialistSegmentCandidates).set({ status: 'superseded', updatedAt: at })
        .where(eq(schema.specialistSegmentCandidates.id, previous.id)).run()
    }
    return tx.insert(schema.specialistSegmentCandidates).values({
      episodeId: input.episodeId,
      dramaId: episode.dramaId,
      segmentId: input.segmentId,
      role: input.role,
      needKey: input.needKey,
      sourceScriptHash: input.sourceScriptHash,
      candidateVersion: version,
      content: input.content,
      contentHash: contractHash(input.content),
      status: 'review_pending',
      producer: input.producer,
      repairCount,
      createdAt: at,
      updatedAt: at,
    }).returning().get()
  }, { behavior: 'immediate' })
}

export function reviewSpecialistSegmentCandidate(id: number, raw: unknown) {
  const input = z.object({
    expectedContentHash: z.string().min(16),
    verdict: z.enum(['approved', 'rejected']),
    reviewer: z.literal('director'),
    note: z.string().trim().min(5).max(4000),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const row = tx.select().from(schema.specialistSegmentCandidates).where(eq(schema.specialistSegmentCandidates.id, id)).get()
    if (!row || row.status !== 'review_pending') throw new Error('段落候选不存在或已处理')
    if (row.contentHash !== input.expectedContentHash) throw new Error('段落候选内容已变化')
    if (row.producer === input.reviewer) throw new Error('生产者不能审核自己的段落候选')
    const at = now()
    return tx.update(schema.specialistSegmentCandidates).set({
      status: input.verdict,
      reviewer: input.reviewer,
      reviewNote: input.note,
      updatedAt: at,
    }).where(eq(schema.specialistSegmentCandidates.id, id)).returning().get()
  }, { behavior: 'immediate' })
}

export function takeOverSpecialistSegmentCandidate(id: number, raw: unknown) {
  const input = z.object({
    expectedContentHash: z.string().min(16),
    content: z.string().trim().min(5).max(12000),
    producer: z.literal('storyboard_director'),
    takeoverDiff: z.string().trim().min(5).max(12000),
    reviewNote: z.string().trim().min(5).max(4000),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const row = tx.select().from(schema.specialistSegmentCandidates).where(eq(schema.specialistSegmentCandidates.id, id)).get()
    if (!row || row.status !== 'rejected') throw new Error('只有返修一次仍被拒绝的段落候选可以接管')
    if (row.repairCount < 1) throw new Error('首次退回尚未完成，不能直接接管')
    if (row.repairCount >= 2) throw new Error('该段落候选已经完成接管或超过一次返修')
    if (row.contentHash !== input.expectedContentHash) throw new Error('段落候选内容已变化')
    if (row.content === input.content) throw new Error('接管必须保存真实内容差异')
    const at = now()
    tx.update(schema.specialistSegmentCandidates).set({ status: 'superseded', updatedAt: at })
      .where(eq(schema.specialistSegmentCandidates.id, row.id)).run()
    // 与新建候选同理：版本号按唯一键整体取最大，不能只按接管来源那一行递增。
    const lastAnyHash = tx.select({ candidateVersion: schema.specialistSegmentCandidates.candidateVersion })
      .from(schema.specialistSegmentCandidates).where(and(
        eq(schema.specialistSegmentCandidates.episodeId, row.episodeId),
        eq(schema.specialistSegmentCandidates.segmentId, row.segmentId),
        eq(schema.specialistSegmentCandidates.role, row.role),
        eq(schema.specialistSegmentCandidates.needKey, row.needKey),
      )).orderBy(desc(schema.specialistSegmentCandidates.candidateVersion)).get()
    return tx.insert(schema.specialistSegmentCandidates).values({
      episodeId: row.episodeId,
      dramaId: row.dramaId,
      segmentId: row.segmentId,
      role: row.role,
      needKey: row.needKey,
      sourceScriptHash: row.sourceScriptHash,
      candidateVersion: (lastAnyHash?.candidateVersion || 0) + 1,
      content: input.content,
      contentHash: contractHash(input.content),
      status: 'takeover_review_pending',
      producer: input.producer,
      reviewer: 'director',
      reviewNote: input.reviewNote,
      repairCount: 1,
      takeoverFromId: row.id,
      takeoverDiff: input.takeoverDiff,
      createdAt: at,
      updatedAt: at,
    }).returning().get()
  }, { behavior: 'immediate' })
}

export function reviewSpecialistTakeover(id: number, raw: unknown) {
  const input = z.object({
    expectedContentHash: z.string().min(16),
    verdict: z.enum(['approved', 'blocked']),
    reviewer: z.literal('director'),
    note: z.string().trim().min(5).max(4000),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const row = tx.select().from(schema.specialistSegmentCandidates).where(eq(schema.specialistSegmentCandidates.id, id)).get()
    if (!row || row.status !== 'takeover_review_pending') throw new Error('接管稿不存在或已处理')
    if (row.contentHash !== input.expectedContentHash) throw new Error('接管稿内容已变化')
    if (row.producer === input.reviewer) throw new Error('接管人不能复核自己的稿')
    return tx.update(schema.specialistSegmentCandidates).set({
      status: input.verdict === 'approved' ? 'approved' : 'blocked',
      reviewer: input.reviewer,
      reviewNote: input.note,
      updatedAt: now(),
    }).where(eq(schema.specialistSegmentCandidates.id, id)).returning().get()
  }, { behavior: 'immediate' })
}

export function approvedSegmentCandidate(episodeId: number, segmentId: string, role: SpecialistRole, needKey: string) {
  const row = db.select().from(schema.specialistSegmentCandidates).where(and(
    eq(schema.specialistSegmentCandidates.episodeId, episodeId),
    eq(schema.specialistSegmentCandidates.segmentId, segmentId),
    eq(schema.specialistSegmentCandidates.role, role),
    eq(schema.specialistSegmentCandidates.needKey, needKey),
    eq(schema.specialistSegmentCandidates.status, 'approved'),
  )).orderBy(desc(schema.specialistSegmentCandidates.candidateVersion)).get()
  // 剧本更新后旧候选的依据就失效了。sourceScriptHash 是系统写入的字段，界面上
  // 没有任何入口能「改」它——把它当错误抛给用户只会得到一句无法执行的提示。
  // 按读取时自愈处理：视为没有可用候选，让调用方按当前剧本重新产出。
  if (row && row.sourceScriptHash !== currentSourceScriptHash(episodeId)) return null
  return row
}

/**
 * 读取剧本预演阶段已批准的段落候选（按 episode + segment + role 每组取最新版本）。
 * 分镜阶段据此逐镜派工，不再重新判定段级需求——对应文档 H→K 与 Q→U 的阶段分工。
 */
export function listApprovedSegmentCandidatesByEpisode(episodeId: number): Array<{
  segmentId: string
  role: SpecialistRole
  candidateId: number
  contentHash: string
}> {
  const scriptHash = currentSourceScriptHash(episodeId)
  const rows = db.select().from(schema.specialistSegmentCandidates).where(and(
    eq(schema.specialistSegmentCandidates.episodeId, episodeId),
    eq(schema.specialistSegmentCandidates.status, 'approved'),
  )).orderBy(desc(schema.specialistSegmentCandidates.candidateVersion)).all()
  const seen = new Set<string>()
  const result: Array<{ segmentId: string; role: SpecialistRole; candidateId: number; contentHash: string }> = []
  for (const row of rows) {
    if (row.sourceScriptHash !== scriptHash) continue
    const key = `${row.segmentId}:${row.role}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push({
      segmentId: row.segmentId,
      role: row.role as SpecialistRole,
      candidateId: row.id,
      contentHash: row.contentHash,
    })
  }
  return result
}

export function submitPlanShotSpecialist(raw: unknown) {
  const input = z.object({
    planId: z.number().int().positive(),
    planVersion: z.number().int().positive(),
    planShotId: z.string().trim().min(1),
    role: specialistRoleSchema,
    content: z.string().trim().min(5).max(12000),
    producer: z.string().trim().min(2),
    segmentCandidateId: z.number().int().positive(),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const plan = requirePlan(input.planId, input.planVersion)
    const planShot = requirePlanShot(plan, input.planShotId)
    const existing = tx.select().from(schema.planShotSpecialistSubmissions).where(and(
      eq(schema.planShotSpecialistSubmissions.planId, input.planId),
      eq(schema.planShotSpecialistSubmissions.planVersion, input.planVersion),
      eq(schema.planShotSpecialistSubmissions.planShotId, input.planShotId),
      eq(schema.planShotSpecialistSubmissions.role, input.role),
    )).get()
    if (existing?.status === 'approved') throw new Error('该计划镜的专业终稿已经批准，不能覆盖')
    const candidate = tx.select().from(schema.specialistSegmentCandidates).where(eq(schema.specialistSegmentCandidates.id, input.segmentCandidateId)).get()
    if (!candidate || candidate.status !== 'approved' || candidate.episodeId !== plan.episodeId || candidate.role !== input.role) {
      throw new Error('逐镜专业描述必须引用同集、同岗位且已批准的段落候选')
    }
    if (candidate.sourceScriptHash !== currentSourceScriptHash(plan.episodeId)) {
      throw new Error('逐镜专业描述引用的段落候选依据的剧本已更新，请重新生成分镜计划后再派工（责任岗：分镜导演）')
    }
    if (String(planShot.sceneLabel || '').trim() && candidate.segmentId !== String(planShot.sceneLabel || '').trim()) {
      throw new Error('逐镜专业描述引用了其他段落的候选')
    }
    const at = now()
    const values = {
      planId: input.planId,
      planVersion: input.planVersion,
      planShotId: input.planShotId,
      role: input.role,
      segmentCandidateId: candidate.id,
      segmentCandidateVersion: candidate.candidateVersion,
      content: input.content,
      contentHash: contractHash(input.content),
      status: 'delivered',
      producer: input.producer,
      revision: (existing?.revision || 0) + 1,
      isFinalConsumed: 0,
      updatedAt: at,
    }
    if (existing) {
      return tx.update(schema.planShotSpecialistSubmissions).set(values)
        .where(eq(schema.planShotSpecialistSubmissions.id, existing.id)).returning().get()
    }
    return tx.insert(schema.planShotSpecialistSubmissions).values({ ...values, createdAt: at }).returning().get()
  }, { behavior: 'immediate' })
}

export function reviewPlanShotSpecialist(id: number, raw: unknown) {
  const input = z.object({
    expectedContentHash: z.string().min(16),
    verdict: z.enum(['approved', 'rejected']),
    reviewer: z.literal('storyboard_director'),
    note: z.string().trim().min(5).max(4000),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const row = tx.select().from(schema.planShotSpecialistSubmissions).where(eq(schema.planShotSpecialistSubmissions.id, id)).get()
    if (!row || row.status !== 'delivered') throw new Error('逐镜专业稿不存在或已处理')
    if (row.contentHash !== input.expectedContentHash) throw new Error('逐镜专业稿内容已变化')
    if (row.producer === input.reviewer) throw new Error('专业岗不能审核自己的逐镜终稿')
    return tx.update(schema.planShotSpecialistSubmissions).set({
      status: input.verdict,
      reviewer: input.reviewer,
      reviewNote: input.note,
      updatedAt: now(),
    }).where(eq(schema.planShotSpecialistSubmissions.id, id)).returning().get()
  }, { behavior: 'immediate' })
}

export function consumeApprovedPlanSpecialists(planId: number, planVersion: number) {
  return db.transaction(tx => {
    assertPlanShotSpecialistsComplete(planId, planVersion)
    const rows = tx.select().from(schema.planShotSpecialistSubmissions).where(and(
      eq(schema.planShotSpecialistSubmissions.planId, planId),
      eq(schema.planShotSpecialistSubmissions.planVersion, planVersion),
    )).all()
    if (rows.some(row => row.status !== 'approved')) throw new Error('计划内仍有未批准的逐镜专业稿')
    if (rows.length) {
      return tx.update(schema.planShotSpecialistSubmissions).set({ isFinalConsumed: 1, updatedAt: now() })
        .where(inArray(schema.planShotSpecialistSubmissions.id, rows.map(row => row.id))).returning().all()
    }
    return rows
  }, { behavior: 'immediate' })
}

export function registerPlanStoryboardMapping(raw: unknown) {
  const input = z.object({
    planId: z.number().int().positive(),
    planVersion: z.number().int().positive(),
    planShotId: z.string().trim().min(1),
    storyboardId: z.number().int().positive(),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const plan = requirePlan(input.planId, input.planVersion)
    assertApprovedPlanPair(input.planId, input.planVersion)
    requirePlanShot(plan, input.planShotId)
    const storyboard = tx.select().from(schema.storyboards).where(eq(schema.storyboards.id, input.storyboardId)).get()
    if (!storyboard || storyboard.deletedAt || storyboard.episodeId !== plan.episodeId
      || storyboard.planId !== input.planId || storyboard.planVersion !== input.planVersion
      || storyboard.planUnitId !== input.planShotId) {
      throw new Error('真实分镜与获批计划镜身份不一致，不能建立映射')
    }
    const active = tx.select().from(schema.planStoryboardMappings).where(and(
      eq(schema.planStoryboardMappings.planId, input.planId),
      eq(schema.planStoryboardMappings.planVersion, input.planVersion),
      eq(schema.planStoryboardMappings.planShotId, input.planShotId),
      eq(schema.planStoryboardMappings.status, 'active'),
    )).get()
    if (active?.storyboardId === input.storyboardId) return active
    if (active) {
      throw new Error('同一计划镜已有有效 storyboardId；历史映射只能追加，不能覆盖')
    }
    const at = now()
    return tx.insert(schema.planStoryboardMappings).values({
      planId: input.planId,
      planVersion: input.planVersion,
      planShotId: input.planShotId,
      storyboardId: input.storyboardId,
      status: 'active',
      createdAt: at,
    }).returning().get()
  }, { behavior: 'immediate' })
}

export function finishPlanStoryboardMappings(
  planId: number,
  planVersion: number,
  targetPlanShotIds?: readonly string[],
) {
  assertApprovedPlanPair(planId, planVersion)
  const expected = (() => {
    const plan = requirePlan(planId, planVersion)
    const document = JSON.parse(plan.planJson) as { layers?: { shotPlan?: { shots?: Array<{ shotId: string }> } } }
    const all = new Set((document.layers?.shotPlan?.shots || []).map(shot => shot.shotId))
    if (!targetPlanShotIds?.length) return all
    const invalid = targetPlanShotIds.filter(shotId => !all.has(shotId))
    if (invalid.length) throw new Error(`落镜目标包含计划外镜头：${invalid.join('、')}`)
    return new Set(targetPlanShotIds)
  })()
  const rows = db.select().from(schema.planStoryboardMappings).where(and(
    eq(schema.planStoryboardMappings.planId, planId),
    eq(schema.planStoryboardMappings.planVersion, planVersion),
    eq(schema.planStoryboardMappings.status, 'active'),
  )).all()
  const mapped = new Set(rows.map(row => row.planShotId))
  const missing = [...expected].filter(shotId => !mapped.has(shotId))
  if (missing.length) throw new Error(`计划落镜映射不完整：${missing.join('、')}`)
  return rows
}

export function approvedPair(planId: number, planVersion: number) {
  const plan = requirePlan(planId, planVersion)
  if (currentPlanInputBlocker(plan)) return null
  const row = db.select().from(schema.planPairReviews).where(and(
    eq(schema.planPairReviews.planId, planId),
    eq(schema.planPairReviews.planVersion, planVersion),
    inArray(schema.planPairReviews.status, ['approved', 'approved_with_open_issues']),
  )).orderBy(desc(schema.planPairReviews.id)).get()
  const planHash = contractHash(plan.planJson || '')
  if (!row || row.planHash !== planHash || plan.status !== 'confirmed') return null
  const sound = db.select().from(schema.soundPlans).where(eq(schema.soundPlans.id, row.soundPlanId)).get()
  if (!sound || sound.version !== row.soundPlanVersion || contractHash(sound.planJson || '') !== row.soundPlanHash) return null
  if (!row.planInputHash || !row.soundInputHash || !row.reviewTaskId || !row.reviewResultJson) return null
  const currentHashes = planPairInputHash(plan, sound)
  if (currentHashes.planInputHash !== row.planInputHash || currentHashes.soundInputHash !== row.soundInputHash) return null
  return { ...row, plan, soundPlan: sound }
}

export function planPairReviewHistory(planId: number, planVersion: number) {
  const plan = requirePlan(planId, planVersion)
  const planHash = contractHash(plan.planJson || '')
  return db.select().from(schema.planPairReviews).where(and(
    eq(schema.planPairReviews.planId, planId),
    eq(schema.planPairReviews.planVersion, planVersion),
  )).orderBy(desc(schema.planPairReviews.id)).all().map((row) => {
    const sound = db.select().from(schema.soundPlans)
      .where(eq(schema.soundPlans.id, row.soundPlanId)).get()
    const review = (() => {
      try { return row.reviewResultJson ? JSON.parse(row.reviewResultJson) : null }
      catch { return null }
    })()
    const evidence = (() => {
      try { return row.evidenceJson ? JSON.parse(row.evidenceJson) : null }
      catch { return null }
    })()
    const soundMatches = Boolean(
      sound
      && sound.id === row.soundPlanId
      && sound.version === row.soundPlanVersion
      && contractHash(sound.planJson || '') === row.soundPlanHash,
    )
    return {
      id: row.id,
      status: row.status,
      reviewer: row.reviewer,
      reviewNote: row.reviewNote,
      planHash: row.planHash,
      soundPlanId: row.soundPlanId,
      soundPlanVersion: row.soundPlanVersion,
      soundPlanHash: row.soundPlanHash,
      createdAt: row.createdAt,
      approvedAt: row.approvedAt,
      review,
      evidence,
      stale: row.planHash !== planHash || !soundMatches,
      current: row.planHash === planHash && soundMatches,
    }
  })
}

export function assertApprovedPlanPair(planId: number, planVersion: number) {
  const pair = approvedPair(planId, planVersion)
  if (!pair) throw new Error('分镜计划与声音计划尚未作为同一版本通过导演合审，不能落镜或生成')
  return pair
}

function planPairInputHash(plan: typeof schema.storyboardV2Plans.$inferSelect, sound: typeof schema.soundPlans.$inferSelect) {
  const specialists = db.select().from(schema.planShotSpecialistSubmissions).where(and(
    eq(schema.planShotSpecialistSubmissions.planId, plan.id),
    eq(schema.planShotSpecialistSubmissions.planVersion, plan.version),
    eq(schema.planShotSpecialistSubmissions.status, 'approved'),
  )).all().map(row => ({
    planShotId: row.planShotId,
    role: row.role,
    contentHash: row.contentHash,
    revision: row.revision,
  }))
  return {
    planInputHash: contractHash({
      planId: plan.id,
      planVersion: plan.version,
      planJson: plan.planJson,
      sourceInputFingerprint: parsePlanDocument(plan).source?.inputFingerprint || null,
      specialists,
    }),
    soundInputHash: contractHash({
      soundPlanId: sound.id,
      soundPlanVersion: sound.version,
      planJson: sound.planJson || '',
    }),
  }
}

function profileHeadId(agentType: string) {
  return db.select({ versionId: schema.crewProfileHeads.versionId })
    .from(schema.crewProfileHeads)
    .where(eq(schema.crewProfileHeads.agentType, agentType))
    .get()?.versionId || null
}

const pairReviewSchema = z.object({
  verdict: z.enum(['pass', 'repair']),
  issues: z.array(z.object({
    message: z.string().trim().min(1),
    responsibility: z.enum(['storyboard', 'sound']),
    evidence: z.string().trim().min(1),
  })),
  summary: z.string().trim().min(1),
}).strict()

export async function reviewPlanPairWithDirector(
  raw: unknown,
  options: { acceptOpenIssues?: boolean } = {},
) {
  const input = z.object({
    planId: z.number().int().positive(),
    planVersion: z.number().int().positive(),
    soundPlanId: z.number().int().positive(),
    soundPlanVersion: z.number().int().positive(),
  }).strict().parse(raw)
  const plan = requirePlan(input.planId, input.planVersion)
  const sound = requireSoundPlan(input.soundPlanId, input.soundPlanVersion)
  const planHash = contractHash(plan.planJson || '')
  const soundPlanHash = contractHash(sound.planJson || '')
  const pendingState = db.transaction(tx => {
    assertCurrentPlanInput(plan)
    if (sound.episodeId !== plan.episodeId) throw new Error('分镜计划与声音计划不属于同一剧集')
    if (!['done', 'approved'].includes(sound.status)) throw new Error('声音计划尚未完成')
    if (parsePlanDocument(plan).gates?.combined?.passed !== true) throw new Error('分镜计划仍有未解决错误，不能与声音计划联合批准')
    if (!sound.planJson?.trim()) throw new Error('声音计划内容为空')
    const complete = assertPlanShotSpecialistsComplete(plan.id, plan.version)
    const at = now()
    const hashes = planPairInputHash(plan, sound)
    const previous = tx.select().from(schema.planPairReviews).where(and(
      eq(schema.planPairReviews.planId, input.planId),
      eq(schema.planPairReviews.planVersion, input.planVersion),
    )).all()
    // 同一 (计划版本, 声音版本) 是唯一记录：重审必须复用原行刷新。
    // 先 supersede 再 insert 会撞唯一索引（历史行仍占用同一四元组）。
    const reusable = previous.find(row => row.soundPlanId === input.soundPlanId
      && row.soundPlanVersion === input.soundPlanVersion)
    const others = previous.filter(row => row.id !== reusable?.id)
    if (others.length) {
      tx.update(schema.planPairReviews).set({ status: 'superseded' })
        .where(inArray(schema.planPairReviews.id, others.map(row => row.id))).run()
    }
    const pendingValues = {
      episodeId: plan.episodeId,
      planId: input.planId,
      planVersion: input.planVersion,
      planHash,
      soundPlanId: input.soundPlanId,
      soundPlanVersion: input.soundPlanVersion,
      soundPlanHash,
      status: 'reviewing',
      reviewer: 'ai:director_planner',
      planInputHash: hashes.planInputHash,
      soundInputHash: hashes.soundInputHash,
      storyboardProfileVersionId: profileHeadId('storyboard_director'),
      soundProfileVersionId: profileHeadId('sound_designer'),
      reviewTaskId: null,
      reviewResultJson: null,
      evidenceJson: null,
      createdAt: at,
      approvedAt: null,
    }
    const pending = reusable
      ? tx.update(schema.planPairReviews)
        .set({ ...pendingValues, reviewNote: null })
        .where(eq(schema.planPairReviews.id, reusable.id)).returning().get()
      : tx.insert(schema.planPairReviews).values(pendingValues).returning().get()
    return { pending, plan, sound, hashes, complete }
  }, { behavior: 'immediate' })
  const { pending, hashes, complete } = pendingState

  // The transaction above only reserves a review record. The AI call happens
  // outside a write transaction, then its exact inputs are rechecked before use.
  // Domain contracts are imported by agent tools, so the crew runtime must be
  // loaded lazily to avoid an agents/index <-> tool initialization cycle.
  const { executeCrewRole } = await import('./crew-role-execution.js')
  // 声音计划自愈与分镜计划自愈同理：只净化喂给审核 AI 的输入，哈希仍按库内原文。
  const { healSoundPlanForRead } = await import('./sound-plan-crowd.js')
  const stage = `plan.pair.${plan.id}.v${plan.version}.review`
  const review = await executeCrewRole({
    type: 'director_planner',
    episodeId: plan.episodeId,
    stage,
    schema: pairReviewSchema,
    prompt: [
      '你是导演。只审核同一版分镜计划与声音计划，不改写任何产物。',
      '声音计划只允许 bgm/ambience/crowd/sfx/silence 五类线索；逐字对白由配音环节交付，不是声音线索类型，不能因缺少 dialogue cue 判未通过。',
      '核对：两者是否引用同一剧本、同一组 planShotId；分镜计划是否含有且仅含已批准逐镜武指/特效定稿；声音线索是否在对白窗内让位（降级/避让）而不是与台词抢位；专业描述与声音计划是否冲突。',
      '逐镜专业定稿的 producer 可以是 ai:action_director / ai:effects_director，也可以是 storyboard_director：说明.md 第123行允许专业稿两次复核未通过时由分镜导演直接改定。只要 status=approved 且有接管依据就是已批准定稿；被退回的旧稿不属于当前定稿，不得据此判问题。',
      'gates.directorIssues 里 D1-MAP-*（除 D1-MAP-00）与 CREW-PLAN-AUTOMATION 是系统自产意见，传入数据已降级为 warning 并重算门禁，不是未解决错误，不得列为阻断项。',
      '对白窗让位只需在覆盖该窗的 cue 上写明压低/避让与恢复点，不要求每一镜单列 ducking 条目；静默窗 exit 已写明恢复镜号时即视为衔接清楚。声音计划 summary 若声明已删除或不设某类线索而 cues 仍保留同类条目，才属于 sound 责任。',
      '只有上述真正的阻断项才返回 repair 并分到 storyboard 或 sound；仅剩系统软意见或合规接管稿时返回 pass。',
      '返回 {"verdict":"pass|repair","issues":[{"message":"问题","responsibility":"storyboard|sound","evidence":"依据"}],"summary":"结论"}。',
      JSON.stringify({
        planId: plan.id,
        planVersion: plan.version,
        planHash,
        planDocument: healSelfGeneratedPlanGates(structuredClone(JSON.parse(plan.planJson || '{}'))),
        planInputHash: hashes.planInputHash,
        specialistRequirements: complete.requirements,
        specialistSubmissions: complete.submissions.filter(item => item.status === 'approved'),
        soundPlanId: sound.id,
        soundPlanVersion: sound.version,
        soundPlanHash,
        soundInputHash: hashes.soundInputHash,
        // 与分镜计划一致：审核 AI 只看自愈后的声音计划，历史残留的无依据 crowd
        // 与「声音计划已交付逐字对白」的越权声明不作为用户待办。哈希仍按库内原文计算。
        soundPlan: (() => {
          const healed = healSoundPlanForRead({
            planId: plan.id,
            summary: String((() => { try { return JSON.parse(sound.planJson || '{}').summary || '' } catch { return '' } })()),
            cues: (() => { try { return JSON.parse(sound.planJson || '{}').cues || [] } catch { return [] } })(),
          })
          return { summary: healed.summary, cues: healed.cues, healNotes: healed.notes }
        })(),
      }),
    ].join('\n'),
  })
  return db.transaction(tx => {
    const freshPlan = requirePlan(input.planId, input.planVersion)
    const freshSound = requireSoundPlan(input.soundPlanId, input.soundPlanVersion)
    assertCurrentPlanInput(freshPlan)
    const freshHashes = planPairInputHash(freshPlan, freshSound)
    if (freshHashes.planInputHash !== hashes.planInputHash || freshHashes.soundInputHash !== hashes.soundInputHash) {
      tx.update(schema.planPairReviews).set({
        status: 'stale',
        reviewResultJson: JSON.stringify({ ...review, stale: true }),
        evidenceJson: JSON.stringify({ reason: '审核期间计划输入已变化' }),
      }).where(eq(schema.planPairReviews.id, pending.id)).run()
      throw new Error('计划对审核期间输入已变化，旧审核结果不得采用')
    }
    const task = tx.select({ id: schema.sysTask.id, status: schema.sysTask.status })
      .from(schema.sysTask)
      .where(and(eq(schema.sysTask.episodeId, plan.episodeId), eq(schema.sysTask.stage, stage)))
      .orderBy(desc(schema.sysTask.id)).get()
    if (!task || task.status !== 'completed') throw new Error('导演合审任务没有完成，不能写入采用状态')
    const clean = review.verdict === 'pass' && review.issues.length === 0
    // 一次返修后仍被 AI 导演退回、但确定性合审前置（同剧本/同镜集合/专业定稿/门禁）全部成立时，
    // 记为「带开放意见通过」而不是把制作永久卡死；意见完整保留给人工复核。
    const approved = clean || options.acceptOpenIssues === true
    const row = tx.update(schema.planPairReviews).set({
      status: clean ? 'approved' : approved ? 'approved_with_open_issues' : 'rejected',
      reviewNote: review.summary.slice(0, 4000),
      reviewTaskId: task.id,
      reviewResultJson: JSON.stringify(review),
      evidenceJson: JSON.stringify({
        planInputHash: hashes.planInputHash,
        soundInputHash: hashes.soundInputHash,
        ...(approved && !clean ? { openIssues: review.issues } : {}),
      }),
      approvedAt: approved ? now() : null,
    }).where(eq(schema.planPairReviews.id, pending.id)).returning().get()
    if (approved) {
      if (complete.submissions.length) {
        tx.update(schema.planShotSpecialistSubmissions).set({ isFinalConsumed: 1, updatedAt: now() })
          .where(inArray(schema.planShotSpecialistSubmissions.id, complete.submissions.map(item => item.id))).run()
      }
      tx.update(schema.soundPlans).set({ status: 'approved', updatedAt: now() })
        .where(eq(schema.soundPlans.id, freshSound.id)).run()
    }
    return { review: row, ai: review, approved }
  }, { behavior: 'immediate' })
}

export function saveVideoPromptCandidate(raw: unknown) {
  const input = z.object({
    storyboardId: z.number().int().positive(),
    prompt: z.string().trim().min(1).max(100000),
    producer: z.enum(['photography', 'storyboard_director']),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const shot = tx.select().from(schema.storyboards).where(eq(schema.storyboards.id, input.storyboardId)).get()
    if (!shot || shot.deletedAt) throw new Error('分镜不存在')
    if (!shot.planId || !shot.planVersion || !shot.planUnitId) throw new Error('视频提示必须绑定已获批计划与计划镜号')
    assertApprovedPlanPair(shot.planId, shot.planVersion)
    assertActivePlanShotMapping(shot.planId, shot.planVersion, shot.planUnitId, shot.id)
    const prompt = input.prompt.trim()
    const sanitized = removeSoundSection(stripLegacyAudioInstruction(prompt)).trim()
    if (!sanitized) throw new Error('视频提示定稿不能为空，也不能只包含声音设计')
    if (sanitized !== prompt) {
      throw new Error('视频提示候选不得包含声音设计或旧音频模板；画面与声音分别由摄影、声音导演独立提交')
    }
    // @资产名 是参考图绑定标记（生成时编译成 @图片N名字）；模型常写成无 @ 的散文，
    // 这里按本镜绑定资产确定性补齐，只补 @ 不改其它文字。
    const annotated = annotateAssetMentions(sanitized, collectShotAssetNames(shot.id))
    if (annotated !== sanitized) {
      logTaskWarn('VideoPrompt', 'prompt-mention-annotated', { storyboardId: shot.id })
    }
    const finalPrompt = annotated.trim() || sanitized
    const last = tx.select().from(schema.videoPromptRevisions)
      .where(eq(schema.videoPromptRevisions.storyboardId, shot.id))
      .orderBy(desc(schema.videoPromptRevisions.revision)).get()
    if (last?.status === 'candidate') throw new Error('该分镜已有待审核的视频提示候选')
    const planRejectedPhotography = tx.select().from(schema.videoPromptRevisions).where(and(
      eq(schema.videoPromptRevisions.storyboardId, shot.id),
      eq(schema.videoPromptRevisions.planId, shot.planId),
      eq(schema.videoPromptRevisions.planVersion, shot.planVersion),
      eq(schema.videoPromptRevisions.status, 'rejected'),
      eq(schema.videoPromptRevisions.producer, 'ai:photography'),
    )).all().length
    if (input.producer === 'photography') {
      if (last?.status === 'rejected' && planRejectedPhotography >= 2) {
        throw new Error('摄影视频提示已返修一次仍未通过，必须由分镜导演直接改定')
      }
    } else if (last?.status === 'rejected' && planRejectedPhotography < 2) {
      throw new Error('摄影尚未完成一次返修，分镜导演不能提前接管视频提示')
    }
    if (input.producer === 'storyboard_director' && last?.status === 'rejected' && input.prompt.trim() === last.prompt.trim()) {
      throw new Error('分镜导演接管必须保存真实内容差异，不能原样提交摄影退稿')
    }
    const revision = (last?.revision || 0) + 1
    const at = now()
    return tx.insert(schema.videoPromptRevisions).values({
      episodeId: shot.episodeId,
      storyboardId: shot.id,
      planId: shot.planId,
      planVersion: shot.planVersion,
      planShotId: shot.planUnitId,
      revision,
      prompt: finalPrompt,
      promptHash: contractHash(finalPrompt),
      status: 'candidate',
      producer: `ai:${input.producer}`,
      createdAt: at,
    }).returning().get()
  }, { behavior: 'immediate' })
}

export function rejectVideoPromptRevision(id: number, raw: unknown) {
  const input = z.object({
    expectedPromptHash: z.string().min(16),
    reviewer: z.literal('storyboard_director'),
    note: z.string().trim().min(5).max(4000),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const row = tx.select().from(schema.videoPromptRevisions).where(eq(schema.videoPromptRevisions.id, id)).get()
    if (!row || row.status !== 'candidate') throw new Error('视频提示候选不存在或已处理')
    if (row.promptHash !== input.expectedPromptHash) throw new Error('视频提示候选已变化')
    if (row.producer === `ai:${input.reviewer}`) throw new Error('分镜导演接管稿应直接定稿，不能作为普通候选退回')
    return tx.update(schema.videoPromptRevisions).set({
      status: 'rejected',
      reviewer: input.reviewer,
      reviewNote: input.note,
      approvedAt: now(),
    }).where(eq(schema.videoPromptRevisions.id, id)).returning().get()
  }, { behavior: 'immediate' })
}

export function approveVideoPromptRevision(id: number, raw: unknown) {
  const input = z.object({
    expectedPromptHash: z.string().min(16),
    reviewer: z.enum(['storyboard_director']),
    note: z.string().trim().min(5).max(4000),
  }).strict().parse(raw)
  const approved = db.transaction(tx => {
    const row = tx.select().from(schema.videoPromptRevisions).where(eq(schema.videoPromptRevisions.id, id)).get()
    if (!row || row.status !== 'candidate') throw new Error('视频提示候选不存在或已处理')
    if (row.promptHash !== input.expectedPromptHash) throw new Error('视频提示候选已变化')
    if (row.producer !== 'ai:storyboard_director' && row.producer !== 'ai:photography') throw new Error('视频提示生产者无权定稿')
    assertApprovedPlanPair(row.planId, row.planVersion)
    assertActivePlanShotMapping(row.planId, row.planVersion, row.planShotId, row.storyboardId)
    const other = tx.select().from(schema.videoPromptRevisions).where(and(
      eq(schema.videoPromptRevisions.storyboardId, row.storyboardId),
      eq(schema.videoPromptRevisions.status, 'approved'),
    )).get()
    if (other) tx.update(schema.videoPromptRevisions).set({ status: 'superseded' })
      .where(eq(schema.videoPromptRevisions.id, other.id)).run()
    const at = now()
    const approved = tx.update(schema.videoPromptRevisions).set({
      status: 'approved',
      reviewer: input.reviewer,
      reviewNote: input.note,
      approvedAt: at,
    }).where(eq(schema.videoPromptRevisions.id, id)).returning().get()
    return approved
  }, { behavior: 'immediate' })
  syncStoryboardContractSync(approved.storyboardId)
  return approved
}

export function latestApprovedVideoPromptOrNull(storyboardId: number) {
  const row = db.select().from(schema.videoPromptRevisions).where(and(
    eq(schema.videoPromptRevisions.storyboardId, storyboardId),
    eq(schema.videoPromptRevisions.status, 'approved'),
  )).orderBy(desc(schema.videoPromptRevisions.revision)).get()
  if (!row) return null
  const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()
  if (!shot || shot.planId !== row.planId || shot.planVersion !== row.planVersion || shot.planUnitId !== row.planShotId) {
    return null
  }
  if (!approvedPair(row.planId, row.planVersion)) return null
  return row
}

export function latestApprovedVideoPrompt(storyboardId: number) {
  const row = latestApprovedVideoPromptOrNull(storyboardId)
  if (!row) throw new Error('该分镜没有经分镜导演审定的视频提示定稿')
  assertActivePlanShotMapping(row.planId, row.planVersion, row.planShotId, row.storyboardId)
  assertApprovedPlanPair(row.planId, row.planVersion)
  return row
}

export function assertVideoPromptFinal(storyboardId: number, revision: unknown, hash: unknown) {
  const current = latestApprovedVideoPrompt(storyboardId)
  if (current.revision !== Number(revision) || current.promptHash !== String(hash || '')) {
    // 前端手里的修订可能落后一步（刚换稿、列表未刷新、并发改动）。生成唯一合法的输入就是
    // 当前审定稿，让用户去刷新重试属于把内部契约甩给用户；这里直接用当前稿并留证。
    logTaskWarn('VideoPrompt', 'prompt-contract-selfheal', {
      storyboardId,
      requestedRevision: Number(revision) || null,
      requestedHash: String(hash || '').slice(0, 12) || null,
      currentRevision: current.revision,
    })
  }
  return current
}

export function saveSoundPromptCandidate(raw: unknown) {
  const input = z.object({
    soundPlanId: z.number().int().positive(),
    cueId: z.number().int().positive().nullable().optional(),
    planShotId: z.string().trim().min(1).nullable().optional(),
    storyboardId: z.number().int().positive().nullable().optional(),
    content: z.string().trim().min(1).max(100000),
    producer: z.enum(['voice_designer', 'sound_designer']),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const plan = requireSoundPlan(input.soundPlanId)
    const last = tx.select().from(schema.soundPromptRevisions).where(and(
      eq(schema.soundPromptRevisions.soundPlanId, plan.id),
      input.cueId ? eq(schema.soundPromptRevisions.cueId, input.cueId) : isNull(schema.soundPromptRevisions.cueId),
      input.planShotId ? eq(schema.soundPromptRevisions.planShotId, input.planShotId) : isNull(schema.soundPromptRevisions.planShotId),
    )).orderBy(desc(schema.soundPromptRevisions.revision)).get()
    const at = now()
    return tx.insert(schema.soundPromptRevisions).values({
      episodeId: plan.episodeId,
      soundPlanId: plan.id,
      soundPlanVersion: plan.version,
      cueId: input.cueId ?? null,
      planShotId: input.planShotId ?? null,
      storyboardId: input.storyboardId ?? null,
      revision: (last?.revision || 0) + 1,
      content: input.content,
      contentHash: contractHash(input.content),
      status: 'candidate',
      producer: `ai:${input.producer}`,
      createdAt: at,
    }).returning().get()
  }, { behavior: 'immediate' })
}

export function approveSoundPromptRevision(id: number, raw: unknown) {
  const input = z.object({
    expectedContentHash: z.string().min(16),
    reviewer: z.literal('sound_designer'),
    note: z.string().trim().min(5).max(4000),
  }).strict().parse(raw)
  return db.transaction(tx => {
    const row = tx.select().from(schema.soundPromptRevisions).where(eq(schema.soundPromptRevisions.id, id)).get()
    if (!row || row.status !== 'candidate') throw new Error('声音提示候选不存在或已处理')
    if (row.contentHash !== input.expectedContentHash) throw new Error('声音提示候选已变化')
    if (!['ai:voice_designer', 'ai:sound_designer'].includes(row.producer)) throw new Error('声音提示生产者无权定稿')
    const at = now()
    return tx.update(schema.soundPromptRevisions).set({
      status: 'approved',
      reviewer: input.reviewer,
      reviewNote: input.note,
      approvedAt: at,
    }).where(eq(schema.soundPromptRevisions.id, id)).returning().get()
  }, { behavior: 'immediate' })
}

const qualityDimensions = ['visual', 'dialogue', 'subtitles', 'timing', 'readability'] as const
const qualityHintReportSchema = z.object({
  source: z.literal('user'),
  storyboardId: z.number().int().positive(),
  planShotId: z.string().trim().min(1).max(200).nullable().optional(),
  timecode: z.object({
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().nonnegative().nullable().optional(),
  }).strict().superRefine((value, ctx) => {
    if (value.endMs != null && value.endMs < value.startMs) {
      ctx.addIssue({ code: 'custom', path: ['endMs'], message: '结束时间码不能早于开始时间码' })
    }
  }),
  expected: z.string().trim().min(2).max(4000),
  observed: z.string().trim().min(2).max(4000),
  responsibility: z.enum([
    'storyboard_director',
    'action_director',
    'effects_director',
    'photography',
    'generation',
    'sound_designer',
    'voice_designer',
    'editor',
    'subtitle_editor',
    'producer',
  ]),
  checkedDimensions: z.array(z.enum(qualityDimensions)).min(1),
  uncheckedDimensions: z.array(z.enum(qualityDimensions)),
  mediaReviewed: z.literal(true),
  observedAt: z.string().datetime(),
}).strict().superRefine((value, ctx) => {
  const checked = new Set(value.checkedDimensions)
  const unchecked = new Set(value.uncheckedDimensions)
  const overlap = [...checked].filter(item => unchecked.has(item))
  if (overlap.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['uncheckedDimensions'],
      message: `检查维度不能同时标为已检查和未检查：${overlap.join('、')}`,
    })
  }
  const missing = qualityDimensions.filter(item => !checked.has(item) && !unchecked.has(item))
  if (missing.length || checked.size + unchecked.size !== qualityDimensions.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['checkedDimensions'],
      message: `必须覆盖全部检查维度：${qualityDimensions.join('、')}`,
    })
  }
})

export function recordQualityHint(raw: unknown) {
  const input = z.object({
    episodeId: z.number().int().positive(),
    filmId: z.number().int().positive().nullable().optional(),
    exportId: z.number().int().positive().nullable().optional(),
    fileHash: z.string().trim().min(16),
    report: qualityHintReportSchema,
  }).strict().parse(raw)
  return db.transaction(tx => {
    requireEpisode(input.episodeId)
    if (!input.filmId && !input.exportId) {
      throw new Error('质检提示必须绑定实际成片或导出版本')
    }
    let outputUrl: string | null = null
    if (input.filmId) {
      const film = tx.select().from(schema.videoMerges).where(eq(schema.videoMerges.id, input.filmId)).get()
      if (!film || film.deletedAt || film.episodeId !== input.episodeId || film.status !== 'completed' || !film.mergedUrl) {
        throw new Error('质检提示引用的成片无效')
      }
      if (input.exportId && film.exportId !== input.exportId) {
        throw new Error('质检提示引用的成片与导出谱系不一致')
      }
      outputUrl = film.mergedUrl
    } else if (input.exportId) {
      const record = tx.select().from(schema.episodeExports).where(eq(schema.episodeExports.id, input.exportId)).get()
      if (!record || record.deletedAt || record.episodeId !== input.episodeId || record.status !== 'completed' || !record.outputUrl) {
        throw new Error('质检提示引用的导出版本无效')
      }
      outputUrl = record.outputUrl
    }
    let actualFileHash: string
    try {
      actualFileHash = createHash('sha256').update(fs.readFileSync(getAbsolutePath(outputUrl!))).digest('hex')
    } catch {
      throw new Error('质检提示引用的文件无法读取')
    }
    if (!safeHashEqual(actualFileHash, input.fileHash)) {
      throw new Error('质检提示文件哈希与当前实际文件不一致')
    }
    const storyboard = tx.select().from(schema.storyboards)
      .where(eq(schema.storyboards.id, input.report.storyboardId)).get()
    if (!storyboard || storyboard.deletedAt || storyboard.episodeId !== input.episodeId) {
      throw new Error('质检提示引用的镜号不属于当前剧集')
    }
    if (input.report.planShotId && storyboard.planUnitId !== input.report.planShotId) {
      throw new Error('质检提示引用的计划镜号与真实分镜不一致')
    }
    const prior = tx.select().from(schema.qualityHintRevisions).where(and(
      eq(schema.qualityHintRevisions.episodeId, input.episodeId),
      input.filmId ? eq(schema.qualityHintRevisions.filmId, input.filmId) : isNull(schema.qualityHintRevisions.filmId),
      input.exportId ? eq(schema.qualityHintRevisions.exportId, input.exportId) : isNull(schema.qualityHintRevisions.exportId),
      eq(schema.qualityHintRevisions.fileHash, input.fileHash),
    )).orderBy(desc(schema.qualityHintRevisions.revision)).get()
    return tx.insert(schema.qualityHintRevisions).values({
      episodeId: input.episodeId,
      filmId: input.filmId ?? null,
      exportId: input.exportId ?? null,
      fileHash: input.fileHash,
      revision: (prior?.revision || 0) + 1,
      reportJson: JSON.stringify(input.report ?? null),
      createdAt: now(),
    }).returning().get()
  }, { behavior: 'immediate' })
}

export function qualityHintState(
  episodeId: number,
  options: { filmId?: number | null; exportId?: number | null } = {},
) {
  requireEpisode(episodeId)
  let fileHash: string | null = null
  if (options.filmId) {
    const film = db.select().from(schema.videoMerges).where(eq(schema.videoMerges.id, options.filmId)).get()
    if (!film || film.deletedAt || film.episodeId !== episodeId || !film.mergedUrl) {
      throw new Error('质检提示引用的成片无效')
    }
    try {
      fileHash = createHash('sha256').update(fs.readFileSync(getAbsolutePath(film.mergedUrl))).digest('hex')
    } catch {
      throw new Error('成片文件无法读取，不能查询质检提示')
    }
  }
  const rows = db.select().from(schema.qualityHintRevisions).where(and(
    eq(schema.qualityHintRevisions.episodeId, episodeId),
    options.filmId ? eq(schema.qualityHintRevisions.filmId, options.filmId) : isNull(schema.qualityHintRevisions.filmId),
    options.exportId ? eq(schema.qualityHintRevisions.exportId, options.exportId) : isNull(schema.qualityHintRevisions.exportId),
    ...(fileHash ? [eq(schema.qualityHintRevisions.fileHash, fileHash)] : []),
  )).orderBy(desc(schema.qualityHintRevisions.revision)).all()
  const latest = rows[0] || null
  return {
    episodeId,
    filmId: options.filmId ?? null,
    exportId: options.exportId ?? null,
    fileHash,
    latest: latest ? {
      ...latest,
      report: (() => {
        try { return JSON.parse(latest.reportJson) }
        catch { return null }
      })(),
      stale: Boolean(fileHash && latest.fileHash !== fileHash),
    } : null,
    history: rows.map(row => ({
      id: row.id,
      revision: row.revision,
      fileHash: row.fileHash,
      createdAt: row.createdAt,
    })),
  }
}

export function issueUserDeliveryTicket(
  raw: unknown,
  interaction: TrustedInteractionContext,
) {
  const input = z.object({
    episodeId: z.number().int().positive(),
    filmId: z.number().int().positive(),
  }).strict().parse(raw)
  const context = normalizeInteractionContext(interaction)
  return db.transaction(tx => {
    const episode = requireEpisode(input.episodeId)
    const film = tx.select().from(schema.videoMerges).where(eq(schema.videoMerges.id, input.filmId)).get()
    if (!film || film.deletedAt || film.episodeId !== input.episodeId || film.status !== 'completed' || !film.mergedUrl) {
      throw new Error('成片版本无效，不能签发交付确认票据')
    }
    const exportRecord = film.exportId
      ? tx.select().from(schema.episodeExports).where(eq(schema.episodeExports.id, film.exportId)).get()
      : null
    if (!exportRecord) throw new Error('成片缺少当前导出记录，不能签发交付确认票据')
    const { fileHash } = assertCurrentDeliveryExport(episode, film, exportRecord)
    const nonce = randomBytes(32).toString('base64url')
    const token = `${nonce}.${deliveryTicketSignature(nonce)}`
    const createdAt = now()
    const expiresAt = new Date(Date.now() + DELIVERY_TICKET_TTL_MS).toISOString()
    tx.insert(schema.trustedInteractionTickets).values({
      ticketHash: contractHash(token),
      nonceHash: contractHash(nonce),
      source: context.source,
      interactionSessionId: context.sessionId,
      origin: context.origin,
      action: DELIVERY_CONFIRMATION_ACTION,
      episodeId: input.episodeId,
      filmId: film.id,
      exportId: exportRecord.id,
      fileHash,
      expiresAt,
      createdAt,
    }).run()
    return { ticket: token, expiresAt, fileHash }
  }, { behavior: 'immediate' })
}

export function confirmUserDelivery(raw: unknown, interaction: TrustedInteractionContext) {
  const input = z.object({
    episodeId: z.number().int().positive(),
    userId: z.string().trim().min(2).max(200),
    idempotencyKey: z.string().trim().min(8).max(200),
    ticket: z.string().trim().min(32).max(1000),
  }).strict().parse(raw)
  const context = normalizeInteractionContext(interaction)
  const parts = input.ticket.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]
    || !safeHashEqual(parts[1], deliveryTicketSignature(parts[0]))) {
    throw new Error('交付确认票据签名无效')
  }
  const nonce = parts[0]
  return db.transaction(tx => {
    const ticket = tx.select().from(schema.trustedInteractionTickets).where(and(
      eq(schema.trustedInteractionTickets.nonceHash, contractHash(nonce)),
      eq(schema.trustedInteractionTickets.ticketHash, contractHash(input.ticket)),
    )).get()
    if (!ticket) throw new Error('交付确认票据不存在或已失效')
    if (ticket.action !== DELIVERY_CONFIRMATION_ACTION) throw new Error('交付确认票据动作不匹配')
    if (ticket.episodeId !== input.episodeId) throw new Error('交付确认票据不属于当前剧集')
    if (ticket.source !== context.source
      || ticket.interactionSessionId !== context.sessionId
      || ticket.origin !== context.origin) {
      throw new Error('交付确认票据与当前交互上下文不匹配')
    }
    if (Date.parse(ticket.expiresAt) <= Date.now()) throw new Error('交付确认票据已过期，请重新确认')

    const episode = requireEpisode(input.episodeId)
    const film = tx.select().from(schema.videoMerges).where(eq(schema.videoMerges.id, ticket.filmId)).get()
    if (!film || film.deletedAt || film.episodeId !== input.episodeId || film.status !== 'completed' || !film.mergedUrl) {
      throw new Error('确认的成片版本无效')
    }
    if (film.exportId !== ticket.exportId) throw new Error('成片导出谱系已变化，请重新确认')
    const exportRecord = film.exportId
      ? tx.select().from(schema.episodeExports).where(eq(schema.episodeExports.id, film.exportId)).get()
      : null
    if (!exportRecord) throw new Error('当前导出记录不存在，不能确认交付')
    const { fileHash } = assertCurrentDeliveryExport(episode, film, exportRecord)
    if (!safeHashEqual(fileHash, ticket.fileHash)) {
      throw new Error('成片文件哈希已变化，请检查新版本后重新确认')
    }
    const previous = tx.select().from(schema.userConfirmationEvents)
      .where(eq(schema.userConfirmationEvents.idempotencyKey, input.idempotencyKey)).get()
    if (previous) {
      if (previous.filmId !== film.id || previous.fileHash !== fileHash) throw new Error('幂等键已被其他文件版本占用')
      if (!ticket.usedAt) tx.update(schema.trustedInteractionTickets).set({ usedAt: now() })
        .where(eq(schema.trustedInteractionTickets.id, ticket.id)).run()
      return previous
    }
    if (ticket.usedAt) throw new Error('交付确认票据已使用，请重新确认')

    const duplicate = tx.select().from(schema.userConfirmationEvents).where(and(
      eq(schema.userConfirmationEvents.episodeId, input.episodeId),
      eq(schema.userConfirmationEvents.filmId, film.id),
      eq(schema.userConfirmationEvents.fileHash, fileHash),
      eq(schema.userConfirmationEvents.userId, input.userId),
      eq(schema.userConfirmationEvents.interactionSessionId, context.sessionId),
    )).get()
    if (duplicate) {
      tx.update(schema.trustedInteractionTickets).set({ usedAt: now() })
        .where(eq(schema.trustedInteractionTickets.id, ticket.id)).run()
      return duplicate
    }

    tx.update(schema.trustedInteractionTickets).set({ usedAt: now() })
      .where(eq(schema.trustedInteractionTickets.id, ticket.id)).run()
    if (episode.currentFilmId !== film.id) {
      // Presentation pointer is not confirmation. It may follow a valid confirmation,
      // but never substitutes for the explicit user event recorded above.
      tx.update(schema.episodes).set({ currentFilmId: film.id, videoUrl: film.mergedUrl,
        subtitleUrl: film.subtitleBurned ? null : film.subtitleUrl, updatedAt: now() })
        .where(eq(schema.episodes.id, input.episodeId)).run()
    }
    return tx.insert(schema.userConfirmationEvents).values({
      episodeId: input.episodeId,
      filmId: film.id,
      exportId: film.exportId ?? null,
      fileHash,
      userId: input.userId,
      interactionSessionId: context.sessionId,
      idempotencyKey: input.idempotencyKey,
      confirmedAt: now(),
    }).returning().get()
  }, { behavior: 'immediate' })
}

export function deliveryConfirmationState(episodeId: number, filmId: number) {
  const film = db.select().from(schema.videoMerges).where(eq(schema.videoMerges.id, filmId)).get()
  if (!film || film.deletedAt || film.episodeId !== episodeId || !film.mergedUrl) {
    return { confirmed: false, fileHash: null as string | null, event: null }
  }
  let fileHash: string
  try { fileHash = createHash('sha256').update(fs.readFileSync(getAbsolutePath(film.mergedUrl))).digest('hex') }
  catch { return { confirmed: false, fileHash: null as string | null, event: null } }
  const event = db.select().from(schema.userConfirmationEvents).where(and(
    eq(schema.userConfirmationEvents.episodeId, episodeId),
    eq(schema.userConfirmationEvents.filmId, filmId),
    eq(schema.userConfirmationEvents.fileHash, fileHash),
  )).orderBy(desc(schema.userConfirmationEvents.id)).get() || null
  return { confirmed: Boolean(event), fileHash, event }
}
