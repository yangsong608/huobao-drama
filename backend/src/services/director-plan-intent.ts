/** D0 episodeIntent 兼容：Agent 可能输出字符串，也可能输出结构化对象。 */
import type { DirectorPlanStage } from './director-plan.js'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function record(value: unknown): Record<string, any> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null
}

const INTENT_LABELS: Array<[string, string]> = [
  ['coreHook', '核心看点'],
  ['coreSellingPoint', '核心卖点'],
  ['hook', '钩子'],
  ['emotionalArc', '情绪弧'],
  ['episodeEndHook', '集尾钩子'],
  ['audiencePromise', '观众承诺'],
]

export function formatEpisodeIntent(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) {
    return value.map(item => text(item)).filter(Boolean).join('；')
  }
  const input = record(value)
  if (!input) return ''
  const parts = INTENT_LABELS
    .map(([key, label]) => {
      const content = text(input[key])
      return content ? `${label}：${content}` : ''
    })
    .filter(Boolean)
  if (parts.length) return parts.join('；')
  return Object.entries(input)
    .map(([key, item]) => {
      const content = text(item)
      return content ? `${key}：${content}` : ''
    })
    .filter(Boolean)
    .join('；')
}

/** 只把结构化 D0 intent 归一化，不碰其他字段；保留原始结构便于追溯。 */
export function normalizeDirectorPlanIntent<T extends Record<string, any>>(stage: DirectorPlanStage, plan: T): T {
  if (stage !== 'preproduction') return plan
  const formatted = formatEpisodeIntent(plan.episodeIntent)
  if (!formatted) return plan
  if (typeof plan.episodeIntent === 'string' && formatted === plan.episodeIntent.trim()) return plan
  return {
    ...plan,
    episodeIntent: formatted,
    episodeIntentDetail: plan.episodeIntentDetail ?? (record(plan.episodeIntent) || plan.episodeIntent),
  }
}