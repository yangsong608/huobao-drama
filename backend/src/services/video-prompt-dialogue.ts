/**
 * 逐字对白的确定性兜底与落位。
 *
 * 语音只有两个来源，必须互斥、各管一类：
 * - **画内对白**（角色在画面里开口）：写进【时间帧】所属那一行，由该行的时间锚点
 *   约束口型。编译到 H3 时变成 `[2.2-4.0s] 吕树 says, <d>[Chinese] 原文</d>`，
 *   时间与说话人同时绑定，模型不会提前说、也不会让听者张嘴。
 * - **画外音**（内心OS / 旁白 / 画外音）：写【口播】行，声明「嘴唇闭合」，
 *   编译成 `Off-screen voice of 吕树 says, <d>…</d>`，画面里没有人对该句对口型。
 *
 * 历史缺陷（ep15 实测）：所有台词都写进【口播】行，时间帧里再留一份引号副本，
 * 编译后同一句变成两个 `<d>` 标签，H3 按顺序念两遍——
 * 镜15「吃货。」出现 3 次、「好吃！」2 次，听感就是重复且乱序。
 * 而【口播】行只有「逐字说出：」没有 `says` 绑定，H3 不知道谁在说，
 * A-B 轮流对白被念成一个人的连续独白（镜6 先念老板报价、再念吕树问价）。
 */
import { estimateSpeechMs } from './dialogue-sheet-model.js'

export type DialogueKind = 'spoken' | 'os' | 'narration' | 'offvoice'

export interface PromptDialogue {
  speaker: string
  text: string
  inner: boolean
  kind: DialogueKind
}

// 说话人前缀不得跨句（。！？；）或吞进动作正文：只取冒号前最近的短名字。
// 旧写法让「…没端。郑铎：「…」」把整句动作吞进 speaker（>20 字被丢弃），
// 导致第一句台词进不了口播行、只在时间帧里裸出现，看起来就像"重复对白"。
// 括号必须排除在名字之外：`陆昭（内心OS）：「…」` 若让名字吞掉括号，
// 限定语就是空串，内心OS 会被判成开口台词，H3 会让角色张嘴念心声。
const SPEAKER = /[^\n「」：:。！？；;（）()]{1,12}/
const DIALOGUE_RE = new RegExp(`(${SPEAKER.source})(?:（([^）]*)）)?\\s*[：:]\\s*「([^」]+)」`, 'g')

/**
 * 只认限定语判定语音类型，不靠名字猜。
 * `旁白（画外音）` 是旁白；`吕树（内心OS，嘴唇闭合）` 是内心 OS；裸 `画外音` 是画外音。
 */
function classifyDialogue(speaker: string, qualifier: string): DialogueKind {
  if (/旁白/.test(speaker) || /旁白/.test(qualifier)) return 'narration'
  if (/内心|心声|OS/.test(qualifier)) return 'os'
  if (/画外音/.test(speaker) || /画外音/.test(qualifier)) return 'offvoice'
  return 'spoken'
}

export function extractPromptDialogue(description: string | null | undefined): PromptDialogue[] {
  const source = String(description || '')
  const out: PromptDialogue[] = []
  const seen = new Set<string>()
  for (const match of source.matchAll(DIALOGUE_RE)) {
    const text = String(match[3] || '').trim()
    if (!text || seen.has(text)) continue
    const qualifier = String(match[2] || '')
    const speaker = String(match[1] || '').replace(/^[。；，、！？\s]+/g, '').replace(/^@/, '').trim() || '角色'
    if (speaker.length > 20) continue
    const kind = classifyDialogue(speaker, qualifier)
    seen.add(text)
    out.push({ speaker, text, inner: kind !== 'spoken', kind })
  }
  return out
}

function isFrameLine(line: string): boolean {
  return /^\s*\d+(?:\.\d+)?\s*[–\-—~至]\s*\d+(?:\.\d+)?\s*秒\s*[:：]/.test(line)
}

function isCueLine(line: string): boolean {
  // 摄影常写成裸 `【口播】…`（没有 `｜`），里面还会混进画内对白。
  // 只认带 `｜` 的格式会漏掉它：时间帧已经写了同一句，两处都被编译成 <d>，又变成念两遍。
  return /^\s*【口播(?:\s*[｜|】])/.test(line)
}

