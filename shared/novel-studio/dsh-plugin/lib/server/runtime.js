import { existsSync, statSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'
import { createStore } from './store.js'
import { createDataApi } from './data-api.js'
import { createAiApi } from './ai-api.js'
import { createAgentBridge } from './agent.js'
import { createDramaApi } from './drama-api.js'
import { createAgentService } from './agent-service.js'
import { release } from './release-info.js'
import { checkOrigin, readBody, sendFile, sendJson } from './http.js'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
}

/** Native HTTP application shared by the DSH plugin and isolated tests. */
export function createRuntime({
  ctx,
  workshop,
  databasePath,
  workDir,
  distDir,
  timeoutMs,
  host = 'dsh',
  agentOverride,
}) {
  if (host !== 'dsh' && (!databasePath || !workDir))
    throw new Error('嵌入宿主必须明确配置独立数据库与正文目录')
  const store = createStore({ workshop, databasePath, workDir })
  // This runtime owns the database; no worker survives a process restart.
  store.transaction(() => {
    store.db.prepare("UPDATE world_evolutions SET status='waiting_next_round',pause_reason='服务已重启，可重演或继续' WHERE status='running'").run()
    store.db.prepare("UPDATE novel_tasks SET status='failed',error='服务已中断，可重新成书并保留已有章节',completed_at=? WHERE status='processing'").run(Date.now())
  })
  const agent = (typeof agentOverride === 'function' ? agentOverride({store}) : agentOverride) || createAgentBridge({ ctx, workshop, db: store.db, timeoutMs })
  const agentService = host === 'dsh' ? createAgentService({ agent }) : async () => undefined
  const ai = createAiApi({ store, agent, workshop })
  const data = createDataApi({ store, workshop, agent, isEvolutionBusy: eid => ai.engine.busy(eid) })
  const drama = createDramaApi({ store })
  const dist = resolve(
    distDir || join(workshop, 'reference/yinghui/frontend/dist'),
  )
  let closing = false
  async function handle(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://localhost')
      if (url.pathname !== '/yinghui' && !url.pathname.startsWith('/yinghui/'))
        return sendJson(res, 404, { detail: 'Not found' })
      if (closing) return sendJson(res, 503, { detail: '小说工坊正在卸载' })
      const path = url.pathname.slice('/yinghui'.length) || '/'
      if (path === '/__plugin/health')
        return sendJson(res, 200, {
          plugin: 'dsh-novel-studio',
          ...release,
          runtime: 'node',
          host,
          instance_id: store.instanceId,
          dist: existsSync(join(dist, 'index.html')),
          ai: agent.status(),
          python: false,
        })
      if (path.startsWith('/api/') || path.startsWith('/media/')) {
        checkOrigin(req)
        const body = ['GET', 'HEAD'].includes(req.method)
          ? {}
          : await readBody(req)
        const input = {
          method: req.method,
          path,
          query: url.searchParams,
          body,
          req,
          res,
        }
        const result = (await agentService(input)) ?? (await drama(input)) ?? (await ai(input)) ?? (await data(input))
        if (res.headersSent || result?.handled) return
        if (!result)
          return sendJson(res, 404, {
            detail: `未找到接口 ${req.method} ${path}`,
          })
        if (result.filePath)
          return await sendFile(req, res, result.filePath, {
            'content-type':
              MIME[extname(result.filePath)] || 'application/octet-stream',
            'cache-control': 'private, no-store',
            ...result.headers,
          })
        return sendJson(res, result.status || 200, result.body ?? {})
      }
      if (!['GET', 'HEAD'].includes(req.method))
        return sendJson(res, 405, { detail: 'Method not allowed' })
      let decoded
      try {
        decoded = decodeURIComponent(path)
      } catch {
        return sendJson(res, 400, { detail: '路径编码无效' })
      }
      const file = resolve(dist, `.${decoded}`),
        rel = relative(dist, file)
      if (rel.startsWith('..') || rel.includes('\0'))
        return sendJson(res, 403, { detail: '非法路径' })
      const selected =
        existsSync(file) && statSync(file).isFile()
          ? file
          : join(dist, 'index.html')
      if (!existsSync(selected))
        return sendJson(res, 503, {
          detail: '前端尚未构建，请运行 npm run build',
        })
      await sendFile(req, res, selected, {
        'content-type': MIME[extname(selected)] || 'application/octet-stream',
        'cache-control': selected.endsWith('index.html')
          ? 'no-store'
          : 'public, max-age=31536000, immutable',
      })
    } catch (error) {
      if (res.headersSent) {
        res.end()
        return
      }
      const status =
        error.status ||
        error.statusCode ||
        (error.code === 'ENOENT' ? 404 : 500)
      if (status >= 500) ctx?.logger?.warn?.(`[novel-studio] ${error.message}`)
      sendJson(res, status, { detail: error.message || '服务错误' })
    }
  }
  return {
    handle,
    store,
    agent,
    async close() {
      if (closing) return
      closing = true
      await ai.dispose?.()
      await agent.dispose()
      await ai.settled?.()
      await data.dispose?.()
      store.close()
    },
  }
}
