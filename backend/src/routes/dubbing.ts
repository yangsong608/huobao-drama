/**
 * 配音相关的只读/字幕路由。
 *
 * 整集配音、图文动画兜底和旧成片版本切换已退役。当前主链只允许通过
 * line_takes 生成候选、显式采用，再进入混音/字幕/剪辑/导出。
 */
import { Hono } from 'hono'
import type { Context } from 'hono'
import { badRequest, notFound, success } from '../utils/response.js'
import { db, schema } from '../db/index.js'
import { eq } from 'drizzle-orm'
import { isDubbingEnabled, setDubbingEnabled } from '../services/app-settings.js'
import {
  isDubbing,
  previewTimeline,
  renderSubtitles,
} from '../services/dubbing.js'
import { workflowGate } from '../utils/workflow-gate.js'

const app = new Hono()

const disabled = (c: Context) =>
  c.json({ success: false, error: '配音功能未启用：请先在设置 → AI 服务中启用语音服务，或开启配音开关' }, 503)

function parseId(raw: string | undefined): number | null {
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

const retired = (c: Context, replacement: string) =>
  c.json({
    success: false,
    error: `旧整集配音入口已退役。请${replacement}`,
  }, 410)

/** 旧整集配音入口：明确退役，不能留下隐藏回退。 */
app.post('/episodes/:id/dub', c =>
  retired(c, '在配音页生成录音候选并显式采用，再执行混音。'))
app.get('/episodes/:id/dub', c =>
  retired(c, '查看配音页的候选、已采用状态和流程状态。'))
app.post('/episodes/:id/dub/stop', c =>
  retired(c, '在候选生成任务中使用对应的停止按钮。'))

/** POST /episodes/:id/subtitles — 只出字幕 */
app.post('/episodes/:id/subtitles', async (c) => {
  if (!isDubbingEnabled()) return disabled(c)
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode) return notFound(c, '集不存在')
  const workflowBlocked = await workflowGate(c, episodeId, 'storyboard.subtitles')
  if (workflowBlocked) return workflowBlocked
  const body = await c.req.json().catch(() => ({}))
  const format = body.format === 'ass' ? 'ass' : 'srt'
  try {
    const result = await renderSubtitles(episodeId, episode.dramaId, format)
    return success(c, { url: result.url, cues: result.cues })
  } catch (error: any) {
    return badRequest(c, error?.message || '生成字幕失败')
  }
})

/** GET /episodes/:id/subtitles — 最近一次字幕 */
app.get('/episodes/:id/subtitles', (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode) return notFound(c, '集不存在')
  return success(c, {
    url: episode.subtitleUrl || null,
    status: episode.dubStatus || 'idle',
    progress: episode.dubProgress || 0,
  })
})

/** GET /episodes/:id/timeline — 时间轴预览（只读） */
app.get('/episodes/:id/timeline', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode) return notFound(c, '集不存在')
  try {
    const timeline = await previewTimeline(episodeId, episode.dramaId)
    return success(c, timeline)
  } catch (error: any) {
    return badRequest(c, error?.message || '构建时间轴失败')
  }
})

app.post('/episodes/:id/motion-post', c =>
  retired(c, '完成视频生成、混音、字幕、剪辑和正式导出，图文动画兜底不再生成交付版本。'))

app.post('/episodes/:id/video-version', c =>
  retired(c, '在成片/导出页切换可信导出版本；旧混音指针不能冒充正式成片。'))

/** GET /dubbing/status — 开关状态，前端据此显示入口 */
app.get('/status', (c) => success(c, { enabled: isDubbingEnabled(), running: false }))

/** PUT /dubbing/enabled — 显式开关 */
app.put('/enabled', async (c) => {
  const body = await c.req.json().catch(() => ({}))
  return success(c, { enabled: setDubbingEnabled(Boolean(body.enabled)) })
})

export default app