/** 时间帧里的「开口」动作行。`说完/说罢/说着` 是收势，不能当台词落点。 */
const SPEAK_ACTION_RE = /开口|说话|问价|报价|喊话|喊|嘀咕|念白|念|低语|回话|应答|说(?!完|罢|着)/

function parseVideoDuration(prompt: string, frameLines: string[]): number {
  const header = prompt.match(/时长\s*(\d+(?:\.\d+)?)\s*秒/)
  if (header) return Number(header[1])
  const ends = frameLines.map(line => Number(line.match(/\d+(?:\.\d+)?\s*秒\s*[:：]?\s*$/)?.[1] ?? line.match(/[–\-—~至]\s*(\d+(?:\.\d+)?)\s*秒/)?.[1] ?? 0))
  const last = ends.filter(Number.isFinite).pop()
  return Number(last) || 0
}

const GAP_SECONDS = 0.3

export interface DialogueWindow {
  speaker: string
  text: string
  inner: boolean
  kind: DialogueKind
  start: number
  end: number
}

/**
 * 台词时间窗：多条台词必须按顺序排进不重叠的区间。
 *
 * 只用于画外音——它没有画面锚点，必须靠窗口声明先后与独占，否则模型会重复或乱序。
 * 画内对白不分配窗口：它落在时间帧行内，行首的 `起–止秒` 就是窗口，两套时间轴必然打架。
 */
export function planDialogueWindows(
  dialogues: PromptDialogue[],
  durationSeconds: number,
): DialogueWindow[] {
  if (!dialogues.length) return []
  const total = Number(durationSeconds) > 0 ? Number(durationSeconds) : 0
  const estimates = dialogues.map(item => Math.max(0.4, estimateSpeechMs(item.text, 1) / 1000))
  const speech = estimates.reduce((sum, value) => sum + value, 0)
  const gaps = Math.max(0, dialogues.length - 1) * GAP_SECONDS
  // 台词总长超出镜长时整体等比压缩，保证每条仍有独占区间。
  const scale = total > 0 && speech + gaps > total ? Math.max(0.3, (total - gaps) / speech) : 1
  const windows: DialogueWindow[] = []
  let cursor = 0
  dialogues.forEach((item, index) => {
    const length = estimates[index] * scale
    const start = Number(cursor.toFixed(2))
    const end = Number((cursor + length).toFixed(2))
    windows.push({ speaker: item.speaker, text: item.text, inner: item.inner, kind: item.kind, start, end })
    cursor = end + GAP_SECONDS * (scale < 1 ? scale : 1)
  })
  return windows
}

/**
 * 画外音窗口：单条贯穿全镜（内心独白通常铺满整镜，估多少秒就只在前几秒说话会显得断），
 * 多条按原文顺序分独占区间。
 */
export function planVoiceOverWindows(
  items: PromptDialogue[],
  durationSeconds: number,
): DialogueWindow[] {
  if (!items.length) return []
  if (items.length === 1) {
    const total = Number(durationSeconds) > 0 ? Number(durationSeconds) : 0
    const length = Math.max(0.4, estimateSpeechMs(items[0].text, 1) / 1000)
    return [{
      speaker: items[0].speaker,
      text: items[0].text,
      inner: true,
      kind: items[0].kind,
      start: 0,
      end: total > 0 ? Math.max(total, length) : length,
    }]
  }
  return planDialogueWindows(items, durationSeconds)
}

/** 画外音行：带语音类型与「嘴齿闭合」，H3 据此绑定画外说话人。 */
export function voiceOverLineFor(window: DialogueWindow, index: number, total: number): string {
  const order = total > 1 ? `第 ${index + 1}/${total} 句，` : ''
  const span = window.end > 0 ? `${window.start.toFixed(1)}–${window.end.toFixed(1)} 秒` : ''
  const who = window.kind === 'narration'
    ? '旁白'
    : window.kind === 'offvoice'
      ? `${window.speaker}（画外音，嘴齿闭合）`
      : `${window.speaker}（内心OS，嘴齿闭合）`
  return `【口播｜画外音｜${order}${span}】${who} 说：「${window.text}」`
}

