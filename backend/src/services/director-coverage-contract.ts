export type DirectorShotSize = 'wide' | 'medium' | 'medium_close' | 'close_up'
export type DirectorAngle = 'eye_level' | 'high_angle' | 'low_angle' | 'over_shoulder'
export type DirectorMovement = 'static' | 'follow' | 'push_in'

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

export function directorShotSizeOf(value: unknown): DirectorShotSize | null {
  const raw = text(value).toLowerCase()
  if (['wide', 'medium', 'medium_close', 'close_up'].includes(raw)) return raw as DirectorShotSize
  const token = lastToken(raw, /特写|close.?up|中近景|近景|medium.?close|全景|远景|wide|establishing|中景|medium/g)
  if (!token) return null
  if (/特写|close.?up/.test(token)) return 'close_up'
  if (/中近景|近景|medium.?close/.test(token)) return 'medium_close'
  if (/全景|远景|wide|establishing/.test(token)) return 'wide'
  return /中景|medium/.test(token) ? 'medium' : null
}

export function directorAngleOf(value: unknown): DirectorAngle | null {
  const raw = text(value).toLowerCase()
  if (['eye_level', 'high_angle', 'low_angle', 'over_shoulder'].includes(raw)) return raw as DirectorAngle
  const token = lastToken(raw, /过肩|越肩|over.?shoulder|反打|ots|pov|低角度|低机位|仰拍|仰视|low.?angle|高角度|俯拍|high.?angle/g)
  if (!token) return null
  if (/过肩|越肩|over.?shoulder|反打|ots|pov/.test(token)) return 'over_shoulder'
  if (/低角度|低机位|仰拍|仰视|low.?angle/.test(token)) return 'low_angle'
  return /高角度|俯拍|high.?angle/.test(token) ? 'high_angle' : null
}

export function directorMovementOf(value: unknown): DirectorMovement | null {
  const raw = text(value).toLowerCase()
  if (['static', 'follow', 'push_in'].includes(raw)) return raw as DirectorMovement
  if (/固定|static/.test(raw)) return 'static'
  if (/跟拍|跟随|跟移|follow/.test(raw)) return 'follow'
  return /推近|推镜|push/.test(raw) ? 'push_in' : null
}

export function parseDirectorCoverageSteps(value: unknown): DirectorCoverageStep[] {
  const coverage = record(value)
  const structuredSteps = array(coverage?.steps)
  const input = coverage?.schemaVersion === DIRECTOR_COVERAGE_SCHEMA_VERSION && structuredSteps.length
    ? structuredSteps
    : text(value).split(/\s*(?:→|->|➜|⇒)\s*/).filter(Boolean).map(step => ({ text: step }))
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
