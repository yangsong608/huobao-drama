/** Preserve legacy source manuscripts/imports without a second authoring or AI pipeline. */
import { Hono } from 'hono'
import novels from './novels.js'
import novelImports from './novelImports.js'
const app = new Hono()
app.route('/', novelImports)
app.use('*', async (c, next) => {
  if (!['GET', 'HEAD'].includes(c.req.method))
    return c.json(
      { code: 410, message: '旧小说编辑和生成入口已关闭，请使用小说工坊' },
      410,
    )
  await next()
})
app.route('/', novels)
export default app
