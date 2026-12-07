/**
 * 剧本风格档位：主风格（单选）+ 小风格（可叠加）。
 *
 * 设计约束：
 * - 默认不注入。项目未显式选择时，剧本链路行为与接入前完全一致。
 * - 风格只影响节奏、密度、语域与骨架；不得改写原文事实与逐字对白。
 * - **不规定画幅**。横屏/竖屏是拍摄与分发决策，归 `dramas.aspect_ratio` 与视频层；
 *   同一份剧本必须能同时拍成横屏和竖屏。
 * - 主风格只选 1 种（情绪承诺唯一）；小风格可叠加 0–3 种，提供质感与题材外壳。
 * - 小风格与主风格不重复建档：「悬疑」是主风格，「推理」是小风格（可叠加到任意主风格上，
 *   如推理喜剧、推理恐怖；主风格选悬疑时叠加推理 = 纯本格推理）。
 * - 同一题材关键词只归属一个小风格，避免一个题材自动叠加两项（如「末世」不同时属于科幻）。
 * - 校验全部为确定性规则，产出 warning，不阻断保存。
 *
 * 分层注入：
 * - D0 剧本导演预演只吃「情绪承诺 / 冲突形态 / 节奏 / 集尾落点」——骨架层，不含台词硬指标；
 * - 剧本改写吃全量（骨架 + 台词字数与语速）。
 */
import type { ScriptAdaptationIssue } from './script-adaptation.js'

export type ScriptEmotionPromise = 'comedy' | 'comeback' | 'mystery' | 'horror'
export type ScriptDialogueDensity = 'dense' | 'action' | 'mixed'

export interface ScriptMainStyle {
  id: string
  label: string
  emotion: ScriptEmotionPromise
  emotionLabel: string
  /** 叙事气质：影响对白长度、潜台词比例与动作描写密度 */
  tone: string
  /** 钩子必须落在前 N 拍内兑现 */
  hookBeats: number
  /** 语域：影响用词、称呼与句式 */
  register: string
  density: ScriptDialogueDensity
  densityLabel: string
  /** 台词折算语速（字/秒） */
  charsPerSecond: number
  /** 单句台词上限（字）；超过应在边界处切断，不在句中切 */
  maxCharsPerLine: number
  /** 单元制时长（秒）；null 表示不分单元 */
  unitSeconds: number | null
  /** 冲突形态：决定每场戏的对抗方式 */
  conflictShape: string
  /** 集尾落点：决定集末停在哪一类信息上 */
  endingStyle: string
  /** 节奏档位：决定场次内部的信息推进速度 */
  pacing: string
  /** 骨架层硬约束：只进 D0，不进台词层 */
  skeletonRules: string[]
  /** 原文不支持情绪承诺时的降级路径（不改原文事实） */
  fallback: string
  /** 命中这些题材关键词时自动采用（仅在没有显式选择时生效） */
  genreKeywords: string[]
}

export interface ScriptSubStyle {
  id: string
  label: string
  /** 一句话质感声明，进注入段落 */
  flavor: string
  /** 对写作的具体约束 */
  constraints: string[]
  /** 命中这些题材关键词时自动叠加（仅在没有显式选择时生效） */
  genreKeywords: string[]
}

