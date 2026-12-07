/**
 * 运镜用词合规（纯函数，无数据库依赖）
 *
 * 依据「镜头运动克制原则」：
 * - 全片禁止「缓慢推进／缓慢拉远」这类 AI 式机械运动；
 * - 运动用词限于：急推、快甩、跟拍、手持微晃、固定、切镜。
 *
 * 归一化函数（directorMovementOf 等）会把「缓慢拉远」收进 pull_back，
 * 违规词从字段表面消失但语义完整保留——本模块负责把它重新检出，
 * 让审核与落库前校验都有确定性的拦截点。
 */

/** 机械缓速运镜词：命中即视为违反克制原则。 */
const SLOW_MOTION_RE = /(?:缓慢|缓缓|慢慢|徐徐|渐缓|匀速|缓缓地|慢速|慢镜头?式)\s*(?:地)?\s*(?:推进|推近|推镜|拉远|拉镜|后拉|横移|摇移|摇镜|移动|平移|环绕|旋转|上升|下降|推|拉|摇|移)/g

/** 允许的运镜用词（提示词与计划镜的 movement 都应落在这几个词上）。 */
export const ALLOWED_MOTION_WORDS = ['急推', '快甩', '跟拍', '手持微晃', '固定', '切镜'] as const

export interface SlowMotionHit {
  /** 命中的原文片段，例如「缓慢拉远」 */
  text: string
  /** 片段在原字符串中的起始下标 */
  index: number
}

/**
 * 检出文本里的机械缓速运镜词。
 * 只认「缓速修饰词 + 运动动词」的组合，「慢镜头」这类指代升格的词不算。
 */
export function findSlowMotionWords(value: unknown): SlowMotionHit[] {
  const raw = String(value ?? '')
  if (!raw) return []
  const hits: SlowMotionHit[] = []
  for (const match of raw.matchAll(SLOW_MOTION_RE)) {
    hits.push({ text: match[0], index: match.index ?? 0 })
  }
  return hits
}

/** 是否含机械缓速运镜词。 */
export function hasSlowMotionWord(value: unknown): boolean {
  return findSlowMotionWords(value).length > 0
}

/**
 * 把文本里的机械缓速运镜词替换成合规用词。
 * 保留运动方向语义：推→急推、拉→固定、摇/移→手持微晃。
 * 用于清洗历史数据与模型自由文本，不改变其它内容。
 */
export function sanitizeSlowMotionWords(value: unknown): string {
  const raw = String(value ?? '')
  if (!raw) return raw
  return raw.replace(SLOW_MOTION_RE, (match) => {
    if (/推/.test(match)) return '急推'
    if (/跟/.test(match)) return '跟拍'
    return '手持微晃'
  })
}

/**
 * 归一化前的合规判断：导演/计划写的运镜文本是否含缓速词。
 * 供 directorMovementOf 之类「先判违规再归一化」的调用点使用。
 */
export function isMotionTextCompliant(value: unknown): boolean {
  return !hasSlowMotionWord(value)
}
