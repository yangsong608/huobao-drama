import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { buildAgentRequestContext } from '../agents/context.js'
import { approveDirectorPlan, createDirectorPlan, getApprovedDirectorPlan, getDirectorPlan, getLatestDirectorPlan, reviseDirectorPlan } from './director-plan.js'
import { captureDirectorPlanContext } from './director-plan-context.js'
import { buildDeterministicDirectorPlan, normalizeSalvagedPlan, plansFromAgentText } from './director-plan-fallback.js'
import { alignDirectorSourceReferences } from './director-source-references.js'
import { repairDirectorPlanWithAI } from './director-plan-repair.js'
import { reviewCrewArtifact } from './crew-role-execution.js'
import { registeredAgentRun } from './registered-agent-run.js'
import { currentApprovedScriptAdaptation } from './script-adaptation.js'
import { crewDirectory } from '../agents/crew-directory.js'
import { selectedCrewProfile } from '../agents/index.js'

const pending = new Map<string, Promise<NonNullable<ReturnType<typeof getDirectorPlan>>>>()

/**
 * 给不可中断的 AI 调用加预算。原 promise 后续仍会结算（可能成功也可能抛错），
 * 这里先把它转成永远 resolve 的结果对象，避免超时后留下未处理的 rejection。
 */
async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  const tracked = promise.then(
    value => ({ ok: true as const, value }),
    error => ({ ok: false as const, error }),
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })
  try {
    const result = await Promise.race([tracked, timeout])
    if (!result.ok) throw result.error
    return result.value
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 汇总模型这次真正吐出来的文字（含多步里的中间文本），供文本抢救解析计划。 */
function collectedAgentText(result: any): string {
  const parts: string[] = []
  const push = (value: unknown) => { if (typeof value === 'string' && value.trim()) parts.push(value) }
  push(result?.text)
  for (const step of Array.isArray(result?.steps) ? result.steps : []) {
    push(step?.text)
    for (const item of Array.isArray(step?.content) ? step.content : []) push(item?.text)
    for (const call of Array.isArray(step?.toolCalls) ? step.toolCalls : []) {
      push(typeof call?.args === 'string' ? call.args : JSON.stringify(call?.args || ''))
    }
  }
  return parts.join('\n')
}

/** 从审核回执里取出独立审核岗位留下的改进意见（只用于提示，不替代结构门禁）。 */
function reviewerIssueMessages(planId: number): string[] {
  const row = db.select().from(schema.appSettings)
    .where(eq(schema.appSettings.key, `crew.director.review.${planId}`)).get()
  if (!row?.value) return []
  try {
    const evidence = JSON.parse(row.value)
    const attempts: any[] = Array.isArray(evidence?.attempts) ? evidence.attempts : []
    const messages: string[] = attempts
      .flatMap((attempt: any) => Array.isArray(attempt?.review?.issues) ? attempt.review.issues : [])
      .map((issue: any) => String(issue?.message || '').trim())
      .filter(Boolean)
    return [...new Set<string>(messages)].slice(0, 6)
  } catch { return [] }
}

export async function reviewAndAdoptDirectorPlan(id: number, options: { repairApproved?: boolean } = {}) {
  let view = getDirectorPlan(id)
  if (!view) throw new Error('导演计划不存在')
  if (view.status === 'approved' && !options.repairApproved) return view
  if (view.status === 'approved') {
    // 历史遗留的已批准计划若带 error，只能先生成新草稿再审核；
    // 批准新版本时旧版本才会被 superseded，避免审核过程直接掏空 approved baseline。
    const latest = getLatestDirectorPlan(view.episode_id, view.stage)
    if (latest && latest.id !== view.id && latest.status === 'draft' && !latest.stale) {
      view = latest
    } else if (!latest || latest.id === view.id) {
      view = reviseDirectorPlan(view.id, { baseHash: view.plan_hash,
        plan: view.document.plan, reason: '按当前阶段合同重新审核并返修历史遗留问题', createdBy: 'director_planner_auto' })
    } else {
      throw new Error('已有更新版本，请基于最新版本审核')
    }
  }
  // 只有最新候选版本可以被采用，避免旧草稿绕过谱系成为 approved baseline。
  const adoptLatest = getLatestDirectorPlan(view.episode_id, view.stage)
  if (adoptLatest && adoptLatest.id !== view.id) throw new Error('已有更新版本，请基于最新版本审核')
  const context = buildAgentRequestContext({ episodeId: view.episode_id, dramaId: view.drama_id })
  const producerProfile = selectedCrewProfile('director_planner', context)
  const reviewer = crewDirectory.find(role => role.id === producerProfile?.content.reviewerRoleId)?.executors[0]
  const attempts: unknown[] = []
  if (reviewer) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let requirement = ''
      try {
        const review = await reviewCrewArtifact({ producer: 'director_planner', episodeId: view.episode_id,
          stage: `director.${view.stage}`, context, artifact: { taskScope: { stage: view.stage,
            contract: view.stage === 'preproduction' ? 'D0为剧本改编前叙事预演，仅审原文事实、场次、Beat、叙事目的与引用。未提取角色/场景、未生成分镜/媒体不属于D0错误。引用允许原文逐字连续片段，不要求整段台词或整句；额外引用符由服务对齐。原文未揭晓身份/年限/动机保持未知，创作选择由导演执行，不要求人工确认。' : 'D1按当前剧本及D0检查镜头可执行性和连续性；未生成媒体不属于当前文本计划缺件。' },
            planId: view.id, planHash: view.plan_hash, source: view.document.source,
            plan: view.document.plan, issues: view.issues } })
        attempts.push({ planId: view.id, planHash: view.plan_hash, review })
        if (review.verdict === 'pass' && !view.issues.some(issue => issue.severity === 'error')) break
        requirement = JSON.stringify({ review, issues: view.issues })
      } catch (error) {
        attempts.push({ planId: view.id, status: 'insufficient', error: String(error) })
        requirement = JSON.stringify(view.issues)
      }
      if (attempt === 2 || !requirement || requirement === '[]') break
      try {
        const before = JSON.stringify(view.document.plan)
        view = (await repairDirectorPlanWithAI(view.id, { requirement, baseHash: view.plan_hash })).view
        if (JSON.stringify(view.document.plan) === before) { attempts.push({ planId: view.id, status: 'pending', reason: 'no_saved_progress' }); break }
      }
      catch (error) { attempts.push({ planId: view.id, repairFailed: String(error) }); break }
    }
  }
  const key = `crew.director.review.${view.id}`
  const at = new Date().toISOString()
  const qualityPassed = attempts.some((item: any) => item.planId === view!.id && item.review?.verdict === 'pass')
    && !view.issues.some(issue => issue.severity === 'error')
  // A configured reviewer can be temporarily unavailable (model binding,
  // quota, transport). Structural/source gates still run locally. In that
  // infrastructure-only case, adopt the gate-clean plan so the main chain can
  // continue; the evidence records that semantic review is still owed.
  const reviewUnavailable = !reviewer || (attempts.length > 0
    && attempts.every((item: any) => !item.review && (item.error || item.repairFailed || item.reason === 'no_saved_progress')))
  const gateFallbackAdopted = !qualityPassed
    && reviewUnavailable
    && view.gate.errorCount === 0
    && !view.stale
  const evidence = { planId: view.id, planHash: view.plan_hash, producer: 'director_planner', reviewer: reviewer || null, repairContract: 'source-alignment-v1',
    attempts, qualityPassed, gateFallbackAdopted, reviewUnavailable, at }
  db.insert(schema.appSettings).values({ key, value: JSON.stringify(evidence), updatedAt: at })
    .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: JSON.stringify(evidence), updatedAt: at } }).run()
  if (!qualityPassed && !gateFallbackAdopted) {
    throw new Error('导演AI自动审核和返修后仍有未解决问题，计划不得采用；系统保留草稿与证据，后续继续按同一门禁恢复')
  }
  const warnings = view.issues.filter(issue => issue.severity === 'warning')
  const warningNote = warnings.length
    ? `AI复核通过结构门禁；保留非阻断警告并作为后续跟踪项：${warnings
        .slice(0, 12)
        .map(issue => `${issue.ruleId}: ${issue.message}`)
        .join('；')}`
    : ''
  if (gateFallbackAdopted) {
    return approveDirectorPlan(view.id, { approvedBy: 'system:gate-passed-auto',
      note: '独立审核岗位暂时不可用；计划已通过本地结构、来源和连续性门禁，系统自动采用以保持主链连续，并保留待补语义审核记录。',
      automaticReviewKey: key })
  }
  return approveDirectorPlan(view.id, { approvedBy: `ai:${reviewer}`,
    note: warningNote, automaticReviewKey: key })
}

