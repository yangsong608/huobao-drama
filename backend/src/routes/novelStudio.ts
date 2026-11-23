import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { localStudio } from '../services/novel-studio-runtime.js'
import {
  applyStudioImport,
  applyStudioSync,
  getStudioSourceByNovel,
  previewStudioImport,
  previewStudioSync,
} from '../services/novel-studio.js'
import { NovelImportError } from '../services/novel-import.js'
export function createStudioRoutes(studio = localStudio) {
  const app = new Hono()
  app.use('*', bodyLimit({ maxSize: 16 * 1024 * 1024 }))
  app.get('/health', async (c) =>
    c.json({
      code: 200,
      data: { module: 'novel-studio', ...(await studio.status()) },
      message: 'success',
    }),
  )
  app.get('/sources/:id', (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isSafeInteger(id) || id < 1)
      return c.json({ code: 400, message: '小说编号无效' }, 400)
    return c.json({
      code: 200,
      data: getStudioSourceByNovel(id),
      message: 'success',
    })
  })
  for (const [route, action] of Object.entries({
    '/imports/preview': previewStudioImport,
    '/imports/apply': applyStudioImport,
    '/sync/preview': previewStudioSync,
    '/sync/apply': applyStudioSync,
  }))
    app.post(route, async (c) => {
      try {
        const origin = c.req.header('origin')
        let sameOrigin = !origin
        try {
          sameOrigin =
            sameOrigin || new URL(origin!).host === new URL(c.req.url).host
        } catch {}
        if (!sameOrigin)
          return c.json({ code: 403, message: '拒绝跨站写入' }, 403)
        let body
        try {
          body = await c.req.json()
        } catch {
          return c.json({ code: 400, message: '请求 JSON 格式错误' }, 400)
        }
        const data = await action(body)
        return c.json({ code: 200, data, message: 'success' })
      } catch (error) {
        if (error instanceof NovelImportError)
          return c.json(
            {
              code: error.status,
              message: error.message,
              details: error.details,
            },
            error.status,
          )
        throw error
      }
    })
  return app
}
export default createStudioRoutes()
