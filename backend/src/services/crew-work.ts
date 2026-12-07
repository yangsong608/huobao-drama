import { and, eq, desc, sql } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { prepareCrewInput, crewDatabaseRevision } from './crew-input.js'
import { CrewConflict, readProfileVersion, readProjectProfile } from './crew-profiles.js'
import { buildAgentRequestContext } from '../agents/context.js'
import { resolveCrewModel, resolveCrewImageConfig, crewModelFingerprint, crewBindingModel } from './crew-model.js'
import { retryableCrewReviewTask } from './crew-review-budget.js'
import { crewRepairAttemptQuota } from './crew-repair-budget.js'

export function crewWorkRequestContext(id: number, language?: 'zh' | 'en' | 'ja' | 'ko') {
  const work = readCrewWork(id)
  return buildAgentRequestContext({ dramaId: work.dramaId, episodeId: work.episodeId, language,
    crewProfileVersions: { photography: work.profileVersionId, script_supervisor: work.reviewerProfileVersionId } })
}

export function readCrewWork(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('工单ID非法')
  const row = db.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, id)).get()
  if (!row) throw new Error('工单不存在')
  return row
}

export function crewSubmissionEvidence(id: number) {
  const work = readCrewWork(id)
  const task = work.activeTaskId ? db.select().from(schema.sysTask).where(eq(schema.sysTask.id, work.activeTaskId)).get() : null
  return task ? { id: task.id, type: task.type, stage: task.stage, status: task.status, provider: task.provider,
    model: task.model, upstreamTaskId: task.taskId, hasResult: Boolean(task.resultUrl || task.localPath),
    error: task.errorMsg, updatedAt: task.updatedAt } : null
}

export function crewPhotographyBlockReason(work: typeof schema.crewWorks.$inferSelect, database: Pick<typeof db, 'select'> = db) {
  if (work.status !== 'failed' || !work.activeTaskId) return null
  const task = database.select().from(schema.sysTask).where(eq(schema.sysTask.id, work.activeTaskId)).get()
  if (task?.type === 'image') return '图片生成失败，请核对原图片任务并使用图片恢复入口'
  if (task?.stage === 'crew_visual_review') return '画面审核失败，请沿用当前图片重试场记审核'
  return null
}

export function reconcileCrewSubmission(id: number, expectedRevision: number, note: string, abandon: boolean) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('工单版本非法')
  if (typeof note !== 'string' || note.trim().length < 5 || note.length > 2000) throw new Error('请填写5至2000字的核对依据')
  return db.transaction(tx => {
    const work = readCrewWork(id)
    if (work.revision !== expectedRevision || work.status !== 'submission_unknown') throw new CrewConflict('工单状态或版本已变化')
    const evidence = crewSubmissionEvidence(id)
    if (!evidence || !work.activeTaskId) throw new CrewConflict('工单缺少待核对任务')
    const ts = new Date().toISOString()
    tx.insert(schema.crewWorkEvents).values({ workId: id, taskId: work.activeTaskId, kind: 'submission_reconciliation',
      eventKey: `submission-reconciliation:${id}:${expectedRevision}`, payloadJson: JSON.stringify({
        source: 'human', note: note.trim(), decision: abandon ? 'abandon_work' : 'keep_unknown', evidence,
        upstreamCancellationConfirmed: false }), createdAt: ts }).run()
    return tx.update(schema.crewWorks).set({ status: abandon ? 'cancelled' : 'submission_unknown', revision: work.revision + 1,
      updatedAt: ts }).where(eq(schema.crewWorks.id, id)).returning().get()
  })
}

export function listShotCrewWorks(storyboardId: number) {
  if (!Number.isSafeInteger(storyboardId) || storyboardId <= 0) throw new Error('镜头ID非法')
  return db.select().from(schema.crewWorks).where(eq(schema.crewWorks.storyboardId, storyboardId)).orderBy(desc(schema.crewWorks.id)).all()
}

