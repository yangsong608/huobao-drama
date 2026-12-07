import { and, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

export function crewImageAttemptQuota(storyboardId: number, inputHash: string, database: Pick<typeof db, 'select'> = db) {
  const tasks = database.select({ params: schema.sysTask.params }).from(schema.sysTask)
    .where(and(eq(schema.sysTask.type, 'image'), eq(schema.sysTask.storyboardId, storyboardId))).all()
  const used = tasks.filter(task => {
    try {
      const params = JSON.parse(task.params || '{}')
      return params.crewWorkId && params.crewInputHash === inputHash
    } catch { return false }
  }).length
  return { scope: 'storyboard_input_image', limit: 3, used, remaining: Math.max(0, 3 - used) }
}

export function retryableCrewImageTask(work: typeof schema.crewWorks.$inferSelect, database: Pick<typeof db, 'select'> = db) {
  if (work.status !== 'failed' || !work.activeTaskId) return null
  const task = database.select().from(schema.sysTask).where(eq(schema.sysTask.id, work.activeTaskId)).get()
  if (!task || task.type !== 'image' || task.status !== 'failed' || task.taskId || task.resultUrl || task.localPath
    || task.storyboardId !== work.storyboardId || task.dramaId !== work.dramaId || task.episodeId !== work.episodeId) return null
  if (!/^API error (400|422):/.test(task.errorMsg || '')) return null
  try {
    const params = JSON.parse(task.params || '{}')
    return params.crewWorkId === work.id && params.crewInputHash === work.inputHash && params.crewCompositionEventId
      ? { task, params } : null
  } catch { return null }
}