/** 主风格：只选 1 种。 */
export const SCRIPT_MAIN_STYLES: readonly ScriptMainStyle[] = [
  {
    id: 'comedy',
    label: '喜剧',
    emotion: 'comedy',
    emotionLabel: '喜剧爽',
    tone: '一本正经地荒诞，错位密集',
    hookBeats: 3,
    register: '现代口语；允许网络梗但不生造',
    density: 'dense',
    densityLabel: '密集对话型',
    charsPerSecond: 5,
    maxCharsPerLine: 30,
    unitSeconds: null,
    conflictShape: '错位反差：认真的人遇到荒谬的事，越解释越乱',
    endingStyle: '停在「误会升级到新高度」的位置',
    pacing: '每场至少一个包袱，笑点不靠旁白解释',
    skeletonRules: [
      '每场必须有一个错位：人物的认真程度与处境的荒谬程度成反比。',
      '代价必须可挽回：丢脸、误会、破财可以，死与永久失去不行。',
      '人物不得自嘲解围；笑点来自处境，不来自角色抖机灵。',
    ],
    fallback: '原文若以悲剧收束，改由「代价错位」处理：让代价落在配角或只造成尴尬，主角全身而退。',
    genreKeywords: ['喜剧', '沙雕', '搞笑', '轻喜'],
  },
  {
    id: 'comeback',
    label: '逆袭',
    emotion: 'comeback',
    emotionLabel: '逆袭爽',
    tone: '爽感直给，反转前置',
    hookBeats: 3,
    register: '按题材时代决定；不写现代网词进古装',
    density: 'dense',
    densityLabel: '密集对话型',
    charsPerSecond: 4.5,
    maxCharsPerLine: 35,
    unitSeconds: null,
    conflictShape: '地位差碾压：先被轻视，再用实力或身份当场反制',
    endingStyle: '停在「反制刚生效、对方还没反应过来」的位置',
    pacing: '受辱—蓄力—反制三段压紧，不留缓冲',
    skeletonRules: [
      '开场必须让主角处于被低估的位置，且低估来自他人而非主角自述。',
      '反制必须当场兑现，不得延到下一集；反制手段要具体到可拍的动作或一句话。',
      '受辱与反制之间不超过一场戏，不插入长铺垫。',
    ],
    fallback: '原文若开局即优势，改由「主角误解局势」制造落差：让他先按错误判断行动并吃亏，再自行纠正。',
    genreKeywords: ['逆袭', '爽剧', '废柴', '打脸'],
  },
  {
    id: 'mystery',
    label: '悬疑',
    emotion: 'mystery',
    emotionLabel: '悬疑智斗',
    tone: '抽丝剥茧，信息克制',
    hookBeats: 6,
    register: '按题材时代决定；线索表述必须可验证',
    density: 'mixed',
    densityLabel: '混合型',
    charsPerSecond: 4,
    maxCharsPerLine: 40,
    unitSeconds: null,
    conflictShape: '暗流试探：双方都在藏信息，靠提问与回避交锋',
    endingStyle: '停在「新证据推翻了刚建立的结论」的位置',
    pacing: '每场只交付一条有效线索，禁止一次说清',
    skeletonRules: [
      '每场只交付一条有效线索，且必须可被观众看见或听见。',
      '禁止用旁白或内心OS直接告知真相；真相只能由证据与对话推出。',
      '每一次推断都要能被后续证据推翻或证实，不留悬而不决的伪线索。',
    ],
    fallback: '原文若已明示真相，改由「信息差」处理：让配角或对手先掌握真相，主角在追问中逐步逼近。',
    genreKeywords: ['悬疑', '推理', '刑侦', '谍战'],
  },
  {
    id: 'horror',
    label: '恐怖',
    emotion: 'horror',
    emotionLabel: '恐惧爽',
    tone: '冷峻短句，留白压迫',
    hookBeats: 4,
    register: '按题材时代决定；不写解释性台词',
    density: 'action',
    densityLabel: '动作叙事型',
    charsPerSecond: 4,
    maxCharsPerLine: 30,
    unitSeconds: null,
    conflictShape: '规则压迫：异常有固定规矩，违反即付代价',
    endingStyle: '停在「规则被违反、后果刚开始」的位置',
    pacing: '缓慢逼近，异常每次只多露一点',
    skeletonRules: [
      '异常每次只多露一点，不得一次展示全貌。',
      '恐怖来自具体规则而非氛围词：写清「什么情况下会发生什么」。',
      '禁止用旁白解释异常来历；来历留白或由角色推测。',
    ],
    fallback: '原文若无超自然设定，改由「人为压迫」处理：让威胁来自可解释的人为安排，但信息逐步收紧。',
    genreKeywords: ['恐怖', '惊悚', '诡异', '规则怪谈', '无限流'],
  },
]

