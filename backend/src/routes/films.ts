import { Hono } from 'hono'
import type { Context } from 'hono'
import { episodeDeliveryHandoff } from '../services/delivery-handoff.js'
import { badRequest, serverError, success } from '../utils/response.js'
import {
  FilmError,
  deleteFilm,
  getFilmDetail,
  getFilmRow,
  listFilms,
  projectFilmFromExport,
  renameFilm,
  setCurrentFilm,
} from '../services/film-hub.js'
import { workflowGate } from '../utils/workflow-gate.js'

const app = new Hono()
app.get('/episodes/:id/delivery-handoff', c => {
  try { return success(c, episodeDeliveryHandoff(Number(c.req.param('id')))) }
  catch (error) { return badRequest(c, error instanceof Error ? error.message : String(error)) }
})
app.all('/episodes/:id/films/:filmId/legacy-review', c => c.json({
  success: false,
  error: { code: 'GONE', message: '历史成片人工审核已退役；请从正式导出记录和实际用户确认恢复交付' },
}, 410))

function parseId(raw: string | undefined): number | null {
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export function handleFilmError(c: Context, error: unknown) {
  if (error instanceof FilmError) {
    return c.json({ code: error.code, message: error.message }, error.status as any)
  }
  return serverError(c, error instanceof Error ? error.message : '成片操作失败')
}

app.get('/episodes/:id/films', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  try {
    const limit = Number(c.req.query('limit') || 50)
    return success(c, listFilms(episodeId, Number.isFinite(limit) ? limit : 50))
  } catch (error) {
    return handleFilmError(c, error)
  }
})

app.get('/films/:filmId', async (c) => {
  const filmId = parseId(c.req.param('filmId'))
  if (!filmId) return badRequest(c, '成片编号无效')
  try {
    return success(c, await getFilmDetail(filmId))
  } catch (error) {
    return handleFilmError(c, error)
  }
})

app.post('/episodes/:id/films/:filmId/current', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  const filmId = parseId(c.req.param('filmId'))
  if (!episodeId || !filmId) return badRequest(c, '编号无效')
  const workflowBlocked = await workflowGate(c, episodeId, 'storyboard.export')
  if (workflowBlocked) return workflowBlocked
  try {
    return success(c, setCurrentFilm(episodeId, filmId))
  } catch (error) {
    return handleFilmError(c, error)
  }
})

app.delete('/films/:filmId', async (c) => {
  const filmId = parseId(c.req.param('filmId'))
  if (!filmId) return badRequest(c, '成片编号无效')
  try {
    const film = getFilmRow(filmId)
    if (film.episodeId) {
      const workflowBlocked = await workflowGate(c, film.episodeId, 'storyboard.export')
      if (workflowBlocked) return workflowBlocked
    }
    return success(c, deleteFilm(filmId))
  } catch (error) {
    return handleFilmError(c, error)
  }
})

app.patch('/films/:filmId', async (c) => {
  const filmId = parseId(c.req.param('filmId'))
  if (!filmId) return badRequest(c, '成片编号无效')
  try {
    const film = getFilmRow(filmId)
    if (film.episodeId) {
      const workflowBlocked = await workflowGate(c, film.episodeId, 'storyboard.export')
      if (workflowBlocked) return workflowBlocked
    }
    const raw = await c.req.json().catch(() => ({}))
    return success(c, renameFilm(filmId, (raw as Record<string, unknown>).title))
  } catch (error) {
    return handleFilmError(c, error)
  }
})

app.post('/episodes/:id/exports/:exportId/project-film', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  const exportId = parseId(c.req.param('exportId'))
  if (!episodeId || !exportId) return badRequest(c, '编号无效')
  const workflowBlocked = await workflowGate(c, episodeId, 'storyboard.export')
  if (workflowBlocked) return workflowBlocked
  try {
    const filmId = projectFilmFromExport(exportId, episodeId)
    return success(c, { film_id: filmId })
  } catch (error) {
    return handleFilmError(c, error)
  }
})

export default app
