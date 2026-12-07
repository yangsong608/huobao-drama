import { eq, asc } from 'drizzle-orm'
import { compositionSchema, textReviewSchema } from './crew-output-contracts.js'
import { db, schema } from '../db/index.js'
import { CrewConflict, readProfileVersion } from './crew-profiles.js'
import { readCrewWork } from './crew-work.js'
import { crewInputIsFresh } from './crew-input.js'
import { registerCrewFirstFrameAsset } from './storyboard-frame-assets.js'

export function reserveCompositionReview(workId: number, eventId: number, expectedRevision: number) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('工单版本非法')
  return db.transaction(tx => {
    const work = readCrewWork(workId)
    const event = tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, eventId)).get()
    if (work.revision !== expectedRevision || work.status !== 'awaiting_media') throw new CrewConflict('工单状态或版本已变化')
    if (!event || event.workId !== workId || event.kind !== 'composition' || JSON.parse(work.artifactJson || '{}').eventId !== eventId) throw new Error('被审构图不是当前工单交付')
    if (work.reviewJson) {
      const prior = tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, JSON.parse(work.reviewJson).eventId)).get()
      if (prior && JSON.parse(prior.payloadJson).report?.targetEventId === eventId) throw new CrewConflict('此构图已审核，请提交新交付后再审')
    }
    const createdAt = new Date().toISOString()
    const task = tx.insert(schema.sysTask).values({ type: 'text', stage: 'crew_script_supervisor', status: 'reserved',
      dramaId: work.dramaId, episodeId: work.episodeId, storyboardId: work.storyboardId,
      params: JSON.stringify({ workId, eventId, profileVersionId: work.reviewerProfileVersionId, inputHash: work.inputHash,
        }), createdAt, updatedAt: createdAt }).returning().get()
    tx.update(schema.crewWorks).set({ status: 'reviewing_composition', activeTaskId: task.id, revision: work.revision + 1,
      updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    return task
  })
}

