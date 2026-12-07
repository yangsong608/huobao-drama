import fs from 'node:fs'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { and, eq } from 'drizzle-orm'
import { visualReviewSchema, requiredVisualReviewFields } from './crew-output-contracts.js'
export { visualReviewFields } from './crew-output-contracts.js'
import { db, schema } from '../db/index.js'
import { getAbsolutePath } from '../utils/storage.js'
import { readCrewWork } from './crew-work.js'
import { prepareCrewInput, crewDatabaseRevision, crewInputIsFresh, CrewInputReadConflict } from './crew-input.js'
import { CrewConflict, readProfileVersion } from './crew-profiles.js'
import { resolveCrewModel, crewModelFingerprint, crewBindingModel } from './crew-model.js'
import { selectStoryboardFirstFrame } from './storyboard-frame-assets.js'
import { callVisionJson, VisionSubmissionUnknown } from './vision-call.js'
import { composeCrewInstructions } from '../agents/index.js'
import { crewReviewAttemptQuota, retryableCrewReviewTask } from './crew-review-budget.js'

class VisualReviewInputExpired extends CrewConflict {}

function candidate(eventId: number, workId: number) {
  const event = db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, eventId)).get()
  if (!event || event.workId !== workId || event.kind !== 'image_candidate') throw new Error('被审图片事件不匹配')
  const payload = JSON.parse(event.payloadJson)
  const asset = db.select().from(schema.assets).where(eq(schema.assets.id, payload.assetId)).get()
  if (!asset || asset.deletedAt || asset.url !== payload.url || asset.mediaSha256 !== payload.mediaSha256) throw new VisualReviewInputExpired('图片候选已变化')
  const bytes = fs.readFileSync(getAbsolutePath(payload.url))
  if (createHash('sha256').update(bytes).digest('hex') !== payload.mediaSha256) throw new VisualReviewInputExpired('被审图片字节已变化')
  return { event, payload, bytes }
}

