/**
 * MCP 协议层：app_settings 配置与 Bearer token 校验（timingSafeEqual）、JSON-RPC 分发与 HTTP 鉴权。
 */
import crypto from 'node:crypto'
import type { Context } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../../db/index.js'
import { now } from '../../utils/response.js'
import { getMcpTool, getMcpTools, toolAnnotations } from './registry.js'

export const KEY_ENABLED = 'mcp.enabled'
export const KEY_PORT = 'mcp.port'
const KEY_TOKEN = 'mcp.token'

export const DEFAULT_MCP_PORT = 5780
const MIN_MCP_PORT = 1024
const MAX_MCP_PORT = 65535
const MCP_PROTOCOL_VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18']
const MCP_LATEST_PROTOCOL = MCP_PROTOCOL_VERSIONS[MCP_PROTOCOL_VERSIONS.length - 1]
const MCP_MAX_BATCH_ITEMS = 20
const SERVER_INFO = { name: 'huobao-drama', version: '1.0.0' }

export interface ServerTypeLike {
  close: (cb?: (err?: Error) => void) => void
  on: (event: string, listener: (...args: any[]) => void) => void
}

let mcpServer: ServerTypeLike | null = null
let runningPort: number | null = null
let lastError: string | null = null

/** server.ts 维护监听句柄与最近错误；运行状态由本模块唯一持有并经 getMcpStatus 序列化 */
export function setMcpServerHandle(server: ServerTypeLike | null, port: number | null): void {
  mcpServer = server
  runningPort = port
}

export function getMcpServerHandle(): ServerTypeLike | null {
  return mcpServer
}

export function setMcpLastError(message: string | null): void {
  lastError = message
}

// ---------------------------------------------------------------------------
// 配置读写（app_settings）
// ---------------------------------------------------------------------------

export function readSetting(key: string): string {
  try {
    const row = db.select().from(schema.appSettings)
      .where(eq(schema.appSettings.key, key))
      .get()
    return row?.value ?? ''
  } catch {
    return ''
  }
}

export function writeSetting(key: string, value: string) {
  db.insert(schema.appSettings)
    .values({ key, value, updatedAt: now() })
    .onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedAt: now() } })
    .run()
}

export function normalizePort(raw: unknown): number {
  const port = Number(raw)
  if (!Number.isInteger(port) || port < MIN_MCP_PORT || port > MAX_MCP_PORT) {
    throw new Error(`端口必须是 ${MIN_MCP_PORT}-${MAX_MCP_PORT} 之间的整数`)
  }
  return port
}

/** 当前 token；没有则返回空串（未生成时不允许启动） */
export function getMcpToken(): string {
  return readSetting(KEY_TOKEN)
}

/** 轮换 token：立即失效旧 token（运行中的服务不需要重启） */
export function rotateMcpToken(): string {
  const token = crypto.randomBytes(24).toString('hex')
  writeSetting(KEY_TOKEN, token)
  return token
}

export function ensureToken(): string {
  const existing = getMcpToken()
  return existing || rotateMcpToken()
}

function tokenEquals(a: string, b: string): boolean {
  if (!a || !b) return false
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

export interface McpStatus {
  enabled: boolean
  running: boolean
  port: number
  url: string
  token: string
  tool_count: number
  tools: string[]
  error: string | null
}

/** 桌面版固定回环；容器/服务器可用 MCP_HOST 覆盖（需自行保证网络隔离） */
export function mcpHost(): string {
  return process.env.MCP_HOST || '127.0.0.1'
}

export function assertMcpHostAllowed(): void {
  const host = mcpHost()
  if (['127.0.0.1', '::1', 'localhost'].includes(host)) return
  if (process.env.MCP_ALLOW_REMOTE === '1') return
  throw new Error(`MCP_HOST=${host} 会暴露到非回环地址；如确认网络隔离，请显式设置 MCP_ALLOW_REMOTE=1`)
}

export function getMcpStatus(): McpStatus {
  const port = Number(readSetting(KEY_PORT)) || DEFAULT_MCP_PORT
  const token = getMcpToken()
  return {
    enabled: readSetting(KEY_ENABLED) === '1',
    running: Boolean(mcpServer) && runningPort === port,
    port,
    url: `http://${mcpHost()}:${port}/mcp`,
    token,
    tool_count: getMcpTools().length,
    tools: getMcpTools().map(t => t.name),
    error: lastError,
  }
}

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

interface RpcRequest {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: any
}

function rpcResult(id: string | number | null | undefined, result: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, result }
}

