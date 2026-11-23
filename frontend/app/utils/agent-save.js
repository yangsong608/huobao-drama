export function normalizeAgentToolName(name) {
  return String(name || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase()
}

export function hasAgentToolCall(data, toolName) {
  if (!toolName) return true
  const target = normalizeAgentToolName(toolName)
  // 整集剧本改写允许模型只回正文：后端会校验格式后自动保存并标记 saveMode。
  if (target === 'savescript' && (data?.saveMode === 'tool' || data?.saveMode === 'auto')) return true
  const calls = Array.isArray(data?.toolCalls) ? data.toolCalls : []
  return calls.some(call => normalizeAgentToolName(call?.toolName) === target)
}