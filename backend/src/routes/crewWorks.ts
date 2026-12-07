import { Hono } from 'hono'
import { success, badRequest } from '../utils/response.js'
import { CrewConflict } from '../services/crew-profiles.js'
import { createOpeningCrewWork, listShotCrewWorks, readCrewWork, cancelCrewWork, enqueueCrewAttempt, reconcileCrewSubmission } from '../services/crew-work.js'
import { crewWorkReadiness } from '../services/crew-readiness.js'
import { listCrewWorkEvents } from '../services/crew-results.js'
import { adoptCrewMedia, reserveVisualReview } from '../services/crew-visual-review.js'
import { generateCrewOpeningImage } from '../services/crew-execution.js'
import { FrameAssetConflict } from '../services/storyboard-frame-assets.js'
import { setCrewAutomation } from '../services/crew-automation.js'
import { enqueueCompositionReview } from '../services/crew-composition-review.js'
import { workflowGate } from '../utils/workflow-gate.js'
import { db, schema } from '../db/index.js'
import { eq } from 'drizzle-orm'

const app = new Hono()
app.post('/crew-works/:id/composition-review', async c => {
  const work = readCrewWork(Number(c.req.param('id')))
  const workflowBlocked = await workflowGate(c, work.episodeId, 'storyboard.first_frames')
  if (workflowBlocked) return workflowBlocked
  try {
    const body = await c.req.json()
    return success(c, await enqueueCompositionReview(Number(c.req.param('id')), body.event_id, body.expected_revision))
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_WORK_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.post('/crew-works/:id/cost-settlement', async c => {
  return c.json({ code: 410, message: '金额预算与费用结算功能已移除' }, 410)
})
app.post('/crew-works/:id/automation', async c => {
  const work = readCrewWork(Number(c.req.param('id')))
  const workflowBlocked = await workflowGate(c, work.episodeId, 'storyboard.first_frames')
  if (workflowBlocked) return workflowBlocked
  try {
    const body = await c.req.json()
    if (typeof body.enabled !== 'boolean') return badRequest(c, '自动流程开关非法')
    return success(c, setCrewAutomation(Number(c.req.param('id')), body.expected_revision, body.enabled))
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_WORK_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.post('/crew-works/:id/reconcile', async c => {
  try {
    const body = await c.req.json()
    if (!['keep_unknown', 'abandon_work'].includes(body.decision)) return badRequest(c, '核对决定非法')
    return success(c, reconcileCrewSubmission(Number(c.req.param('id')), body.expected_revision, body.note, body.decision === 'abandon_work'))
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_WORK_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.get('/crew-works/:id/events', c => {
  try { return success(c, listCrewWorkEvents(Number(c.req.param('id')))) }
  catch (error) { return badRequest(c, (error as Error).message) }
})
app.get('/crew-works/:id/readiness', async c => {
  try { return success(c, await crewWorkReadiness(Number(c.req.param('id')))) }
  catch (error) { return badRequest(c, (error as Error).message) }
})
app.get('/storyboards/:id/crew-works', c => {
  try { return success(c, listShotCrewWorks(Number(c.req.param('id')))) }
  catch (error) { return badRequest(c, (error as Error).message) }
})
app.post('/storyboards/:id/crew-works', async c => {
  const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, Number(c.req.param('id')))).get()
  if (!shot) return badRequest(c, '镜头不存在')
  const workflowBlocked = await workflowGate(c, shot.episodeId, 'storyboard.first_frames')
  if (workflowBlocked) return workflowBlocked
  try {
    const body = await c.req.json()
    return success(c, await createOpeningCrewWork(Number(c.req.param('id')), body.idempotency_key))
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_WORK_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.get('/crew-works/:id', c => {
  try { return success(c, readCrewWork(Number(c.req.param('id')))) }
  catch (error) { return badRequest(c, (error as Error).message) }
})
app.post('/crew-works/:id/cancel', async c => {
  try {
    const body = await c.req.json()
    return success(c, cancelCrewWork(Number(c.req.param('id')), body.expected_revision))
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_WORK_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.post('/crew-works/:id/visual-review', async c => {
  const work = readCrewWork(Number(c.req.param('id')))
  const workflowBlocked = await workflowGate(c, work.episodeId, 'storyboard.first_frames')
  if (workflowBlocked) return workflowBlocked
  try {
    const body = await c.req.json()
    const reservation = await reserveVisualReview(Number(c.req.param('id')), body.event_id, body.expected_revision, 'queued')
    return success(c, { task_id: reservation.task.id, status: 'queued' })
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_WORK_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.post('/crew-works/:id/adopt', async c => {
  const work = readCrewWork(Number(c.req.param('id')))
  const workflowBlocked = await workflowGate(c, work.episodeId, 'storyboard.first_frames')
  if (workflowBlocked) return workflowBlocked
  try {
    const body = await c.req.json()
    return success(c, await adoptCrewMedia(Number(c.req.param('id')), body.expected_revision,
      body.expected_first_frame ?? null, body.expected_frame_revision))
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_WORK_CHANGED', message: error.message }, 409)
    if (error instanceof FrameAssetConflict) return c.json({ code: 409, error_code: 'FIRST_FRAME_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.post('/crew-works/:id/photography', async c => {
  const work = readCrewWork(Number(c.req.param('id')))
  const workflowBlocked = await workflowGate(c, work.episodeId, 'storyboard.first_frames')
  if (workflowBlocked) return workflowBlocked
  try {
    const body = await c.req.json()
    const work = await enqueueCrewAttempt(Number(c.req.param('id')), body.expected_revision)
    return success(c, { work_id: work.id, task_id: work.activeTaskId, status: work.status, revision: work.revision })
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_WORK_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
app.post('/crew-works/:id/opening-image', async c => {
  const work = readCrewWork(Number(c.req.param('id')))
  const workflowBlocked = await workflowGate(c, work.episodeId, 'storyboard.first_frames')
  if (workflowBlocked) return workflowBlocked
  try {
    const body = await c.req.json()
    return success(c, { task_id: await generateCrewOpeningImage(Number(c.req.param('id')), body.expected_revision, body.retry_image === true) })
  } catch (error) {
    if (error instanceof CrewConflict) return c.json({ code: 409, error_code: 'CREW_WORK_CHANGED', message: error.message }, 409)
    return badRequest(c, (error as Error).message)
  }
})
export default app
