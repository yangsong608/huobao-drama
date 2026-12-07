/**
 * 违规词汇检查（纯函数，无数据库依赖）
 *
 * 依据【每个镜头固定格式 · 违规词汇】：
 * 检查本镜对白中是否出现网络不良敏感词汇（如「卧槽」「我去」「我靠」）。
 * 若有，列出具体词汇；若无，写「无」。格式：【违规词汇】有："卧槽" / 无。
 *
 * 只检查台词原文（对白、内心 OS、旁白），不检查画面描述——
 * 画面描述由 description-compliance 负责，且台词必须一字不改，所以这里只做「标注」不做「改写」。
 */

/**
 * 网络不良用语词表。
 * 收录短剧常见的三类：粗口脏话、网络口头禅式脏话、侮辱性蔑称。
 * 判定口径是「平台审核会拦或需要替换」，不是「不礼貌」——普通口语不在此列。
 */
export const BANNED_WORDS: readonly string[] = [
  // 粗口脏话
  '卧槽', '我操', '操你', '他妈', 'tmd', '尼玛', '你妈', '妈的', '狗娘养', '王八蛋',
  '混蛋', '狗东西', '贱人', '贱货', '废物一个', '去你妈', '滚蛋',
  // 网络口头禅式脏话
  '靠北', '妈蛋', '蛋疼', '扯淡', '屁话', '放屁', '狗屁',
  // 侮辱性蔑称
  'sb', '傻逼', '煞笔', '沙雕', '智障', '脑残', '弱智', '白痴', '蠢货',
] as const

/**
 * 需按上下文判定的词：单独出现是正常口语，只有作感叹脏话用时才算违规。
 * 例如「我去看看情况」是正常表达，「我去，这也行？」才是网络脏话。
 */
const CONTEXT_DEPENDENT_WORDS: ReadonlyArray<{ word: string; pattern: RegExp }> = [
  // 「我去」后面紧跟逗号/感叹号/句末标点 → 感叹用法；后面跟动词 → 正常口语
  { word: '我去', pattern: /我去\s*[，,。！!？?、~～\s]*(?:这|那|真|也|你|他|她|我|靠|牛|绝|离|竟|居然|竟然|不|没|太|好|啥|什么)/ },
  // 「我靠」后面紧跟标点或感叹 → 脏话；「我靠着他的肩」是正常动词
  { word: '我靠', pattern: /我靠\s*[，,。！!？?~～]/ },
]

/** 归一化：去空白与常见分隔符，避免「卧 槽」「卧-槽」绕过检查。 */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s　\-_·•.。，,、!！?？~～*+=|/\\()（）[\]【】<>《》"'“”‘’「」『』]/g, '')
}

export interface BannedWordHit {
  /** 命中的词（词表原形） */
  word: string
  /** 出现在哪一句 */
  lineIndex: number
  /** 该句原文 */
  line: string
}

/**
 * 检查一组台词里是否出现违规词汇。
 *
 * @param lines 台词文本数组（对白 / 内心 OS / 旁白原文）
 */
export function findBannedWords(lines: Array<unknown>): BannedWordHit[] {
  const hits: BannedWordHit[] = []
  lines.forEach((line, lineIndex) => {
    const raw = String(line ?? '')
    if (!raw.trim()) return
    const normalized = normalize(raw)
    for (const word of BANNED_WORDS) {
      if (!normalized.includes(normalize(word))) continue
      hits.push({ word, lineIndex, line: raw })
    }
    // 上下文相关词：只有作感叹脏话用时才算违规，避免误伤「我去看看」这类正常口语
    for (const { word, pattern } of CONTEXT_DEPENDENT_WORDS) {
      if (!raw.includes(word)) continue
      if (!pattern.test(raw)) continue
      hits.push({ word, lineIndex, line: raw })
    }
  })
  return hits
}

/** 是否有违规词汇。 */
export function hasBannedWord(lines: Array<unknown>): boolean {
  return findBannedWords(lines).length > 0
}

/**
 * 生成【违规词汇】字段的展示文本。
 * 无则写「无」，有则按格式列出具体词汇。
 */
export function formatBannedWordsField(lines: Array<unknown>): string {
  const hits = findBannedWords(lines)
  if (!hits.length) return '无'
  const words = [...new Set(hits.map(hit => hit.word))]
  return `有：${words.map(word => `"${word}"`).join('、')}`
}

/** 去重后的违规词列表，便于审核规则给证据。 */
export function bannedWordList(lines: Array<unknown>): string[] {
  return [...new Set(findBannedWords(lines).map(hit => hit.word))]
}
