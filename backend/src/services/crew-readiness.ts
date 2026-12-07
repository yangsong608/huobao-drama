import { readCrewWork, crewAttemptQuota, crewSubmissionEvidence, crewPhotographyBlockReason } from './crew-work.js'
import { readProfileVersion } from './crew-profiles.js'
import { resolveCrewModel, resolveCrewImageConfig, crewBindingModel } from './crew-model.js'
import { crewImageAttemptQuota, retryableCrewImageTask } from './crew-image-budget.js'
import { crewReviewAttemptQuota, retryableCrewReviewTask } from './crew-review-budget.js'
import { crewAutomationState } from './crew-automation.js'
import { crewRepairAttemptQuota } from './crew-repair-budget.js'
import { db, schema } from '../db/index.js'
import { eq } from 'drizzle-orm'

export async function crewWorkReadiness(id: number) {
  const work = readCrewWork(id)
  const checks = []
  for (const [agent, versionId] of [['photography', work.profileVersionId], ['script_supervisor', work.reviewerProfileVersionId]] as const) {
    const profile = readProfileVersion(agent, versionId)
    if (!profile) throw new Error('工单岗位发布版缺失')
    try {
      const bindings = profile.content.modelBindings
      const { model } = await resolveCrewModel(crewBindingModel(profile.content, 'text'), bindings?.textConfigId || undefined, false)
      let imageModel = ''
      if (agent === 'photography') imageModel = (await resolveCrewImageConfig(bindings?.imageConfigId || undefined, crewBindingModel(profile.content, 'image'))).model
      await resolveCrewModel(crewBindingModel(profile.content, 'vision'), bindings?.visionConfigId || undefined, true)
      checks.push({ agent, versionId, model, imageModel, ready: true, reason: '' })
    } catch (error) {
      checks.push({ agent, versionId, model: '', imageModel: '', ready: false, reason: (error as Error).message })
    }
  }
  const attemptQuota = crewAttemptQuota(id)
  const attemptRemaining = Math.max(0, Math.min(work.maxAttempts - work.reservedAttempts, attemptQuota.remaining))
  const task = work.activeTaskId ? db.select().from(schema.sysTask).where(eq(schema.sysTask.id, work.activeTaskId)).get() : null
  const params = JSON.parse(task?.params || '{}')
  const repairRequired = work.status === 'rejected' || work.status === 'failed'
    && Boolean(task?.stage === 'crew_photography' ? params.revisionContext : params.crewImageRetryContext)
  return { workId: id, photographyBlockedReason: crewPhotographyBlockReason(work), repairRequired, repairAttemptQuota: crewRepairAttemptQuota(work.storyboardId, work.inputHash), automation: crewAutomationState(id), checks, capabilityReady: checks.every(item => item.ready), attemptQuota, attemptRemaining, submissionEvidence: crewSubmissionEvidence(id),
    reviewAttemptQuota: crewReviewAttemptQuota(work.storyboardId, work.inputHash), retryableReviewTaskId: retryableCrewReviewTask(work)?.id || null,
    imageAttemptQuota: crewImageAttemptQuota(work.storyboardId, work.inputHash), retryableImageTaskId: retryableCrewImageTask(work)?.task.id || null }
}
