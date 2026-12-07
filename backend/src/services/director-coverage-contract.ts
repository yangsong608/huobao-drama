import { hasSlowMotionWord } from './camera-motion-lexicon.js'

export type DirectorShotSize = 'wide' | 'medium' | 'medium_close' | 'close_up'
export type DirectorAngle = 'eye_level' | 'high_angle' | 'low_angle' | 'over_shoulder'
export type DirectorMovement = 'static' | 'follow' | 'push_in' | 'pull_back'

export const DIRECTOR_COVERAGE_SCHEMA_VERSION = 1 as const

export interface DirectorCoverageStep {
  schemaVersion: typeof DIRECTOR_COVERAGE_SCHEMA_VERSION
  index: number
  text: string
  shotSize: DirectorShotSize | null
  angle: DirectorAngle | null
  movement: DirectorMovement | null
  beatIds: string[]
  sourceRefs: Array<Record<string, unknown> | string>
  pairId: string | null
  cutReason: string | null
  screenLeft: string | null
  screenRight: string | null
  axisSide: string | null
  axisCrossingReason: string | null
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function record(value: unknown): Record<string, any> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null
}

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function lastToken(raw: string, pattern: RegExp): string {
  const matches = [...raw.matchAll(pattern)]
  return matches.length ? matches[matches.length - 1][0].toLowerCase() : ''
}

/**
 * 阶段 1.1：D1 的 coverage 固定写成 `<景别> / <角度> / <运镜> <散文>`。
 * 只取开头连续的机位 token 段；一旦出现非机位词（如「双人同框」「不切单人近景」、
 * 「随后 insert 特写」）就停，散文一律不参与机位判定。
 *
 * 旧实现扫全文取最后一个匹配：导演写「不切单人近景藏距离」会被读成 medium_close，
 * 写「随后 insert 特写」会被读成 close_up —— 把导演的调度读反了。
 */
const SIZE_WORD = 'wide|medium_close|medium|close_up|establishing|two_shot|two-shot|全景|远景|中近景|近景|中景|特写|双人同框|双人镜'
const ANGLE_WORD = 'eye_level|high_angle|low_angle|over_shoulder|over.?shoulder|仰拍|俯拍|过肩|越肩|低机位|低角度|高角度|平视'
const MOVEMENT_WORD = 'pull_back|push_in|static|follow|后拉|拉远|拉成全景|推近|推镜|固定|跟拍|跟随|跟移'
const CAMERA_TOKEN = new RegExp(`^(?:${SIZE_WORD}|${ANGLE_WORD}|${MOVEMENT_WORD})`, 'i')

export function parseCoveragePrefix(value: unknown): {
  shotSize: DirectorShotSize | null
  angle: DirectorAngle | null
  movement: DirectorMovement | null
  prose: string
} {
  const raw = text(value)
  const tokens: string[] = []
  let rest = raw
  // 依次取 1~3 个连续机位 token（允许 / 、空格、中文分号前的空格分隔）。
  while (tokens.length < 3) {
    const trimmed = rest.replace(/^[\s/、,，]+/, '')
    const match = CAMERA_TOKEN.exec(trimmed)
    if (!match) break
    tokens.push(match[0].toLowerCase())
    rest = trimmed.slice(match[0].length)
  }
  // 只把真正以机位 token 开头的文本当作结构化前缀；否则整段当散文。
  if (!tokens.length) {
    return { shotSize: null, angle: null, movement: null, prose: raw }
  }
  const joined = tokens.join(' ')
  return {
    shotSize: parseSizeToken(joined),
    angle: parseAngleToken(joined),
    movement: parseMovementToken(joined),
    prose: rest.trim(),
  }
}

/** 基础解析：只处理已经拆好的机位 token 串（前缀或单个字段），不递归。 */
function parseSizeToken(raw: string): DirectorShotSize | null {
  const value = raw.toLowerCase()
  if (['wide', 'medium', 'medium_close', 'close_up'].includes(value)) return value as DirectorShotSize
  // two_shot 是双人中景镜型，映射到 medium；不能让它回退扫全文命中散文里的「特写」。
  if (/^two[_-]?shot$/.test(value) || /^(双人同框|双人镜)$/.test(value)) return 'medium'
  // 否定短语（不切/不用/避免/禁止 + 景别词）不产生景别，与角度的剥离逻辑对齐。
  const cleaned = value.replace(/(?:不切|不进入|不采用|不要|禁止|避免|不做|不用|无|非)\s*(?:单人|双人)?\s*(?:近景|中近景|特写|中景|全景|远景|close.?up|medium.?close|medium|wide|establishing)/gi, '')
  const token = lastToken(cleaned, new RegExp(`${SIZE_WORD}`, 'g'))
  if (!token) return null
  if (/two[_-]?shot|双人同框|双人镜/.test(token)) return 'medium'
  if (/特写|close.?up/.test(token)) return 'close_up'
  if (/中近景|近景|medium.?close/.test(token)) return 'medium_close'
  if (/全景|远景|wide|establishing/.test(token)) return 'wide'
  return /中景|medium/.test(token) ? 'medium' : null
}

