import { ref } from 'vue'

/**
 * 前端诊断日志：用户点一次操作，把「点了什么 → 哪一步被挡/失败」按顺序记下来，
 * 一条留在界面上可以直接看，一条回传后端落盘（logs/client.log）供事后排查。
 *
 * 存在的理由：按钮被禁用、请求没发出、异常被兜底文案吞掉这几种情况，
 * 用户端表现为「点了没反应/就一句失败」，控制台也没人看。日志必须先能看见。
 */

const MAX_ENTRIES = 400
const API_BASE = '/api/v1'

const entries = ref([])
let seq = 0
let flushTimer = null
let pending = []

function nowTime() {
  const d = new Date()
  const pad = (n, w = 2) => String(n).padStart(w, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

function safeJson(value) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  try {
    const text = JSON.stringify(value)
    return text && text.length > 600 ? `${text.slice(0, 600)}…` : text || ''
  } catch {
    return String(value)
  }
}

function scheduleFlush() {
  if (flushTimer || typeof window === 'undefined') return
  flushTimer = setTimeout(flush, 500)
}

async function flush() {
  flushTimer = null
  const batch = pending
  pending = []
  if (!batch.length) return
  try {
    await fetch(`${API_BASE}/client-log`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope: 'trace', message: batch.join(' ⏎ ').slice(0, 1800) }),
      keepalive: true,
    })
  } catch {
    // 日志上送失败不影响主流程；界面里仍然有
  }
}

export function trace(scope, message, extra) {
  const entry = {
    id: ++seq,
    at: nowTime(),
    scope: String(scope || 'app'),
    message: String(message ?? ''),
    extra: safeJson(extra),
  }
  entries.value = [...entries.value.slice(-(MAX_ENTRIES - 1)), entry]
  try {
    // eslint-disable-next-line no-console
    console.log(`[trace:${entry.scope}] ${entry.message}`, extra ?? '')
  } catch {}
  pending.push(`${entry.at} [${entry.scope}] ${entry.message}${entry.extra ? ` | ${entry.extra}` : ''}`)
  scheduleFlush()
  return entry
}

export function traceError(scope, error, extra) {
  const message = error && error.message ? error.message : String(error ?? '')
  return trace(scope, `失败：${message}`, extra)
}

export function clearTrace() {
  entries.value = []
}

export function useClientTrace() {
  return {
    traceLog: entries,
    trace,
    traceError,
    clearTrace,
    traceText: () => entries.value
      .map(item => `${item.at} [${item.scope}] ${item.message}${item.extra ? ` | ${item.extra}` : ''}`)
      .join('\n'),
  }
}
