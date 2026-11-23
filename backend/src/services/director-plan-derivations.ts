/**
 * D0/D1 合法改写的可审阅映射：源情节/台词 → 改写结果 → 改写理由。
 * 纯解析，不校验源文；逐字来源与门禁由 director-plan.ts 负责。
 */

export interface DirectorPlanDerivationTarget {
  sceneKey: string | null
  beatId: string | null
  directorShotId: string | null
}

export interface DirectorPlanDerivation {
  kind: string
  sourceRefs: Array<Record<string, unknown>>
  result: string
  reason: string
  target: DirectorPlanDerivationTarget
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

function normalizeSourceRefs(value: unknown): Array<Record<string, unknown>> {
  return array(value)
    .map(ref => typeof ref === 'string' ? { text: text(ref) } : record(ref))
    .filter((ref): ref is Record<string, unknown> => Boolean(ref))
}

export function normalizeDirectorDerivations(value: unknown): DirectorPlanDerivation[] {
  return array(value).map(raw => {
    const item = record(raw) || {}
    const target = record(item.target) || {}
    return {
      kind: text(item.kind) || 'rewrite',
      sourceRefs: normalizeSourceRefs(item.sourceRefs ?? item.source_refs),
      result: text(item.result ?? item.rewritten ?? item.outcome),
      reason: text(item.reason ?? item.why),
      target: {
        sceneKey: text(target.sceneKey ?? target.scene_key ?? item.sceneKey ?? item.scene_key) || null,
        beatId: text(target.beatId ?? target.beat_id ?? item.beatId ?? item.beat_id) || null,
        directorShotId: text(target.directorShotId ?? target.director_shot_id ?? item.directorShotId ?? item.director_shot_id) || null,
      },
    }
  })
}