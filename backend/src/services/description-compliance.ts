/**
 * 画面描述合规：禁抽象描述 + 表演强度克制（纯函数，无数据库依赖）
 *
 * 依据两条规范：
 * 1. 【AI视频优化原则】禁止使用悲伤、愤怒、绝望、压迫感等抽象描述，全部改成具体的
 *    人物动作、表情、镜头内容，用「名词+动词」描述；只保留画面信息，禁止文学化描写。
 * 2. 【表演强度与情绪控制】默认影视剧真实表演、克制写实；禁止无依据出现流泪、脸红、
 *    眼睛发光、身体颤抖等强烈生理反应——只有剧本或当前镜头明确写出时才允许。
 *
 * 判定口径：
 * - 抽象情绪词出现在「画面描述」里 = 违规（应改成可拍的动作/表情）。
 * - 强烈生理反应出现在提示词里、但原文没写 = 模型擅自视觉化 = 违规。
 * - 台词原文（引号内）不参与判定——对白必须一字不改，情绪词写在台词里是剧本的事。
 */

/** 抽象情绪词：不能直接当画面描述，必须外化成动作/表情/镜头内容。 */
const ABSTRACT_EMOTION_WORDS = [
  '悲伤', '愤怒', '绝望', '压迫感', '恐惧', '惊恐', '喜悦', '狂喜', '痛苦', '痛苦万分',
  '焦虑', '欣慰', '失望', '委屈', '威严', '紧张', '的气氛', '氛围感', '情绪崩溃',
  '内心挣扎', '情绪复杂', '五味杂陈', '心如刀割', '悲痛欲绝', '怒不可遏', '恐惧万分',
  '落寞', '孤寂', '凄凉', '肃杀', '压抑', '沉重感', '宿命感', '无力感', '挫败感',
] as const

/**
 * 强烈生理反应：剧本没写就不许出现。
 * 逐条对应规范里点名的禁止项。
 */
const UNGROUNDED_REACTION_WORDS = [
  '流泪', '眼泪滑落', '眼泪流下', '落泪', '泪水', '眼眶泛红', '眼眶发红', '眼泛泪光',
  '脸部发红', '脸涨红', '脸红', '耳朵发红', '耳根发红',
  '眼睛发光', '瞳孔发光', '瞳孔异常发光', '眼神光效', '眼里闪着光', '目光如炬',
  '脸部异常高光', '面部高光',
  '身体颤抖', '浑身颤抖', '发抖', '嘴唇颤抖', '嘴唇剧烈颤抖', '声音颤抖',
  '青筋暴起', '青筋凸起', '夸张皱眉', '夸张瞪眼', '夸张张嘴', '夸张哭泣', '失声痛哭',
] as const

/** 引号内容：台词原文不参与画面描述合规判定。 */
const QUOTED_TEXT_RE = /「[^」]*」|“[^”]*”|"[^"]*"|『[^』]*』/g

export interface DescriptionComplianceHit {
  /** 命中的词 */
  word: string
  /** 类别：抽象情绪词 / 无依据的强烈生理反应 */
  kind: 'abstract_emotion' | 'ungrounded_reaction'
  /** 命中位置（已剥离引号内容后的下标） */
  index: number
}

/** 剥离台词引号内容，避免把剧本台词里的情绪词误判成画面描述。 */
export function stripQuotedDialogue(value: unknown): string {
  return String(value ?? '').replace(QUOTED_TEXT_RE, (match) => '　'.repeat(match.length))
}

/** 检出画面描述里的抽象情绪词。 */
export function findAbstractEmotionWords(value: unknown): DescriptionComplianceHit[] {
  const text = stripQuotedDialogue(value)
  const hits: DescriptionComplianceHit[] = []
  for (const word of ABSTRACT_EMOTION_WORDS) {
    const index = text.indexOf(word)
    if (index >= 0) hits.push({ word, kind: 'abstract_emotion', index })
  }
  return hits
}

/**
 * 检出「提示词写了、但原文没写」的强烈生理反应。
 *
 * @param output 生成的提示词/画面描述（要检查的产出）
 * @param source 剧本原文或分镜描述（依据来源），可传多段
 */
export function findUngroundedReactions(
  output: unknown,
  source: Array<unknown> | unknown,
): DescriptionComplianceHit[] {
  const text = stripQuotedDialogue(output)
  const sources = (Array.isArray(source) ? source : [source])
    .map(item => String(item ?? ''))
    .join('\n')
  const hits: DescriptionComplianceHit[] = []
  for (const word of UNGROUNDED_REACTION_WORDS) {
    if (!text.includes(word)) continue
    // 原文已明写 → 有依据，放行
    if (sources.includes(word)) continue
    hits.push({ word, kind: 'ungrounded_reaction', index: text.indexOf(word) })
  }
  return hits
}

/** 一次性检出两类问题，供审核与落库前校验使用。 */
export function inspectDescriptionCompliance(
  output: unknown,
  source: Array<unknown> | unknown,
): DescriptionComplianceHit[] {
  return [
    ...findAbstractEmotionWords(output),
    ...findUngroundedReactions(output, source),
  ]
}

/**
 * 生成端约束文案：写进提示词生成规则，让模型从源头不产出违规描述。
 * 单独导出便于测试守住文案不被删。
 */
export const DESCRIPTION_COMPLIANCE_RULES = [
  '- 画面描述只用「名词+动词」写可拍的具体内容：谁做了什么动作、表情如何变化、镜头里有什么。禁止写「悲伤」「愤怒」「绝望」「压迫感」「氛围感」这类抽象情绪词或文学化描写，情绪必须外化为动作、表情、视线、停顿和身体姿态。',
  '- 表演强度默认「自然克制」的影视剧真实表演，不做夸张动画式表演。',
  '- 禁止无依据添加强烈生理反应：流泪、眼泪滑落、眼眶泛红、脸红、耳朵发红、眼睛发光、瞳孔异常发光、眼神光效、脸部异常高光、身体颤抖、嘴唇剧烈颤抖、青筋暴起、夸张皱眉、夸张瞪眼、夸张张嘴、夸张哭泣——只有剧本原文或当前镜头描述里明确写出该表现时才允许写进提示词。',
  '- 情绪的克制写法：悲伤只写眼神与眉眼的轻微变化和动作放缓；愤怒只写目光、下颌和身体姿态变化；紧张只写呼吸、停顿、手部动作与眼神变化；威严只写站姿、头部姿态、目光与声音；委屈只写短暂的眼神变化与克制的面部表情。',
] as const

/** 允许的强烈生理反应白名单说明：原文写了就放行。 */
export const REACTION_GROUNDING_NOTE =
  '强烈生理反应以剧本原文/分镜描述为唯一依据：原文写了就允许，原文没写而提示词自行添加即为违规。'
