import { and, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

export function crewReviewAttemptQuota(storyboardId: number, inputHash: string, database: Pick<typeof db, 'select'> = db) {
  const tasks = database.select({ params: schema.sysTask.params }).from(schema.sysTask)
    .where(and(eq(schema.sysTask.stage, 'crew_visual_review'), eq(schema.sysTask.storyboardId, storyboardId))).all()
  const used = tasks.filter(task => {
    try { return JSON.parse(task.params || '{}').inputHash === inputHash } catch { return false }
  }).length
  return { scope: 'storyboard_input_visual_review', limit: 3, used, remaining: Math.max(0, 3 - used) }
}

export function retryableCrewReviewTask(work: typeof schema.crewWorks.$inferSelect, database: Pick<typeof db, 'select'> = db) {
  if (work.status !== 'failed' || !work.activeTaskId) return null
  const task = database.select().from(schema.sysTask).where(eq(schema.sysTask.id, work.activeTaskId)).get()
  if (!task || task.stage !== 'crew_visual_review' || task.status !== 'failed'
    || task.errorCode === 'submission_unknown' || task.storyboardId !== work.storyboardId
    || task.dramaId !== work.dramaId || task.episodeId !== work.episodeId) return null
  try {
    const params = JSON.parse(task.params || '{}')
    return params.workId === work.id && params.inputHash === work.inputHash
      && params.profileVersionId === work.reviewerProfileVersionId
      && params.eventId === JSON.parse(work.artifactJson || '{}').eventId ? task : null
  } catch { return null }
}