/** 小风格：可叠加 0–3 种。 */
export const SCRIPT_SUB_STYLES: readonly ScriptSubStyle[] = [
  {
    id: 'rebirth',
    label: '重生',
    flavor: '信息差碾压：主角已知结局，对方按原剧本行动',
    constraints: ['前世信息压缩成动作或道具，不写长段回忆。', '每次利用前世信息都要付出一个可见代价。'],
    genreKeywords: ['重生', '前世', '回到过去'],
  },
  {
    id: 'transmigration',
    label: '穿越',
    flavor: '异世规则差异：主角用旧世界的常识解新世界的题',
    constraints: [
      '穿越者身份不靠旁白交代，靠他对本地常识的误判与被纠正显出来。',
      '本地规则必须先立后破：先让观众看见规则怎么运转，再让主角利用或违反它。',
    ],
    genreKeywords: ['穿越', '穿书', '魂穿', '快穿'],
  },
  {
    id: 'deduction',
    label: '推理',
    flavor: '证据链可复盘：观众跟着排除，而不是被告知答案',
    constraints: [
      '每条线索都要留下可回查的物证或证词，禁止靠角色直觉直接说出结论。',
      '排除法必须写出排除过程：谁被排除、凭什么、下一个怀疑对象是谁。',
    ],
    genreKeywords: ['推理', '本格', '探案'],
  },
  {
    id: 'family',
    label: '家庭',
    flavor: '烟火气：矛盾日常化，吵架要有具体由头',
    constraints: ['矛盾必须落到具体物件或金额（钱、房、孩子、药）。', '不写「你们都不理解我」这类空转台词。'],
    genreKeywords: ['家庭', '伦理', '婆媳', '亲情'],
  },
  {
    id: 'workplace',
    label: '职场',
    flavor: '利益说话：输赢可量化',
    constraints: ['每次交锋都要有可核对的事实（数字、合同、记录）。', '不写「我一定会努力」这类无信息台词。'],
    genreKeywords: ['职场', '商战', '创业'],
  },
  {
    id: 'romance',
    label: '情感',
    flavor: '越在乎越不说：误会与骄傲制造分离',
    constraints: ['情绪升温必须靠动作或停顿，不得靠旁白点破。', '每场只推进一层关系，不一次说穿。'],
    genreKeywords: ['言情', '虐恋', '情感', '爱情'],
  },
  {
    id: 'ancient',
    label: '古装',
    flavor: '古装语域：称谓与器物按形制',
    constraints: ['严禁现代网词（如「稳了/拿捏/搞定」）。', '称谓、器物、官制按时代形制，不混搭。'],
    genreKeywords: ['古装', '权谋', '宫斗', '古风'],
  },
  {
    id: 'wuxia',
    label: '武侠',
    flavor: '恩怨分明：文戏短，交手快',
    constraints: ['招式与兵器名用传统说法。', '恩怨当场了结，不留隔场口角。'],
    genreKeywords: ['武侠', '江湖', '门派'],
  },
  {
    id: 'xuanhuan',
    label: '玄幻',
    flavor: '境界说话：修为差距即话语权',
    constraints: ['境界、功法、法宝用传统命名。', '每场推进一次修为或获得一件资源。'],
    genreKeywords: ['玄幻', '修真', '修仙'],
  },
  {
    id: 'scifi',
    label: '科幻',
    flavor: '设定先行：技术名词克制使用',
    constraints: ['技术名词不堆砌，必要时用动作演示。', '设定一旦给出就必须自洽，不中途改规则。'],
    genreKeywords: ['科幻', '赛博', '异能'],
  },
  {
    id: 'apocalypse',
    label: '末世',
    flavor: '生存账本：物资、时间与人数都可数，短缺即冲突',
    constraints: [
      '物资与时间必须可计数（几罐、几小时、几个人），不写「资源紧张」这类概括。',
      '威胁不靠气氛词，靠具体缺口：缺什么、缺多少、谁先撑不住。',
    ],
    genreKeywords: ['末世', '丧尸', '末日'],
  },
  {
    id: 'wasteland',
    label: '废土',
    flavor: '秩序崩塌后的交易规则：没有机构，只有交换与掠夺',
    constraints: [
      '冲突用交易条款表达（换什么、拿什么抵押），不写抽象的「弱肉强食」。',
      '旧世界的制度名词只作为遗迹出现，不作为仍在运转的规则。',
    ],
    genreKeywords: ['废土', '辐射'],
  },
  {
    id: 'interstellar',
    label: '星际',
    flavor: '距离与延迟：通讯、补给与援军都要算上航程',
    constraints: [
      '决策必须考虑通讯延迟与航程时间，不写「立刻联系」「马上赶到」。',
      '舰船、殖民地与轨道站按层级说话，权限来自位置与资源。',
    ],
    genreKeywords: ['星际', '太空', '机甲', '星舰'],
  },
  {
    id: 'expedition',
    label: '探险',
    flavor: '未知地形：目标是找东西，风险逐段递增',
    constraints: [
      '每场必须推进一段路程或揭开一层地形，风险等级逐场上升，不回退。',
      '队伍内部的分歧要落在路线与分工上，不写抽象的「意见不合」。',
    ],
    genreKeywords: ['探险', '冒险', '寻宝', '探秘'],
  },
  {
    id: 'campus',
    label: '校园',
    flavor: '少年心事：面子与好感之间的别扭',
    constraints: ['不写成人化台词。', '情绪不铺垫成段，靠片段快切。'],
    genreKeywords: ['校园', '青春', '学院'],
  },
  {
    id: 'healing',
    label: '治愈',
    flavor: '没有反派：难题来自处境与性格',
    constraints: ['不设反派，不写恶意阻挠。', '允许安静段落，动作与环境承担情绪。'],
    genreKeywords: ['治愈', '日常', '温情', '美食'],
  },
  {
    id: 'unit_15s',
    label: '15 秒单元',
    flavor: '单元卡点：每 15 秒一个反转',
    constraints: ['必须写单元行「### U编号 | 功能：… | 情绪：…」，编号从 U01 连续。', '每单元末必须留钩子。'],
    genreKeywords: ['15秒', '15 秒', '单元卡', '红果'],
  },
]