function rpcError(id: string | number | null | undefined, code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } }
}

function negotiateProtocol(requested?: unknown): string {
  const value = typeof requested === 'string' ? requested : ''
  return MCP_PROTOCOL_VERSIONS.includes(value) ? value : MCP_LATEST_PROTOCOL
}

async function handleRpc(payload: RpcRequest): Promise<object | null> {
  const { id, method, params } = payload || {}
  switch (method) {
    case 'initialize':
      return rpcResult(id, {
        protocolVersion: negotiateProtocol(params?.protocolVersion),
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: '火宝短剧本地 API。优先使用语义化工具；未封装的能力用 list_api_endpoints 查路径后用 api_request 调用。',
      })
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return null
    case 'ping':
      return rpcResult(id, {})
    case 'tools/list':
      return rpcResult(id, {
        tools: getMcpTools().map(tool => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: toolAnnotations(tool),
        })),
      })
    case 'tools/call': {
      const name = String(params?.name || '')
      const tool = getMcpTool(name)
      if (!tool) return rpcError(id, -32602, `未知工具：${name}`)
      if (process.env.MCP_READONLY === '1' && !toolAnnotations(tool).readOnlyHint) {
        return rpcResult(id, {
          content: [{ type: 'text', text: `MCP_READONLY=1：${name} 不是只读工具，已拒绝` }],
          isError: true,
        })
      }
      const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {}
      const started = Date.now()
      try {
        const data = await tool.handler(args)
        const text = typeof data === 'string' ? data : JSON.stringify(data ?? null, null, 2)
        console.log(`[mcp] ${name} ok ${Date.now() - started}ms`)
        return rpcResult(id, { content: [{ type: 'text', text }] })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.warn(`[mcp] ${name} failed ${Date.now() - started}ms: ${message}`)
        return rpcResult(id, { content: [{ type: 'text', text: message }], isError: true })
      }
    }
    default:
      return rpcError(id, -32601, `不支持的方法：${method || '(空)'}`)
  }
}

function extractToken(c: Context): string {
  const header = c.req.header('authorization') || ''
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim()
  return c.req.query('token') || ''
}

export async function mcpHandler(c: Context): Promise<Response> {
  if (c.req.method === 'GET') {
    return c.text('MCP endpoint. Send JSON-RPC via POST with Authorization: Bearer <token>.', 405, { Allow: 'POST' })
  }
  if (c.req.method === 'DELETE') return c.body(null, 200)

  const expected = getMcpToken()
  const provided = extractToken(c)
  if (!expected || !tokenEquals(provided, expected)) {
    return c.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: '未授权：缺少或错误的访问 token' } }, 401)
  }

  let payload: unknown
  try {
    payload = await c.req.json()
  } catch {
    return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: '请求体不是合法 JSON' } }, 400)
  }

  const batch = Array.isArray(payload)
  const items = (batch ? payload : [payload]) as RpcRequest[]
  if (batch && items.length > MCP_MAX_BATCH_ITEMS) {
    return c.json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: `批量 JSON-RPC 最多 ${MCP_MAX_BATCH_ITEMS} 条` },
    }, 400)
  }
  const results: object[] = []
  for (const item of items) {
    const result = await handleRpc(item)
    if (result) results.push(result)
  }

  if (!results.length) return c.body(null, 202)
  return c.json(batch ? results : results[0])
}