/** 画内对白落位规则：台词与口型在同一行，不许再在别处出现。 */
export const FRAME_DIALOGUE_RULE = '画内对白只写在所属时间帧行内，每句只说一次；开口的瞬间嘴齿张合，同一时间画面内其他人物嘴齿闭合，没有台词的时段所有人物嘴齿闭合；其它行与【口播】行不得重复台词原文。'
/** 画外音规则：画面里没有人对该句对口型。 */
// 规则行不能以「【口播】」开头：isCueLine 会把整行当成口播合同行，
// 下一轮补齐时被删掉，规则就丢了（ep15 镜11 实测）。
export const VOICE_OVER_RULE = '画外音规则：口播行是内心OS/旁白，画面内所有人物嘴齿闭合、不对口型、不出声，不得让任何角色开口。'
/** 旧稿的全局排序规则：所有台词都写口播行时才需要，现在按行落位，留着会让模型重复。 */
const LEGACY_ORDER_RULE_RE = /^\s*台词按上述时间窗先后说出/
/** 历史版本的两条规则行：措辞已升级（补口型条款），重建时必须连同旧版一起删掉，否则新旧并存。 */
const LEGACY_FRAME_RULE_RE = /^\s*画内对白只写在所属时间帧行内/
const LEGACY_VOICE_RULE_RE = /^\s*画外音规则[：:]/

/* ------------------------------------------------------------------ *
 * 片段感知：一句台词可能被拆到多个时间帧行。
 *
 * ep15 镜4 实测：13.8 秒的一句长台词，模型按时间帧切成三段
 * （「…说好了的，」/「想要买这件羽绒服…」/「不然…都不够了！」），
 * 每行只有片段。旧实现四处都用「整句完全相等」判定，全部失效：
 * - 剥离剥不掉片段，副本留在正文里；
 * - 落位定位不到，退化成「找有说字的行」；
 * - 追加判定为没写，把整句又追加一遍，同一行出现两个副本；
 * - 口型判定为无人说话，正在说话的人被标「嘴齿闭合」，模型据此闭嘴。
 *
 * 判定口径：行内任一引号段是本句的子串（≥2 字），就算本行持有本句片段。
 * ------------------------------------------------------------------ */

interface QuoteSegment {
  /** 含引号的完整片段 */
  raw: string
  /** 引号内文字 */
  body: string
  /** 在行内的起始位置 */
  index: number
}

const QUOTE_SEGMENT_RE = /[「『“‘"']([^「『“‘」』”"']+)[」』”"']/g

function quoteSegments(line: string): QuoteSegment[] {
  const out: QuoteSegment[] = []
  QUOTE_SEGMENT_RE.lastIndex = 0
  for (const match of String(line || '').matchAll(QUOTE_SEGMENT_RE)) {
    out.push({ raw: match[0], body: String(match[1] || ''), index: match.index ?? 0 })
  }
  return out
}

/** 引号内文字是否属于这句台词（互为子串即算，兼容模型增删标点）。 */
function isPieceOf(body: string, text: string): boolean {
  const rawPiece = String(body || '').trim()
  if (rawPiece.length < 2) return false
  // 合同字段里的台词引用会被截断成「…说好…」：省略号与标点先去掉再比，
  // 否则截断段永远匹配不上完整句，合同段就一直留着台词（ep15 镜4）。
  const clean = (value: string) => String(value || '')
    .replace(/[…⋯]+/g, '')
    .replace(/[，。！？、；：""''「」『』\s]/g, '')
  const piece = clean(rawPiece)
  const whole = clean(text)
  if (!piece || !whole) return false
  return whole.includes(piece) || piece.includes(whole)
}

/**
 * 本行是否持有本句台词的一部分。
 * 整句命中或任一片段命中都算——这是剥离、落位、追加、口型四处的统一判据。
 */
function lineHoldsDialoguePiece(line: string, item: PromptDialogue): boolean {
  const text = String(item.text || '').trim()
  if (!text) return false
  if (line.includes(text)) return true
  return quoteSegments(line).some(segment => isPieceOf(segment.body, text))
}

/** 本句被模型拆成几行（返回命中的行索引，按出现顺序）。 */
function splitFrameIndexes(slots: FrameSlot[], item: PromptDialogue): number[] {
  const hits: number[] = []
  for (const slot of slots) {
    if (lineHoldsDialoguePiece(slot.text, item)) hits.push(slot.index)
  }
  return hits
}

/**
 * 删掉行内孤立的引号。
 *
 * ep15 镜4 实测：模型把台词切成三段时，第二段写成了
 * `…肩膀微微收了一下」` —— 多出一个没有配对的 `」`。
 * 它会让 H3 编译器把后面的正文当成台词，也让验收看到「引号里有字」。
 * 只做配对清理：正常台词「…」成对出现，不会被改动。
 */