const MAIN_BY_ID = new Map(SCRIPT_MAIN_STYLES.map(item => [item.id, item]))
const SUB_BY_ID = new Map(SCRIPT_SUB_STYLES.map(item => [item.id, item]))

/** 旧预设 id → 主风格 id。存量 metadata 仍可解析。 */
const LEGACY_MAIN_IDS: Record<string, string> = {
  short_15s: 'comeback',
  comeback_shuang: 'comeback',
  vertical_shuang: 'comeback',
  rebirth_revenge: 'comeback',
  mystery_reasoning: 'mystery',
  horizontal_suspense: 'mystery',
  republic_espionage: 'mystery',
  ancient_scheme: 'mystery',
  wuxia_jianghu: 'comeback',
  dark_folklore: 'horror',
  infinite_rules: 'horror',
  urban_romance: 'comeback',
  family_ethics: 'comeback',
  workplace_war: 'comeback',
  xuanhuan_ascend: 'comeback',
  scifi_apocalypse: 'horror',
  campus_youth: 'comedy',
  healing_daily: 'comedy',
  light_comedy: 'comedy',
}

export const MAX_SUB_STYLES = 3

export function getScriptMainStyle(id: string): ScriptMainStyle | null {
  const key = String(id || '').trim()
  return MAIN_BY_ID.get(key) || MAIN_BY_ID.get(LEGACY_MAIN_IDS[key] || '') || null
}

export function getScriptSubStyle(id: string): ScriptSubStyle | null {
  return SUB_BY_ID.get(String(id || '').trim()) || null
}

