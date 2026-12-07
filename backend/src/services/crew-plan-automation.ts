import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { executeCrewRole, reviewCrewArtifact } from './crew-role-execution.js'
import { withStoryBible } from './drama-story-bible.js'
import {
  buildPlanDocumentForEpisode,
  createPlanDocumentForEpisode,
  flattenPlanIssues,
  getPlanDocument,
  planInputFingerprint,
  type PlanDocumentView,
} from './storyboard-plan-document.js'
import { ensureDirectorPlanForEpisode } from './director-plan-automation.js'
import { produceCrewPlanSpecialists } from './crew-specialist-automation.js'
import { evaluatePlanReviewGate } from './production-contracts.js'

const decisions = z.object({
  breakBeforeBeatIds: z.array(z.string()),
  insertBeatIds: z.array(z.string()),
  breakBeforeReasons: z.record(z.string(), z.string()),
  shotTargetSeconds: z.number().min(3).max(30),
}).strict()

const editing = z.object({
  shotOrder: z.array(z.string()),
  transitionOverrides: z.record(z.string(), z.enum([
    'cut', 'match_cut', 'action_cut', 'dissolve', 'fade_in', 'fade_out', 'seamless',
  ])),
}).strict()

type CrewDecision = z.infer<typeof decisions>
type CrewEditing = z.infer<typeof editing>
type ReviewVerdict = 'pass' | 'repair' | 'insufficient'

export interface ReviewRound {
  round: number
  verdict: ReviewVerdict
  issues: unknown[]
  summary?: string
  error?: string
}

function reviewVerdict(value: unknown): ReviewVerdict {
  const verdict = String((value as { verdict?: unknown } | null)?.verdict || '')
  return verdict === 'pass' || verdict === 'repair' || verdict === 'insufficient'
    ? verdict
    : 'insufficient'
}

function reviewIssues(value: unknown): unknown[] {
  const issues = (value as { issues?: unknown } | null)?.issues
  return Array.isArray(issues) ? issues : []
}

function reviewSummary(value: unknown): string | undefined {
  const summary = (value as { summary?: unknown } | null)?.summary
  return typeof summary === 'string' && summary.trim() ? summary.trim() : undefined
}

function validateDecisions(value: CrewDecision, beatIds: Set<string>): void {
  const unknown = [...value.breakBeforeBeatIds, ...value.insertBeatIds].filter(id => !beatIds.has(id))
  if (unknown.length) throw new Error(`分镜AI返回不存在的Beat：${[...new Set(unknown)].join('、')}`)
  const reasonIds = Object.keys(value.breakBeforeReasons)
  const invalidReasons = reasonIds.filter(id => !value.breakBeforeBeatIds.includes(id))
  if (invalidReasons.length) throw new Error(`分镜AI为未设切点的Beat填写了切点理由：${invalidReasons.join('、')}`)
}

function validateEditing(value: CrewEditing, shotIds: string[]): void {
  if (value.shotOrder.length !== shotIds.length
    || new Set(value.shotOrder).size !== shotIds.length
    || value.shotOrder.some(id => !shotIds.includes(id))) {
    throw new Error('剪辑AI镜头身份不完整，必须完整且只包含当前计划中的 shotId')
  }
  const unknownTransitions = Object.keys(value.transitionOverrides).filter(id => !shotIds.includes(id))
  if (unknownTransitions.length) throw new Error(`剪辑AI返回了不存在的计划镜：${unknownTransitions.join('、')}`)
}

function addAutomationBlocker(view: PlanDocumentView, message: string): PlanDocumentView {
  const document = structuredClone(view.document)
  // 容错原则（对应项目约定「系统自动做的动作不得改变任何下游的可用性」）：
  // 岗位链路/AI 自审意见是系统自己产生的软意见，用户无从修改。降级为开放问题，
  // 不再写入 error、不再翻转门禁，避免一条自审意见级联锁死后续 13 步。
  document.gates.p1.issues.push({
    ruleId: 'CREW-PLAN-AUTOMATION',
    severity: 'warning',
    tier: 'reviewed_invariant',
    shotIds: [],
    message,
    evidence: 'storyboard_director/reviewer',
    action: '已由系统按当前计划稿容错放行；如需优化可在后续镜头调整',
  })
  db.update(schema.storyboardV2Plans).set({
    planJson: JSON.stringify(document),
    issuesJson: JSON.stringify(flattenPlanIssues(document)),
    updatedAt: now(),
  }).where(eq(schema.storyboardV2Plans.id, view.id)).run()
  return getPlanDocument(view.id)!
}

