/**
 * Retired storyboard split-job recovery.
 *
 * The executable split worker was removed in the V3 single-track cutover.
 * Only startup convergence of historical pending/running rows remains so old
 * databases cannot present those rows as live work.
 */
import { inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'

export function markInterruptedStoryboardSplits(): number {
  const result = db.update(schema.storyboardSplitJobs).set({
    status: 'interrupted',
    errorMsg: '旧分块拆分已退役；请使用获批计划对重新落镜',
    updatedAt: now(),
  }).where(inArray(schema.storyboardSplitJobs.status, ['pending', 'running'])).run()
  return Number(result.changes || 0)
}
