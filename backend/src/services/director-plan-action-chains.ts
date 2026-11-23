/**
 * D1 动作戏事件链：起势 → 接触/局势变化 → 结果 → 各方反应。
 * 纯解析，不校验源文；逐字证据与门禁由 director-plan.ts 负责。
 */

export interface DirectorActionEvent {
  phase: string
  description: string
  sourceRefs: Array<Record<string, unknown>>
  participants: string[]
  positions: string
  direction: string
  speed: string
  landmark: string
  props: string[]
  stateBefore: string
  stateAfter: string
  cuttableAt: string
}

export interface DirectorActionCoverage {
  type: string
  shotRef: string
  participant: string
  purpose: string
}

export interface DirectorActionChain {
  actionId: string
  kind: string
  sceneKey: string
  participants: string[]
  events: DirectorActionEvent[]
  coverage: DirectorActionCoverage[]
  score: string
  round: string
  equipment: string[]
  boundary: string
  sfx: string[]
  vfx: string[]
  safety: string
}

type AnyRecord = Record<string, any>

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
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

function normalizeEvent(raw: unknown): DirectorActionEvent {
  const event = record(raw) || {}
  return {
    phase: text(event.phase || event.stage).toLowerCase(),
    description: text(event.description || event.text || event.action),
    sourceRefs: sourceRefs(event.sourceRefs ?? event.source_refs),
    participants: strings(event.participants ?? event.cast),
    positions: text(event.positions ?? event.blocking ?? event.position),
    direction: text(event.direction ?? event.movement),
    speed: text(event.speed ?? event.tempo),
    landmark: text(event.landmark ?? event.geography),
    props: strings(event.props ?? event.prop),
    stateBefore: text(event.stateBefore ?? event.state_before),
    stateAfter: text(event.stateAfter ?? event.state_after),
    cuttableAt: text(event.cuttableAt ?? event.cuttable_at ?? event.cutPoint),
  }
}

function normalizeCoverage(raw: unknown): DirectorActionCoverage {
  const coverage = record(raw) || {}
  return {
    type: text(coverage.type ?? coverage.coverageType ?? coverage.coverage_type).toLowerCase(),
    shotRef: text(coverage.shotRef ?? coverage.shot_ref ?? coverage.shotId ?? coverage.directorShotId ?? coverage.beatId),
    participant: text(coverage.participant ?? coverage.character),
    purpose: text(coverage.purpose ?? coverage.reason),
  }
}

export function normalizeDirectorActionChains(value: unknown): DirectorActionChain[] {
  return array(value).map(raw => {
    const chain = record(raw) || {}
    return {
      actionId: text(chain.actionId ?? chain.action_id),
      kind: text(chain.kind ?? chain.type).toLowerCase(),
      sceneKey: text(chain.sceneKey ?? chain.scene_key),
      participants: strings(chain.participants ?? chain.cast),
      events: array(chain.events).map(normalizeEvent),
      coverage: array(chain.coverage).map(normalizeCoverage),
      score: text(chain.score),
      round: text(chain.round),
      equipment: strings(chain.equipment),
      boundary: text(chain.boundary ?? chain.boundaries),
      sfx: strings(chain.sfx),
      vfx: strings(chain.vfx),
      safety: text(chain.safety ?? chain.safetyBoundary ?? chain.safety_boundary),
    }
  })
}