export async function recordCompositionReview(workId: number, taskId: number, output: unknown, recovering = false, isFresh = crewInputIsFresh) {
  const parsed = textReviewSchema.parse(output)
  const work = readCrewWork(workId)
  const payloadJson = JSON.stringify(parsed)
  db.transaction(tx => {
    const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
    const params = JSON.parse(task?.params || '{}')
    if (!task || task.stage !== 'crew_script_supervisor' || params.workId !== workId
      || params.profileVersionId !== work.reviewerProfileVersionId || params.inputHash !== work.inputHash
      || task.storyboardId !== work.storyboardId || task.episodeId !== work.episodeId || task.dramaId !== work.dramaId) throw new Error('审核来源或被审构图不匹配')
    const target = params.eventId ? tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, params.eventId)).get() : null
    if (!target || target.workId !== workId || target.kind !== 'composition' || target.taskId === taskId) throw new Error('审核来源或被审构图不匹配')
    const eventKey = `composition-review-received:${workId}:${taskId}`
    const old = tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.eventKey, eventKey)).get()
    if (old && old.payloadJson !== payloadJson) throw new CrewConflict('此构图审核尝试已登记其他回执')
    if (!old) tx.insert(schema.crewWorkEvents).values({ workId, taskId, kind: 'composition_review_received',
      eventKey, payloadJson, createdAt: new Date().toISOString() }).run()
  })
  const fresh = await isFresh(work.storyboardId, work.inputHash)
  return db.transaction(tx => {
    const row = readCrewWork(workId)
    const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
    const params = task?.params ? JSON.parse(task.params) : null
    const target = params?.eventId ? tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, params.eventId)).get() : null
    if (!task || task.stage !== 'crew_script_supervisor' || params?.workId !== workId || params.profileVersionId !== row.reviewerProfileVersionId
      || params.inputHash !== row.inputHash || task.dramaId !== row.dramaId || task.episodeId !== row.episodeId || task.storyboardId !== row.storyboardId
      || !target || target.workId !== workId || target.kind !== 'composition' || target.taskId === taskId) throw new Error('审核来源或被审构图不匹配')
    const producer = readProfileVersion('photography', row.profileVersionId)!
    const reviewer = readProfileVersion('script_supervisor', row.reviewerProfileVersionId)!
    if (producer.content.roleId === reviewer.content.roleId) throw new Error('同岗位不能自审')
    // This hook accepts composition text only. Image checks remain explicitly uninspected.
    const textVerdict = parsed.verdict === 'reject' || parsed.checks.some(x => x.verdict === 'reject') ? 'reject'
      : parsed.checks.some(x => x.verdict === 'insufficient') || !parsed.checks.some(x => x.verdict === 'pass') ? 'insufficient' : parsed.verdict
    const report = { targetEventId: target.id, producerTaskId: target.taskId, reviewerTaskId: taskId,
      producerProfileVersionId: row.profileVersionId, reviewerProfileVersionId: row.reviewerProfileVersionId,
      scope: 'composition_text', textVerdict, visualVerdict: 'insufficient', checks: parsed.checks }
    const eventKey = `composition-review:${workId}:${taskId}`
    const old = tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.eventKey, eventKey)).get()
    if (old) {
      if (JSON.stringify(JSON.parse(old.payloadJson).report) !== JSON.stringify(report)) throw new CrewConflict('该审核尝试已登记其他报告')
      return old
    }
    const ownsResult = row.activeTaskId === taskId && (row.status === 'reviewing_composition' && ['reserved', 'processing'].includes(task.status || '')
      || recovering && row.status === 'submission_unknown' && task.status === 'submission_unknown')
    const active = fresh && ownsResult
      && JSON.parse(row.artifactJson || '{}').eventId === target.id
    const createdAt = new Date().toISOString()
    const event = tx.insert(schema.crewWorkEvents).values({ workId, taskId, kind: active ? textVerdict === 'reject' ? 'composition_rejected' : 'composition_review' : 'archived_composition_review',
      payloadJson: JSON.stringify({ report, disposition: active ? 'current' : 'stale_or_cancelled' }), eventKey, createdAt }).returning().get()
    if (active) {
      tx.update(schema.sysTask).set({ status: 'completed', updatedAt: createdAt }).where(eq(schema.sysTask.id, taskId)).run()
      tx.update(schema.crewWorks).set({ status: textVerdict === 'reject' ? 'rejected' : 'awaiting_media', revision: row.revision + 1,
        reviewJson: JSON.stringify({ eventId: event.id }), updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    } else if (ownsResult && !fresh) {
      tx.update(schema.sysTask).set({ status: 'completed', updatedAt: createdAt }).where(eq(schema.sysTask.id, taskId)).run()
      tx.update(schema.crewWorks).set({ status: 'expired', revision: row.revision + 1, updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    }
    return event
  })
}

export async function recoverReceivedCompositionReviews() {
  const receipts = db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.kind, 'composition_review_received')).all()
  const result = { recovered: 0, failed: [] as { workId: number; error: string }[] }
  for (const receipt of receipts) {
    if (db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.eventKey,
      `composition-review:${receipt.workId}:${receipt.taskId}`)).get()) continue
    try {
      await recordCompositionReview(receipt.workId, receipt.taskId, JSON.parse(receipt.payloadJson), true)
      result.recovered++
    } catch (error) { result.failed.push({ workId: receipt.workId, error: String(error) }) }
  }
  return result
}

export function listCrewWorkEvents(workId: number) {
  readCrewWork(workId)
  return db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.workId, workId)).orderBy(asc(schema.crewWorkEvents.id)).all()
}

