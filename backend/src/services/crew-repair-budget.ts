import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

export function crewRepairAttemptQuota(storyboardId: number, inputHash: string, database: Pick<typeof db, 'select'> = db) {
  const tasks = database.select().from(schema.sysTask).where(eq(schema.sysTask.storyboardId, storyboardId)).all()
  const used = tasks.filter(task => {
    try {
      const params = JSON.parse(task.params || '{}')
      return task.stage === 'crew_photography' && params.inputHash === inputHash && params.revisionContext
        || task.type === 'image' && params.crewInputHash === inputHash && params.crewWorkId && params.crewImageRetryContext
    } catch { return false }
  }).length
  return { scope: 'storyboard_input_repair', limit: 2, used, remaining: Math.max(0, 2 - used) }
}
