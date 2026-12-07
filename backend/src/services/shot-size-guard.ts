/**
 * 景别防护（方案阶段 6.2）：shot_type 存的是镜头功能（master/ots/insert），不是景别。
 * 把 "master" 当景别写进图像/视频提示词等于给模型一条无意义指令。
 *
 * 抽成零依赖公共函数，让首帧链路与视频提示词链路共用同一套判定，
 * 避免「一处有防护、另一处没有」的两套标准。
 */
const SHOT_FUNCTIONS = /^(establishing|master|two_shot|ots|reverse|reaction|insert|narration)$/i

/** 合法景别枚举；非枚举值（尤其镜型）一律不当作景别输出。 */
const SHOT_SIZES = new Set(['wide', 'medium', 'medium_close', 'close_up'])

export function shotSizeLabel(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw || SHOT_FUNCTIONS.test(raw)) return ''
  return raw
}

/**
 * 从 video-prompts 合同里取景别：优先 shot_size，镜型（shot_type/function）永不回退成景别。
 * 没有结构化景别时返回空字符串，让下游写「未写」而不是把 master 当景别。
 */
export function resolveShotSize(
  shotSize: unknown,
  fallbackFromDescription?: unknown,
): string {
  const direct = shotSizeLabel(shotSize)
  if (direct) return direct
  const fallback = shotSizeLabel(fallbackFromDescription)
  if (fallback && SHOT_SIZES.has(fallback.toLowerCase())) return fallback
  return ''
}