function parseAngleToken(raw: string): DirectorAngle | null {
  const value = raw.toLowerCase()
  if (['eye_level', 'high_angle', 'low_angle', 'over_shoulder'].includes(value)) return value as DirectorAngle
  // 否定短语不产生角度（「避免过肩」不能读成 over_shoulder）
  const cleaned = value.replace(/(?:不进入|不采用|不要|禁止|避免|不做|无|非)\s*(?:正反打|反打|过肩|越肩|ots|pov|over.?shoulder)/g, '')
  const token = lastToken(cleaned, new RegExp(`${ANGLE_WORD}`, 'g'))
  if (!token) return null
  if (/eye_level|平视/.test(token)) return 'eye_level'
  if (/过肩|越肩|over.?shoulder|反打|ots|pov/.test(token)) return 'over_shoulder'
  if (/低角度|低机位|仰拍|仰视|low.?angle/.test(token)) return 'low_angle'
  return /高角度|俯拍|high.?angle/.test(token) ? 'high_angle' : null
}

function parseMovementToken(raw: string): DirectorMovement | null {
  const value = raw.toLowerCase()
  if (['static', 'follow', 'push_in', 'pull_back'].includes(value)) return value as DirectorMovement
  if (hasSlowMotionWord(value)) return null
  const token = lastToken(value, new RegExp(`${MOVEMENT_WORD}`, 'g'))
  if (!token) return null
  if (/后拉|拉远|拉成全景|pull.?back|dolly.?out|zoom.?out/.test(token)) return 'pull_back'
  if (/固定|static/.test(token)) return 'static'
  if (/跟拍|跟随|跟移|follow/.test(token)) return 'follow'
  return /推近|推镜|push/.test(token) ? 'push_in' : null
}

export function directorShotSizeOf(value: unknown): DirectorShotSize | null {
  const raw = text(value).toLowerCase()
  if (['wide', 'medium', 'medium_close', 'close_up'].includes(raw)) return raw as DirectorShotSize
  // 完整 coverage 文本：只读结构化前缀，散文（含否定句）不参与。
  return parseCoveragePrefix(raw).shotSize || parseSizeToken(raw)
}

export function directorAngleOf(value: unknown): DirectorAngle | null {
  const raw = text(value).toLowerCase()
  if (['eye_level', 'high_angle', 'low_angle', 'over_shoulder'].includes(raw)) return raw as DirectorAngle
  // 完整 coverage 文本：只读结构化前缀（补 eye_level/平视，旧正则漏了最常用的平视）。
  const prefix = parseCoveragePrefix(raw)
  if (prefix.angle) return prefix.angle
  return parseAngleToken(raw)
}

export function directorMovementOf(value: unknown): DirectorMovement | null {
  const raw = text(value).toLowerCase()
  if (['static', 'follow', 'push_in', 'pull_back'].includes(raw)) return raw as DirectorMovement
  if (hasSlowMotionWord(raw)) return null
  // 完整 coverage 文本：只读结构化前缀，散文里的「用 pull_back」不能在 static 之后覆盖它。
  const prefix = parseCoveragePrefix(raw)
  if (prefix.movement) return prefix.movement
  return parseMovementToken(raw)
}

const OPEN_BRACKETS = '（([【｛{'
const CLOSE_BRACKETS = '）)]】｝}'
const CUT_ARROW = /^(?:→|➜|⇒|=>|->)/

/**
 * 只把顶层箭头当作镜头切点。
 * D1 里常见“光扫桩→旧划痕→拖痕→尸”这类括号内枚举，是同一镜头的扫光目标，
 * 不是连续 cut；旧实现按箭头硬切会把一镜拆成假 coverage 序列。
 */
function splitCoverageCuts(raw: string): string[] {
  const parts: string[] = []
  let buffer = ''
  let depth = 0
  for (let index = 0; index < raw.length;) {
    const char = raw[index]
    if (OPEN_BRACKETS.includes(char)) {
      depth += 1
    } else if (CLOSE_BRACKETS.includes(char)) {
      depth = Math.max(0, depth - 1)
    } else if (depth === 0) {
      const arrow = CUT_ARROW.exec(raw.slice(index))
      if (arrow) {
        parts.push(buffer)
        buffer = ''
        index += arrow[0].length
        continue
      }
    }
    buffer += char
    index += 1
  }
  parts.push(buffer)
  return parts.map(part => part.trim()).filter(Boolean)
}

export function parseDirectorCoverageSteps(value: unknown): DirectorCoverageStep[] {
  const coverage = record(value)
  const structuredSteps = array(coverage?.steps)
  const input = coverage?.schemaVersion === DIRECTOR_COVERAGE_SCHEMA_VERSION && structuredSteps.length
    ? structuredSteps
    : splitCoverageCuts(text(value)).map(step => ({ text: step }))
  return input.map((raw, index) => {
    const step = record(raw) || {}
    return {
      schemaVersion: DIRECTOR_COVERAGE_SCHEMA_VERSION,
      index,
      text: text(step.text),
      shotSize: directorShotSizeOf(step.shotSize || step.shot_size || step.text),
      angle: directorAngleOf(step.angle || step.text),
      movement: directorMovementOf(step.movement || step.text),
      beatIds: array(step.beatIds || step.beat_ids).map(text).filter(Boolean),
      sourceRefs: array(step.sourceRefs || step.source_refs).filter(ref => typeof ref === 'string' ? Boolean(text(ref)) : Boolean(record(ref))),
      pairId: text(step.pairId || step.pair_id) || null,
      cutReason: text(step.cutReason || step.cut_reason) || null,
      screenLeft: text(step.screenLeft || step.screen_left) || null,
      screenRight: text(step.screenRight || step.screen_right) || null,
      axisSide: text(step.axisSide || step.axis_side) || null,
      axisCrossingReason: text(step.axisCrossingReason || step.axis_crossing_reason) || null,
    }
  }).filter(step => step.text)
}
