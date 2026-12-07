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
    // 整场都没有显式左右位时，不能留空让首帧模型自由发挥：两人及以上的场景
    // 按画内人物顺序建立一条确定轴线（先入画者左、后入画者右）。
    const fallbackCast = [...new Set(shots
      .filter(shot => shot.function !== 'insert')
      .flatMap(shot => shot.castOnScreen)
      .filter(Boolean))].slice(0, 2)
    const fallback = fallbackCast.length >= 2
      ? { screenLeft: fallbackCast[0], screenRight: fallbackCast[1], axisSide: 'A' as string | null }
      : null
    let context = candidates.find(shot => mappedShotIds.has(shot.shotId)) || candidates[0] || fallback
    if (!context) continue
    for (const shot of shots) {
      if (shot.function === 'insert') continue
      if (shot.screenLeft && shot.screenRight) {
        if (!shot.axisSide && !shot.axisCrossingReason
          && shot.screenLeft === context.screenLeft && shot.screenRight === context.screenRight && context.axisSide) {
          shot.axisSide = context.axisSide
          changed += 1
        }
        context = shot
        continue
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
