import { validateFormattedScript } from './script-format.js'

const HEADER_RE = /^#{1,4}\s*S\s*\d+\b/i
const CN_HEADER_RE = /^#{1,4}\s*第\s*\d+\s*场\b/i

export interface ScriptSegment {
  key: string
  header: string
  body: string
  text: string
  sceneType: string
  location: string
  time: string
  chars: number
  start: number
  end: number
}

export interface SegmentShot {
  storyboard_id: number | null
  storyboard_number: number
  title: string
  description: string
  scene_id: number | null
  duration: number
  status: string
  validation_status: string | null
  source_excerpt: string
  source_missing: boolean
  segment_key: string | null
  segment_inferred: boolean
}

function normalizeLineEndings(script: string) {
  return String(script || '').replace(/\r\n?/g, '\n')
}

function nonWsLength(value: string) {
  return String(value || '').replace(/\s+/g, '').length
}

export function normalizeSegmentKey(raw: unknown): string {
  const text = String(raw || '').trim()
  const s = text.match(/^S\s*0*(\d+)$/i) || text.match(/\bS\s*0*(\d+)\b/i)
  if (s) return `S${String(Number(s[1])).padStart(2, '0')}`
  const cn = text.match(/^第\s*(\d+)\s*场$/)
  if (cn) return `第${Number(cn[1])}场`
  return text
}

function isSceneHeader(line: string) {
  const trimmed = String(line || '').trim()
  return HEADER_RE.test(trimmed) || CN_HEADER_RE.test(trimmed)
}

