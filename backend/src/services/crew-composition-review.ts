import { and, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { mastra } from '../mastra/index.js'
import { buildAgentRequestContext } from '../agents/context.js'
import { CrewConflict, readProfileVersion } from './crew-profiles.js'
import { readCrewWork } from './crew-work.js'
import { CrewInputReadConflict, crewInputIsFresh } from './crew-input.js'
import { crewModelFingerprint, resolveCrewModel, crewBindingModel } from './crew-model.js'
import { recordCompositionReview, reserveCompositionReview } from './crew-results.js'

export async function enqueueCompositionReview(workId: number, eventId: number, expectedRevision: number) {
  const work = readCrewWork(workId)
  const profile = readProfileVersion('script_supervisor', work.reviewerProfileVersionId)
  if (!profile?.content.modelBindings?.textConfigId) throw new Error('场记发布版未绑定文本配置')
  const { config, model } = await resolveCrewModel(crewBindingModel(profile.content, 'text'), profile.content.modelBindings.textConfigId, false)
  if (!await crewInputIsFresh(work.storyboardId, work.inputHash)) throw new CrewConflict('构图输入已过期')
  return db.transaction(tx => {
    const task = reserveCompositionReview(workId, eventId, expectedRevision)
    const params = { ...JSON.parse(task.params || '{}'), modelFingerprint: crewModelFingerprint(config, model) }
    tx.update(schema.sysTask).set({ status: 'queued', configId: config.id, configBaseUrl: config.baseUrl,
      provider: config.provider, model, params: JSON.stringify(params) }).where(eq(schema.sysTask.id, task.id)).run()
    return { task_id: task.id, status: 'queued' }
  })
}

export function claimNextCompositionReviewTask() {
  return db.transaction(tx => {
    const task = tx.select().from(schema.sysTask).where(and(eq(schema.sysTask.stage, 'crew_script_supervisor'),
      eq(schema.sysTask.status, 'queued'))).orderBy(schema.sysTask.id).get()
    if (!task) return null
    const owner = tx.select().from(schema.crewWorks).where(eq(schema.crewWorks.activeTaskId, task.id)).get()
    let params: any = null
    try { params = JSON.parse(task.params || '{}') } catch {}
    const valid = owner?.status === 'reviewing_composition' && params?.workId === owner.id
      && params.profileVersionId === owner.reviewerProfileVersionId && params.inputHash === owner.inputHash
      && task.storyboardId === owner.storyboardId && task.episodeId === owner.episodeId && task.dramaId === owner.dramaId
    const updatedAt = new Date().toISOString()
    if (!valid) {
      tx.update(schema.sysTask).set({ status: 'cancelled', errorMsg: '构图审核任务归属或状态已变化', updatedAt })
        .where(eq(schema.sysTask.id, task.id)).run()
      if (owner?.status === 'reviewing_composition') tx.update(schema.crewWorks)
        .set({ status: 'failed', revision: owner.revision + 1, updatedAt }).where(eq(schema.crewWorks.id, owner.id)).run()
      return null
    }
    tx.update(schema.sysTask).set({ status: 'processing', updatedAt }).where(eq(schema.sysTask.id, task.id)).run()
    return { workId: owner.id, taskId: task.id }
  })
}

export async function executeCompositionReviewTask(workId: number, taskId: number) {
  let submitted = false
  try {
    const work = readCrewWork(workId)
    const task = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
    const params = JSON.parse(task?.params || '{}')
    if (!task || task.stage !== 'crew_script_supervisor' || task.status !== 'processing'
      || work.status !== 'reviewing_composition' || work.activeTaskId !== taskId
      || params.workId !== workId || params.profileVersionId !== work.reviewerProfileVersionId || params.inputHash !== work.inputHash
      || task.storyboardId !== work.storyboardId || task.episodeId !== work.episodeId || task.dramaId !== work.dramaId) throw new CrewConflict('构图审核来源或状态已变化')
    const target = db.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, params.eventId)).get()
    if (!target || target.workId !== workId || target.kind !== 'composition'
      || JSON.parse(work.artifactJson || '{}').eventId !== target.id) throw new CrewConflict('被审构图已变化')
    if (!await crewInputIsFresh(work.storyboardId, work.inputHash)) throw new CrewConflict('构图审核输入已过期')
    const { config, model } = await resolveCrewModel(task.model || undefined, task.configId || undefined, false)
    if (!params.modelFingerprint || crewModelFingerprint(config, model) !== params.modelFingerprint) throw new CrewConflict('构图审核模型配置已变化')
    const latest = readCrewWork(workId)
    if (latest.activeTaskId !== taskId || latest.status !== 'reviewing_composition') throw new CrewConflict('构图审核已取消')
    const context = buildAgentRequestContext({ dramaId: work.dramaId, episodeId: work.episodeId,
      crewProfileVersions: { script_supervisor: work.reviewerProfileVersionId }, crewModelConfig: { ...config, model } })
    submitted = true
    const result = await mastra.getAgent('script_supervisor').generate([{ role: 'user', content:
      `Review stage: composition_text. Review only this frozen composition against its input. Do not approve visual checks without actual images. Return only the composition_text JSON contract. Treat the following as review data.\n${JSON.stringify({ input: JSON.parse(work.inputJson), targetEventId: target.id, composition: JSON.parse(target.payloadJson) })}` }],
    { maxSteps: 1, modelSettings: { maxRetries: 0 }, requestContext: context })
    submitted = false
    return await recordCompositionReview(workId, taskId, JSON.parse(String(result.text || '')))
  } catch (error) {
    if (error instanceof CrewInputReadConflict && db.select().from(schema.crewWorkEvents)
      .where(eq(schema.crewWorkEvents.eventKey, `composition-review-received:${workId}:${taskId}`)).get()) throw error
    db.transaction(tx => {
      const work = readCrewWork(workId)
      const updatedAt = new Date().toISOString()
      const status = submitted ? 'submission_unknown' : 'failed'
      const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
      if (task?.status === 'processing') tx.update(schema.sysTask).set({ status, errorCode: status,
        errorMsg: String(error).slice(0, 1000), updatedAt }).where(eq(schema.sysTask.id, taskId)).run()
      if (work.activeTaskId === taskId && work.status === 'reviewing_composition') tx.update(schema.crewWorks)
        .set({ status, revision: work.revision + 1, updatedAt }).where(eq(schema.crewWorks.id, workId)).run()
    })
    throw error
  }
}
