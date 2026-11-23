/** V3 进入 P2/P4 前仅补缺省，显式冲突由 P4 报告，不能抹除批准的设计。 */
import type { ShotPlan } from './beat-shot-plan.js'
import type { DirectorShotMapping } from './director-shot-map.js'

export function normalizeShotPlanSceneSides(
  shotPlan: ShotPlan,
  mappings: DirectorShotMapping[] = [],
): number {
  const mappedShotIds = new Set(mappings.map(mapping => mapping.shotId))
  let changed = 0
  const scenes = new Map<string, typeof shotPlan.shots>()
  for (const shot of shotPlan.shots) {
    const sceneKey = JSON.stringify([shot.sceneId ?? null, shot.sceneLabel])
    const list = scenes.get(sceneKey) || []
    list.push(shot)
    scenes.set(sceneKey, list)
  }
  for (const shots of scenes.values()) {
    const candidates = shots.filter(shot =>
      shot.function !== 'insert'
      && shot.screenLeft
      && shot.screenRight,
    )
    if (!candidates.length) continue
    // 场首缺省可借用已映射镜；之后跟随最近明确的人物对/轴线段。
    let context = candidates.find(shot => mappedShotIds.has(shot.shotId)) || candidates[0]
    for (const shot of shots) {
      if (shot.function === 'insert') continue
      if (shot.screenLeft && shot.screenRight) {
        if (!shot.axisSide && !shot.axisCrossingReason
          && shot.screenLeft === context.screenLeft && shot.screenRight === context.screenRight && context.axisSide) {
          shot.axisSide = context.axisSide
          changed += 1
        }
        context = shot
      }
      const axis = context.axisSide || 'A'
      if ((shot.screenLeft && shot.screenLeft !== context.screenLeft)
        || (shot.screenRight && shot.screenRight !== context.screenRight)
        || (shot.axisSide && shot.axisSide !== axis)
        || (shot.axisCrossingReason && context !== shot)) continue
      if (!shot.screenLeft || !shot.screenRight || !shot.axisSide) {
        shot.screenLeft ||= context.screenLeft
        shot.screenRight ||= context.screenRight
        shot.axisSide ||= axis
        changed += 1
      }
    }
  }
  return changed
}