function sceneKey(header: string) {
  const content = header.replace(/^#+\s*/, '').trim()
  const first = content.split(/[|｜]/)[0]?.trim() || ''
  const s = first.match(/\bS\s*0*(\d+)\b/i)
  if (s) return `S${String(Number(s[1])).padStart(2, '0')}`
  const cn = first.match(/第\s*(\d+)\s*场/)
  if (cn) return `第${Number(cn[1])}场`
  return normalizeSegmentKey(first.slice(0, 20))
}

function parseHeader(header: string) {
  const content = header.replace(/^#+\s*/, '').trim()
  const parts = content.split(/[|｜]/).map(item => item.trim()).filter(Boolean)
  if (parts.length < 2) return { sceneType: '', location: parts[0] || '', time: '' }
  const scene = parts[1]
  const pieces = scene.split(/[·・]/).map(item => item.trim()).filter(Boolean)
  return {
    sceneType: pieces.length > 1 ? pieces[0] : '',
    location: pieces.length > 1 ? pieces.slice(1).join('·') : scene,
    time: parts[2] || '',
  }
}

export function parseScriptSegments(script: string): ScriptSegment[] {
  const normalized = normalizeLineEndings(script)
  const lines = normalized.split('\n')
  const headers: Array<{ index: number; start: number; line: string }> = []
  let offset = 0
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (isSceneHeader(line)) headers.push({ index, start: offset, line })
    offset += line.length + 1
  }
  return headers.map((header, index) => {
    const end = index + 1 < headers.length ? headers[index + 1].start : normalized.length
    const blockEnd = Math.min(normalized.length, end)
    const bodyStart = Math.min(blockEnd, header.start + header.line.length)
    const body = normalized.slice(bodyStart, blockEnd).trim()
    const text = normalized.slice(header.start, blockEnd).trim()
    const meta = parseHeader(header.line)
    return {
      key: sceneKey(header.line),
      header: header.line.trim(),
      body,
      text,
      ...meta,
      chars: nonWsLength(text),
      start: header.start,
      end: blockEnd,
    }
  })
}

export function hasScriptSegmentHeaders(script: string): boolean {
  return parseScriptSegments(script).length > 0
}

export interface SegmentRewriteBrief {
  key: string
  message: string
}

export function buildSegmentRewriteBrief(script: string, key: string, extraInstruction = ''): SegmentRewriteBrief {
  const segments = parseScriptSegments(script)
  const targetKey = normalizeSegmentKey(key)
  const index = segments.findIndex(segment => segment.key === targetKey)
  if (index < 0) throw new Error(`剧本中不存在 ${targetKey} 段`)
  const target = segments[index]
  const previous = index > 0 ? segments[index - 1] : null
  const next = index + 1 < segments.length ? segments[index + 1] : null
  const directory = segments.map(segment => {
    const summary = String(segment.body || '').replace(/\s+/g, ' ').slice(0, 36)
    const meta = [segment.sceneType, segment.location, segment.time].filter(Boolean).join(' · ')
    return `- ${segment.key}｜${meta || segment.header}｜${summary}`
  }).join('\n')
  const lines = [
    '## 单段重写任务（最高优先级）',
    '',
    '本次只重写目标场次，不是整集改写。',
    `- 目标场次：${targetKey}`,
    '- 其他所有场次必须逐字保持原样；不要输出、改写、合并或删除其他场次。',
    `- 完成后必须调用 save_script_segment，参数 segment_key="${targetKey}"，content=重写后的完整场次（必须包含场头）。`,
    '- 禁止调用 save_script；整集保存会被拒绝。',
    '',
    '### 本集场次目录',
    directory,
    '',
  ]
  if (previous) {
    lines.push('### 上一段结尾（只用于承接，不要改写）', previous.text.slice(-600).trim(), '')
  }
  lines.push(`### 目标场次当前稿（${targetKey}）`, target.text, '')
  if (next) {
    lines.push('### 下一段开头（只用于衔接，不要改写）', next.text.slice(0, 600).trim(), '')
  }
  lines.push(
    '### 重写要求',
    '- 只改目标场次；保持与前后段的时间、地点、人物状态、动作和知情范围连续。',
    '- 同一时间窗口内的多人并行准备/同时反应，写成明确的群像或并行段落，用“与此同时”“一边……一边……”等标记；不要按句子顺序写成先后事件。',
    '- 目标段必须有目标、阻碍、转折、结果，至少一个信息增量；场尾要能接上下一段。',
    '- 保留原文核心事件、关键台词的信息与人物口吻；不新增关键人物、设定或道具。',
    '- 动作行必须以「△ 」开头；同一时刻多人并行动作写成「△ 同时：A……；B……；C……」，顺序动作另起一行。',
    '- 对白必须写成「角色（状态/语气）：台词」；内心OS写成「角色（内心OS，嘴唇闭合）：台词」，画外人物开口用「角色（画外音）：台词」，无人称叙述用「旁白（画外音）：台词」；不得混进动作行。',
    '- 不写镜头编号、景别、角度、运镜、时间帧、画面调度和负面约束。',
    '- 只输出目标场次正文，不要分析、前言或文末总结。',
  )
  const extra = String(extraInstruction || '').trim()
  if (extra) lines.push('', '### 补充要求', extra)
  return { key: targetKey, message: lines.join('\n') }
}

export interface ReplaceScriptSegmentResult {
  script: string
  segment: ScriptSegment
}

export function replaceScriptSegment(script: string, key: string, nextContent: string): ReplaceScriptSegmentResult {
  const normalized = normalizeLineEndings(script)
  const segments = parseScriptSegments(normalized)
  const targetKey = normalizeSegmentKey(key)
  const target = segments.find(segment => segment.key === targetKey)
  if (!target) throw new Error(`剧本中不存在 ${targetKey} 段`)
  if (targetKey === '全文' || targetKey === '开头') throw new Error('请使用整集改写处理未分场的剧本')

  const content = String(nextContent || '').trim()
  const formatErrors = validateFormattedScript(content)
  if (formatErrors.length) throw new Error(`重写内容格式不合规：${formatErrors.join('；')}`)
  const nextSegments = parseScriptSegments(content)
  if (nextSegments.length !== 1) {
    throw new Error(`单段重写只能返回一个场次，当前返回了 ${nextSegments.length} 个场次`)
  }
  if (nextSegments[0].key !== targetKey) {
    throw new Error(`目标场次不一致：需要 ${targetKey}，返回了 ${nextSegments[0].key}`)
  }

  const before = normalized.slice(0, target.start).replace(/\s+$/, '')
  const after = normalized.slice(target.end).replace(/^\s+/, '')
  const prefix = before ? `${before}\n\n` : ''
  const suffix = after ? `\n\n${after}` : '\n'
  const updated = `${prefix}${content}${suffix}`
  const updatedSegments = parseScriptSegments(updated)
  const updatedTarget = updatedSegments.find(segment => segment.key === targetKey)
  if (!updatedTarget) throw new Error(`${targetKey} 段替换后未能重新解析`)
  return { script: updated, segment: updatedTarget }
}

function normalizeSearch(value: string) {
  return String(value || '').replace(/\s+/g, '')
}

function findSegmentAt(ranges: Array<{ key: string; start: number; end: number }>, position: number): string | null {
  for (const range of ranges) {
    if (position >= range.start && position < range.end) return range.key
  }
  return null
}

/**
 * 用分镜骨架的逐字原文摘录回挂场次。原文摘录可能因修补被拼接，
 * 因此先试整段，再逐步缩短前缀；找不到时按前后已命中的镜头补位，绝不按比例硬分。
 */
export function mapShotsToSegments(script: string, segments: ScriptSegment[], shots: SegmentShot[]): {
  byKey: Map<string, SegmentShot[]>
  unassigned: SegmentShot[]
  stale: Set<string>
} {
  const normalizedScript = normalizeSearch(normalizeLineEndings(script))
  const ranges: Array<{ key: string; start: number; end: number }> = []
  let cursor = 0
  for (const segment of segments) {
    const normalizedText = normalizeSearch(segment.text)
    if (!normalizedText) continue
    let start = normalizedScript.indexOf(normalizedText, cursor)
    if (start < 0) start = normalizedScript.indexOf(normalizedText)
    if (start < 0) continue
    ranges.push({ key: segment.key, start, end: start + normalizedText.length })
    cursor = start + normalizedText.length
  }

  let searchCursor = 0
  for (const shot of shots) {
    const excerpt = normalizeSearch(shot.source_excerpt)
    shot.segment_key = null
    shot.segment_inferred = false
    if (!excerpt) continue
    const lengths = [...new Set([
      excerpt.length,
      Math.min(excerpt.length, 80),
      Math.min(excerpt.length, 48),
      Math.min(excerpt.length, 28),
      Math.min(excerpt.length, 16),
      Math.min(excerpt.length, 8),
    ])].filter(length => length >= 4)
    for (const length of lengths) {
      const needle = excerpt.slice(0, length)
      let position = normalizedScript.indexOf(needle, searchCursor)
      if (position < 0) position = normalizedScript.indexOf(needle)
      if (position < 0) continue
      const key = findSegmentAt(ranges, position)
      if (!key) continue
      shot.segment_key = key
      searchCursor = position + 1
      break
    }
  }

  for (let index = 0; index < shots.length; index += 1) {
    if (shots[index].segment_key) continue
    let previous: SegmentShot | null = null
    let next: SegmentShot | null = null
    for (let cursorIndex = index - 1; cursorIndex >= 0; cursorIndex -= 1) {
      if (shots[cursorIndex].segment_key) { previous = shots[cursorIndex]; break }
    }
    for (let cursorIndex = index + 1; cursorIndex < shots.length; cursorIndex += 1) {
      if (shots[cursorIndex].segment_key) { next = shots[cursorIndex]; break }
    }
    const key = previous?.segment_key || next?.segment_key || null
    if (!key) continue
    if (previous?.segment_key && next?.segment_key && previous.segment_key !== next.segment_key) {
      shots[index].segment_key = previous.segment_key
      shots[index].segment_inferred = true
      continue
    }
    shots[index].segment_key = key
    shots[index].segment_inferred = true
  }

  const byKey = new Map<string, SegmentShot[]>()
  for (const segment of segments) byKey.set(segment.key, [])
  const unassigned: SegmentShot[] = []
  const stale = new Set<string>()
  for (const shot of shots) {
    if (!shot.segment_key) {
      unassigned.push(shot)
      continue
    }
    byKey.get(shot.segment_key)?.push(shot)
    const segment = segments.find(item => item.key === shot.segment_key)
    if (!segment || !shot.source_excerpt) continue
    const inSegment = normalizeSearch(segment.text).includes(normalizeSearch(shot.source_excerpt))
    if (!inSegment) {
      shot.source_missing = true
      stale.add(segment.key)
    }
  }
  return { byKey, unassigned, stale }
}