// Returned bytes are the exact verified review input. Do not reopen the mutable URL for a provider call.
export async function reserveVisualReview(workId: number, eventId: number, expectedRevision: number, status: 'reserved' | 'queued' = 'reserved') {
  const work = readCrewWork(workId)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('工单版本非法')
  const profile = readProfileVersion('script_supervisor', work.reviewerProfileVersionId)!
  const visionConfigId = profile.content.modelBindings?.visionConfigId
  if (!visionConfigId) throw new Error('场记工作包未绑定视觉审核服务')
  const { config, model } = await resolveCrewModel(crewBindingModel(profile.content, 'vision'), visionConfigId, true)
  const current = await prepareCrewInput(work.storyboardId)
  if (current.input_fingerprint !== work.inputHash) throw new CrewConflict('工单输入已过期')
  return db.transaction(tx => {
    if (crewDatabaseRevision() !== current.databaseRevision) throw new CrewConflict('审核领取前数据库已变化，请重试')
    const row = readCrewWork(workId)
    const retry = retryableCrewReviewTask(row, tx)
    if (row.revision !== expectedRevision || (row.status !== 'awaiting_visual_review' && !retry) || JSON.parse(row.artifactJson || '{}').eventId !== eventId) throw new CrewConflict('工单或被审版本已变化')
    if (crewReviewAttemptQuota(row.storyboardId, row.inputHash, tx).remaining <= 0) throw new CrewConflict('此镜头输入的画面审核尝试次数已用尽')
    const image = candidate(eventId, workId)
    const createdAt = new Date().toISOString()
    const task = tx.insert(schema.sysTask).values({ type: 'text', stage: 'crew_visual_review', status,
      dramaId: row.dramaId, episodeId: row.episodeId, storyboardId: row.storyboardId,
      configId: config.id, provider: config.provider, model,
      params: JSON.stringify({ workId, eventId, mediaSha256: image.payload.mediaSha256, profileVersionId: row.reviewerProfileVersionId,
        inputHash: row.inputHash, configId: config.id, provider: config.provider, model,
        modelFingerprint: crewModelFingerprint(config, model),
        failedReviewTaskId: retry?.id || null }), createdAt, updatedAt: createdAt }).returning().get()
    tx.update(schema.crewWorks).set({ status: 'reviewing_visual', activeTaskId: task.id, revision: row.revision + 1, updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    return { task, imageBytes: image.bytes, mediaSha256: image.payload.mediaSha256 }
  })
}

export async function executeVisualReview(workId: number, eventId: number, expectedRevision: number) {
  const reservation = await reserveVisualReview(workId, eventId, expectedRevision)
  return executeVisualReviewTask(workId, reservation.task.id)
}

export function claimNextVisualReviewTask() {
  return db.transaction(tx => {
    const task = tx.select().from(schema.sysTask).where(and(eq(schema.sysTask.stage, 'crew_visual_review'),
      eq(schema.sysTask.status, 'queued'))).orderBy(schema.sysTask.id).get()
    if (!task) return null
    const owner = tx.select().from(schema.crewWorks).where(eq(schema.crewWorks.activeTaskId, task.id)).get()
    let params: any = null
    try { params = JSON.parse(task.params || '{}') } catch { /* Corrupt queue items fail independently. */ }
    const valid = owner?.status === 'reviewing_visual' && params?.workId === owner.id
      && params.profileVersionId === owner.reviewerProfileVersionId && params.inputHash === owner.inputHash
      && task.storyboardId === owner.storyboardId && task.episodeId === owner.episodeId && task.dramaId === owner.dramaId
    const updatedAt = new Date().toISOString()
    if (!valid) {
      tx.update(schema.sysTask).set({ status: owner ? 'failed' : 'cancelled', errorMsg: '审核队列来源或工单状态已变化', updatedAt })
        .where(eq(schema.sysTask.id, task.id)).run()
      if (owner?.status === 'reviewing_visual') tx.update(schema.crewWorks).set({ status: 'failed', revision: owner.revision + 1, updatedAt })
        .where(eq(schema.crewWorks.id, owner.id)).run()
      return null
    }
    tx.update(schema.sysTask).set({ status: 'processing', updatedAt }).where(eq(schema.sysTask.id, task.id)).run()
    return { workId: owner.id, taskId: task.id }
  })
}

export async function executeVisualReviewTask(workId: number, taskId: number) {
  try {
    const task = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
    const params = JSON.parse(task?.params || '{}')
    const work = readCrewWork(workId)
    if (!task || task.stage !== 'crew_visual_review' || !['reserved', 'processing'].includes(task.status || '')
      || work.status !== 'reviewing_visual' || work.activeTaskId !== taskId || params.workId !== workId
      || params.profileVersionId !== work.reviewerProfileVersionId || params.inputHash !== work.inputHash
      || task.storyboardId !== work.storyboardId || task.episodeId !== work.episodeId || task.dramaId !== work.dramaId) throw new CrewConflict('审核任务来源或状态已变化')
    if (!await crewInputIsFresh(work.storyboardId, work.inputHash)) throw new VisualReviewInputExpired('工单输入已过期')
    const image = candidate(params.eventId, workId)
    if (image.payload.mediaSha256 !== params.mediaSha256 || JSON.parse(work.artifactJson || '{}').eventId !== params.eventId) throw new VisualReviewInputExpired('审核候选已变化')
    const latest = readCrewWork(workId)
    if (latest.status !== 'reviewing_visual' || latest.activeTaskId !== taskId) throw new CrewConflict('审核任务已取消或变化')
    const snapshot = JSON.parse(work.inputJson)
    const compositionEvent = image.payload.compositionEventId ? db.select().from(schema.crewWorkEvents)
      .where(eq(schema.crewWorkEvents.id, image.payload.compositionEventId)).get() : null
    if (image.payload.compositionEventId && (!compositionEvent || compositionEvent.workId !== workId || compositionEvent.kind !== 'composition'
      || JSON.parse(compositionEvent.payloadJson).output?.inputHash !== work.inputHash)) throw new Error('被审图片的摄影构图来源不匹配')
    const composition = compositionEvent ? JSON.parse(compositionEvent.payloadJson).output.composition : null
    const reviewBytes = await sharp(image.bytes).resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer()
    const dispatchWork = readCrewWork(workId)
    if (dispatchWork.status !== 'reviewing_visual' || dispatchWork.activeTaskId !== taskId) throw new CrewConflict('审核任务已取消或变化')
    const imageData = `data:image/png;base64,${reviewBytes.toString('base64')}`
    const reviewer = readProfileVersion('script_supervisor', work.reviewerProfileVersionId)
    if (!reviewer) throw new Error('场记岗位冻结版本不存在')
    const resolved = await resolveCrewModel(params.model, params.configId, true)
    if (!params.modelFingerprint || params.modelFingerprint !== crewModelFingerprint(resolved.config, resolved.model)
      || task.configId !== params.configId || task.provider !== params.provider || task.model !== params.model
      || resolved.config.provider !== params.provider) throw new CrewConflict('场记任务模型配置已变化或缺少快照，请核对后重新派发')
    const { data } = await callVisionJson({
      singleRequest: true,
      configId: params.configId,
      model: params.model,
      system: `${composeCrewInstructions(reviewer.content)}\n\n你是独立的短剧场记视觉审核员。只依据提供的冻结镜头合同和图片可观察证据逐项审核；无法观察的事实必须标 insufficient，不能推测。严格返回指定 JSON 量表。`,
      prompt: `审核图片候选。冻结合同：${JSON.stringify(snapshot.contract || {})}\n首帧基础提示：${JSON.stringify(snapshot.prompt || '')}\n摄影交付构图：${JSON.stringify(composition)}\n构图来源事件：${compositionEvent?.id || '未知；缺少摄影交付来源，相关检查必须标 insufficient'}\n参考素材：${JSON.stringify((snapshot.references || []).map((item: any) => ({ kind: item.kind, name: item.name })))}\n要求对每项检查填写 field、verdict(pass/reject/insufficient/not_applicable) 和可核对的 evidence。`,
      images: [{ label: `candidate event ${params.eventId}; sha256 ${params.mediaSha256}`, dataUrl: imageData }],
    }, { ...resolved.config, model: resolved.model })
    return await recordVisualReview(workId, taskId, data)
  } catch (error) {
    if (error instanceof CrewInputReadConflict && db.select().from(schema.crewWorkEvents)
      .where(eq(schema.crewWorkEvents.eventKey, `visual-review-received:${workId}:${taskId}`)).get()) throw error
    const message = (error as Error).message
    const failureStatus = error instanceof VisionSubmissionUnknown ? 'submission_unknown' : 'failed'
    db.transaction(tx => {
      const row = readCrewWork(workId)
      const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
      const createdAt = new Date().toISOString()
      if (task && ['reserved', 'processing'].includes(task.status || '')) tx.update(schema.sysTask).set({ status: failureStatus,
        errorCode: failureStatus === 'submission_unknown' ? 'submission_unknown' : null,
        errorMsg: message.slice(0, 1000), updatedAt: createdAt }).where(eq(schema.sysTask.id, task.id)).run()
      if (row.status === 'reviewing_visual' && row.activeTaskId === taskId) tx.update(schema.crewWorks)
        .set({ status: error instanceof VisualReviewInputExpired ? 'expired' : failureStatus, revision: row.revision + 1, updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    })
    throw error
  }
}

export async function recordVisualReview(workId: number, taskId: number, output: unknown, isFresh = crewInputIsFresh, recovering = false) {
  const parsed = visualReviewSchema.parse(output)
  const work = readCrewWork(workId)
  db.transaction(tx => {
    const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
    const params = task?.params ? JSON.parse(task.params) : null
    if (!task || task.stage !== 'crew_visual_review' || params?.workId !== workId || params.profileVersionId !== work.reviewerProfileVersionId
      || params.inputHash !== work.inputHash || task.storyboardId !== work.storyboardId || task.episodeId !== work.episodeId || task.dramaId !== work.dramaId) throw new Error('视觉审核来源不匹配')
    const eventKey = `visual-review-received:${workId}:${taskId}`
    const payloadJson = JSON.stringify(parsed)
    const old = tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.eventKey, eventKey)).get()
    if (old) {
      if (old.payloadJson !== payloadJson) throw new CrewConflict('此视觉审核尝试已登记其他报告')
    } else tx.insert(schema.crewWorkEvents).values({ workId, taskId, kind: 'visual_review_received', eventKey,
      payloadJson, createdAt: new Date().toISOString() }).run()
  })
  const fresh = await isFresh(work.storyboardId, work.inputHash)
  return db.transaction(tx => {
    const row = readCrewWork(workId)
    const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
    const params = task?.params ? JSON.parse(task.params) : null
    if (!task || task.stage !== 'crew_visual_review' || params?.workId !== workId || params.profileVersionId !== row.reviewerProfileVersionId
      || params.inputHash !== row.inputHash || task.storyboardId !== row.storyboardId || task.episodeId !== row.episodeId || task.dramaId !== row.dramaId) throw new Error('视觉审核来源不匹配')
    const producer = readProfileVersion('photography', row.profileVersionId)!
    const reviewer = readProfileVersion('script_supervisor', row.reviewerProfileVersionId)!
    if (producer.content.roleId === reviewer.content.roleId) throw new Error('同岗位不能自审')
    let mediaValid = false
    let compositionProven = false
    try {
      const image = candidate(params.eventId, workId)
      mediaValid = image.payload.mediaSha256 === params.mediaSha256
      const composition = image.payload.compositionEventId ? tx.select().from(schema.crewWorkEvents)
        .where(eq(schema.crewWorkEvents.id, image.payload.compositionEventId)).get() : null
      compositionProven = !!composition && composition.workId === workId && composition.kind === 'composition'
        && JSON.parse(composition.payloadJson).output?.inputHash === row.inputHash
    } catch { /* Keep evidence but do not activate. */ }
    const snapshot = JSON.parse(row.inputJson)
    const required = requiredVisualReviewFields(snapshot)
    const verdict = parsed.checks.some(x => x.verdict === 'reject') ? 'reject'
      : !compositionProven || parsed.checks.some(x => x.verdict === 'insufficient' || required.has(x.field) && x.verdict === 'not_applicable')
        || !parsed.checks.some(x => x.verdict === 'pass') ? 'insufficient' : 'pass'
    const report = { targetEventId: params.eventId, mediaSha256: params.mediaSha256, reviewerTaskId: taskId,
      producerProfileVersionId: row.profileVersionId, reviewerProfileVersionId: row.reviewerProfileVersionId,
      inputHash: row.inputHash, provider: params.provider, model: params.model, compositionProven, verdict, checks: parsed.checks }
    const eventKey = `visual-review:${workId}:${taskId}`
    const old = tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.eventKey, eventKey)).get()
    if (old) {
      if (JSON.stringify(JSON.parse(old.payloadJson).report) !== JSON.stringify(report)) throw new CrewConflict('此视觉审核尝试已登记其他报告')
      return old
    }
    const ownsResult = row.activeTaskId === taskId && (row.status === 'reviewing_visual' && ['reserved', 'processing'].includes(task.status || '')
      || recovering && row.status === 'submission_unknown' && task.status === 'submission_unknown')
    const active = fresh && mediaValid && ownsResult
      && JSON.parse(row.artifactJson || '{}').eventId === params.eventId
    const createdAt = new Date().toISOString()
    const event = tx.insert(schema.crewWorkEvents).values({ workId, taskId, kind: active ? 'visual_review' : 'archived_visual_review',
      eventKey, payloadJson: JSON.stringify({ report, disposition: active ? 'current' : 'stale_or_cancelled' }), createdAt }).returning().get()
    if (ownsResult) {
      tx.update(schema.sysTask).set({ status: 'completed', updatedAt: createdAt }).where(eq(schema.sysTask.id, taskId)).run()
      tx.update(schema.crewWorks).set({ status: !active ? 'expired' : verdict === 'pass' ? 'signed' : verdict === 'reject' ? 'rejected' : 'waiting_human',
        revision: row.revision + 1, reviewJson: active ? JSON.stringify({ eventId: event.id }) : row.reviewJson, updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    }
    return event
  })
}

export async function recoverReceivedVisualReviews(isFresh = crewInputIsFresh) {
  const receipts = db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.kind, 'visual_review_received')).all()
  const result = { recovered: 0, failed: [] as { workId: number; error: string }[] }
  for (const receipt of receipts) {
    if (db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.eventKey,
      `visual-review:${receipt.workId}:${receipt.taskId}`)).get()) continue
    try {
      await recordVisualReview(receipt.workId, receipt.taskId, JSON.parse(receipt.payloadJson), isFresh, true)
      result.recovered += 1
    } catch (error) { result.failed.push({ workId: receipt.workId, error: String(error) }) }
  }
  return result
}

