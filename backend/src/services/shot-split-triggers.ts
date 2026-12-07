/**
 * 拆镜触发条件（纯函数，无数据库依赖）
 *
 * 依据【镜头拆分规则】：单镜头尽量只表现一个核心行为，以降低 AI 穿帮。
 * 遇以下情况必须拆镜：
 *   ①三人以上同时互动 ②对白过长 ③动作连续变化 ④情绪明显转折
 *   ⑤特效开始或结束 ⑥景别变化明显 ⑦AI 难以一次稳定完成的复杂动作
 * 拆分后剧情顺序与对白一字不改。
 *
 * 本模块只负责「必须拆镜」的三条判定（①④⑤），其余由各自的拆分器负责：
 * ②由对白容量上限负责、③由动作弧规则负责、⑥由景别变化负责、⑦由交手动作规则负责。
 */

/** ①三人以上同时互动：同框出现 3 个及以上角色就必须拆。 */
export const MULTI_CAST_SPLIT_THRESHOLD = 3

/** 特效起止线索：出现/开始/结束/消散/收束等表示特效生命周期变化的词。 */
const VFX_START_RE = /(?:特效|法术|光效|光芒|火焰|闪电|雷光|剑气|刀气|气浪|冲击波|烟雾|烟尘|光柱|光球|护盾|结界|符文|阵法|冰霜|烈焰|狂风|沙暴|金光|黑气|妖气|灵气|真气)[^，。；]{0,8}?(?:出现|亮起|升起|爆发|迸发|炸开|绽开|凝聚|成形|展开|启动|开始|涌出|喷出|射出)/
const VFX_END_RE = /(?:特效|法术|光效|光芒|火焰|闪电|雷光|剑气|刀气|气浪|冲击波|烟雾|烟尘|光柱|光球|护盾|结界|符文|阵法|冰霜|烈焰|狂风|沙暴|金光|黑气|妖气|灵气|真气)[^，。；]{0,8}?(?:消散|消失|熄灭|褪去|散去|收束|收拢|结束|终止|崩解|溃散|淡出|隐去|归于平静)/
/** 泛化的起止动词（不带特效名词也能识别，如「光芒开始汇聚」）。 */
const VFX_GENERIC_START_RE = /(?:亮起|升起|爆发|迸发|炸开|绽开|凝聚|成形|展开|涌出|喷出|射出|汇聚)/
const VFX_GENERIC_END_RE = /(?:消散|消失|熄灭|褪去|散去|收束|收拢|崩解|溃散|淡出|隐去|归于平静|渐渐平息)/

/** 情绪明显转折：前后情绪不同且都属于强情绪。 */
const STRONG_EMOTION_RE = /(?:愤怒|暴怒|狂怒|惊怒|恐惧|惊恐|害怕|绝望|崩溃|悲痛|悲伤|狂喜|大喜|震惊|错愕|惊愕|慌乱|焦急|焦虑|委屈|不甘|怨恨|仇恨|杀意|狂躁|癫狂|痛苦|煎熬|羞辱|难堪|狂傲|得意|冷笑|嗤笑|狞笑|苦笑|大笑|哄笑|怒|惊|悲|喜|惧|恨)/

/** 命中强情绪词时，需要排除的中性搭配（微笑、笑容、惊喜等不算强情绪）。 */
const NEUTRAL_EMOTION_RE = /(?:微笑|笑容|浅笑|轻笑|笑意|惊喜|惊动|惊讶|惊觉|惊疑|喜怒|悲喜|惊涛|惊人|惊心|笑了|笑着|笑出|笑起)/

export interface SplitTriggerHit {
  /** 触发条件编号：①三人以上 ④情绪转折 ⑤特效起止 */
  rule: 'multi_cast' | 'emotion_turn' | 'vfx_boundary'
  /** 判定依据（引用原文或角色名单） */
  evidence: string
}

/**
 * ①三人以上同时互动 → 必须拆镜。
 * @param castNames 同框角色名单（去重后）
 */
export function needsMultiCastSplit(castNames: Array<string | null | undefined>): SplitTriggerHit | null {
  const names = [...new Set((castNames || []).map(name => String(name ?? '').trim()).filter(Boolean))]
  if (names.length < MULTI_CAST_SPLIT_THRESHOLD) return null
  return {
    rule: 'multi_cast',
    evidence: `同框 ${names.length} 人：${names.join('、')}`,
  }
}