export async function recordCrewImageCandidate(workId: number, taskId: number, recovering = false, isFresh = crewInputIsFresh) {
  const work = readCrewWork(workId)
  const task = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
  const params = task?.params ? JSON.parse(task.params) : null
  if (!task || task.type !== 'image' || params?.crewWorkId !== workId || params.crewInputHash !== work.inputHash
    || task.storyboardId !== work.storyboardId || task.episodeId !== work.episodeId || task.dramaId !== work.dramaId
    || params.frameType !== 'composed') throw new Error('候选来源任务与工单不匹配')
  const key = `image-candidate:${workId}:${taskId}`
  const prior = db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.eventKey, key)).get()
  if (prior) return prior
  const asset = await registerCrewFirstFrameAsset(work.storyboardId, taskId, workId, work.inputHash)
  const inputFresh = await isFresh(work.storyboardId, work.inputHash)
  return db.transaction(tx => {
    const row = readCrewWork(workId)
    const old = tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.eventKey, key)).get()
    if (old) return old
    const currentTask = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
    if (!currentTask || currentTask.status !== 'completed' || currentTask.params !== task.params || currentTask.localPath !== task.localPath) throw new CrewConflict('图片任务在候选登记期间已变化')
    const ownsResult = row.activeTaskId === taskId && (row.status === 'running' || (recovering && row.status === 'submission_unknown'))
    const active = inputFresh && ownsResult
    const composition = params.crewCompositionEventId ? tx.select().from(schema.crewWorkEvents)
      .where(eq(schema.crewWorkEvents.id, params.crewCompositionEventId)).get() : null
    if (params.crewCompositionEventId && (!composition || composition.workId !== workId || composition.kind !== 'composition'
      || JSON.parse(composition.payloadJson).output?.inputHash !== work.inputHash)) throw new CrewConflict('图片任务构图来源不匹配')
    const createdAt = new Date().toISOString()
    const event = tx.insert(schema.crewWorkEvents).values({ workId, taskId,
      kind: active ? 'image_candidate' : 'archived_image_candidate',
      payloadJson: JSON.stringify({ assetId: asset.id, mediaSha256: asset.mediaSha256, url: asset.url, inputHash: work.inputHash,
        compositionEventId: composition?.id || null,
        disposition: active ? 'current' : 'stale_or_cancelled' }), eventKey: key, createdAt }).returning().get()
    if (active) tx.update(schema.crewWorks).set({ status: 'awaiting_visual_review', revision: row.revision + 1,
      artifactJson: JSON.stringify({ eventId: event.id }), updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    else if (!inputFresh && ownsResult) tx.update(schema.crewWorks)
      .set({ status: 'expired', revision: row.revision + 1, updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    return event
  })
}

export async function recoverCompletedCrewImages() {
  const works = db.select().from(schema.crewWorks).all()
    .filter(work => ['running', 'submission_unknown'].includes(work.status))
  const result = { recovered: 0, failed: [] as { workId: number; error: string }[] }
  for (const work of works) {
    if (!work.activeTaskId) continue
    const task = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, work.activeTaskId)).get()
    if (task?.type !== 'image' || task.status !== 'completed') continue
    if (db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.eventKey, `image-candidate:${work.id}:${task.id}`)).get()) continue
    try {
      await recordCrewImageCandidate(work.id, task.id, true)
      result.recovered += 1
    } catch (error) {
      result.failed.push({ workId: work.id, error: String(error) })
    }
  }
  return result
}