export function crewAttemptQuota(id: number) {
  const work = readCrewWork(id)
  const used = db.select({ count: sql<number>`coalesce(sum(${schema.crewWorks.reservedAttempts}), 0)` }).from(schema.crewWorks)
    .where(and(eq(schema.crewWorks.storyboardId, work.storyboardId), eq(schema.crewWorks.inputHash, work.inputHash))).get()!.count
  return { scope: 'storyboard_input', limit: 3, used, remaining: Math.max(0, 3 - used), monetaryBudget: 'not_configured' }
}

export async function createOpeningCrewWork(storyboardId: number, idempotencyKey: string) {
  if (typeof idempotencyKey !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(idempotencyKey)) throw new Error('幂等键需要8至128位字母数字下划线或连字符')
  const existing = db.select().from(schema.crewWorks).where(eq(schema.crewWorks.idempotencyKey, idempotencyKey)).get()
  if (existing) {
    if (existing.storyboardId !== storyboardId) throw new CrewConflict('幂等键已用于其他镜头')
    return existing
  }
  const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()
  const episode = shot ? db.select().from(schema.episodes).where(eq(schema.episodes.id, shot.episodeId)).get() : null
  if (!episode) throw new Error('镜头所属剧集不存在')
  const photographer = readProjectProfile('photography', episode.dramaId)
  const reviewer = readProjectProfile('script_supervisor', episode.dramaId)
  if (!photographer || !reviewer) throw new Error('请先发布摄影与场记工作包')
  if (photographer.content.roleId === reviewer.content.roleId) throw new Error('生产与审核岗位必须独立')
  const input = await prepareCrewInput(storyboardId)
  // Freeze compiled input and both selected profiles before any external dispatch.
  return db.transaction(tx => {
    const repeated = tx.select().from(schema.crewWorks).where(eq(schema.crewWorks.idempotencyKey, idempotencyKey)).get()
    if (repeated) {
      if (repeated.storyboardId !== storyboardId) throw new CrewConflict('幂等键已用于其他镜头')
      return repeated
    }
    const shot = tx.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()
    if (crewDatabaseRevision() !== input.databaseRevision) throw new CrewConflict('工单输入读取后数据库已变化，请重试')
    if (!shot || shot.deletedAt || shot.episodeId !== input.episode_id) throw new CrewConflict('镜头已变化')
    const ts = new Date().toISOString()
    return tx.insert(schema.crewWorks).values({ storyboardId, episodeId: input.episode_id, dramaId: input.drama_id,
      profileVersionId: photographer.id, reviewerProfileVersionId: reviewer.id,
      inputJson: JSON.stringify(input), inputHash: input.input_fingerprint, idempotencyKey,
      status: 'ready', maxAttempts: Math.min(3, photographer.content.budget.maxAttempts), createdAt: ts, updatedAt: ts }).returning().get()
  })
}

