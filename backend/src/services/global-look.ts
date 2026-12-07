/**
 * 全局光影色调（纯函数，无数据库依赖）
 *
 * 依据【输出结束后必须提供 · 全局光影色调】：
 * 先依据本集剧本的时间（日/夜）、场景（内/外）、天气与整体氛围选定一套光影色调，全片统一沿用。
 * 输出只写选定的关键词，不写氛围说明，不写光线如何打在人物或物体上，不描述具体场景。
 * 格式：【全局光影色调】：色调；光线质感；光线方向；特殊光效。
 *
 * 以及【最高优先级规则 13】：光影色调统一由全局光影色调控制，不在单个镜头内单独描述。
 */

/** 色调词库（直接选用） */
export const TONE_WORDS = [
  '中性白', '冷白', '冷灰', '冷蓝', '暖金', '暖黄', '暖橙', '低饱和冷调', '低饱和暖调',
] as const

/** 光线质感词库 */
export const TEXTURE_WORDS = [
  '柔光', '硬光', '漫反射', '高反差硬光', '柔和散射',
] as const

/** 光线方向词库 */
export const DIRECTION_WORDS = [
  '侧逆光', '正侧光', '顶光', '底光', '蝴蝶光', '逆光剪影',
] as const

/** 特殊光效词库 */
export const EFFECT_WORDS = [
  '轮廓光', '发丝光', '边缘光', '空气感光尘', '眼神光',
] as const

export type ToneWord = typeof TONE_WORDS[number]
export type TextureWord = typeof TEXTURE_WORDS[number]
export type DirectionWord = typeof DIRECTION_WORDS[number]
export type EffectWord = typeof EFFECT_WORDS[number]

export interface GlobalLook {
  /** 色调 */
  tone: ToneWord | ''
  /** 光线质感 */
  texture: TextureWord | ''
  /** 光线方向 */
  direction: DirectionWord | ''
  /** 特殊光效（可多选，逗号分隔存储） */
  effects: EffectWord[]
}

export const EMPTY_GLOBAL_LOOK: GlobalLook = {
  tone: '',
  texture: '',
  direction: '',
  effects: [],
}

/** 场景时间 → 推荐色调与光线方向（供选定时参考，不是硬约束） */
const TIME_PRESETS: ReadonlyArray<{
  pattern: RegExp
  tone: ToneWord
  texture: TextureWord
  direction: DirectionWord
  effects: EffectWord[]
}> = [
  { pattern: /深夜|夜|子时|凌晨|夜间/, tone: '冷蓝', texture: '高反差硬光', direction: '侧逆光', effects: ['轮廓光', '边缘光'] },
  { pattern: /黄昏|傍晚|落日|日落|夕阳|暮/, tone: '暖金', texture: '柔光', direction: '侧逆光', effects: ['发丝光', '空气感光尘'] },
  { pattern: /清晨|黎明|拂晓|晨/, tone: '低饱和冷调', texture: '柔和散射', direction: '正侧光', effects: ['空气感光尘'] },
  { pattern: /正午|中午|白天|日间|午后/, tone: '中性白', texture: '硬光', direction: '顶光', effects: [] },
  { pattern: /阴|雨|雪|雾|霾/, tone: '冷灰', texture: '漫反射', direction: '顶光', effects: [] },
]

/** 室内场景倾向柔光、室外倾向硬光（仅在时间预设没命中时兜底） */
const INDOOR_RE = /室内|屋内|房间|厅|堂|殿|屋|舱|车厢|店内|铺内/
const OUTDOOR_RE = /室外|户外|野外|街|广场|山坡|桥|巷|野|荒|原|林|山|河|海/

/**
 * 依据时间（日/夜）、场景（内/外）、天气推荐一套全局光影色调。
 * 只做确定性推荐，最终由用户或导演确认；推荐结果必须全部落词库。
 */
export function recommendGlobalLook(input: {
  time?: string | null
  location?: string | null
  weather?: string | null
}): GlobalLook {
  const time = String(input.time ?? '')
  const location = String(input.location ?? '')
  const weather = String(input.weather ?? '')
  const combined = `${time} ${location} ${weather}`

  // 天气优先（雨雪雾会压过时间）
  const weatherPreset = TIME_PRESETS.find(preset => preset.pattern.test(weather))
  const timePreset = TIME_PRESETS.find(preset => preset.pattern.test(combined))
  const preset = weatherPreset || timePreset

  if (preset) {
    return {
      tone: preset.tone,
      texture: indoorOutdoorTexture(location) || preset.texture,
      direction: preset.direction,
      effects: [...preset.effects],
    }
  }

  // 兜底：室内柔光 / 室外硬光
  return {
    tone: '中性白',
    texture: indoorOutdoorTexture(location) || '柔光',
    direction: '正侧光',
    effects: [],
  }
}

