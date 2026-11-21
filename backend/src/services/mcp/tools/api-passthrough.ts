/** MCP api-passthrough 域工具：list_api_endpoints / api_request / api_upload / api_download 万能透传。 */
import type { ToolDef } from '../registry.js'
import { int, obj, str } from '../registry.js'
import { callApi, callApiDownload, callApiUpload, getMcpMainApp, normalizeApiPath } from '../internal-api.js'

export const apiPassthroughTools: ToolDef[] = [
  {
    name: 'list_api_endpoints',
    description: '列出后端全部 REST 端点（可按路径关键字过滤）。配合 api_request 调用未封装成工具的能力。',
    inputSchema: obj({ keyword: str('路径关键字，如 storyboards / ai-configs') }),
    handler: async ({ keyword }) => {
      const routes = (getMcpMainApp()?.routes || [])
        .filter(route => route.path.startsWith('/api/v1/'))
        .filter(route => !route.path.startsWith('/api/v1/mcp'))
        .filter(route => !keyword || route.path.toLowerCase().includes(String(keyword).toLowerCase()))
        .map(route => ({ method: route.method, path: route.path }))
      const seen = new Set<string>()
      const endpoints = routes.filter(r => {
        const key = `${r.method} ${r.path}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      return {
        total: endpoints.length,
        endpoints,
        note: '仅 method+path，不含参数 schema。JSON 接口用 api_request（支持 PATCH），multipart 文件用 api_upload；MCP 自身配置不可调用。',
      }
    },
  },
  {
    name: 'api_request',
    description: '直接调用任意后端 REST 接口（万能兜底，仅 JSON）。path 必须以 /api/v1/ 开头；先用 list_api_endpoints 查路径。MCP 自身配置不可调用。',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: obj({
      method: str('GET / POST / PUT / PATCH / DELETE'),
      path: str('接口路径，如 /api/v1/dramas；不要包含查询串'),
      query: { type: 'object', description: '查询参数对象（可选）', additionalProperties: true },
      body: { type: 'object', description: 'JSON 请求体（可选）', additionalProperties: true },
    }, ['method', 'path']),
    handler: ({ method, path, query, body }) => {
      const verb = String(method || '').toUpperCase()
      if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(verb)) {
        throw new Error('method 仅支持 GET/POST/PUT/PATCH/DELETE')
      }
      return callApi(verb, normalizeApiPath(path), { query, body })
    },
  },
  {
    name: 'api_upload',
    description: '以 multipart/form-data 上传文件到任意后端 REST 接口（万能上传兜底），用于视频项目源视频/参考脸、剪辑素材、音频导入等仅接受文件的接口。单文件上限 64MB；MCP 自身配置不可调用。',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: obj({
      path: str('POST 接口路径，如 /api/v1/video-projects/1/source-video；不要包含查询串'),
      data_base64: str('文件内容 base64，可带 data:<mime>;base64, 前缀'),
      filename: str('文件名（可选，建议带扩展名）'),
      field: str('文件字段名，默认 file；视频项目源视频用 video，参考脸用 image'),
      fields: { type: 'object', description: '额外表单字段（可选，值会转为字符串）', additionalProperties: true },
    }, ['path', 'data_base64']),
    handler: args => callApiUpload(String(args?.path || ''), args),
  },
  {
    name: 'api_download',
    description: '下载 /static/ 媒体或 /api/v1/ 资源并返回 base64。默认上限 8MB，可调至 32MB；适合取回图片、音频、字幕和短视频，超限请直接访问 URL。',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: obj({
      path: str('资源路径，如 /static/projects/1/xxx.png 或 /api/v1/exports/1'),
      max_bytes: int('最大字节数（可选，默认 8MB，最大 32MB）'),
    }, ['path']),
    handler: args => callApiDownload(String(args?.path || ''), args),
  },
]
