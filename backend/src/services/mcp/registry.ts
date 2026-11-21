/**
 * MCP 工具注册表：ToolDef 类型、annotations 名称正则推导与 schema DSL。
 * 五个工具域文件产出域数组，由聚合入口（services/mcp.ts）拼接后注册到此处。
 */

const mcpTools: ToolDef[] = []

/** 聚合入口拼接工具域后注册；注册表是全部工具的唯一持有者 */
export function registerMcpTools(tools: ToolDef[]): void {
  mcpTools.push(...tools)
}

export function getMcpTools(): ToolDef[] {
  return mcpTools
}

// ---------------------------------------------------------------------------
// 工具定义
// ---------------------------------------------------------------------------

export interface ToolDef {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  handler: (args: any) => Promise<any>
  annotations?: Record<string, boolean>
}

export function getMcpTool(name: string): ToolDef | undefined {
  return mcpTools.find(t => t.name === name)
}

export function toolAnnotations(tool: ToolDef): Record<string, boolean> {
  if (tool.annotations) return tool.annotations
  const name = tool.name
  const readOnly = /^(list_|get_|preflight_)/.test(name)
  const destructive = /^(delete_|clear_|stop_|cancel_)/.test(name)
  const openWorld = /^(generate_|analyze_|ai_analyze_|start_|import_|synthesize_|clone_|render_|upload_|api_upload$|api_request$)/.test(name)
  return {
    readOnlyHint: readOnly,
    destructiveHint: destructive,
    idempotentHint: readOnly,
    openWorldHint: openWorld,
  }
}

export function obj(properties: Record<string, unknown>, required: string[] = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

export const int = (description: string) => ({ type: 'integer', description })
export const str = (description: string) => ({ type: 'string', description })
export const bool = (description: string) => ({ type: 'boolean', description })
export const intArray = (description: string) => ({ type: 'array', items: { type: 'integer' }, description })
export const enumStr = (values: string[], description: string) => ({ type: 'string', enum: values, description })

/** 解析 "1-10" / "1,3,5" 形式的章节范围；留空返回 undefined（全部章节） */
export function parseChapterRange(raw: unknown): number[] | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  const text = String(raw).trim()
  if (!text) return undefined
  const numbers = new Set<number>()
  for (const part of text.split(/[,，、\s]+/).filter(Boolean)) {
    const range = part.match(/^(\d+)\s*[-~～至]\s*(\d+)$/)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (start < 1 || end < start || end - start > 5000) throw new Error(`chapter_range 不合法：${part}`)
      for (let n = start; n <= end; n++) numbers.add(n)
      continue
    }
    const single = Number(part)
    if (!/^\d+$/.test(part) || !Number.isSafeInteger(single) || single < 1) {
      throw new Error(`chapter_range 不合法：${part}`)
    }
    numbers.add(single)
  }
  if (!numbers.size) throw new Error('chapter_range 不合法')
  return [...numbers].sort((a, b) => a - b)
}

export function getMcpToolNames(): string[] {
  return mcpTools.map(t => t.name)
}