export async function adoptCrewMedia(workId: number, expectedRevision: number, expectedUrl: string | null, expectedFrameRevision: number) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || !Number.isSafeInteger(expectedFrameRevision) || expectedFrameRevision < 0) throw new Error('工单或首帧版本非法')
  const work = readCrewWork(workId)
  const current = await prepareCrewInput(work.storyboardId)
  if (current.input_fingerprint !== work.inputHash) throw new CrewConflict('工单输入已过期')
  return db.transaction(tx => {
    if (crewDatabaseRevision() !== current.databaseRevision) throw new CrewConflict('采用前数据库已变化，请重试')
    const row = readCrewWork(workId)
    if (row.revision !== expectedRevision || row.status !== 'signed') throw new CrewConflict('工单未签审或版本已变化')
    const eventId = JSON.parse(row.artifactJson || '{}').eventId
    const image = candidate(eventId, workId)
    const review = tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, JSON.parse(row.reviewJson || '{}').eventId)).get()
    const report = review ? JSON.parse(review.payloadJson).report : null
    if (!review || review.workId !== workId || review.kind !== 'visual_review' || report?.verdict !== 'pass'
      || report.targetEventId !== eventId || report.mediaSha256 !== image.payload.mediaSha256 || report.inputHash !== row.inputHash) throw new CrewConflict('签审报告不是当前候选')
    const composition = image.payload.compositionEventId ? tx.select().from(schema.crewWorkEvents)
      .where(eq(schema.crewWorkEvents.id, image.payload.compositionEventId)).get() : null
    if (report.compositionProven !== true || !composition || composition.workId !== workId || composition.kind !== 'composition'
      || JSON.parse(composition.payloadJson).output?.inputHash !== row.inputHash) throw new CrewConflict('签审缺少摄影构图来源证明，请重新核对候选')
    const selection = selectStoryboardFirstFrame(tx, row.storyboardId, image.payload.assetId, expectedUrl, expectedFrameRevision)
    const createdAt = new Date().toISOString()
    const adoption = tx.insert(schema.crewWorkEvents).values({ workId, taskId: review.taskId, kind: 'adoption', eventKey: `adoption:${workId}:${eventId}`,
      payloadJson: JSON.stringify({ targetEventId: eventId, reviewEventId: review.id, assetId: image.payload.assetId,
        mediaSha256: image.payload.mediaSha256, previousUrl: expectedUrl, previousFrameRevision: expectedFrameRevision }), createdAt }).returning().get()
    tx.update(schema.crewWorks).set({ status: 'adopted', revision: row.revision + 1, updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    return { adoption, selection }
  })
}