function parseMetadata(raw: unknown): Record<string, unknown> {
  if (!raw) return {}
  if (typeof raw === 'object') return raw as Record<string, unknown>
  try {
    const parsed = JSON.parse(String(raw))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

export interface ScriptStyleSource {
  genre?: string | null
  style?: string | null
  metadata?: string | null
}

/** 读出显式选择：主风格 id + 小风格 id 数组；未选择返回 null，显式关闭返回 { main: 'none', subs: [] }。 */
export function readScriptStyleSelection(metadata: unknown): { main: string | null; subs: string[] } {
  const parsed = parseMetadata(metadata)
  // 兼容旧字段 scriptStylePreset（已改名为 scriptStyleMain）
  const main = typeof parsed.scriptStyleMain === 'string'
    ? parsed.scriptStyleMain.trim()
    : (typeof parsed.scriptStylePreset === 'string' ? parsed.scriptStylePreset.trim() : '')
  const subs = Array.isArray(parsed.scriptStyleSubs)
    ? parsed.scriptStyleSubs.map(item => String(item || '').trim()).filter(Boolean)
    : []
  return { main: main || null, subs }
}

export interface ResolvedScriptStyle {
  main: ScriptMainStyle | null
  subs: ScriptSubStyle[]
  /** 是否由 genre 推断而来（false 表示显式选择） */
  inferred: boolean
}

/**
 * 解析项目应采用的风格档位。
 * 优先级：metadata 显式选择 > genre 关键词推断 > 不注入。
 * scriptStyleMain === 'none' 表示显式关闭。
 */
export function resolveScriptStyle(input: ScriptStyleSource | null | undefined): ResolvedScriptStyle {
  const empty: ResolvedScriptStyle = { main: null, subs: [], inferred: false }
  if (!input) return empty
  const selection = readScriptStyleSelection(input.metadata)
  if (selection.main === 'none') return empty
  const explicitSubs = selection.subs

  if (selection.main) {
    const main = getScriptMainStyle(selection.main)
    if (main) {
      // 未知小风格 id 一律丢弃（不猜），已知项截到上限
      const subs = explicitSubs.map(getScriptSubStyle).filter((item): item is ScriptSubStyle => Boolean(item)).slice(0, MAX_SUB_STYLES)
      return { main, subs, inferred: false }
    }
  }

  const genre = String(input.genre || '').trim()
  if (!genre) return empty
  const main = SCRIPT_MAIN_STYLES.find(item => item.genreKeywords.some(keyword => genre.includes(keyword))) || null
  if (!main) return empty
  const subs = SCRIPT_SUB_STYLES
    .filter(item => item.genreKeywords.some(keyword => genre.includes(keyword)))
    .slice(0, MAX_SUB_STYLES)
  return { main, subs, inferred: true }
}

/** 兼容旧调用点：只要主风格。 */
export function resolveScriptStylePreset(input: ScriptStyleSource | null | undefined): ScriptMainStyle | null {
  return resolveScriptStyle(input).main
}

/** D0 骨架层段落：只给情绪承诺、冲突形态、节奏、集尾落点，不含台词硬指标。 */
export function renderScriptStyleSkeleton(resolved: ResolvedScriptStyle): string {
  if (!resolved.main) return ''
  const main = resolved.main
  const lines = [
    '## 本集叙事风格档位（系统注入，D0 骨架层）',
    `- 主风格：${main.label}（${main.emotionLabel}，只此一种，不要混搭）`,
    `- 叙事气质：${main.tone}`,
    `- 冲突形态：${main.conflictShape}`,
    `- 节奏：${main.pacing}`,
    `- 集尾落点：${main.endingStyle}`,
    `- 开场钩子：前 ${main.hookBeats} 拍内必须兑现`,
  ]
  if (resolved.subs.length) {
    lines.push(`- 叠加小风格：${resolved.subs.map(item => `${item.label}（${item.flavor}）`).join('；')}`)
    for (const sub of resolved.subs) {
      for (const constraint of sub.constraints) lines.push(`  · ${sub.label}：${constraint}`)
    }
  }
  lines.push(
    '骨架硬规则：',
    ...main.skeletonRules.map((rule, index) => `${index + 1}. ${rule}`),
    `${main.skeletonRules.length + 1}. 风格只决定 Beat 编排、冲突形态与集尾落点；原文事实、人物关系与因果链不得改写。`,
    `${main.skeletonRules.length + 2}. 原文不支持该情绪承诺时按降级路径处理：${main.fallback}`,
    `${main.skeletonRules.length + 3}. 不要为横屏或竖屏改变写法：D0 只规划叙事，不写景别、构图与画幅。`,
  )
  return lines.join('\n')
}

/** 剧本改写层段落：骨架 + 台词硬指标。 */
export function renderScriptStyleBrief(resolved: ResolvedScriptStyle): string {
  if (!resolved.main) return ''
  const main = resolved.main
  const unit = main.unitSeconds
  const rules = [
    `1. 单句台词不超过 ${main.maxCharsPerLine} 字；超过就在${unit ? '单元' : '场次'}边界处切断，不在句中切。`,
    `2. 台词按 ${main.charsPerSecond} 字/秒折算时长；${unit ? `每个 ${unit} 秒单元内台词折算不得超过 ${unit} 秒，其余时间必须是动作节拍。` : '同一时间窗口内不要堆叠超出可拍时长的台词。'}`,
    `3. 开场钩子必须在前 ${main.hookBeats} 拍内兑现${unit ? '，且第 1 单元必须出现对白' : ''}。`,
    unit
      ? `4. 每单元末必须留钩子：台词、动作或物证状态三者之一；单元用「### U编号 | 功能：… | 情绪：…」标记，不写秒数，不写镜头语言。`
      : '4. 每场结束必须留钩子：台词、动作或物证状态三者之一。',
    '5. 风格只调整节奏、密度与语域；原文事实、人物关系与逐字对白不得改写。',
    '6. 不要为横屏或竖屏改变写法：剧本只写戏，不写景别、构图与画幅；同一份剧本要能同时拍成横屏和竖屏。',
  ]
  const lines = [
    '## 本集剧本风格档位（系统注入）',
    `- 主风格：${main.label}（${main.id}）`,
    `- 情绪承诺：${main.emotionLabel}（只此一种，不要混搭）`,
    `- 叙事气质：${main.tone}`,
    `- 语域：${main.register}`,
    `- 对白密度：${main.densityLabel}`,
    `- 冲突形态：${main.conflictShape}`,
    `- 节奏：${main.pacing}`,
    `- 集尾落点：${main.endingStyle}`,
    unit ? `- 体量：${unit} 秒单元制` : '- 体量：不按单元划分，按场次自然推进',
  ]
  if (resolved.subs.length) {
    lines.push(`- 叠加小风格：${resolved.subs.map(item => item.label).join('、')}`)
    for (const sub of resolved.subs) {
      for (const constraint of sub.constraints) lines.push(`  · ${sub.label}：${constraint}`)
    }
  }
  lines.push(
    '硬规则：',
    ...rules,
    `降级路径：${main.fallback}`,
    '优先级：原文文风与逐字对白 > 风格档位。两者冲突时保留原文事实与台词，只调整节奏、密度与语域。',
  )
  return lines.join('\n')
}

const UNIT_HEADER_RE = /^#{1,4}\s*U\s*(\d+)\b(.*)$/i
const SCENE_HEADER_RE = /^#{1,4}\s*S\s*\d+\b/i
const ACTION_LINE_RE = /^\s*[△▲]\s*\S/
const SPEAKER_LINE_RE = /^\s*(?:@)?([一-龥A-Za-z0-9·]{1,16})\s*(?:[（(][^）)]*[）)])?\s*[：:]\s*(\S.*)$/

function spokenChars(value: string): number {
  return String(value || '').replace(/[\s，。！？；：、,.!?;:"'“”‘’（）()【】\[\]—…·]/g, '').length
}

interface UnitBlock {
  index: number
  header: string
  lines: string[]
}

/** 把剧本切成单元块；没有单元行时整篇视为一个匿名块。场景头不计入任何单元。 */
function splitUnits(script: string): { units: UnitBlock[]; hasUnitHeaders: boolean } {
  const lines = String(script || '').split(/\r?\n/)
  const units: UnitBlock[] = []
  let current: UnitBlock | null = null
  for (const line of lines) {
    if (SCENE_HEADER_RE.test(line)) {
      current = null
      continue
    }
    const match = line.match(UNIT_HEADER_RE)
    if (match) {
      current = { index: Number(match[1]), header: line.trim(), lines: [] }
      units.push(current)
      continue
    }
    if (!current) {
      current = { index: 0, header: '', lines: [] }
      units.push(current)
    }
    current.lines.push(line)
  }
  const kept = units.filter(unit => unit.index > 0 || unit.lines.some(line => line.trim()))
  return { units: kept, hasUnitHeaders: kept.some(unit => unit.index > 0) }
}

function styleIssue(ruleId: string, message: string, evidence: string, action: string): ScriptAdaptationIssue {
  return { ruleId, severity: 'warning', message, evidence, action }
}

/** 风格档位的确定性校验；全部为 warning，不阻断保存。 */
export function validateScriptStyle(script: string, resolved: ResolvedScriptStyle): ScriptAdaptationIssue[] {
  const issues: ScriptAdaptationIssue[] = []
  const main = resolved.main
  const text = String(script || '')
  if (!main || !text.trim()) return issues

  const { units, hasUnitHeaders } = splitUnits(text)
  const unitSub = resolved.subs.find(sub => sub.id === 'unit_15s')
  const needsUnit = main.unitSeconds !== null || Boolean(unitSub)
  // 有效单元时长：主风格自带优先，其次是 15 秒单元小风格
  const unitSeconds = main.unitSeconds ?? (unitSub ? 15 : null)

  if (needsUnit && !hasUnitHeaders) {
    issues.push(styleIssue(
      'SC-STYLE-UNIT-MISSING',
      `${main.label}${resolved.subs.some(sub => sub.id === 'unit_15s') ? ' + 15 秒单元' : ''}要求按单元组织，但剧本没有任何单元行`,
      '缺少「### U编号 | 功能：… | 情绪：…」',
      '按单元补写单元行，或在项目设置里去掉单元制',
    ))
  }

  if (hasUnitHeaders) {
    const seen: number[] = []
    for (const unit of units) {
      if (unit.index > 0) seen.push(unit.index)
    }
    const expected = seen.every((value, position) => value === position + 1)
    if (!expected) {
      issues.push(styleIssue(
        'SC-STYLE-UNIT-ORDER',
        `单元编号不连续：${seen.join('、')}`,
        seen.join('、'),
        '单元编号从 U01 起连续递增',
      ))
    }
  }

  for (const [lineNo, line] of text.split(/\r?\n/).entries()) {
    const match = line.match(SPEAKER_LINE_RE)
    if (!match) continue
    const speaker = match[1]
    const content = match[2]
    if (speaker === '旁白' || speaker === '画外音') continue
    const chars = spokenChars(content)
    if (chars > main.maxCharsPerLine) {
      issues.push(styleIssue(
        'SC-STYLE-LINE-LEN',
        `第 ${lineNo + 1} 行台词 ${chars} 字，超过 ${main.label} 单句上限 ${main.maxCharsPerLine} 字`,
        `${speaker}：${content.slice(0, 40)}`,
        '在单元或场次边界处切断，不在句中切；不得改写台词原文',
      ))
    }
  }

  for (const unit of units) {
    const label = unit.index > 0 ? `单元 U${String(unit.index).padStart(2, '0')}` : '整篇剧本'
    let dialogueChars = 0
    let hasDialogue = false
    let hasAction = false
    for (const line of unit.lines) {
      if (ACTION_LINE_RE.test(line)) hasAction = true
      const match = line.match(SPEAKER_LINE_RE)
      if (!match) continue
      if (match[1] === '旁白' || match[1] === '画外音') continue
      hasDialogue = true
      dialogueChars += spokenChars(match[2])
    }
    if (unitSeconds) {
      const spokenSeconds = dialogueChars / main.charsPerSecond
      if (spokenSeconds > unitSeconds) {
        issues.push(styleIssue(
          'SC-STYLE-UNIT-BUDGET',
          `${label} 台词 ${dialogueChars} 字，折算 ${spokenSeconds.toFixed(1)} 秒，超过单元时长 ${unitSeconds} 秒`,
          `${dialogueChars} 字 / ${main.charsPerSecond} 字每秒`,
          '把超出部分挪到下一单元，或压缩动作节拍；不得删改台词原文',
        ))
      }
    }
    if (!hasAction) {
      issues.push(styleIssue(
        'SC-STYLE-ACTION',
        `${label} 没有动作行，纯对白无法生成画面`,
        label,
        '每场至少补一个可见动作节拍',
      ))
    }
    if (needsUnit && unit.index === 1 && !hasDialogue) {
      issues.push(styleIssue(
        'SC-STYLE-HOOK',
        '第 1 单元没有对白，开场钩子无法在前几拍兑现',
        label,
        `把钩子台词提前到第 1 单元前 ${main.hookBeats} 拍内`,
      ))
    }
  }

  return issues
}

/** 单元行不得写秒数区间，避免被下游当成时间帧。 */
export function unitHeaderSecondIssues(script: string): string[] {
  const errors: string[] = []
  for (const [lineNo, line] of String(script || '').split(/\r?\n/).entries()) {
    if (!UNIT_HEADER_RE.test(line)) continue
    if (/\d+(?:\.\d+)?\s*[-–—~至到]\s*\d+(?:\.\d+)?\s*秒/.test(line)) {
      errors.push(`第 ${lineNo + 1} 行单元头写了秒数区间；单元只标功能与情绪，时长由台词字数预算保证`)
    }
  }
  return errors
}