export async function reserveCrewAttempt(id: number, expectedRevision: number, status: 'reserved' | 'queued' = 'reserved') {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('工单版本非法')
  const work = readCrewWork(id)
  const current = await prepareCrewInput(work.storyboardId)
  if (current.input_fingerprint !== work.inputHash) throw new CrewConflict('镜头输入已过期，请建立新版工单')
  const photographer = readProfileVersion('photography', work.profileVersionId)!
  const productionModel = await resolveCrewModel(crewBindingModel(photographer.content, 'text'), photographer.content.modelBindings?.textConfigId || undefined, false)
  for (const [agent, versionId] of [['photography', work.profileVersionId], ['script_supervisor', work.reviewerProfileVersionId]] as const) {
    const profile = readProfileVersion(agent, versionId)
    if (!profile) throw new Error('工单岗位发布版缺失')
    const bindings = profile.content.modelBindings
    await resolveCrewModel(crewBindingModel(profile.content, 'text'), bindings?.textConfigId || undefined, false)
    await resolveCrewModel(crewBindingModel(profile.content, 'vision'), bindings?.visionConfigId || undefined, true)
    if (agent === 'photography') await resolveCrewImageConfig(bindings?.imageConfigId || undefined, crewBindingModel(profile.content, 'image'))
  }
  return db.transaction(tx => {
    const row = readCrewWork(id)
    if (crewDatabaseRevision() !== current.databaseRevision) throw new CrewConflict('领取前数据库已变化，请重试')
    if (row.revision !== expectedRevision) throw new CrewConflict('工单版本已变化')
    if (!['ready', 'rejected', 'failed'].includes(row.status)) throw new CrewConflict('当前状态不能领取')
    const photographyBlocked = crewPhotographyBlockReason(row, tx)
    if (photographyBlocked) throw new CrewConflict(photographyBlocked)
    if (retryableCrewReviewTask(row, tx)) throw new CrewConflict('画面审核失败，请沿用当前图片重试场记审核')
    if (row.reservedAttempts >= row.maxAttempts) throw new Error('工单尝试次数已用尽')
    if (crewAttemptQuota(id).remaining <= 0) throw new CrewConflict('此镜头输入的范围尝试次数已用尽，不能通过新建工单继续领取')
    const assignment = tx.select().from(schema.crewWorkEvents).where(and(eq(schema.crewWorkEvents.workId, id),
      eq(schema.crewWorkEvents.kind, 'repair_assignment'))).get()
    let revisionContext: any = assignment ? JSON.parse(assignment.payloadJson) : null
    if (row.status === 'failed' && row.activeTaskId) {
      const failed = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, row.activeTaskId)).get()
      if (failed?.stage === 'crew_photography') {
        const params = JSON.parse(failed.params || '{}')
        if (params.workId === row.id && params.inputHash === row.inputHash) revisionContext = params.revisionContext || null
      }
    }
    if (row.status === 'rejected') {
      if (crewRepairAttemptQuota(row.storyboardId, row.inputHash, tx).remaining <= 0) throw new CrewConflict('此镜头输入的两轮返修次数已用尽')
      const reviewId = JSON.parse(row.reviewJson || '{}').eventId
      const review = reviewId ? tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, reviewId)).get() : null
      const report = review ? JSON.parse(review.payloadJson).report : null
      if (!review || review.workId !== id || !['composition_rejected', 'visual_review'].includes(review.kind)
        || (report?.textVerdict !== 'reject' && report?.verdict !== 'reject')) throw new CrewConflict('退回工单缺少有效审核依据')
      const target = tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, report.targetEventId)).get()
      if (!target || target.workId !== id) throw new CrewConflict('退回审核对象不属于当前工单')
      const targetPayload = JSON.parse(target.payloadJson)
      const compositionId = target.kind === 'composition' ? target.id : targetPayload.compositionEventId
      const composition = compositionId ? tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, compositionId)).get() : null
      if (!composition || composition.workId !== id || composition.kind !== 'composition'
        || JSON.parse(composition.payloadJson).output?.inputHash !== row.inputHash) throw new CrewConflict('退回对象缺少摄影构图来源')
      revisionContext = { reviewEventId: review.id, targetEventId: target.id, compositionEventId: composition.id,
        previousComposition: JSON.parse(composition.payloadJson).output.composition, checks: report.checks }
    }
    if (revisionContext && crewRepairAttemptQuota(row.storyboardId, row.inputHash, tx).remaining <= 0) throw new CrewConflict('此镜头输入的两轮返修次数已用尽')
    const ts = new Date().toISOString()
    const task = tx.insert(schema.sysTask).values({ type: 'text', stage: 'crew_photography', status,
      dramaId: row.dramaId, episodeId: row.episodeId, storyboardId: row.storyboardId,
      configId: productionModel.config.id, provider: productionModel.config.provider, model: productionModel.model,
      params: JSON.stringify({ workId: row.id, attempt: row.reservedAttempts + 1, profileVersionId: row.profileVersionId,
        reviewerProfileVersionId: row.reviewerProfileVersionId, inputHash: row.inputHash, revisionContext,
        modelFingerprint: crewModelFingerprint(productionModel.config, productionModel.model),
        }),
      createdAt: ts, updatedAt: ts }).returning().get()
    return tx.update(schema.crewWorks).set({ status: status === 'queued' ? 'queued' : 'running', revision: row.revision + 1, reservedAttempts: row.reservedAttempts + 1,
      activeTaskId: task.id, updatedAt: ts }).where(eq(schema.crewWorks.id, id)).returning().get()
  })
}