export function balanceQuoteMarks(line: string): string {
  const source = String(line || '')
  if (!/[「」『』]/.test(source)) return source
  let out = ''
  const stack: string[] = []
  const pairs: Record<string, string> = { '「': '」', '『': '』' }
  const closers: Record<string, string> = { '」': '「', '』': '『' }
  for (const char of source) {
    if (pairs[char]) { stack.push(char); out += char; continue }
    if (closers[char]) {
      const expect = closers[char]
      const at = stack.lastIndexOf(expect)
      if (at < 0) continue // 没有对应的开引号：孤立闭引号，直接丢弃
      // 中间夹着别的开引号时，先补上它们的闭引号，避免把正常台词截断
      while (stack.length - 1 > at) out += pairs[stack.pop() as string]
      stack.pop()
      out += char
      continue
    }
    out += char
  }
  while (stack.length) {
    const open = stack.pop() as string
    // 未闭合的开引号：连同它一起删掉，保留后面的正文
    const cut = out.lastIndexOf(open)
    if (cut >= 0) out = out.slice(0, cut) + out.slice(cut + open.length)
  }
  return out
}

/**
 * 引号副本的剥离模式。
 * 覆盖直角引号「」『』、中文弯引号“”、直引号 ""''——
 * 旧实现只认弯引号，镜15 时间帧写的是「好吃！」（直角引号），完全没被剥离，
 * 于是口播行与时间帧各留一份，编译成两个 `<d>`，念了两遍。
 *
 * 前缀规则：
 * - 可选的「@说话人」+ 不含空白/标点/冒号/等号的 0–8 字引导语；
 * - 必须排除 `：` 与 `=`：否则会把 `4.0–9.8秒：` 的时间分隔符或 `动作终点=`
 *   的字段名一起吃进匹配，整行时间帧失去锚点；
 * - 不能只列固定动词：摄影会写「开口问价」「开口报价」这类组合词。
 */
function quotePattern(item: PromptDialogue): RegExp {
  const escapedText = item.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const escapedName = item.speaker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(
    `(?:@?${escapedName}\\s*)?[^\\s，。；\\n：:=]{0,8}?[：:]?\\s*[「『“‘"']\\s*${escapedText}\\s*[」』”’"']`,
    'g',
  )
}