export function ensureDirectorPlanForEpisode(
  episodeId: number,
  stage: 'preproduction' | 'production',
  options: { model?: string; configId?: number; force?: boolean } = {},
) {
  const key = `${episodeId}:${stage}`
  const active = pending.get(key)
  if (active) return active
  const task = (async () => {
    const plan = await ensureDirectorPlanCore(episodeId, stage, options)
    // D1 就是「按剧本段的段级拍摄方案」（docs/说明.md 3.2），段级方案不是可选增强，
    // 而是分镜划分的唯一依据。因此自动链路拿到已批准 D1 后必须补齐它，
    // 不能等用户去点「按剧本段补齐拍摄方案」——那会让新集继续产出旧的关键镜头方案。
    // 补齐失败不阻断：保留上一版 D1，分镜走启发式回退并标 segments_missing_d1。
    if (stage === 'production') {
      const { ensureSegmentPlansForEpisode } = await import('./director-segment-automation.js')
      await ensureSegmentPlansForEpisode({ episodeId })
      // 补齐会落成新的已批准版本，调用方要拿到含 segmentPlans 的那一版。
      const refreshed = getApprovedDirectorPlan(episodeId, 'production')
      if (refreshed) return refreshed
    }
    return plan
  })().finally(() => pending.delete(key))
  pending.set(key, task)
  return task
}

