/**
 * D1 跨镜连续性状态：每镜入场/出场状态 + 变化必须链接剧本事件。
 * 纯解析，不校验源文；逐字证据与门禁由 director-plan.ts 负责。
 */

export const CONTINUITY_STATE_FIELDS = [
  'pose',
  'screenPosition',
  'gaze',
  'orientation',
  'wardrobe',
  'heldProp',
  'propHand',
  'propState',
  'lighting',
  'weather',
  'timeOfDay',
  'doors',
  'landmarks',
  'extras',
  'vfx',
  'speed',
  'injuries',
] as const

export type DirectorContinuityField = typeof CONTINUITY_STATE_FIELDS[number]
export type DirectorContinuityState = Record<DirectorContinuityField, string>

export interface DirectorContinuityChange {
  changedFields: string[]
  eventRef: string
  sourceRefs: Array<Record<string, unknown>>
  reason: string
  resolution: string
}

export interface DirectorShotContinuity {
  shotRef: string
  sceneKey: string
  entry: DirectorContinuityState
  exit: DirectorContinuityState
  entryProvided: boolean
  exitProvided: boolean
  changes: DirectorContinuityChange[]
}

type AnyRecord = Record<string, any>

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function record(value: unknown): AnyRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AnyRecord : null
}

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return value.split(/[，,、/]/).map(text).filter(Boolean)
  return array(value).map(text).filter(Boolean)
}

function sourceRefs(value: unknown): Array<Record<string, unknown>> {
  return array(value)
    .map(ref => typeof ref === 'string' ? { text: text(ref) } : record(ref))
    .filter((ref): ref is Record<string, unknown> => Boolean(ref))
}

function stateOf(value: unknown): DirectorContinuityState {
  const state = record(value) || {}
  const result = {} as DirectorContinuityState
  for (const field of CONTINUITY_STATE_FIELDS) {
    const snake = field.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)
    result[field] = text(state[field] ?? state[snake])
  }
  return result
}

function changeOf(raw: unknown): DirectorContinuityChange {
  const change = record(raw) || {}
  return {
    changedFields: strings(change.changedFields ?? change.changed_fields ?? change.fields),
    eventRef: text(change.eventRef ?? change.event_ref ?? change.beatId ?? change.beat_id),
    sourceRefs: sourceRefs(change.sourceRefs ?? change.source_refs),
    reason: text(change.reason ?? change.why),
    resolution: text(change.resolution ?? change.action).toLowerCase(),
  }
}

export function normalizeDirectorContinuityStates(value: unknown): DirectorShotContinuity[] {
  const container = record(value)
  const list = Array.isArray(value)
    ? value
    : array(container?.shots ?? container?.states)
  return list.map(raw => {
    const item = record(raw) || {}
    const entry = item.entry ?? item.entryState ?? item.entry_state
    const exit = item.exit ?? item.exitState ?? item.exit_state
    return {
      shotRef: text(item.shotRef ?? item.shot_ref ?? item.shotId ?? item.shot_id ?? item.directorShotId),
      sceneKey: text(item.sceneKey ?? item.scene_key),
      entry: stateOf(entry),
      exit: stateOf(exit),
      entryProvided: Boolean(record(entry)),
      exitProvided: Boolean(record(exit)),
      changes: array(item.changes).map(changeOf),
    }
  })
}