/** 声音计划是计划对合审之后的独立阶段，不能在分镜计划复核时判为缺失。 */
export function withoutDeferredSoundPlanWarnings<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter(item => !(item && typeof item === 'object'
        && String((item as any).ruleId || '') === 'P4-C3'
        && /声音计划尚未提供/.test(String((item as any).message || ''))))
      .map(item => withoutDeferredSoundPlanWarnings(item)) as T
  }
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = withoutDeferredSoundPlanWarnings(item)
    }
    return result as T
  }
  return value
}

export async function reviewStoryboardPlan(episodeId: number, view: PlanDocumentView, round: number): Promise<ReviewRound> {
  try {
    const review = await reviewCrewArtifact({
      producer: 'storyboard_director',
      episodeId,
      stage: round === 1 ? 'storyboard.plan.review' : 'storyboard.plan.recheck',
      artifact: {
        scope: '本阶段只审核分镜计划本身；声音计划在计划对合审之后由声音导演生成，不能因尚未提供声音计划而判未通过。',
        plan: withoutDeferredSoundPlanWarnings(structuredClone(view.document)),
      },
    })
    return {
      round,
      verdict: reviewVerdict(review),
      issues: reviewIssues(review),
      summary: reviewSummary(review),
    }
  } catch (error) {
    return {
      round,
      verdict: 'insufficient',
      issues: [],
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

async function decideStoryboardPlan(
  episodeId: number,
  dramaId: number,
  document: unknown,
  beatIds: Set<string>,
  stage = 'storyboard.plan',
  feedback?: unknown,
): Promise<CrewDecision> {
  const prompt = withStoryBible(
    `依据已批准的D1与BeatSheet确定切点和细节插入。不能新增、遗漏、改写Beat与对白；切点必须来自给定beatId。`
      + `返回{"breakBeforeBeatIds":[],"insertBeatIds":[],"breakBeforeReasons":{},"shotTargetSeconds":12}。`
      + `\n${JSON.stringify({ document, feedback: feedback ?? null })}`,
    dramaId,
    800,
  )
  const result = await executeCrewRole({
    type: 'storyboard_director',
    episodeId,
    stage,
    schema: decisions,
    prompt,
  })
  validateDecisions(result, beatIds)
  return result
}

/**
 * 剪辑 AI 只决定镜头之间的相对顺序；集合完整性是结构约束，不能交给模型赌。
 * 未知 id 剔除、重复保留首次出现、缺失 id 插回它在计划里前一个已选镜头之后。
 */
export function normalizeShotOrder(order: string[], shotIds: string[]): { order: string[]; adjusted: boolean } {
  if (!shotIds.length) return { order: [], adjusted: order.length > 0 }
  const known = new Set(shotIds)
  const seen = new Set<string>()
  const picked: string[] = []
  for (const id of order) {
    if (!known.has(id) || seen.has(id)) continue
    seen.add(id)
    picked.push(id)
  }
  const adjusted = picked.length !== order.length
  if (!picked.length) return { order: [...shotIds], adjusted: true }
  if (picked.length === shotIds.length) return { order: picked, adjusted }
  const result = [...picked]
  for (let index = 0; index < shotIds.length; index += 1) {
    const id = shotIds[index]
    if (seen.has(id)) continue
    let anchor = -1
    for (let before = index - 1; before >= 0; before -= 1) {
      const at = result.indexOf(shotIds[before])
      if (at >= 0) { anchor = at; break }
    }
    result.splice(anchor + 1, 0, id)
    seen.add(id)
  }
  return { order: result, adjusted: true }
}

async function decideEditing(
  episodeId: number,
  document: unknown,
  shotIds: string[],
  stage = 'editorial.plan',
  feedback?: unknown,
): Promise<CrewEditing> {
  const result = await executeCrewRole({
    type: 'editor',
    episodeId,
    stage,
    schema: editing,
    prompt: `为给定镜头安排顺序与转场。shotOrder必须完整且恰好包含每个shotId一次，不改变对白和因果顺序。`
      + `返回{"shotOrder":[],"transitionOverrides":{}}。\n${JSON.stringify({ document, feedback: feedback ?? null })}`,
  })
  const normalized = normalizeShotOrder(result.shotOrder, shotIds)
  if (normalized.adjusted) {
    console.warn(`[crew-plan] 剪辑顺序已按计划镜集合归位：${stage}，AI ${result.shotOrder.length} 项 → ${normalized.order.length} 项`)
  }
  const transitions = Object.fromEntries(
    Object.entries(result.transitionOverrides || {}).filter(([id]) => shotIds.includes(id)),
  )
  const reconciled: CrewEditing = { ...result, shotOrder: normalized.order, transitionOverrides: transitions }
  validateEditing(reconciled, shotIds)
  return reconciled
}

/**
 * Produces one V3 storyboard-plan draft. This command never confirms the plan,
 * never creates storyboards and never starts media generation.
 */
export async function produceCrewStoryboardPlan(
  episodeId: number,
  options: NonNullable<Parameters<typeof buildPlanDocumentForEpisode>[0]['options']> = {},
) {
  await ensureDirectorPlanForEpisode(episodeId, 'production')
  const baseline = await buildPlanDocumentForEpisode({ episodeId, options })
  const expectedInput = baseline.document.source.inputFingerprint
  const assertSource = () => {
    if (planInputFingerprint(episodeId) !== expectedInput) {
      throw new Error('岗位生成期间计划输入已变化，旧决策未采用，请重新生成')
    }
  }

  const beatIds = new Set(baseline.document.layers.beatSheet.beats.map(beat => beat.beatId))
  const evidence: Array<Record<string, unknown>> = []
  let p1: CrewDecision | undefined
  let editorial: CrewEditing | undefined

  try {
    p1 = await decideStoryboardPlan(episodeId, baseline.episode.dramaId, baseline.document, beatIds)
    evidence.push({ producer: 'storyboard_director', stage: 'storyboard.plan', decisions: p1 })
  } catch (error) {
    evidence.push({ producer: 'storyboard_director', stage: 'storyboard.plan', error: String(error) })
  }

  const createCurrentPlan = async () => {
    assertSource()
    const view = await createPlanDocumentForEpisode({
      episodeId,
      options: { ...options, p1: { ...options.p1, ...p1 }, editorial },
    })
    assertSource()
    return view
  }

  let view = await createCurrentPlan()
  let planShotIds = view.document.layers.shotPlan.shots.map(shot => shot.shotId)

  try {
    editorial = await decideEditing(episodeId, view.document, planShotIds)
    evidence.push({ producer: 'editor', stage: 'editorial.plan', decisions: editorial })
    view = await createCurrentPlan()
    planShotIds = view.document.layers.shotPlan.shots.map(shot => shot.shotId)
  } catch (error) {
    evidence.push({ producer: 'editor', stage: 'editorial.plan', error: String(error) })
  }

  const reviewRounds: ReviewRound[] = []
  const MAX_REVIEW_ROUNDS = 4
  // 复核意见指纹：如果返修一整轮后意见原样复现，说明模型已无新招，
  // 继续烧付费调用不会收敛，直接收口为「待人工确认的开放问题」。
  const issueFingerprint = (round_: ReviewRound) => JSON.stringify(
    (round_.issues || [])
      .map(item => String((item as { message?: unknown } | null)?.message ?? item).trim())
      .sort(),
  )
  let round = 1
  let review = await reviewStoryboardPlan(episodeId, view, round)
  reviewRounds.push(review)

  while (review.verdict === 'repair' && p1 && editorial && round < MAX_REVIEW_ROUNDS) {
    try {
      const repairedDecisions = await decideStoryboardPlan(
        episodeId,
        baseline.episode.dramaId,
        view.document,
        beatIds,
        `storyboard.plan.repair.r${round}`,
        review,
      )
      const repairedEditing = await decideEditing(
        episodeId,
        view.document,
        planShotIds,
        `editorial.plan.repair.r${round}`,
        review,
      )
      const before = JSON.stringify({ p1, editorial })
      const after = JSON.stringify({ p1: repairedDecisions, editorial: repairedEditing })
      if (before === after) {
        // 容错：模型本轮没有产出真实差异，属于「模型无新招」的能力问题，不是数据被破坏。
        // 保留当前计划稿放行，返回为非阻断的开放问题，不让一张返修稿把整条制作链钉死。
        evidence.push({
          producer: 'storyboard_director',
          stage: `storyboard.plan.repair.r${round}`,
          note: '返修未产生真实差异，按当前计划稿放行',
        })
        break
      }
      p1 = repairedDecisions
      editorial = repairedEditing
      // 导演返修可能新增/删除计划镜。先在内存里预览新计划镜集合，
      // 剪辑身份与新集合不一致时重新决策，再落库，避免写出 P2 错版。
      const preview = await buildPlanDocumentForEpisode({
        episodeId,
        options: { ...options, p1: { ...options.p1, ...p1 }, editorial },
      })
      const previewShotIds = preview.document.layers.shotPlan.shots.map(shot => shot.shotId)
      if (previewShotIds.length !== planShotIds.length
        || previewShotIds.some((id, index) => id !== planShotIds[index])) {
        editorial = await decideEditing(
          episodeId,
          preview.document,
          previewShotIds,
          `editorial.plan.resync.r${round}`,
          review,
        )
      }
      view = await createCurrentPlan()
      planShotIds = view.document.layers.shotPlan.shots.map(shot => shot.shotId)
      evidence.push({
        producer: 'storyboard_director',
        stage: `storyboard.plan.repair.r${round}`,
        decisions: repairedDecisions,
        editorial: repairedEditing,
      })
      round += 1
      const previousFingerprint = issueFingerprint(review)
      review = await reviewStoryboardPlan(episodeId, view, round)
      reviewRounds.push(review)
      if (review.verdict === 'repair' && issueFingerprint(review) === previousFingerprint) break
    } catch (error) {
      review = {
        round: round + 1,
        verdict: 'insufficient',
        issues: [],
        error: error instanceof Error ? error.message : String(error),
      }
      reviewRounds.push(review)
      break
    }
  }

  // 架构口径：确定性门禁（P1 结构/导演映射/P2 剪辑/P3 切片/P4 连续性）是硬门禁；
  // AI 复核是建议层。复核意见在有限轮返修后仍存在时，记为开放问题进入人工确认，
  // 不允许一个开放式审美意见无限期卡死整条制作链路。
  const gatesClean = view.document.gates.combined.passed
  const openIssues = review.verdict === 'pass' ? [] : review.issues
  if (!gatesClean) {
    const detail = review.error || review.summary || '确定性门禁未通过'
    view = addAutomationBlocker(view, `分镜计划岗位流程未闭合：${detail}`)
  }

  assertSource()
  let specialistError = ''
  try {
    await produceCrewPlanSpecialists(episodeId, view.id, view.version)
    view = getPlanDocument(view.id)!
  } catch (error) {
    specialistError = error instanceof Error ? error.message : String(error)
    view = addAutomationBlocker(view, `专业岗位链路未闭合：${specialistError}`)
  }
  assertSource()
  const blocked = !view.document.gates.combined.passed || Boolean(specialistError)
  const clean = !blocked && review.verdict === 'pass' && openIssues.length === 0
  const approved = !blocked
  const status = blocked ? 'blocked' : clean ? 'approved' : 'approved_with_open_issues'
  const key = `crew.plan.review.${view.id}`
  const at = now()
  const reviewValue = JSON.stringify({
    planId: view.id,
    planVersion: view.version,
    planHash: view.document.source.inputFingerprint,
    inputFingerprint: view.document.source.inputFingerprint,
    producer: 'storyboard_director',
    reviewer: 'director',
    status,
    openIssues: approved && !clean ? openIssues : [],
    reviewRounds,
    evidence,
    specialistError: specialistError || null,
    at,
  })
  db.insert(schema.appSettings).values({ key, value: reviewValue, updatedAt: at })
    .onConflictDoUpdate({
      target: schema.appSettings.key,
      set: { value: reviewValue, updatedAt: at },
    }).run()

  return { view, reviewKey: key, reviewApproved: approved, reviewOpenIssues: approved && !clean, reviewRounds }
}

export function assertStoryboardPlanReviewed(planId: number): void {
  const view = getPlanDocument(planId)
  if (!view) throw new Error('分镜计划不存在')
  const gate = evaluatePlanReviewGate({
    planId,
    episodeId: Number(view.document.source.episodeId || 0),
    version: view.version,
    document: view.document,
    fingerprint: String(view.document.source.inputFingerprint || ''),
    stageKey: 'storyboard_plan.review',
    actionId: 'storyboard.plan',
  })
  if (!gate.ready) throw new Error(gate.reason)
}
