/** P4：段级连续性与统一门禁。只检查，不改写 P1/P2/P3。 */
import type { ShotPlan, ShotPlanShot } from './beat-shot-plan.js'
import type { EditorialPlan, EditorialShot } from './editorial-plan.js'
import type { GenerationSlice } from './generation-profile.js'

export interface ContinuityEdge {
  fromShotId: string
  toShotId: string
  sceneKey: string
  fromBlockingEnd: string | null
  toBlockingStart: string | null
  axisCrossingReason: string | null
  fromSides: { screenLeft: string | null; screenRight: string | null; axisSide: string | null }
  toSides: { screenLeft: string | null; screenRight: string | null; axisSide: string | null }
  fromDirectorShotIds: string[]
  toDirectorShotIds: string[]
  directorShotChanged: boolean
  axisChanged: boolean
  screenChanged: boolean
}

export interface ContinuityIssue {
  ruleId: string
  severity: 'error' | 'warning'
  shotIds: string[]
  message: string
  evidence: string
  action: string
}

export interface ContinuityGate {
  edges: ContinuityEdge[]
  issues: ContinuityIssue[]
  gate: { passed: boolean; errorCount: number; warningCount: number }
}

export interface ContinuitySoundUnit {
  sceneKey: string
  kinds: string[]
}

export interface ContinuityInput {
  shotPlan: ShotPlan
  editorialPlan: EditorialPlan
  slices?: GenerationSlice[]
  soundUnits?: ContinuitySoundUnit[]
}

function sidesOf(shot: ShotPlanShot | undefined): ContinuityEdge['fromSides'] {
  return {
    screenLeft: shot?.screenLeft ?? null,
    screenRight: shot?.screenRight ?? null,
    axisSide: shot?.axisSide ?? null,
  }
}

function sceneKeyOf(shot: EditorialShot): string {
  return `${shot.sceneId ?? ''}|${shot.sceneLabel}`
}

function soundCovers(kinds: string[]): boolean {
  return kinds.some(kind => ['ambience', 'crowd', 'silence'].includes(kind))
}

export function buildContinuityGate(input: ContinuityInput): ContinuityGate {
  const issues: ContinuityIssue[] = []
  const add = (ruleId: string, severity: 'error' | 'warning', shotIds: string[], message: string, evidence: string, action: string) =>
    issues.push({ ruleId, severity, shotIds, message, evidence, action })
  const shots = new Map(input.shotPlan.shots.map(shot => [shot.shotId, shot]))
  const editorial = new Map(input.editorialPlan.shots.map(shot => [shot.shotId, shot]))
  const edges: ContinuityEdge[] = []

  for (const scene of input.editorialPlan.scenes) {
    const sceneKey = `${scene.sceneId ?? ''}|${scene.label}`
    const sceneShots = scene.shotIds.map(id => editorial.get(id)).filter((shot): shot is EditorialShot => Boolean(shot))
    if (!sceneShots.length) continue
    const hasOpening = sceneShots.some(shot => ['establishing', 'master', 'two_shot', 'long_take'].includes(shot.function))
    if (!hasOpening) {
      add('P4-C2', 'error', sceneShots.map(shot => shot.shotId),
        '场景没有建立/Master 或受控长镜', scene.label,
        '补一个建立/Master，或把主观/细节开场记录为明确例外')
    }
    for (let index = 0; index < sceneShots.length - 1; index += 1) {
      const from = sceneShots[index]
      const to = sceneShots[index + 1]
      const fromPlan = shots.get(from.shotId)
      const toPlan = shots.get(to.shotId)
      const fromSides = sidesOf(fromPlan)
      const toSides = sidesOf(toPlan)
      const skipSides = from.function === 'insert' || to.function === 'insert'
      const axisChanged = !skipSides
        && Boolean(fromSides.axisSide && toSides.axisSide)
        && fromSides.axisSide !== toSides.axisSide
      const screenChanged = !skipSides
        && (fromSides.screenLeft !== toSides.screenLeft || fromSides.screenRight !== toSides.screenRight)
        && Boolean(fromSides.screenLeft || fromSides.screenRight || toSides.screenLeft || toSides.screenRight)
      const edge: ContinuityEdge = {
        fromShotId: from.shotId,
        toShotId: to.shotId,
        sceneKey,
        fromBlockingEnd: fromPlan?.blockingEnd ?? null,
        toBlockingStart: toPlan?.blockingStart ?? null,
        axisCrossingReason: toPlan?.axisCrossingReason ?? null,
        fromSides,
        toSides,
        fromDirectorShotIds: [...(from.directorShotIds || [])],
        toDirectorShotIds: [...(to.directorShotIds || [])],
        directorShotChanged: (from.directorShotIds || []).join('|') !== (to.directorShotIds || []).join('|'),
        axisChanged,
        screenChanged,
      }
      edges.push(edge)
      if (axisChanged || screenChanged) {
        const justifiedCrossing = Boolean(toPlan?.axisCrossingReason?.trim())
        add(justifiedCrossing ? 'P4-C1-EXCEPTION' : 'P4-C1', justifiedCrossing ? 'warning' : 'error', [from.shotId, to.shotId],
          justifiedCrossing ? '镜头改变屏幕方向/轴线；已记录有意越轴理由，需人工确认呈现清晰' : '相邻镜头的屏幕左右/轴线发生无依据翻转',
          justifiedCrossing ? `${from.shotId} → ${to.shotId}：${toPlan?.axisCrossingReason}` : `${from.shotId} → ${to.shotId}`,
          justifiedCrossing ? '确认前镜已建立新轴，或通过 neutral/on-axis 镜头、运动穿越、切场清楚交代空间变化' : '回到场景契约统一屏幕方向；若有意越轴，在当前镜头记录理由并说明建立新轴的方式')
      }
    }
  }

  const slicesByShot = new Map<string, GenerationSlice[]>()
  for (const slice of input.slices || []) {
    const list = slicesByShot.get(slice.shotId) || []
    list.push(slice)
    slicesByShot.set(slice.shotId, list)
  }
  for (const [shotId, list] of slicesByShot) {
    if (list.length <= 1) continue
    if (list.some(slice => slice.index > 1 && slice.seam !== 'seamless')) {
      add('P4-C4', 'error', [shotId], '同镜切片存在非无缝接缝', shotId, '切片接缝改为 seamless；必要时回到 P3 重切')
    }
  }

  const soundMap = new Map((input.soundUnits || []).map(unit => [unit.sceneKey, unit.kinds]))
  for (const scene of input.editorialPlan.scenes) {
    const sceneKey = `${scene.sceneId ?? ''}|${scene.label}`
    if (!input.soundUnits) {
      add('P4-C3', 'warning', scene.shotIds, '声音计划尚未提供', scene.label,
        '生成前用声音计划补齐环境声/群众声/静默覆盖')
      continue
    }
    if (!soundCovers(soundMap.get(sceneKey) || [])) {
      add('P4-C3', 'error', scene.shotIds, '场景没有环境声/群众声/静默覆盖', scene.label,
        '回到声音计划补一条 ambience/crowd/silence 线索')
    }
  }

  const errorCount = issues.filter(issue => issue.severity === 'error').length
  const warningCount = issues.filter(issue => issue.severity === 'warning').length
  return { edges, issues, gate: { passed: errorCount === 0, errorCount, warningCount } }
}