export async function enqueueCrewAttempt(id: number, expectedRevision: number) {
  return reserveCrewAttempt(id, expectedRevision, 'queued')
}

export function claimNextCrewPhotographyTask() {
  return db.transaction(tx => {
    const task = tx.select().from(schema.sysTask).where(and(
      eq(schema.sysTask.stage, 'crew_photography'), eq(schema.sysTask.status, 'queued'),
    )).orderBy(schema.sysTask.id).get()
    if (!task) return null
    let params: { workId?: unknown } | null = null
    try { params = task.params ? JSON.parse(task.params) : null } catch { /* Invalid persisted tasks are isolated below. */ }
    const workId = Number(params?.workId)
    if (!Number.isSafeInteger(workId) || workId <= 0) {
      const updatedAt = new Date().toISOString()
      tx.update(schema.sysTask).set({ status: 'failed', errorMsg: '摄影队列任务缺少有效工单ID', updatedAt })
        .where(eq(schema.sysTask.id, task.id)).run()
      const owner = tx.select().from(schema.crewWorks).where(eq(schema.crewWorks.activeTaskId, task.id)).get()
      if (owner?.status === 'queued') tx.update(schema.crewWorks).set({ status: 'failed', revision: owner.revision + 1, updatedAt })
        .where(eq(schema.crewWorks.id, owner.id)).run()
      return null
    }
    const work = tx.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, workId)).get()
    if (!work || work.status !== 'queued' || work.activeTaskId !== task.id) {
      tx.update(schema.sysTask).set({ status: 'cancelled', errorMsg: '工单已变化，队列任务不再有效', updatedAt: new Date().toISOString() })
        .where(eq(schema.sysTask.id, task.id)).run()
      return null
    }
    const updatedAt = new Date().toISOString()
    tx.update(schema.sysTask).set({ status: 'processing', updatedAt }).where(eq(schema.sysTask.id, task.id)).run()
    const claimed = tx.update(schema.crewWorks).set({ status: 'running', revision: work.revision + 1, updatedAt })
      .where(eq(schema.crewWorks.id, work.id)).returning().get()
    return { task: { ...task, status: 'processing', updatedAt }, work: claimed }
  })
}

export function cancelCrewWork(id: number, expectedRevision: number) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('工单版本非法')
  return db.transaction(tx => {
    const row = readCrewWork(id)
    if (row.revision !== expectedRevision) throw new CrewConflict('工单版本已变化')
    if (['adopted', 'cancelled'].includes(row.status)) throw new CrewConflict('工单已结束')
    if (row.status === 'submission_unknown') throw new CrewConflict('提交状态未知，请填写核对依据后处理')
    const ts = new Date().toISOString()
    if (row.activeTaskId) {
      const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, row.activeTaskId)).get()
      if (task && ['reserved', 'pending', 'queued', 'running', 'processing'].includes(task.status || '')) {
        tx.update(schema.sysTask).set({ status: 'cancelled', updatedAt: ts }).where(eq(schema.sysTask.id, row.activeTaskId)).run()
      }
    }
    return tx.update(schema.crewWorks).set({ status: 'cancelled', revision: row.revision + 1, updatedAt: ts }).where(eq(schema.crewWorks.id, id)).returning().get()
  })
}

export function markInterruptedCrewWorks() {
  return db.transaction(tx => {
    const rows = tx.select().from(schema.crewWorks).all().filter(row => ['running', 'reviewing_composition', 'reviewing_visual'].includes(row.status))
    const updatedAt = new Date().toISOString()
    let interrupted = 0
    for (const row of rows) {
      if (row.activeTaskId && tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, row.activeTaskId)).get()?.status === 'queued') continue
      interrupted += 1
      if (row.activeTaskId) tx.update(schema.sysTask).set({ status: 'submission_unknown', updatedAt })
        .where(and(eq(schema.sysTask.id, row.activeTaskId), sql`${schema.sysTask.status} NOT IN ('completed', 'failed', 'cancelled')`)).run()
      tx.update(schema.crewWorks).set({ status: 'submission_unknown', revision: row.revision + 1, updatedAt })
        .where(eq(schema.crewWorks.id, row.id)).run()
    }
    return interrupted
  })
}