/** 原有的 D0/D1 生成与审核流程；段级补齐由外层 ensureDirectorPlanForEpisode 统一收尾。 */
function ensureDirectorPlanCore(
  episodeId: number,
  stage: 'preproduction' | 'production',
  options: { model?: string; configId?: number; force?: boolean } = {},
) {
  const task = (async () => {
    const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
    if (!episode || episode.deletedAt) throw new Error('剧集不存在')
    if (stage === 'production') {
      await ensureDirectorPlanCore(episodeId, 'preproduction')
      if (!currentApprovedScriptAdaptation(episodeId)) {
        const { stepRewrite } = await import('./automation.js')
        await stepRewrite(episodeId, episode.dramaId, {})
      }
      if (!currentApprovedScriptAdaptation(episodeId)) {
        throw new Error('导演拍摄方案生成前未能把剧本同步到当前导演剧本方案，后续计划保持阻断')
      }
    }
    const existing = getApprovedDirectorPlan(episodeId, stage)
    if (existing && !options.force) {
      // 仅 error 级别的来源/改写问题需要重新审核；warning 不阻断采用（approve 时带 note 即可）。
      // 修复先落在候选草稿上；approved baseline 在新版本批准前始终保持可用。
      if (stage === 'preproduction' && existing.issues.some(issue => issue.severity === 'error' && (issue.ruleId === 'D0-SOURCE' || issue.ruleId === 'D0-DERIV'))) {
        const latestDraft = getLatestDirectorPlan(episodeId, stage)
        const candidate = latestDraft && latestDraft.status === 'draft' && !latestDraft.stale ? latestDraft : existing
        const sources = [candidate.document.source.snapshot || ''].filter(Boolean) as string[]
        const aligned = alignDirectorSourceReferences(candidate.document.plan, sources)
        if (JSON.stringify(aligned) !== JSON.stringify(candidate.document.plan)) {
          const repaired = reviseDirectorPlan(candidate.id, { baseHash: candidate.plan_hash, plan: aligned,
            reason: '按冻结原文自动校正引用包装与真实位置，保留原版及有效引用', createdBy: 'director_planner_auto' })
          return reviewAndAdoptDirectorPlan(repaired.id)
        }
        const prior = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, `crew.director.review.${candidate.id}`)).get()
        let repairedWithCurrentContract = false
        try { repairedWithCurrentContract = JSON.parse(prior?.value || '{}').repairContract === 'source-alignment-v1' } catch {}
        if (!repairedWithCurrentContract) {
          return reviewAndAdoptDirectorPlan(candidate.id, { repairApproved: candidate.status === 'approved' })
        }
      }
      return existing
    }
    const draft = getLatestDirectorPlan(episodeId, stage)
    if (draft && !draft.stale && draft.status === 'draft' && !options.force) {
      // 草稿已存在时先尝试按当前合同采用；采用不了（审核/返修超时或失败）就继续走生成与兜底，
      // 不能因为一份历史草稿把按钮永久卡住。
      try { return await withTimeout(reviewAndAdoptDirectorPlan(draft.id), 120_000, '独立审核超时') } catch { /* fall through */ }
    }
    // 生成前的基线版本：只有编号更大的计划才算"这次生成的产物"，
    // 否则强制重生成失败时会把上一次的已批准计划误当成本次结果。
    const baselinePlanId = getLatestDirectorPlan(episodeId, stage)?.id || 0
    const { mastra } = await import('../mastra/index.js')
    const context = buildAgentRequestContext({
      episodeId,
      dramaId: episode.dramaId,
      modelOverride: options.model || undefined,
      textConfigId: options.configId || undefined,
    })
    const messages = [{ role: 'user' as const, content: `生成本集${stage === 'preproduction' ? 'D0 剧本导演预演' : 'D1 镜头导演预演'}。先readDirectorSource读取${stage}依据，再saveDirectorPlan保存完整计划；不要要求用户审批。独立审核由系统交编剧AI，问题由导演返修。计划只写合同要求的字段并保持精简，避免工具参数过长被截断；必须真正调用 saveDirectorPlan 完成保存，只在回复里描述计划不算交付。${stage === 'preproduction' ? '若 readDirectorSource 返回 narrative_style，必须按其中的情绪承诺、冲突形态、节奏与集尾落点编排 Beat 与场次；原文不支持该情绪承诺时按其中的降级路径处理，不得新增原文没有的事实。' : ''}` }]
    // 模型在长上下文下可能长时间不返回。没有上限时「生成拍摄方案」会把按钮占住十几分钟，
    // 用户既看不到进度也拿不回按钮；这里设硬上限。实测该模型会把 28KB 的计划塞进一次工具调用，
    // 参数 JSON 解析失败后反复重试；120 秒足够判定"这次交付不了"，随后立即走兜底。
    const timeoutMs = 120_000
    const controllers = new AbortController()
    const timer = setTimeout(() => controllers.abort(), timeoutMs)
    const failureKey = `crew.director.failure.${episodeId}.${stage}`
    const deliveryKey = `crew.director.delivery.${episodeId}.${stage}`
    const writeReceipt = (key: string, value: Record<string, unknown>) => {
      const at = new Date().toISOString()
      db.insert(schema.appSettings).values({ key, value: JSON.stringify(value), updatedAt: at })
        .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: JSON.stringify(value), updatedAt: at } }).run()
    }
    let agentText = ''
    let agentError: string | null = null
    try {
      const result: any = await registeredAgentRun({ type: 'director_planner', stage: `director.${stage}`, requestContext: context, messages,
        execute: () => mastra.getAgent('director_planner').generate(messages, {
          requestContext: context,
          maxSteps: 12,
          abortSignal: controllers.signal,
        }) })
      agentText = collectedAgentText(result)
    } catch (error) {
      agentError = controllers.signal.aborted
        ? `导演AI超过 ${Math.round(timeoutMs / 1000)} 秒没有返回结果，已中止`
        : error instanceof Error ? error.message : String(error)
    } finally {
      clearTimeout(timer)
    }

    // 新生成的一定是最新的候选草案；旧 approved 可能仍在，但那不是本次生成结果。
    let saved = (() => {
      const latest = getLatestDirectorPlan(episodeId, stage)
      return latest && latest.id > baselinePlanId ? latest : null
    })()
    let deliveredBy: 'agent' | 'salvaged_text' | 'deterministic' = 'agent'
    let deliveryNote = ''
    const approvedD0 = stage === 'production' ? getApprovedDirectorPlan(episodeId, 'preproduction') : null
    const d0ForSalvage = approvedD0?.document.plan || null
    if ((!saved || saved.stale) && agentText) {
      const salvagedPlan = plansFromAgentText(agentText)
        .map(plan => normalizeSalvagedPlan(plan, stage, d0ForSalvage))
        .sort((left, right) => (Array.isArray(right.keyShots) ? right.keyShots.length : 0) - (Array.isArray(left.keyShots) ? left.keyShots.length : 0))[0]
      if (salvagedPlan) {
        try {
          const planContext = await captureDirectorPlanContext(episode.dramaId, 'zh', { episodeId, stage })
          const salvaged = await createDirectorPlan({
            episodeId, stage, plan: salvagedPlan, sourceKind: 'formatted_script',
            sourcePlanId: approvedD0?.id,
            createdBy: 'director_planner:salvaged_text', context: planContext,
          })
          saved = salvaged
          deliveredBy = 'salvaged_text'
          deliveryNote = '本次 AI 把计划写在回复里而没有直接保存，系统已解析并保存成计划，可继续。'
        } catch (error) {
          deliveryNote = `AI 回复里的计划没能解析成可用计划：${error instanceof Error ? error.message : String(error)}`
        }
      }
    }
    if (!saved || saved.stale || saved.gate.errorCount > 0) {
      // 模型没有交付（或交付的计划结构不合格）时不再把按钮卡死：按已批准 D0 / 剧本节拍生成基础版，
      // 让后续分镜能继续，并把来源写清楚，避免用户以为这是 AI 的完整调度。
      try {
        const fallback = await buildDeterministicDirectorPlan(episodeId, stage, 'zh')
        saved = fallback.view
        deliveredBy = 'deterministic'
        // 用落库后的镜头数（自动补齐 Beat 覆盖后会比构建时多），避免提示和镜头板对不上。
        const shotCount = Array.isArray((saved.document.plan as any)?.keyShots) ? (saved.document.plan as any).keyShots.length : fallback.shotCount
        // 兜底版只补「整集关键镜头」这一层；段级拍摄方案（分镜划分的唯一依据）由外层
        // ensureSegmentPlansForEpisode 单独产出，不在这里丢。文案必须把两件事分开说，
        // 否则用户看到「8 个关键镜头」会以为段级方案也没了——实测 v9 有 39 镜段级方案，
        // 界面上却完全看不出来。
        const inherited = Array.isArray((saved.document.plan as any)?.segmentPlans)
          ? (saved.document.plan as any).segmentPlans as Array<Record<string, any>>
          : []
        const segmentShotCount = inherited.reduce((sum, plan) => sum + (plan?.shots?.length || 0), 0)
        // 旧段级方案缺当前契约的必填事实时不会继承（否则新门禁必然判死、永远采用不了）。
        // 这件事必须说出来：否则用户会以为「沿用上一版」丢了几段是系统吞了内容。
        const dropped = Array.isArray((saved.document.plan as any)?.deliveryProvenance?.droppedSegmentPlans)
          ? (saved.document.plan as any).deliveryProvenance.droppedSegmentPlans as Array<Record<string, any>>
          : []
        deliveryNote = `本次 AI 没有交付可用计划（${agentError || '计划过大导致保存参数解析失败，或只返回了说明文字'}），系统已按${fallback.mode === 'deterministic_from_d0' ? '已批准的导演剧本方案' : '剧本场次与节拍'}生成基础版（${fallback.sceneCount} 场 / ${shotCount} 个关键镜头），可继续`
          + (segmentShotCount
            ? `；按段拍摄方案沿用上一版（${inherited.length} 段 / ${segmentShotCount} 镜），分镜仍按它的切换点划分。`
            : '；按段拍摄方案尚未产出，会自动补齐，缺的段会明确提示。')
          + (dropped.length
            ? `；另有 ${dropped.length} 段的旧方案缺少当前规则要求的字段（${dropped.slice(0, 2).map(item => `${item.segmentLabel}：${item.reason}`).join('；')}），不沿用，按新规则重新产出。`
            : '')
      } catch (error) {
        deliveryNote = `模型未交付计划，系统兜底也失败：${error instanceof Error ? error.message : String(error)}`
      }
    }
    if (!saved || saved.stale || saved.gate.errorCount > 0) {
      const message = deliveryNote || agentError || '导演AI没有交付可用计划'
      writeReceipt(failureKey, { message, at: new Date().toISOString() })
      throw new Error(message)
    }
    // 成功后清掉上一次的失败记录，避免界面一直挂着旧错误。
    db.delete(schema.appSettings).where(eq(schema.appSettings.key, failureKey)).run()
    writeReceipt(deliveryKey, { mode: deliveredBy, note: deliveryNote || null, agentError, at: new Date().toISOString() })
    if (saved.status === 'approved') return saved
    // 系统基础版不再走 AI 评审：它本来就不是 AI 创作结果，评审只会提无法自动执行的创作建议，
    // 却要多花两分钟并可能挂住。结构门禁已通过，直接带说明采用，把时间还给用户。
    if (deliveredBy === 'deterministic') {
      try {
        const adopted = approveDirectorPlan(saved.id, {
          approvedBy: 'system:director_delivery_fallback',
          note: `${deliveryNote} 结构门禁已通过；本次未做独立语义复核，建议在镜头板上确认后继续。`,
          automaticReviewKey: deliveryKey,
        })
        writeReceipt(deliveryKey, { mode: deliveredBy, note: deliveryNote, agentError, planId: saved.id, at: new Date().toISOString() })
        return adopted
      } catch { /* 落到下面的完整审核流程 */ }
    }
    // 独立审核/返修本身也要有预算：实测模型偶尔在评审调用上挂住几分钟，
    // 没有上限时计划已经落库、按钮却一直转。超时按「审核未完成」处理，走下面的兜底采用。
    const reviewBudgetMs = 120_000
    try {
      return await withTimeout(reviewAndAdoptDirectorPlan(saved.id), reviewBudgetMs,
        `独立审核超过 ${Math.round(reviewBudgetMs / 1000)} 秒没有返回`)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      // 兜底交付的计划是「按已批准 D0 的结构化基础版」，独立审核会按 AI 创作标准提改进建议，
      // 这类建议不应把整条主链锁死。结构门禁通过（无 error）且源未过期时，带审核意见采用，
      // 意见保留在审核回执和审批备注里，界面提示后续可重生成更细的调度。
      const reviewIssues = reviewerIssueMessages(saved.id)
      if (deliveredBy !== 'agent' && !saved.stale && saved.gate.errorCount === 0) {
        const note = [
          deliveredBy === 'deterministic'
            ? '系统按已批准导演剧本方案生成的基础版（AI 未交付计划），结构门禁通过后自动采用。'
            : '系统解析 AI 文本回复保存的计划，结构门禁通过后自动采用。',
          reviewIssues.length ? `独立审核保留 ${reviewIssues.length} 项改进意见：${reviewIssues.slice(0, 3).join('；')}` : `本次未完成独立语义审核：${reason}`,
          '建议在镜头板上补充更细的调度，或换模型重试生成。',
        ].filter(Boolean).join(' ')
        try {
          const adopted = approveDirectorPlan(saved.id, {
            approvedBy: 'system:director_delivery_fallback',
            note,
            automaticReviewKey: `crew.director.review.${saved.id}`,
          })
          writeReceipt(deliveryKey, { mode: deliveredBy, note: `${deliveryNote} ${reason}`, agentError, reviewerIssues: reviewIssues.length, at: new Date().toISOString() })
          return adopted
        } catch (approveError) {
          deliveryNote = `${reason}；采用基础版也未成功：${approveError instanceof Error ? approveError.message : String(approveError)}`
        }
      }
      // 计划已经落库，审核/返修失败不应该让它凭空消失：保留草案连同问题清单，
      // 界面能显示具体待办，用户改完再审，而不是又回到「未生成」。
      const message = `计划已生成（v${saved.version}），但自动审核未通过：${reason}`
      writeReceipt(deliveryKey, { mode: deliveredBy, note: message, agentError, at: new Date().toISOString() })
      return getDirectorPlan(saved.id) || saved
    }
  })()
  return task
}
