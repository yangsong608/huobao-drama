import { and, eq, inArray, desc } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { CrewConflict, readProfileVersion } from './crew-profiles.js'

type Work = typeof schema.crewWorks.$inferSelect
export function crewAggregateBudgets(work: Work, database: Pick<typeof db, 'select'> = db) {
  const policies = [readProfileVersion('photography', work.profileVersionId)!.content.budget.monetary,
    readProfileVersion('script_supervisor', work.reviewerProfileVersionId)!.content.budget.monetary]
  const tasks = database.select().from(schema.sysTask).where(eq(schema.sysTask.dramaId, work.dramaId)).all()
  const settlements = database.select().from(schema.crewWorkEvents).where(inArray(schema.crewWorkEvents.kind, ['cost_settlement', 'cost_correction'])).orderBy(desc(schema.crewWorkEvents.id)).all()
  return (['episode', 'project'] as const).map(scope => {
    const key = scope === 'episode' ? 'episodeLimitMinor' : 'projectLimitMinor'
    const relevant = tasks.filter(task => scope === 'project' || task.episodeId === work.episodeId)
    const limits = policies.filter(policy => policy?.[key]).map(policy => ({ currency: policy!.currency, limit: policy![key]! }))
    let committedMinor = 0
    let reason = ''
    const entries: Array<{ taskId: number; reservation: any }> = []
    for (const task of relevant) {
      try {
        const params = JSON.parse(task.params || '{}')
        if (!(params.crewWorkId || params.workId)) continue
        const reservation = params.crewMonetaryReservation
        entries.push({ taskId: task.id, reservation })
        if (reservation?.[key]) limits.push({ currency: reservation.currency, limit: reservation[key] })
      } catch { reason = '范围内历史任务参数损坏，请先核对费用' }
    }
    if (!limits.length) return { scope, configured: false as const }
    const currency = limits[0]!.currency
    if (limits.some(item => item.currency !== currency || !Number.isSafeInteger(item.limit) || item.limit <= 0)) reason = '范围预算币种或上限不一致'
    const limitMinor = Math.min(...limits.map(item => item.limit))
    for (const entry of entries) {
      if (!entry.reservation || entry.reservation.currency !== currency || !Number.isSafeInteger(entry.reservation.amountMinor)
        || entry.reservation.amountMinor <= 0) { reason = '范围内历史任务缺少有效预占，请先核对费用'; continue }
      const event = settlements.find(event => event.taskId === entry.taskId)
      let amount = entry.reservation.amountMinor
      if (event) {
        try {
          const settlement = JSON.parse(event.payloadJson)
          if (settlement.currency !== currency || !Number.isSafeInteger(settlement.actualMinor) || settlement.actualMinor < 0) throw new Error()
          amount = settlement.actualMinor
        } catch { reason = '范围内费用结算记录非法' }
      }
      committedMinor += amount
    }
    if (!Number.isSafeInteger(committedMinor)) reason = '范围预算金额超出安全整数范围'
    return { scope, configured: true as const, currency, limitMinor, committedMinor,
      remainingMinor: Math.max(0, limitMinor - committedMinor), reason }
  })
}
export function crewMonetaryBudget(work: Work, database: Pick<typeof db, 'select'> = db) {
  const policies = [readProfileVersion('photography', work.profileVersionId)!.content.budget.monetary,
    readProfileVersion('script_supervisor', work.reviewerProfileVersionId)!.content.budget.monetary]
  const tasks = database.select().from(schema.sysTask).where(eq(schema.sysTask.storyboardId, work.storyboardId)).all()
  for (const task of tasks) {
    try {
      const params = JSON.parse(task.params || '{}')
      const prior = params.crewMonetaryReservation
      if ((params.crewInputHash || params.inputHash) === work.inputHash && (params.crewWorkId || params.workId)
        && prior && ['CNY', 'USD'].includes(prior.currency) && Number.isSafeInteger(prior.scopeLimitMinor) && prior.scopeLimitMinor > 0) {
        policies.push({ currency: prior.currency, scopeLimitMinor: prior.scopeLimitMinor, reservationMinor: prior.amountMinor })
      }
    } catch { /* Invalid metadata is handled conservatively once the budget is configured. */ }
  }
  const configured = policies.filter(policy => policy != null)
  if (!configured.length) return { configured: false as const, reason: '未配置金额预算' }
  const currency = configured[0]!.currency
  let scopeLimitMinor = Math.min(...configured.map(policy => policy!.scopeLimitMinor))
  let heldMinor = 0
  let actualMinor = 0
  const entries: Array<{ taskId: number; workId: number; status: string | null; reservedMinor: number; actualMinor: number | null; settlementEventId: number | null }> = []
  const settlements = database.select().from(schema.crewWorkEvents).where(inArray(schema.crewWorkEvents.kind, ['cost_settlement', 'cost_correction'])).orderBy(desc(schema.crewWorkEvents.id)).all()
  let reason = configured.some(policy => policy!.currency !== currency) ? '摄影与场记预算币种不一致' : ''
  for (const task of tasks) {
    let params: any
    try { params = JSON.parse(task.params || '{}') } catch { reason = '镜头历史任务参数损坏，请先核对费用'; continue }
    if ((params.crewInputHash || params.inputHash) !== work.inputHash || !(params.crewWorkId || params.workId)) continue
    const reservation = params.crewMonetaryReservation
    if (!reservation) { reason = '同镜输入历史任务缺少金额预占，请先核对费用'; continue }
    if (reservation.currency !== currency || !Number.isSafeInteger(reservation.amountMinor) || reservation.amountMinor <= 0
      || !Number.isSafeInteger(reservation.scopeLimitMinor) || reservation.scopeLimitMinor <= 0) {
      reason = '同镜输入预算记录币种或金额不一致'; continue
    }
    scopeLimitMinor = Math.min(scopeLimitMinor, reservation.scopeLimitMinor)
    const event = settlements.find(event => event.taskId === task.id)
    const settlement = event ? JSON.parse(event.payloadJson) : null
    if (settlement && (settlement.currency !== currency || !Number.isSafeInteger(settlement.actualMinor) || settlement.actualMinor < 0)) {
      reason = '费用结算记录非法'; continue
    }
    if (settlement) actualMinor += settlement.actualMinor
    else heldMinor += reservation.amountMinor
    entries.push({ taskId: task.id, workId: params.crewWorkId || params.workId, status: task.status,
      reservedMinor: reservation.amountMinor, actualMinor: settlement?.actualMinor ?? null, settlementEventId: event?.id ?? null })
    if (!Number.isSafeInteger(heldMinor)) reason = '预算金额超出安全整数范围'
  }
  const committedMinor = heldMinor + actualMinor
  if (!Number.isSafeInteger(committedMinor)) reason = '预算金额超出安全整数范围'
  return { configured: true as const, currency, scopeLimitMinor, heldMinor,
    actualMinor, committedMinor, entries, remainingMinor: Math.max(0, scopeLimitMinor - committedMinor), reason,
    settlement: heldMinor ? 'unreconciled' : 'reconciled' }
}