// Internal completion hook. Callers cannot supply producer identity or selected profile.
export async function recordCrewComposition(workId: number, taskId: number, output: unknown, isFresh = crewInputIsFresh, recovering = false) {
  const parsed = compositionSchema.parse(output)
  const work = readCrewWork(workId)
  const payloadJson = JSON.stringify({ ...parsed, producerProfileVersionId: work.profileVersionId, inputHash: work.inputHash })
  // Persist the validated provider delivery before any asynchronous input read.
  db.transaction(tx => {
    const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
    const params = task?.params ? JSON.parse(task.params) : null
    if (!task || params?.workId !== workId || params.profileVersionId !== work.profileVersionId || params.inputHash !== work.inputHash
      || task.storyboardId !== work.storyboardId || task.episodeId !== work.episodeId || task.dramaId !== work.dramaId
      || task.stage !== 'crew_photography') throw new Error('结果来源任务与工单不匹配')
    const eventKey = `composition-received:${workId}:${taskId}`
    const prior = tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.eventKey, eventKey)).get()
    if (prior) {
      if (prior.payloadJson !== payloadJson) throw new CrewConflict('同一尝试交付内容已登记')
    } else tx.insert(schema.crewWorkEvents).values({ workId, taskId, kind: 'composition_received', payloadJson,
      eventKey, createdAt: new Date().toISOString() }).run()
  })
  const fresh = await isFresh(work.storyboardId, work.inputHash)
  return db.transaction(tx => {
    const row = readCrewWork(workId)
    const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
    const params = task?.params ? JSON.parse(task.params) : null
    if (!task || params?.workId !== workId || params.profileVersionId !== row.profileVersionId || params.inputHash !== row.inputHash
      || task.storyboardId !== row.storyboardId || task.episodeId !== row.episodeId || task.dramaId !== row.dramaId || task.stage !== 'crew_photography') throw new Error('结果来源任务与工单不匹配')
    const key = `composition:${workId}:${taskId}`
    const old = tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.eventKey, key)).get()
    if (old) {
      const saved = JSON.parse(old.payloadJson)
      if (JSON.stringify(saved.output) !== payloadJson) throw new CrewConflict('同一尝试交付内容已登记')
      return old
    }
    const ownsResult = (row.status === 'running' || (recovering && row.status === 'submission_unknown')) && row.activeTaskId === taskId
      && ['reserved', 'processing', 'submission_unknown'].includes(task.status || '')
    const active = fresh && ownsResult
    const createdAt = new Date().toISOString()
    const event = tx.insert(schema.crewWorkEvents).values({ workId, taskId, kind: active ? parsed.verdict === 'blocked' ? 'composition_missing' : 'composition' : 'archived_composition',
      payloadJson: JSON.stringify({ output: JSON.parse(payloadJson), disposition: active ? 'current' : 'stale_or_cancelled' }), eventKey: key, createdAt }).returning().get()
    if (active) {
      tx.update(schema.sysTask).set({ status: 'completed', updatedAt: createdAt }).where(eq(schema.sysTask.id, taskId)).run()
      tx.update(schema.crewWorks).set({ status: parsed.verdict === 'blocked' ? 'missing' : 'awaiting_media', revision: row.revision + 1,
        artifactJson: JSON.stringify({ eventId: event.id }), updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    } else if (ownsResult && !fresh) {
      tx.update(schema.sysTask).set({ status: 'completed', updatedAt: createdAt }).where(eq(schema.sysTask.id, taskId)).run()
      tx.update(schema.crewWorks).set({ status: 'expired', revision: row.revision + 1, updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    }
    return event
  })
}

export async function recoverReceivedCrewCompositions(isFresh = crewInputIsFresh) {
  const receipts = db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.kind, 'composition_received')).all()
  const result = { recovered: 0, failed: [] as { workId: number; error: string }[] }
  for (const receipt of receipts) {
    const completed = db.select().from(schema.crewWorkEvents)
      .where(eq(schema.crewWorkEvents.eventKey, `composition:${receipt.workId}:${receipt.taskId}`)).get()
    if (completed) continue
    try {
      const { producerProfileVersionId: _profile, inputHash: _hash, ...output } = JSON.parse(receipt.payloadJson)
      await recordCrewComposition(receipt.workId, receipt.taskId, output, isFresh, true)
      result.recovered += 1
    } catch (error) { result.failed.push({ workId: receipt.workId, error: String(error) }) }
  }
  return result
}

