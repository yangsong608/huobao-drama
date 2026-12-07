/** V3 落镜任务 API。旧链模板、参数覆盖、暂停与续跑入口全部关闭。 */
import { Hono } from 'hono'
import { badRequest, notFound, success } from '../utils/response.js'
import {
  createStoryboardPipelineJob,
  getLatestStoryboardPipelineJob,
  getStoryboardPipelineJob,
  getStoryboardPipelineTrace,
} from '../services/storyboard-pipeline.js'

const app = new Hono()

function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : '操作失败'
}

function gone(c: any, message: string) {
  return c.json({
    success: false,
    error: { code: 'GONE', message },
  }, 410)
}

const legacyMessage = '旧四段式分镜链及可执行配置已下线；只保留获批计划对的 V3 落镜'

app.all('/chains', c => gone(c, legacyMessage))
app.all('/chains/:key', c => gone(c, legacyMessage))
app.all('/chains/:key/overrides', c => gone(c, legacyMessage))
app.all('/plugins', c => gone(c, legacyMessage))
app.all('/rule-packs', c => gone(c, legacyMessage))

app.get('/runs/latest/:episodeId', async (c) => {
  return success(c, { job: getLatestStoryboardPipelineJob(Number(c.req.param('episodeId'))) })
})

app.get('/runs/:id', async (c) => {
  const job = getStoryboardPipelineJob(Number(c.req.param('id')))
  if (!job) return notFound(c, '落镜任务不存在')
  return success(c, { job })
})

app.get('/runs/:id/trace', async (c) => {
  const trace = getStoryboardPipelineTrace(Number(c.req.param('id')))
  if (!trace) return notFound(c, '落镜任务不存在')
  return success(c, trace)
})

app.post('/runs', async (c) => {
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  try {
    const result = await createStoryboardPipelineJob({
      episodeId: Number(body.episode_id),
      dramaId: Number(body.drama_id),
      planId: Number(body.plan_id ?? body.planId),
      planVersion: body.plan_version != null || body.planVersion != null
        ? Number(body.plan_version ?? body.planVersion)
        : undefined,
      message: String(body.message || ''),
      segmentKey: body.segment_key ? String(body.segment_key) : undefined,
    })
    return success(c, { job: result.job, already_running: result.alreadyRunning })
  } catch (error) {
    return badRequest(c, errorMessage(error))
  }
})

app.post('/runs/:id/pause', c => gone(c, 'V3 落镜为单事务同步命令，不支持暂停'))
app.post('/runs/:id/resume', c => gone(c, legacyMessage))
app.post('/runs/:id/continue', c => gone(c, legacyMessage))
app.post('/runs/:id/auto-skip', c => gone(c, legacyMessage))
app.post('/runs/:id/max-silent-run', c => gone(c, legacyMessage))
app.post('/runs/:id/skip-shot', c => gone(c, legacyMessage))
app.post('/runs/:id/revalidate-skipped', c => gone(c, legacyMessage))
app.post('/runs/:id/rerun-sound', c => gone(c, legacyMessage))

export default app
