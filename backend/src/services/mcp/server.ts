/**
 * MCP 服务生命周期：独立端口监听（默认 5780）、启动恢复与停止/配置应用。
 */
import { serve } from '@hono/node-server'
import {
  assertMcpHostAllowed,
  DEFAULT_MCP_PORT,
  ensureToken,
  getMcpServerHandle,
  getMcpStatus,
  getMcpToken,
  KEY_ENABLED,
  KEY_PORT,
  mcpHandler,
  mcpHost,
  normalizePort,
  readSetting,
  setMcpLastError,
  setMcpServerHandle,
  writeSetting,
} from './protocol.js'
import type { McpStatus, ServerTypeLike } from './protocol.js'
import { getMcpTools } from './registry.js'

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------

async function stopServer(): Promise<void> {
  const server = getMcpServerHandle()
  setMcpServerHandle(null, null)
  if (!server) return
  await new Promise<void>(resolve => {
    try { server.close(() => resolve()) } catch { resolve() }
  })
}

async function startServer(port: number): Promise<void> {
  await stopServer()
  assertMcpHostAllowed()
  const { Hono } = await import('hono')
  const app = new Hono()
  app.all('/', mcpHandler)
  app.all('/*', mcpHandler)

  await new Promise<void>((resolve, reject) => {
    let settled = false
    const server = serve({ fetch: app.fetch, port, hostname: mcpHost() }, info => {
      if (settled) return
      settled = true
      setMcpServerHandle(server, info.port)
      resolve()
    }) as unknown as ServerTypeLike
    server.on('error', (error: NodeJS.ErrnoException) => {
      if (settled) return
      settled = true
      try { server.close() } catch { /* ignore */ }
      reject(new Error(error?.code === 'EADDRINUSE' ? `端口 ${port} 已被占用` : String(error?.message || error)))
    })
    setMcpServerHandle(server, null)
  })
}

export interface McpConfigPatch {
  enabled?: boolean
  port?: number | string
}

/** 应用配置：开/关/改端口；返回最新状态（启动失败时 error 带回原因） */
export async function applyMcpConfig(patch: McpConfigPatch): Promise<McpStatus> {
  setMcpLastError(null)
  const currentPort = Number(readSetting(KEY_PORT)) || DEFAULT_MCP_PORT
  let port = currentPort
  if (patch.port !== undefined) port = normalizePort(patch.port)

  const enabled = patch.enabled !== undefined ? Boolean(patch.enabled) : readSetting(KEY_ENABLED) === '1'

  if (!enabled) {
    await stopServer()
    writeSetting(KEY_ENABLED, '0')
    if (patch.port !== undefined) writeSetting(KEY_PORT, String(port))
    return getMcpStatus()
  }

  const token = ensureToken()
  if (!token) throw new Error('生成访问 token 失败，请重试')

  try {
    await startServer(port)
  } catch (error) {
    setMcpLastError(error instanceof Error ? error.message : String(error))
    writeSetting(KEY_ENABLED, '0')
    if (patch.port !== undefined) writeSetting(KEY_PORT, String(port))
    return getMcpStatus()
  }

  writeSetting(KEY_ENABLED, '1')
  writeSetting(KEY_PORT, String(port))
  return getMcpStatus()
}

/** 启动时按已保存配置恢复（失败只记录，不影响主服务） */
export async function initMcp(): Promise<void> {
  if (readSetting(KEY_ENABLED) !== '1') return
  try {
    const port = Number(readSetting(KEY_PORT)) || DEFAULT_MCP_PORT
    if (!getMcpToken()) return
    await startServer(port)
    console.log(`🔌 MCP server on http://${mcpHost()}:${port}/mcp (${getMcpTools().length} tools)`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    setMcpLastError(message)
    console.warn('[mcp] 启动失败：', message)
  }
}