/** 取文本里的强情绪词：先剔除中性搭配再匹配，避免「微笑」被当成「笑」。 */
export function strongEmotionOf(value: unknown): string {
  const text = String(value ?? '')
  if (!text) return ''
  // 把中性搭配整段挖空，再匹配强情绪词
  const masked = text.replace(new RegExp(NEUTRAL_EMOTION_RE.source, 'g'), '　')
  return STRONG_EMOTION_RE.exec(masked)?.[0] || ''
}

/**
 * ④情绪明显转折 → 必须拆镜。
 * 前后两段都有明确情绪且情绪不同，才算「明显转折」；
 * 只有一方有情绪、或情绪相同（延续）不算，避免把一个情绪弧切成碎片。
 */
export function needsEmotionTurnSplit(
  previousText: unknown,
  nextText: unknown,
): SplitTriggerHit | null {
  const prev = strongEmotionOf(previousText)
  const next = strongEmotionOf(nextText)
  if (!prev || !next) return null
  if (prev === next) return null
  // 同族情绪（怒/愤怒/暴怒）不算转折
  if (sameEmotionFamily(prev, next)) return null
  return {
    rule: 'emotion_turn',
    evidence: `情绪由「${prev}」转为「${next}」`,
  }
}

/** 情绪同族归并：避免「愤怒→暴怒」被当成转折。 */
const EMOTION_FAMILIES: ReadonlyArray<readonly string[]> = [
  ['愤怒', '暴怒', '狂怒', '惊怒', '怒', '怨恨', '仇恨', '恨', '杀意'],
  ['恐惧', '惊恐', '害怕', '惧', '慌乱'],
  ['悲伤', '悲痛', '痛苦', '煎熬', '绝望', '崩溃', '悲'],
  ['狂喜', '大喜', '喜', '得意', '狂傲'],
  ['震惊', '错愕', '惊愕', '惊'],
]

export function sameEmotionFamily(a: string, b: string): boolean {
  for (const family of EMOTION_FAMILIES) {
    if (family.includes(a) && family.includes(b)) return true
  }
  return false
}

/**
 * ⑤特效开始或结束 → 必须拆镜。
 * 特效的「出现」和「消散」是两个独立画面事件，不能塞进同一镜。
 */
export function needsVfxBoundarySplit(
  previousText: unknown,
  nextText: unknown,
): SplitTriggerHit | null {
  const prev = String(previousText ?? '')
  const next = String(nextText ?? '')
  const prevState = vfxStateOf(prev)
  const nextState = vfxStateOf(next)
  if (prevState === nextState) return null
  if (prevState === 'none' && nextState === 'none') return null
  // 证据按「本条节拍发生了什么」表述：next 是起就是开始、是止就是结束。
  const label = nextState === 'end' ? '特效结束' : nextState === 'start' ? '特效开始' : '特效边界'
  const cue = nextState === 'none' ? vfxCueOf(prev) : vfxCueOf(next)
  return {
    rule: 'vfx_boundary',
    evidence: `${label}：${cue}`,
  }
}

function vfxStateOf(text: string): 'none' | 'start' | 'end' {
  if (VFX_END_RE.test(text) || VFX_GENERIC_END_RE.test(text)) return 'end'
  if (VFX_START_RE.test(text) || VFX_GENERIC_START_RE.test(text)) return 'start'
  return 'none'
}

function vfxCueOf(text: string): string {
  return (VFX_END_RE.exec(text)?.[0]
    || VFX_START_RE.exec(text)?.[0]
    || VFX_GENERIC_END_RE.exec(text)?.[0]
    || VFX_GENERIC_START_RE.exec(text)?.[0]
    || '').slice(0, 24)
}

/** 一次性检查三条触发条件，返回第一条命中（按 ①④⑤ 优先级）。 */
export function findSplitTrigger(input: {
  castNames?: Array<string | null | undefined>
  previousText?: unknown
  nextText?: unknown
}): SplitTriggerHit | null {
  return needsMultiCastSplit(input.castNames || [])
    || needsEmotionTurnSplit(input.previousText, input.nextText)
    || needsVfxBoundarySplit(input.previousText, input.nextText)
}
