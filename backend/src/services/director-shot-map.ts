/** D1 关键导演镜头 -> P1 ShotPlan 的确定性映射与一致性门禁。 */
import type { DirectorPlanView } from './director-plan.js'
import type { ShotPlan, ShotPlanShot } from './beat-shot-plan.js'

export interface DirectorShotMapping {
  directorShotId: string
  shotId: string
  sceneKey: string
  purpose: string
  reason: string
  fallback: boolean
}

export interface DirectorMappingIssue {
  ruleId: string
  severity: 'error' | 'warning'
  shotIds: string[]
  message: string
  evidence: string
  action: string
}

export interface DirectorMappingResult {
  mappings: DirectorShotMapping[]
  issues: DirectorMappingIssue[]
  gate: { passed: boolean; errorCount: number; warningCount: number }
}

type AnyRecord = Record<string, any>

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function record(value: unknown): AnyRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AnyRecord : null
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function countGate(issues: DirectorMappingIssue[]) {
  const errorCount = issues.filter(issue => issue.severity === 'error').length
  const warningCount = issues.filter(issue => issue.severity === 'warning').length
  return { passed: errorCount === 0, errorCount, warningCount }
}

function applyHint(shot: ShotPlanShot, keyShot: AnyRecord, mapping: DirectorShotMapping): void {
  shot.directorShotIds = unique([...(shot.directorShotIds || []), mapping.directorShotId])
  const purpose = text(keyShot.purpose)
  if (purpose) shot.coverageReason = [shot.coverageReason, purpose].filter(Boolean).join('；')
  const performanceCast = array(keyShot.performanceCast).map(text).filter(Boolean)
  if (performanceCast.length) shot.performanceCast = unique([...(shot.performanceCast || []), ...performanceCast])
  const vfxCueIds = array(keyShot.vfxCueIds).map(text).filter(Boolean)
  if (vfxCueIds.length) shot.vfxCueIds = unique([...(shot.vfxCueIds || []), ...vfxCueIds])
  const coverage = record(keyShot.coverage) || record(keyShot.camera)
  if (!coverage) return
  const shotSize = text(coverage.shotSize || coverage.shot_size)
  const angle = text(coverage.angle)
  const movement = text(coverage.movement)
  if (['wide', 'medium', 'medium_close', 'close_up'].includes(shotSize)) {
    shot.camera.shotSize = shotSize as ShotPlanShot['camera']['shotSize']
  }
  if (['eye_level', 'high_angle', 'over_shoulder'].includes(angle)) {
    shot.camera.angle = angle as ShotPlanShot['camera']['angle']
  }
  if (['static', 'follow', 'push_in'].includes(movement)) {
    shot.camera.movement = movement as ShotPlanShot['camera']['movement']
  }
}

export function buildDirectorShotMappings(
  shotPlan: ShotPlan,
  directorPlan: DirectorPlanView,
): DirectorMappingResult {
  const issues: DirectorMappingIssue[] = []
  const add = (ruleId: string, severity: 'error' | 'warning', shotIds: string[], message: string, evidence: string, action: string) => {
    issues.push({ ruleId, severity, shotIds, message, evidence, action })
  }
  const plan = record(directorPlan.document?.plan) || {}
  const keyShots = array(plan.keyShots)
  const directorScenes = array(plan.scenes)
  const mappings: DirectorShotMapping[] = []

  if (!keyShots.length) {
    add('D1-MAP-01', 'error', [], 'D1 没有关键导演镜头，不能接 P1', 'keyShots', '回到 D1 补关键镜头并重新批准')
  }
  const shotsByScene = new Map<string, ShotPlanShot[]>()
  for (const shot of shotPlan.shots) {
    const list = shotsByScene.get(shot.sceneLabel) || []
    list.push(shot)
    shotsByScene.set(shot.sceneLabel, list)
  }
  for (const scene of directorScenes) {
    const sceneKey = text(record(scene)?.sceneKey)
    if (sceneKey && !(shotsByScene.get(sceneKey) || []).length) {
      add('D1-MAP-02', 'error', [], `D1 场次 ${sceneKey} 没有 P1 镜头`, sceneKey, '回到 D1/P1 补齐场次')
    }
  }

  for (const rawShot of keyShots) {
    const keyShot = record(rawShot)
    if (!keyShot) continue
    const directorShotId = text(keyShot.directorShotId || keyShot.shotId)
    const sceneKey = text(keyShot.sceneKey)
    const purpose = text(keyShot.purpose) || directorShotId
    if (!directorShotId) {
      add('D1-MAP-03', 'error', [], 'D1 关键镜头缺少 directorShotId', '-', '补稳定 ID')
      continue
    }
    const sceneShots = shotsByScene.get(sceneKey) || []
    if (!sceneShots.length) {
      add('D1-MAP-04', 'error', [], `D1 关键镜头 ${directorShotId} 的场次 ${sceneKey || '未定'} 没有 P1 镜头`, directorShotId, '补 P1 场次或修 D1')
      continue
    }
    const beatIds = new Set(array(keyShot.beatIds).map(text).filter(Boolean))
    const scored = sceneShots.map(shot => ({
      shot,
      score: [...shot.beatIds].filter(id => beatIds.has(id)).length,
    })).sort((left, right) => right.score - left.score)
    const best = scored[0]
    if (!best) continue
    const fallback = best.score === 0
    const mapping: DirectorShotMapping = {
      directorShotId,
      shotId: best.shot.shotId,
      sceneKey,
      purpose,
      reason: fallback
        ? '同场无 Beat 交集，按场次首个/最前镜头落实'
        : `同场且 ${best.score} 个 Beat 交集`,
      fallback,
    }
    mappings.push(mapping)
    applyHint(best.shot, keyShot, mapping)
    if (fallback) {
      add('D1-MAP-05', 'warning', [best.shot.shotId], `D1 关键镜头 ${directorShotId} 没有 Beat 交集，使用同场镜头 ${best.shot.shotId}`, directorShotId, '核对关键镜头是否落在正确 Beat')
    }
  }

  return { mappings, issues, gate: countGate(issues) }
}