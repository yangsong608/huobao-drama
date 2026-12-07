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

/**
 * 模型有时把 target 写成单个字符串（例如 "S1_bridge_night" / "B3" / "D0S5"）而非对象。
 * 旧实现用 record() 读取会把整个 target 丢弃，导致下一轮审核误报「未绑定场景/Beat/镜头」，
 * 进而触发 D0 自动审核的无限返修循环。这里按 ID 形态做保守推断，仅填补本来会丢失的字段。
 */
function normalizeDerivationTarget(raw: unknown): DirectorPlanDerivationTarget {
  const objectTarget = record(raw)
  if (objectTarget) {
    return {
      sceneKey: text(objectTarget.sceneKey ?? objectTarget.scene_key) || null,
      beatId: text(objectTarget.beatId ?? objectTarget.beat_id) || null,
      directorShotId: text(objectTarget.directorShotId ?? objectTarget.director_shot_id) || null,
    }
  }
  const scalar = text(raw)
  if (!scalar) return { sceneKey: null, beatId: null, directorShotId: null }
  // 导演镜头 ID（D0S1 / D1S3 / shot-2）
  if (/^(?:d[01]s\d+|shot[-\s]?\d+)/i.test(scalar)) {
    return { sceneKey: null, beatId: null, directorShotId: scalar }
  }
  // Beat ID（B1 / B1_arrival / beat-2）
  if (/^(?:b\d+|beat[-\s]?\d+)/i.test(scalar)) {
    return { sceneKey: null, beatId: scalar, directorShotId: null }
  }
  // 场次 ID（S1 / S1_bridge / scene-2）或显式 scene 前缀
  if (/^(?:s\d+|scene[-\s]?\d+)/i.test(scalar)) {
    return { sceneKey: scalar, beatId: null, directorShotId: null }
  }
  // 无法可靠判定归属时，不猜测，保持未绑定由审核规则按 warning 处理。
  return { sceneKey: null, beatId: null, directorShotId: null }
}

export function normalizeDirectorDerivations(value: unknown): DirectorPlanDerivation[] {
  return array(value).map(raw => {
    const item = record(raw) || {}
    const rawTarget = item.target ?? item.sceneKey ?? item.beatId ?? item.directorShotId
      ?? item.scene_key ?? item.beat_id ?? item.director_shot_id
    const target = normalizeDerivationTarget(rawTarget)
    return {
      kind: text(item.kind) || 'rewrite',
      sourceRefs: normalizeSourceRefs(item.sourceRefs ?? item.source_refs),
      result: text(item.result ?? item.rewritten ?? item.outcome),
      reason: text(item.reason ?? item.why),
      target,
    }
  })
}