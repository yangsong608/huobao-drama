import { desc, eq } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import { db, schema } from '../db/index.js'
import { CrewConflict } from './crew-profiles.js'
import { readCrewWork, enqueueCrewAttempt, createOpeningCrewWork } from './crew-work.js'
import { generateCrewOpeningImage } from './crew-execution.js'
import { reserveVisualReview, adoptCrewMedia } from './crew-visual-review.js'
import { prepareCrewInput } from './crew-input.js'
import { listCrewWorkEvents } from './crew-results.js'
import { crewRepairAttemptQuota } from './crew-repair-budget.js'
import { enqueueCompositionReview } from './crew-composition-review.js'

export function crewAutomationState(workId: number) {
  const event = db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.workId, workId))
    .orderBy(desc(schema.crewWorkEvents.id)).all().find(row => row.kind === 'automation_control')
  return event ? JSON.parse(event.payloadJson) as { enabled: boolean; reason: string; maxRepairRounds: number } : null
}

export function setCrewAutomation(workId: number, expectedRevision: number, enabled: boolean, reason = 'user') {
  return db.transaction(tx => {
    const work = readCrewWork(workId)
    if (!Number.isSafeInteger(expectedRevision) || work.revision !== expectedRevision) throw new CrewConflict('工单版本已变化')
    if (enabled && !['ready', 'awaiting_media', 'awaiting_visual_review', 'rejected', 'signed'].includes(work.status)) {
      throw new CrewConflict('当前工单状态不能启动自动流程')
    }
    const createdAt = new Date().toISOString()
    const shot = tx.select().from(schema.storyboards).where(eq(schema.storyboards.id, work.storyboardId)).get()
    tx.insert(schema.crewWorkEvents).values({ workId, taskId: work.activeTaskId || 0, kind: 'automation_control',
      eventKey: `automation-control:${workId}:${expectedRevision}`, createdAt,
      payloadJson: JSON.stringify({ enabled, reason, maxRepairRounds: 2,
        frameSelection: { url: shot?.firstFrameImage || null, revision: shot?.firstFrameRevision || 0 } }) }).run()
    return tx.update(schema.crewWorks).set({ revision: work.revision + 1, updatedAt: createdAt })
      .where(eq(schema.crewWorks.id, workId)).returning().get()
  })
}

export function crewAutomationAction(status: string, events: Array<{ id: number; kind: string; payloadJson: string }>, reviewId?: number, repairAttempts = 0, artifactEventId?: number) {
  if (status === 'signed') return 'adopt'
  if (['queued', 'running', 'reviewing_composition', 'reviewing_visual'].includes(status)) return 'wait'
  if (status === 'ready') return 'photography'
  if (status === 'awaiting_media') {
    const review = events.find(event => event.id === reviewId)
    const report = review && JSON.parse(review.payloadJson).report
    if (!review || review.kind !== 'composition_review' || artifactEventId !== undefined && report?.targetEventId !== artifactEventId) return 'review_composition'
    // 复核模型没给出结论（insufficient）不等于构图有问题：确定性检查已逐项判定，
    // 只有明确 reject 才停；否则继续出图，避免一次模型格式失败卡死整集首帧。
    if (report?.textVerdict === 'insufficient') {
      const rejected = Array.isArray(report.checks) && report.checks.some((check: any) => check.verdict === 'reject')
      return rejected ? 'stop' : 'image'
    }
    if (report?.textVerdict !== 'pass') return 'stop'
    return 'image'
  }
  if (status === 'awaiting_visual_review') return 'review'
  if (status !== 'rejected') return 'stop'
  const rejections = events.filter(event => event.kind === 'composition_rejected'
    || event.kind === 'visual_review' && JSON.parse(event.payloadJson).report?.verdict === 'reject')
  if (repairAttempts >= 2) return 'limit'
  const review = rejections.find(event => event.id === reviewId)
  if (!review) return 'stop'
  if (review.kind === 'composition_rejected') return 'photography'
  const checks = JSON.parse(review.payloadJson).report.checks
  return checks.some((check: any) => check.verdict === 'reject' && check.field === 'composition') ? 'photography' : 'repair_image'
}

