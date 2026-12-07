/**
 * 统一错误提示入口 — 把裸技术错误（Failed to fetch / API error 500: {...} /
 * 上游错误码 / ffmpeg 输出 / SDK 英文原文）映射为用户可读的友好文案。
 *
 * - mapError(err, { fallback? }): 返回友好文案（内联展示复用同一函数）
 * - toastError(err, { fallback?, duration? }): toast.error(mapError(...))，错误统一 5s
 * - 后端返回的短中文友好 message（如「镜头不存在」）原样透传
 * - 原始错误不展示，排障走 DevTools（useApi 已 console.error）
 */
import { toast } from 'vue-sonner'
import { i18n } from '~/composables/i18n'

const t = (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params)

/** 内容审核特征（从 episode.vue 的 videoModerationHint 上移，全站复用） */
export const MODERATION_RE = /sensitive|moderation|真人|人脸|real[\s_-]?person|审核|内容.{0,12}(违规|未通过审核|审核不通过)|content[\s_-]?policy|risk[\s_-]?control|violation|blocked/i

const NETWORK_RE = /failed to fetch|network ?error|load failed|network request failed|fetch failed/i
const NONJSON_RE = /unexpected token|not valid json|failed to parse/i
const SERVER5XX_RE = /(^|\D)5\d{2}(\D|$)|internal server error|服务器内部错误/i
const AUTH_RE = /(^|\D)40[13](\D|$)|unauthorized|forbidden|invalid[\s_-]?api[\s_-]?key|authentication|鉴权/i
const RATELIMIT_RE = /(^|\D)429(\D|$)|rate[\s_-]?limit|too many requests|quota|额度不足|insufficient/i
const TIMEOUT_RE = /timeout|timed out|polling exceeded|超时/i
/** 技术特征：出现即判定不可直接透传给用户 */
const TECHY_RE = /[{}\[\]<>]|https?:\/\/|\b(error|errno|exception|code|stack|undefined|null)\b|[a-z]+_[a-z]+/i
const CJK_RE = /[一-鿿]/

function messageOf(err: unknown): string {
  if (err == null) return ''
  if (typeof err === 'string') return err
  if (err instanceof Error) return err.message || String(err)
  const anyErr = err as { message?: unknown; error_msg?: unknown; errorMsg?: unknown }
  return String(anyErr.message ?? anyErr.error_msg ?? anyErr.errorMsg ?? err)
}

/** 原始错误摘要：兜底文案后面必须带上，否则用户只看到「失败」两个字，无从判断 */
function rawHint(msg: string): string {
  const text = msg.replace(/\s+/g, ' ').trim()
  if (!text) return ''
  return text.length > 140 ? `${text.slice(0, 140)}…` : text
}

/**
 * 错误 → 友好文案。分类按优先级短路：
 * 网络 → 非JSON → 审核 → 鉴权 → 限频 → 5xx → 超时 → 短中文透传 → 状态码 → 兜底
 *
 * 兜底不再"只给一句失败"：把原始错误摘要附在末尾。
 * 之前整句替换成 fallback，导致「视频生成失败」这种无信息提示反复出现，
 * 真正原因（缺字段、上游 4xx、脚本异常）全被丢掉。
 */
export function mapError(err: unknown, opts?: { fallback?: string }): string {
  const msg = messageOf(err).trim()
  if (!msg) return opts?.fallback ? t(opts.fallback) : t('errors.unknown')
  if (/^(V3 计划门禁未通过|不能生成|视觉预检未通过)/.test(msg)) return msg

  if (NETWORK_RE.test(msg)) return t('errors.network')
  if (err instanceof SyntaxError || NONJSON_RE.test(msg)) return t('errors.server')
  if (MODERATION_RE.test(msg)) return t('errors.moderation')

  // 后端友好中文（短、含中文、无技术特征）直接透传。
  // 契约类文案里带的 prompt_revision / prompt_hash 属于字段名而非报错原文，换成中文再说。
  const softened = msg
    .replace(/prompt[_\s-]?revision/gi, '提示词版本')
    .replace(/prompt[_\s-]?hash/gi, '提示词指纹')
  if (softened.length <= 240 && CJK_RE.test(softened) && !TECHY_RE.test(softened)) return softened

  // 带技术特征：仍然保留人话前缀，但必须把原文摘出来
  if (AUTH_RE.test(msg)) return `${t('errors.auth')}（${rawHint(msg)}）`
  if (RATELIMIT_RE.test(msg)) return `${t('errors.rateLimit')}（${rawHint(msg)}）`
  if (SERVER5XX_RE.test(msg)) return `${t('errors.unavailable')}（${rawHint(msg)}）`
  if (TIMEOUT_RE.test(msg)) return `${t('errors.timeout')}（${rawHint(msg)}）`

  if (/^\d{3}$/.test(msg)) return t('errors.requestFailed', { status: msg })

  const head = opts?.fallback ? t(opts.fallback) : t('errors.unknown')
  return `${head}：${rawHint(msg)}`
}

/** 把界面侧的真实错误原样回传后端日志：提示会消失，日志不会 */
export function reportClientError(scope: string, err: unknown, extra?: Record<string, unknown>): void {
  if (typeof window === 'undefined') return
  try {
    const message = messageOf(err).slice(0, 1800) || String(err ?? '').slice(0, 1800)
    void fetch('/api/v1/client-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope, message, extra, at: new Date().toISOString() }),
    }).catch(() => {})
  } catch { /* 上报失败不能影响主流程 */ }
}

/** 统一错误 toast（默认 5s，比成功提示长） */
export function toastError(err: unknown, opts?: { fallback?: string; duration?: number }): void {
  reportClientError('toast-error', err, { fallback: opts?.fallback })
  toast.error(mapError(err, opts), { duration: opts?.duration ?? 5000 })
}
