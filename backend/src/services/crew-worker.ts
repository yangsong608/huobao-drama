import { claimNextCrewPhotographyTask } from './crew-work.js'
import { executeCrewPhotographyTask } from './crew-execution.js'
import { recoverReceivedCrewCompositions, recoverCompletedCrewImages, recoverReceivedCompositionReviews } from './crew-results.js'
import { recoverReceivedVisualReviews, claimNextVisualReviewTask, executeVisualReviewTask } from './crew-visual-review.js'
import { and, eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { advanceCrewAutomation } from './crew-automation.js'
import { claimNextCompositionReviewTask, executeCompositionReviewTask } from './crew-composition-review.js'

const POLL_MS = 1500
let timer: ReturnType<typeof setInterval> | null = null
let active = false
let polling = false

export function startCrewWorker(): void {
  if (timer) return
  timer = setInterval(() => { void tick() }, POLL_MS)
  void tick()
}

export function stopCrewWorker(): void {
  if (timer) clearInterval(timer)
  timer = null
}

export async function tickCrewWorker(executor = executeCrewPhotographyTask, reviewExecutor = executeVisualReviewTask, compositionExecutor = executeCompositionReviewTask): Promise<boolean> {
  if (active) return false
  const next = db.select({ stage: schema.sysTask.stage }).from(schema.sysTask).where(and(
    eq(schema.sysTask.status, 'queued'), inArray(schema.sysTask.stage, ['crew_photography', 'crew_visual_review', 'crew_script_supervisor']),
  )).orderBy(schema.sysTask.id).get()
  const claim = next?.stage === 'crew_photography' ? claimNextCrewPhotographyTask() : null
  const review = next?.stage === 'crew_visual_review' ? claimNextVisualReviewTask() : null
  const composition = next?.stage === 'crew_script_supervisor' ? claimNextCompositionReviewTask() : null
  if (!claim && !review && !composition) return false
  active = true
  try {
    if (claim) await executor(Number(JSON.parse(claim.task.params || '{}').workId), claim.task.id)
    else if (review) await reviewExecutor(review.workId, review.taskId)
    else await compositionExecutor(composition!.workId, composition!.taskId)
  } catch {
    // The execution service persists the task and work failure before returning.
  } finally {
    active = false
  }
  return true
}

async function tick(): Promise<void> {
  if (polling) return
  polling = true
  try {
    const compositions = await recoverReceivedCrewCompositions()
    if (compositions.failed.length) console.warn('[crew-worker] composition recovery pending', compositions.failed)
    const textReviews = await recoverReceivedCompositionReviews()
    if (textReviews.failed.length) console.warn('[crew-worker] text review recovery pending', textReviews.failed)
    const reviews = await recoverReceivedVisualReviews()
    if (reviews.failed.length) console.warn('[crew-worker] visual review recovery pending', reviews.failed)
    const images = await recoverCompletedCrewImages()
    if (images.failed.length) console.warn('[crew-worker] image recovery pending', images.failed)
    await advanceCrewAutomation()
    await tickCrewWorker()
  } catch (error) { console.error('[crew-worker] tick failed', error) }
  finally { polling = false }
}