/** 清理剥离后留下的空标点、重复逗号与行尾逗号。 */
function tidyStripped(line: string): string {
  return line
    .replace(/[：:]\s*[，,]+/g, '：')
    .replace(/[，,]{2,}/g, '，')
    .replace(/[，,]\s*([。．.])/g, '$1')
    .replace(/[，,]\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trimEnd()
}

/**
 * 剥掉行内的台词副本。
 *
 * 整句在行内时用原正则（能把「@名字 开口说：」这层引导语一起剥掉）；
 * 只有片段时逐段剥——模型把长台词按时间帧切开后，行内永远不会有整句。
 * 合同字段（`动作终点=@老板 说完“原文”`）保留说话人与动词，只删引号段，
 * 否则整条字段会变成空值 `动作终点=`，画面调度就少了一个事实。
 */
function stripDialogueCopy(line: string, item: PromptDialogue, keepSpeaker = false): string {
  const text = item.text
  if (!text) return line
  // 合同字段（`动作终点=@老板 说完“原文”`）：引号段一定是台词引用，不是台词本体，
  // 一律删掉、只保留「说完」这类动词——合同段不允许出现任何对白。
  // 不能只删本句的：截断段、跨句引用都要清，否则模型会把合同里的引号当成台词念出来。
  if (keepSpeaker) {
    const segments = quoteSegments(line)
    if (!segments.length) return line
    let kept = line
    for (const segment of segments.slice().reverse()) {
      kept = kept.slice(0, segment.index) + kept.slice(segment.index + segment.raw.length)
    }
    // 剥完只剩「动作终点=@吕树 说完」会悬空：补可见收束，让终点仍可核验。
    // 幂等：已补过的不会再匹配 `说完$`。
    return tidyStripped(kept).replace(/说完\s*$/, '说完这句话，嘴唇合上')
  }
  if (line.includes(text)) {
    return tidyStripped(line.replace(quotePattern(item), ''))
  }
  // 只有片段：从后往前删，避免前面的删除改变后面片段的位置。
  const pieces = quoteSegments(line).filter(segment => isPieceOf(segment.body, text))
  if (!pieces.length) return line
  let out = line
  for (const segment of pieces.slice().reverse()) {
    // 正文副本：连同紧贴在前面的引导语一起删，否则留下「@吕树 继续说：」的空壳。
    const before = out.slice(0, segment.index)
    const lead = /(?:@?[^\s，。；：:]{1,12}\s*)?(?:开口|继续|接着|又|才|便|再)?\s*(?:说|问|喊|答|念|道)?\s*[：:]?\s*$/.exec(before)
    const cut = lead ? Math.max(0, segment.index - lead[0].length) : segment.index
    out = out.slice(0, cut) + out.slice(segment.index + segment.raw.length)
  }
  return tidyStripped(out)
}

function appendSpokenLine(line: string, item: PromptDialogue): string {
  // 行内已有本句任一片段就视为已落位：再追加整句会在同一行叠出两个副本。
  if (lineHoldsDialoguePiece(line, item)) return line
  const body = line
    .replace(/[。．.]\s*$/, '')
    .replace(/[，,]\s*口型动作\s*$/, '')
    .trimEnd()
  // 必须带说话人：H3 编译器的对白正则从任意位置起匹配，
  // 写成「…嘴张开，开口说：「台词」」会把「开口」当成说话人（编译成 `开口 says,`），
  // 同一镜两个不同角色都变成「开口」，还会被当成同一个人合并成一句。
  // 行内已有开口动作时不再重复「开口」，避免「开口说话，口型推进，吕树 开口说」。
  // 行内已有开口动作时不再重复「开口」，避免「开口说话，口型推进，吕树 开口说」。
  const verb = SPEAK_ACTION_RE.test(body) ? '说' : '开口说'
  // 行尾正好是时间帧的 `秒：` 时不要再补逗号，否则变成「9.8秒：，吕树 说」。
  const sep = /[：:]$/.test(body) ? '' : '，'
  return `${body}${sep}${item.speaker} ${verb}：「${item.text}」。`
}

interface FrameSlot {
  index: number
  text: string
}

/**
 * 为每句画内对白找落点行：
 * 1) 该行已含本句（整句或片段）→ 就用它；
 * 2) 该行有「开口/说/问」动作 → 用它；
 * 3) 都没有就顺延到下一行。
 * 从前一句所在行之后继续找，保证多句台词的先后顺序与画面动作顺序一致。
 */
function locateSpokenSlots(slots: FrameSlot[], spoken: PromptDialogue[]): number[] {
  if (!spoken.length) return []
  if (!slots.length) return spoken.map(() => -1)
  const result: number[] = []
  let cursor = 0
  for (const item of spoken) {
    let hit = -1
    for (let index = cursor; index < slots.length; index += 1) {
      if (lineHoldsDialoguePiece(slots[index].text, item)) { hit = index; break }
    }
    if (hit < 0) {
      for (let index = cursor; index < slots.length; index += 1) {
        if (SPEAK_ACTION_RE.test(slots[index].text)) { hit = index; break }
      }
    }
    if (hit < 0) hit = Math.min(cursor, slots.length - 1)
    result.push(slots[hit].index)
    cursor = Math.min(hit + 1, slots.length - 1)
  }
  return result
}

/* ------------------------------------------------------------------ *
 * 口型契约：每个时间帧行都要明确「谁嘴齿张合、谁嘴齿闭合」。
 *
 * 实测问题：时间帧里只有零星、无主语的嘴部描述（镜6「嘴唇开合，目光停在
 * 老板脸上」），模型不知道是谁在动嘴；没写嘴的行则自由发挥，成片里听者
 * 跟着说话人一起动嘴、无台词镜也半张嘴。
 *
 * 口径只认【信息头】的「画面内：」——不能用「画面左/右」：镜3 的 @吕小鱼
 * 挂在画面左但标注「不入画」，按合同字段会把她算成在场人物，反而诱导模型
 * 把画外角色画进画面。
 * ------------------------------------------------------------------ */

/** 旧稿可能残留的口型子句（含历史「嘴唇闭合」写法），重建前先剥掉，保证幂等。 */
// 排除引号：口型子句永远不含台词；若旧数据把台词接在子句后面，不能一起吃掉。
const MOUTH_CLAUSE_RE = /\s*口型\s*[：:]\s*[^。\n「」]*(?:嘴齿|嘴唇)[^。\n「」]*。?/g
const ON_SCREEN_RE = /画面内\s*[：:]\s*([^｜|】\n]*)/

/** 解析【信息头】的画面内人物；没有该字段时返回空数组（不做口型契约）。 */
export function parseOnScreenCast(prompt: string): string[] {
  const header = String(prompt || '').split('\n').find(line => line.includes('【信息头】')) || ''
  const match = header.match(ON_SCREEN_RE)
  if (!match) return []
  return match[1]
    .split(/[、,，]/)
    .map(name => name.trim().replace(/^@/, ''))
    .filter(name => name && !/^(?:无|空|空镜|无人|无人物|none)$/i.test(name))
}

function stripMouthClause(line: string): string {
  return line.replace(MOUTH_CLAUSE_RE, '').replace(/\s+$/, '')
}

function appendMouthClause(line: string, cast: string[], talking: string[]): string {
  if (!cast.length) return line
  // 时间锚点后悬空的嘴部描述（「7.2–8.6秒：嘴唇开合，目光停在老板脸上」）没有主语，
  // 和行末口型子句并存时模型会当成两个不同的人在动嘴；只清锚点后这一种，带角色名的描述保留。
  const body = stripMouthClause(line)
    .replace(
      /^(\s*\d+(?:\.\d+)?\s*[–\-—~至]\s*\d+(?:\.\d+)?\s*秒\s*[：:])\s*(?:嘴唇|嘴巴|嘴齿|嘴)(?:开合|张合|闭合|张开)(?:说出|说道)?[，,：:]?\s*/,
      '$1',
    )
    // 正文里的「嘴唇闭合」与行末「嘴齿闭合」是同一事实，措辞统一，避免两种说法并存。
    .replace(/嘴唇闭合/g, '嘴齿闭合')
    // 「说完：「台词」」绑不上说话人：H3 的说话动词表里没有「说完」，
    // 编译后退化成没有 says 的裸 <d>，谁在说又丢了（ep15 镜4 第 3 段实测）。
    // 台词就在后面，动词用「说」才是准确语义。
    .replace(/说完(\s*[：:]\s*[「『“"])/g, '说$1')
    .replace(/[。．.]\s*$/, '')
    .trimEnd()
  const speaking = cast.filter(name => talking.includes(name))
  const silent = cast.filter(name => !talking.includes(name))
  const parts: string[] = []
  if (speaking.length) parts.push(`${speaking.map(name => `@${name}`).join('、')} 嘴齿张合`)
  if (silent.length) parts.push(`${silent.map(name => `@${name}`).join('、')} 嘴齿闭合`)
  if (!parts.length) return line
  const sep = /[：:]$/.test(body) ? '' : '。'
  return `${body}${sep}口型：${parts.join('；')}。`
}

/**
 * 逐时间帧行标注口型。`spoken` 用于判断本行谁在说话（按台词原文定位，
 * 不依赖行号——落位与口播重建会改变行索引）。
 * - 有台词的说话人：嘴齿张合；
 * - 同镜其余在场人物：嘴齿闭合；
 * - 空镜（画面内为空）：整段跳过，避免「全员闭嘴」把人物勾进画面。
 */
export function ensureMouthContract(
  prompt: string,
  spoken: Array<{ speaker: string; text: string }> = [],
): string {
  const source = String(prompt || '')
  const cast = parseOnScreenCast(source)
  if (!cast.length) return source
  const lines = source.split('\n')
  const frameStart = lines.findIndex(line => line.includes('【时间帧】'))
  if (frameStart < 0) return source
  const frameEnd = lines.findIndex((line, index) =>
    index > frameStart && line.startsWith('【') && !isCueLine(line))
  const end = frameEnd >= 0 ? frameEnd : lines.length
  for (let index = frameStart + 1; index < end; index += 1) {
    if (!isFrameLine(lines[index])) continue
    // 先剥口型子句再判说话人：旧稿把台词接在子句后面时，直接按原文匹配会把
    // 已删除的台词当成「本行有人说话」，标出张合却没了台词。
    const cleaned = stripMouthClause(balanceQuoteMarks(lines[index]))
    // 片段感知：长台词被切到多行时，行内只有片段，整句相等判定会让说话人被标成闭嘴。
    const talking = spoken
      .filter(item => lineHoldsDialoguePiece(cleaned, { speaker: item.speaker, text: item.text, inner: false, kind: 'spoken' }))
      .map(item => item.speaker)
    lines[index] = appendMouthClause(cleaned, cast, talking)
  }
  return lines.join('\n')
}

/**
 * 时间窗语速审计：中文口播上限按 6 字/秒估。
 *
 * ep15 镜10 实测：路人年轻人 50 字台词塞进 3.5 秒（14 字/秒），
 * 物理上说不完，模型只会加速念成一串含糊音，或者自动延长时间导致口型对不上。
 * 只提示不改时长——窗口是剪辑层口径，自动改会连带打乱整镜节奏。
 */
export const MAX_CHARS_PER_SECOND = 6

export interface SpeechPaceIssue {
  line: string
  chars: number
  seconds: number
  rate: number
}

export function auditSpeechPace(prompt: string): SpeechPaceIssue[] {
  const issues: SpeechPaceIssue[] = []
  for (const line of String(prompt || '').split('\n')) {
    if (!isFrameLine(line)) continue
    const span = /(\d+(?:\.\d+)?)\s*[–\-—~至]\s*(\d+(?:\.\d+)?)\s*秒/.exec(line)
    if (!span) continue
    const seconds = Number(span[2]) - Number(span[1])
    if (!(seconds > 0)) continue
    const body = stripMouthClause(line)
    const chars = quoteSegments(body)
      .reduce((sum, segment) => sum + segment.body.replace(/[，。！？、；：\s]/g, '').length, 0)
    if (chars < 4) continue
    const rate = chars / seconds
    if (rate > MAX_CHARS_PER_SECOND) {
      issues.push({ line: line.slice(0, 80), chars, seconds: Number(seconds.toFixed(2)), rate: Number(rate.toFixed(1)) })
    }
  }
  return issues
}

/**
 * 确定性补齐并纠正落位。时间轴秒数一律不改。
 * - 画内对白：剥离所有副本后写回目标时间帧行；
 * - 画外音：重建【口播】行，带语音类型、独占窗口与嘴齿闭合；
 * - 每个时间帧行补口型契约（谁张合、谁闭合）；
 * - 规则行按需追加，幂等。
 */
export function ensureDialogueVerbatim(
  prompt: string,
  description: string | null | undefined,
  durationSeconds?: number,
): string {
  const dialogues = extractPromptDialogue(description)
  // 无台词镜同样要标口型（全员嘴齿闭合）；只有 description 解析不到、但正文里
  // 确实有引号台词时才跳过——那种情况标「全员闭合」会把正在说话的人标错。
  if (!dialogues.length) {
    return /[「『“][^」』”]{2,}[」』”]/.test(prompt) ? prompt : ensureMouthContract(prompt)
  }
  const lines = prompt.split('\n')
  const frameStart = lines.findIndex(line => line.includes('【时间帧】'))
  // 【口播】行插在【时间帧】标题之后，不能当成时间帧段的结束标记；
  // 否则 frameEnd 命中第一条口播行，真实时间帧行全被排除在 frameSlots 之外。
  const frameEnd = lines.findIndex((line, index) =>
    index > frameStart && line.startsWith('【') && !isCueLine(line))
  const end = frameEnd >= 0 ? frameEnd : lines.length

  const slots: FrameSlot[] = []
  if (frameStart >= 0) {
    for (let index = frameStart + 1; index < end; index += 1) {
      if (isFrameLine(lines[index])) slots.push({ index, text: lines[index] })
    }
  }
  const total = durationSeconds && Number(durationSeconds) > 0
    ? Number(durationSeconds)
    : (frameStart >= 0 ? parseVideoDuration(prompt, slots.map(slot => slot.text)) : 0)

  const spoken = dialogues.filter(item => item.kind === 'spoken')
  const voiced = dialogues.filter(item => item.kind !== 'spoken')

  // 1) 画内对白落位：目标行已有原文就跳过（幂等），否则剥离该行副本再追加。
  //    「先全量剥离、再统一追加」不幂等：第二次调用时行内已无原文，会再追加一遍。
  const placements = locateSpokenSlots(slots, spoken)
  const placed = new Set<number>()
  // 分片完整性校验用：去掉标点后比字数，避免模型只写半句也被当成「已分片」。
  const normalizeText = (value: string) => String(value || '').replace(/[，。！？、；：""''「」『』\s·…—\-]/g, '')
  spoken.forEach((item, index) => {
    const target = placements[index]
    if (target < 0) return
    // 一句台词被模型按时间帧拆到多行：多行各持一段。保持原样，不剥不追加——
    // 剥了会让整句挤回一行，追加会在同一行叠出两个副本（ep15 镜4 实测）。
    const spread: number[] = []
    for (let cursor = frameStart + 1; cursor < end; cursor += 1) {
      if (isFrameLine(lines[cursor]) && lineHoldsDialoguePiece(lines[cursor], item)) spread.push(cursor)
    }
    if (spread.length > 1) {
      const joined = spread
        .map(at => quoteSegments(lines[at]).filter(segment => isPieceOf(segment.body, item.text)).map(segment => segment.body).join(''))
        .join('')
      const whole = normalizeText(item.text)
      const got = normalizeText(joined)
      // 拼起来覆盖整句九成以上：视为已正确分片，原样保留。
      if (whole.length && got.length >= whole.length * 0.9) {
        spread.forEach(at => placed.add(at))
        return
      }
      // 分片残缺（模型漏段）：整句落到第一段所在行，其余行的残段剥掉，保证台词完整。
      const head = spread[0]
      placed.add(head)
      lines[head] = appendSpokenLine(stripMouthClause(stripDialogueCopy(lines[head], item)), item)
      for (const at of spread.slice(1)) {
        lines[at] = stripMouthClause(stripDialogueCopy(lines[at], item))
      }
      return
    }
    placed.add(target)
    // 总是重写成「说话人 说：「原文」」：摄影自己写的「开口问价：「…」」虽然位置对，
    // 但 H3 编译器不认识「问价」，会退化成没有 says 绑定的裸 <d>，谁在说又丢了。
    const stripped = stripMouthClause(stripDialogueCopy(lines[target], item))
    lines[target] = appendSpokenLine(stripped, item)
  })

  // 2) 其余行里的台词副本一律剥离：
  //    - 合同行 `动作终点=…说完“原文”`、画面调度行里的引号台词，在 H3 编译时同样变成 <d>；
  //    - 时间帧里非落点行的重复副本。
  for (let index = 0; index < lines.length; index += 1) {
    if (isCueLine(lines[index]) || placed.has(index)) continue
    // 含 `=` 的是合同字段，保留说话人与动词，只删引号段。
    const keepSpeaker = lines[index].includes('=')
    for (const item of dialogues) {
      lines[index] = stripDialogueCopy(lines[index], item, keepSpeaker)
    }
  }

  // 3) 画外音只进出口播行。
  const voiceWindows = planVoiceOverWindows(voiced, total)
  const cueLines = voiceWindows.map((window, index) => voiceOverLineFor(window, index, voiceWindows.length))

  // 4) 重建口播段：删掉旧口播行（含「贯穿全镜」的历史行）与旧排序规则，按语音类型重写。
  const cueIndexes = lines
    .map((line, index) => isCueLine(line) ? index : -1)
    .filter(index => index >= 0)
  const withoutCues = lines.filter((line, index) =>
    !cueIndexes.includes(index)
    && !LEGACY_ORDER_RULE_RE.test(line)
    && !LEGACY_FRAME_RULE_RE.test(line)
    && !LEGACY_VOICE_RULE_RE.test(line))
  const anchor = withoutCues.findIndex(line => line.includes('【时间帧】'))
  // 规则行只在缺失时插入：每次都 push 会在反复补齐时叠出两三条同样的规则。
  const existing = withoutCues.join('\n')
  const rules: string[] = []
  if (spoken.length && !existing.includes(FRAME_DIALOGUE_RULE)) rules.push(FRAME_DIALOGUE_RULE)
  if (cueLines.length && !existing.includes(VOICE_OVER_RULE)) rules.push(VOICE_OVER_RULE)
  // 没有时间帧结构时台词不能丢：写成独立的画内对白行，由下游审核补时间帧。
  const fallbackLines = slots.length
    ? []
    : spoken.map(item => `画内对白：${item.speaker} 开口说：「${item.text}」`)
  const block = [...cueLines, ...fallbackLines, ...rules]
  if (!block.length) return ensureMouthContract(withoutCues.join('\n'), spoken)
  if (anchor >= 0) withoutCues.splice(anchor + 1, 0, ...block)
  else withoutCues.push(...block)
  return ensureMouthContract(withoutCues.join('\n'), spoken)
}
