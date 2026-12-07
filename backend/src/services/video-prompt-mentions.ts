/**
 * 视频提示词 @资产 标注（纯函数，不碰数据库）
 *
 * @名字 不是装饰，是参考图绑定标记：buildVideoRequest 会把 @郑铎 编译成 @图片2郑铎，
 * 视频模型才知道第 2 张参考图是谁。模型写散文时经常只写「郑铎」不写「@郑铎」，
 * 于是提示词发出去没有图片编号，参考图等于白给。
 *
 * 这里按本镜绑定的场景/角色/道具做一次确定性标注：
 * 只补 @，不改任何其它文字、不碰台词引号内的原文、不碰负面约束段。
 * 幂等：已经带 @ 的位置不会再补一个 @。
 */
const NEGATIVE_SECTION_RE = /^【?负面约束】?/
const SECTION_RE = /^【[^】]+】/
const QUOTED_RE = /「[^」]*」|“[^”]*”|『[^』]*』|"[^"]*"/g

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function cleanNames(names: Array<string | null | undefined>): string[] {
  const unique = new Set<string>()
  for (const raw of names) {
    const name = String(raw || '').trim().replace(/^@+/, '')
    // 单字名（枪、门）会把普通词拆得满屏 @，只处理 2 字以上资产名
    if (name.length >= 2) unique.add(name)
  }
  // 长名优先：避免「裂背兽甲」被「裂背兽」抢先吃掉
  return [...unique].sort((left, right) => right.length - left.length)
}

/** 只给一行里的资产名补 @；引号内是台词原文，逐字不动 */
function annotateLine(line: string, pattern: RegExp | null): string {
  if (!pattern || !line) return line
  const quoted: string[] = []
  const masked = line.replace(QUOTED_RE, (match) => {
    quoted.push(match)
    return `\u0000${quoted.length - 1}\u0000`
  })
  const annotated = masked.replace(pattern, (match: string, name: string, offset: number, whole: string) => {
    // 中文紧接正文时补一个空格，避免「@郑铎保持」黏成一串；标点前不加
    const next = whole[offset + match.length] || ''
    return /[\u4e00-\u9fa5]/.test(next) ? `@${name} ` : `@${name}`
  })
  return annotated.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => quoted[Number(index)] ?? '')
}

/**
 * 给提示词的信息头/画面调度/时间帧补 @资产名。
 * 负面约束段不补：那里是「不要生成什么」，写上 @ 会被模型当成要出现的素材。
 */
export function annotateAssetMentions(prompt: string, names: Array<string | null | undefined>): string {
  const text = String(prompt || '')
  if (!text.trim()) return text
  const cleaned = cleanNames(names)
  if (!cleaned.length) return text
  // (?<!@) 保证幂等：已标注的位置不重复补
  const pattern = new RegExp(`(?<!@)(${cleaned.map(escapeRegExp).join('|')})`, 'g')
  let inNegative = false
  return text.split('\n').map((line) => {
    const head = line.trimStart()
    if (NEGATIVE_SECTION_RE.test(head)) {
      inNegative = true
      return line
    }
    if (SECTION_RE.test(head)) inNegative = false
    return inNegative ? line : annotateLine(line, pattern)
  }).join('\n')
}

/** @名字 后面跟着的正文：到空白、@、# 或标点为止。 */
const MENTION_TOKEN_RE = /@([^\s@#，。！？；、：,.!?;:「」“”"'（）()\[\]{}<>]+)/g

/**
 * 去掉指向「没有进参考图的资产」的 @，只留名字本身。
 *
 * @名字 是参考图绑定标记，不是修辞：只有真正进了参考图的名字才该带 @。
 * 摄影岗会自己写 `@糖葫芦车` 这类资产库里根本没有的名字（ep14 定稿 rev 48/50），
 * 发送稿里留着等于告诉模型「有这张参考图」，而请求里并没有——模型只能凭空画一个。
 *
 * 只改发送稿，不动用户已审定的定稿：剥离发生在请求组装层，幂等、可重复。
 * 台词引号内的原文不动（那里即使出现 @ 也不是资产引用）。
 *
 * @param knownNames 真正进了参考图的名字（场景/角色/道具/末帧标记）
 * @returns stripped 是被剥掉 @ 的名字，供调用方留痕
 */
export function stripUnresolvedMentions(
  prompt: string,
  knownNames: Array<string | null | undefined>,
): { prompt: string; stripped: string[] } {
  const text = String(prompt || '')
  const known = cleanNames(knownNames)
  const stripped = new Set<string>()
  if (!text.trim()) return { prompt: text, stripped: [] }
  const quoted: string[] = []
  const masked = text.replace(QUOTED_RE, (match) => {
    quoted.push(match)
    return `\u0000${quoted.length - 1}\u0000`
  })
  const cleaned = masked.replace(MENTION_TOKEN_RE, (match, token: string) => {
    if (known.some(name => token === name || token.startsWith(name))) return match
    stripped.add(token)
    return token
  })
  const restored = cleaned.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => quoted[Number(index)] ?? '')
  return { prompt: restored, stripped: [...stripped] }
}
