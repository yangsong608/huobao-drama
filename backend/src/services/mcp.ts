/**
 * MCP（Model Context Protocol）服务端 — 聚合入口
 *
 * 设计要点：
 * - 独立固定端口（默认 5780，只绑 127.0.0.1）：桌面版主端口每次启动随机，
 *   外部客户端无法配置，所以 MCP 必须另起一个稳定端口。
 * - 鉴权：Bearer token（`Authorization: Bearer xxx`，也接受 `?token=`，方便不支持自定义头的客户端）。
 *   token 存在 app_settings，可在设置页生成/重置；关闭服务后端口不再监听。
 * - 协议：手写 JSON-RPC 2.0（initialize / tools/list / tools/call / ping），
 *   走 Streamable HTTP 的 POST 形态，不引入额外 SDK，避免打包依赖膨胀。
 * - 工具分两层：
 *   1) 常用业务动作（项目/剧集/资产/任务/合并/风格/存储）——语义清晰，模型好选；
 *   2) api_request + list_api_endpoints——覆盖全部 REST 端点，真正「所有接口都能调」。
 * - 实现按域拆分在 ./mcp/ 目录：registry / internal-api / protocol / server / tools 五域。
 */
import type { ToolDef } from './mcp/registry.js'
import { registerMcpTools } from './mcp/registry.js'
import { coreTools } from './mcp/tools/core.js'
import { novelTools } from './mcp/tools/novel.js'
import { videoProjectTools } from './mcp/tools/video-project.js'
import { pipelineTools } from './mcp/tools/pipeline.js'
import { apiPassthroughTools } from './mcp/tools/api-passthrough.js'

const TOOLS: ToolDef[] = [
  ...coreTools,
  ...novelTools,
  ...videoProjectTools,
  ...pipelineTools,
  ...apiPassthroughTools,
]

registerMcpTools(TOOLS)

export { setMcpMainApp } from './mcp/internal-api.js'
export { getMcpTool, getMcpToolNames } from './mcp/registry.js'
export { DEFAULT_MCP_PORT, getMcpToken, rotateMcpToken, getMcpStatus } from './mcp/protocol.js'
export type { McpStatus } from './mcp/protocol.js'
export { applyMcpConfig, initMcp } from './mcp/server.js'
export type { McpConfigPatch } from './mcp/server.js'