export function settleCrewTaskCost(workId: number, expectedRevision: number, taskId: number,
  currency: string, actualMinor: number, evidence: string, providerFinal: boolean, replacesEventId?: number) {
  if (!Number.isSafeInteger(taskId) || taskId <= 0 || !Number.isSafeInteger(actualMinor) || actualMinor < 0
    || !['CNY', 'USD'].includes(currency)) throw new Error('费用金额、币种或任务ID非法')
  if (providerFinal !== true || typeof evidence !== 'string' || evidence.trim().length < 10 || evidence.length > 2000) {
    throw new Error('请确认供应商最终费用并填写10至2000字账单核对依据')
  }
  return db.transaction(tx => {
    const work = tx.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, workId)).get()
    if (!work || !Number.isSafeInteger(expectedRevision) || work.revision !== expectedRevision) throw new CrewConflict('工单版本已变化')
    const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
    const params = JSON.parse(task?.params || '{}')
    const reservation = params.crewMonetaryReservation
    if (!task || task.storyboardId !== work.storyboardId || task.episodeId !== work.episodeId || task.dramaId !== work.dramaId
      || (params.crewWorkId || params.workId) !== workId || (params.crewInputHash || params.inputHash) !== work.inputHash
      || !reservation || reservation.currency !== currency) throw new CrewConflict('任务或金额预占不属于当前工单')
    if (!['completed', 'failed', 'cancelled'].includes(task.status || '')) throw new CrewConflict('任务仍在运行或提交未知，保留预占，不能结算')
    const prior = tx.select().from(schema.crewWorkEvents).where(and(inArray(schema.crewWorkEvents.kind, ['cost_settlement', 'cost_correction']),
      eq(schema.crewWorkEvents.taskId, taskId))).orderBy(desc(schema.crewWorkEvents.id)).get()
    if (replacesEventId !== undefined) {
      if (!Number.isSafeInteger(replacesEventId) || !prior || prior.id !== replacesEventId || prior.workId !== workId) throw new CrewConflict('费用更正依据已变化，请刷新最新结算记录')
    } else if (prior) throw new CrewConflict('此任务已登记最终费用，请勿重复结算')
    const createdAt = new Date().toISOString()
    const event = tx.insert(schema.crewWorkEvents).values({ workId, taskId, kind: replacesEventId ? 'cost_correction' : 'cost_settlement',
      eventKey: replacesEventId ? `cost-correction:${taskId}:${replacesEventId}` : `cost-settlement:${taskId}`, createdAt, payloadJson: JSON.stringify({ currency, actualMinor,
        ...(replacesEventId ? { replacesEventId } : {}),
        reservedMinor: reservation.amountMinor, evidence: evidence.trim(), providerFinal: true, source: 'human' }) }).returning().get()
    tx.update(schema.crewWorks).set({ revision: work.revision + 1, updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    return event
  })
}

