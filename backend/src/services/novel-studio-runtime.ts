/** Mount the shared code with Huobao-owned data. Never proxy DSH manuscript APIs. */
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PassThrough, Readable } from 'node:stream'
import { DATA_ROOT } from '../utils/paths.js'

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..',
)
export function studioPaths({
  dataRoot = DATA_ROOT,
  bundleRoot = process.env.HUOBAO_NOVEL_STUDIO_BUNDLE ||
    path.join(repoRoot, 'shared/novel-studio'),
} = {}) {
  const root = path.resolve(dataRoot, 'novel-studio')
  return {
    workshop: path.resolve(bundleRoot),
    databasePath: path.join(root, 'app.db'),
    workDir: path.join(root, 'work'),
    distDir: path.resolve(bundleRoot, 'reference/yinghui/frontend/dist'),
  }
}
export function createLocalStudio({
  paths = studioPaths(),
  loadModule = (file: string) => import(pathToFileURL(file).href),
} = {}) {
  let pending: Promise<any> | undefined
  async function runtime() {
    if (!pending)
      pending = (async () => {
        const entry = path.join(
          paths.workshop,
          'dsh-plugin/lib/server/runtime.js',
        )
        if (!existsSync(entry))
          throw new Error(
            '小说工坊共享代码尚未安装，请先执行共享代码同步后重新启动火宝',
          )
        await mkdir(path.dirname(paths.databasePath), { recursive: true })
        await mkdir(paths.workDir, { recursive: true })
        const [{ createRuntime }, { createRemoteAgentBridge }] =
          await Promise.all([
            loadModule(entry),
            loadModule(
              path.join(
                paths.workshop,
                'dsh-plugin/lib/server/agent-service.js',
              ),
            ),
          ])
        return createRuntime({
          ...paths,
          host: 'huobao',
          ctx: { logger: { warn: console.warn } },
          agentOverride: ({ store }: any) =>
            createRemoteAgentBridge({ instanceId: store.instanceId }),
        })
      })().catch((error) => {
        pending = undefined
        throw error
      })
    return pending
  }
  async function status() {
    try {
      const app = await runtime()
      return {
        available: true,
        host: 'huobao',
        independent_data: true,
        instance_id: app.store.instanceId,
        ai: app.agent.status(),
        frontend: existsSync(path.join(paths.distDir, 'index.html')),
      }
    } catch (error) {
      return {
        available: false,
        host: 'huobao',
        independent_data: true,
        hint: (error as Error).message,
      }
    }
  }
  async function handle(request: Request): Promise<Response> {
    let app
    try {
      app = await runtime()
    } catch (error) {
      return Response.json(
        { detail: (error as Error).message },
        { status: 503 },
      )
    }
    // Adapt Web streams to the canonical native HTTP handler, preserving streaming/backpressure.
    const req = Object.assign(
      request.body ? Readable.fromWeb(request.body as any) : Readable.from([]),
      {
        url: new URL(request.url).pathname + new URL(request.url).search,
        method: request.method,
        headers: Object.fromEntries(request.headers),
        socket: { remoteAddress: '127.0.0.1' },
      },
    )
    req.headers.host = new URL(request.url).host
    const stream = new PassThrough() as PassThrough & {
      headersSent: boolean
      writeHead: Function
      setHeader: Function
      flushHeaders: Function
      statusCode: number
    }
    const headers = new Headers()
    let resolveResponse!: (value: Response) => void
    let started = false
    const response = new Promise<Response>((resolve) => {
      resolveResponse = resolve
    })
    const begin = () => {
      if (started) return
      started = true
      stream.headersSent = true
      resolveResponse(
        new Response(
          request.method === 'HEAD' || [204, 304].includes(stream.statusCode)
            ? null
            : (Readable.toWeb(stream) as ReadableStream),
          { status: stream.statusCode, headers },
        ),
      )
    }
    stream.statusCode = 200
    stream.headersSent = false
    stream.setHeader = (name: string, value: any) => {
      headers.set(name, String(value))
      return stream
    }
    stream.writeHead = (status: number, values: Record<string, any> = {}) => {
      stream.statusCode = status
      for (const [name, value] of Object.entries(values))
        stream.setHeader(name, value)
      begin()
      return stream
    }
    stream.flushHeaders = begin
    const end = stream.end.bind(stream)
    stream.end = ((...args: any[]) => {
      begin()
      return end(...args)
    }) as any
    const cancel = () => {
      req.emit('aborted')
      req.destroy()
      stream.destroy()
    }
    request.signal.addEventListener('abort', cancel, { once: true })
    stream.on('close', () =>
      request.signal.removeEventListener('abort', cancel),
    )
    Promise.resolve(app.handle(req, stream)).catch(() => {
      if (!started) {
        stream.writeHead(500, { 'content-type': 'application/json' })
        stream.end(JSON.stringify({ detail: '小说工坊处理请求失败' }))
      } else stream.destroy()
    })
    return response
  }
  return {
    handle,
    status,
    runtime,
    async close() {
      if (pending) await (await pending).close()
    },
  }
}
export const localStudio = createLocalStudio()