let advancing = false
export async function advanceCrewAutomation() {
  if (advancing) return
  advancing = true
  try {
    for (const work of db.select().from(schema.crewWorks).all()) {
      if (!crewAutomationState(work.id)?.enabled) continue
      try {
        const action = crewAutomationAction(work.status, listCrewWorkEvents(work.id), JSON.parse(work.reviewJson || '{}').eventId,
          crewRepairAttemptQuota(work.storyboardId, work.inputHash).used, JSON.parse(work.artifactJson || '{}').eventId)
        if (action === 'wait') continue
        if (action === 'stop' || action === 'limit') {
          setCrewAutomation(work.id, work.revision, false, action === 'limit' ? 'repair_limit' : `status:${work.status}`)
        } else if (action === 'adopt') {
          const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, work.storyboardId)).get()!
          const control = db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.workId, work.id))
            .orderBy(desc(schema.crewWorkEvents.id)).all().find(event => event.kind === 'automation_control')
          const selection = control ? JSON.parse(control.payloadJson).frameSelection : null
          await adoptCrewMedia(work.id, work.revision, selection ? selection.url : shot.firstFrameImage,
            selection ? selection.revision : shot.firstFrameRevision || 0)
        } else if (action === 'photography') await enqueueCrewAttempt(work.id, work.revision)
        else if (action === 'review_composition') await enqueueCompositionReview(work.id, JSON.parse(work.artifactJson || '{}').eventId, work.revision)
        else if (action === 'review') await reserveVisualReview(work.id, JSON.parse(work.artifactJson || '{}').eventId, work.revision, 'queued')
        else await generateCrewOpeningImage(work.id, work.revision, action === 'repair_image')
      } catch (error) {
        const current = readCrewWork(work.id)
        // A concurrent command owns the changed revision. Re-evaluate on the next tick.
        if (current.revision === work.revision && crewAutomationState(work.id)?.enabled) {
          setCrewAutomation(work.id, current.revision, false, `blocked:${(error as Error).message.slice(0, 500)}`)
        }
      }
    }
  } finally { advancing = false }
}

const preparing = new Map<number, Promise<string | null>>()
export function ensureCrewOpeningFrame(storyboardId: number, repair?: { issues: unknown }) {
  const pending = preparing.get(storyboardId)
  if (pending) return pending
  const task = (async () => {
    const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()
    if (!shot || shot.deletedAt) throw new Error('分镜不存在')
    if (shot.firstFrameImage && !repair) return shot.firstFrameImage
    const input = await prepareCrewInput(storyboardId)
    const repairKey = repair ? createHash('sha256').update(JSON.stringify([shot.firstFrameImage, shot.firstFrameRevision, repair.issues])).digest('hex').slice(0, 16) : ''
    let work = await createOpeningCrewWork(storyboardId, repair
      ? `auto-repair-${storyboardId}-${input.input_fingerprint}-${repairKey}`
      : `auto-opening-${storyboardId}-${input.input_fingerprint}`)
    if (repair && work.status === 'ready') db.insert(schema.crewWorkEvents).values({ workId: work.id, taskId: 0,
      kind: 'repair_assignment', eventKey: `repair-assignment:${work.id}`, createdAt: new Date().toISOString(),
      payloadJson: JSON.stringify({ issues: repair.issues, previousImage: shot.firstFrameImage }) }).onConflictDoNothing().run()
    if (!crewAutomationState(work.id)?.enabled && ['ready', 'awaiting_media', 'awaiting_visual_review', 'rejected', 'signed'].includes(work.status)) {
      setCrewAutomation(work.id, work.revision, true, 'production_workflow')
    }
    const deadline = Date.now() + 15 * 60 * 1000
    while (Date.now() < deadline) {
      await advanceCrewAutomation()
      await (await import('./crew-worker.js')).tickCrewWorker()
      work = readCrewWork(work.id)
      if (work.status === 'adopted') return db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()?.firstFrameImage || null
      if (['failed', 'submission_unknown', 'cancelled'].includes(work.status) || !crewAutomationState(work.id)?.enabled) throw new Error(`摄影自动交付未完成：${work.status}；其他生成继续`)
      await new Promise(resolve => setTimeout(resolve, 1500))
    }
    throw new Error('摄影自动交付等待超时，保留在途任务并继续其他生成')
  })().finally(() => preparing.delete(storyboardId))
  preparing.set(storyboardId, task)
  return task
}