function indoorOutdoorTexture(location: string): TextureWord | '' {
  if (INDOOR_RE.test(location)) return '柔光'
  if (OUTDOOR_RE.test(location)) return '硬光'
  return ''
}

/** 校验并归一化：不在词库里的词一律丢弃，避免自由文本污染全片色调。 */
export function normalizeGlobalLook(value: unknown): GlobalLook {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const pick = <T extends string>(words: readonly T[], input: unknown): T | '' => {
    const text = String(input ?? '').trim()
    return (words as readonly string[]).includes(text) ? (text as T) : ''
  }
  const effectsInput = Array.isArray(raw.effects) ? raw.effects : String(raw.effects ?? '').split(/[，,、；;\s]+/)
  const effects = [...new Set(
    effectsInput.map(item => String(item ?? '').trim())
      .filter(item => (EFFECT_WORDS as readonly string[]).includes(item)) as EffectWord[],
  )]
  return {
    tone: pick(TONE_WORDS, raw.tone),
    texture: pick(TEXTURE_WORDS, raw.texture),
    direction: pick(DIRECTION_WORDS, raw.direction),
    effects,
  }
}

/** 是否已选定（至少有色调与质感）。 */
export function hasGlobalLook(look: GlobalLook | null | undefined): boolean {
  return Boolean(look && look.tone && look.texture)
}

/**
 * 输出【全局光影色调】字段文本。
 * 格式：色调；光线质感；光线方向；特殊光效（只写关键词，不写氛围说明）。
 */
export function formatGlobalLook(look: GlobalLook | null | undefined): string {
  if (!look) return ''
  const parts = [
    look.tone || '未选定',
    look.texture || '未选定',
    look.direction || '未选定',
    look.effects.length ? look.effects.join('、') : '无',
  ]
  return `【全局光影色调】：${parts.join('；')}`
}

/**
 * 注入提示词的约束文案：全片统一、不在单镜描述。
 */
export const GLOBAL_LOOK_RULES = [
  '全片光影色调统一由下方【全局光影色调】控制，四个维度只沿用已选定的关键词，不得在【画面调度】或时间帧里另写色调、光线质感、光线方向或特殊光效。',
  '不得写光线如何打在人物或物体上（不写「光从左侧打在他脸上」这类），也不写氛围说明；光影只由全局色调决定。',
] as const

/** 逐镜光影描述的禁用模式：用于审核拦截「在单镜内单独描述光影色调」。 */
const PER_SHOT_LIGHTING_PATTERNS: readonly RegExp[] = [
  /(?:色调|色温|色彩|冷暖)[^，。；]{0,10}?(?:偏|呈|为|是|转为|变成|带着|染上)/,
  /(?:暖金|暖黄|暖橙|冷白|冷灰|冷蓝|中性白|低饱和冷调|低饱和暖调)[^，。；]{0,8}?(?:光|色调|色温|调子)/,
  /(?:柔光|硬光|漫反射|高反差硬光|柔和散射)[^，。；]{0,6}?(?:打|照|洒|落|铺|映|笼|罩|投)/,
  /(?:侧逆光|正侧光|顶光|底光|蝴蝶光|逆光剪影)[^，。；]{0,8}?(?:从|自|由|打|照|洒|落|投|射)/,
  /(?:轮廓光|发丝光|边缘光|空气感光尘|眼神光)[^，。；]{0,6}?(?:勾勒|勾出|打|照|映|落|洒|浮现|亮起)/,
  /(?:光|光线)[^，。；]{0,8}?(?:从|自|由)[^，。；]{0,8}?(?:打|照|洒|落|投|射|照在|打在)/,
]

export interface PerShotLightingHit {
  /** 命中的原文片段 */
  text: string
  /** 命中的模式序号 */
  patternIndex: number
}

/**
 * 检出「在单个镜头内单独描述光影色调」的写法。
 * 只认明确的光影描述，不误伤「灯光」「火光」这类道具/场景名词。
 */
export function findPerShotLighting(value: unknown): PerShotLightingHit[] {
  const text = String(value ?? '')
  if (!text) return []
  const hits: PerShotLightingHit[] = []
  PER_SHOT_LIGHTING_PATTERNS.forEach((pattern, patternIndex) => {
    for (const match of text.matchAll(new RegExp(pattern.source, 'g'))) {
      hits.push({ text: match[0], patternIndex })
    }
  })
  return hits
}