export function reserveCrewMonetaryBudget(work: Work, agent: 'photography' | 'script_supervisor', database: Pick<typeof db, 'select'>) {
  const budget = crewMonetaryBudget(work, database)
  const aggregates = crewAggregateBudgets(work, database)
  if (!budget.configured) {
    if (aggregates.some(item => item.configured)) throw new CrewConflict('项目或单集已启用预算，当前岗位缺少单任务预占配置')
    return undefined
  }
  if (budget.reason) throw new CrewConflict(budget.reason)
  const profile = readProfileVersion(agent, agent === 'photography' ? work.profileVersionId : work.reviewerProfileVersionId)!
  const policy = profile.content.budget.monetary
  if (!policy) throw new CrewConflict('同镜输入已启用金额预算，当前岗位缺少单任务预占配置')
  if (policy.reservationMinor > budget.remainingMinor!) throw new CrewConflict('同镜输入金额预算不足，未创建任务')
  for (const aggregate of aggregates) {
    if (!aggregate.configured) continue
    if (aggregate.reason) throw new CrewConflict(aggregate.reason)
    if (aggregate.currency !== budget.currency) throw new CrewConflict('范围预算与当前岗位币种不一致')
    if (policy.reservationMinor > aggregate.remainingMinor!) throw new CrewConflict(`${aggregate.scope === 'episode' ? '单集' : '项目'}金额预算不足，未创建任务`)
  }
  return { currency: budget.currency, scopeLimitMinor: budget.scopeLimitMinor, amountMinor: policy.reservationMinor,
    ...Object.fromEntries(aggregates.filter(item => item.configured).map(item => [item.scope === 'episode' ? 'episodeLimitMinor' : 'projectLimitMinor', item.limitMinor])),
    state: 'held_unreconciled', profileVersionId: profile.id }
}
