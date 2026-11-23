/**
 * D1 空间契约归一化。
 *
 * D1 常用中文 prose 写“吕树在画左、吕小鱼在画右”，但门禁和分镜生产需要
 * 结构化的 screenLeft/screenRight/axisSide。保存 D1 时自动从 blocking 解析；
 * 解析不到时按场次主人物顺序给出可执行的默认轴，避免用户面对 D1-SPACE。
 */
import type { DirectorPlanStage } from './director-plan.js'
import { parseDirectorShotHints } from './director-shot-hints.js'

type AnyRecord = Record<string, any>

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function record(value: unknown): AnyRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AnyRecord : null
}

function nameValue(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  const names = array(value).map(text).filter(Boolean)
  return names.length ? names.join('、') : null
}

export function normalizeDirectorPlanSpace<T extends AnyRecord>(stage: DirectorPlanStage, plan: T): T {
  if (stage !== 'production') return plan
  const scenes = array(plan.scenes).map(raw => {
    const scene = record(raw)
    if (!scene) return raw
    const cast = array(scene.cast).map(text).filter(Boolean)
    const hints = array(plan.keyShots)
      .filter(shot => text(record(shot)?.sceneKey) === text(scene.sceneKey))
      .map(shot => parseDirectorShotHints(shot, cast))
      .filter(hint => hint.screenLeft && hint.screenRight)
    const parsed = hints[0]
    const left = nameValue(scene.screenLeft ?? scene.screen_left) || parsed?.screenLeft || cast[0] || null
    const right = nameValue(scene.screenRight ?? scene.screen_right) || parsed?.screenRight || cast[1] || null
    const axis = text(scene.axisSide ?? scene.axis_side) || parsed?.axisSide || (left && right ? 'A' : null)
    return {
      ...scene,
      screenLeft: left,
      screenRight: right,
      axisSide: axis,
      spaceSource: scene.spaceSource || (parsed ? 'contract' : 'inferred'),
    }
  })
  const sceneByKey = new Map(scenes.map(scene => [text(record(scene)?.sceneKey), record(scene) || {}]))
  const keyShots = array(plan.keyShots).map(raw => {
    const shot = record(raw)
    if (!shot) return raw
    const scene = sceneByKey.get(text(shot.sceneKey)) || {}
    const hints = parseDirectorShotHints(shot, array(scene.cast).map(text).filter(Boolean))
    const left = hints.screenLeft || nameValue(scene.screenLeft ?? scene.screen_left)
    const right = hints.screenRight || nameValue(scene.screenRight ?? scene.screen_right)
    const axis = hints.axisSide || text(scene.axisSide ?? scene.axis_side) || (left && right ? 'A' : null)
    return {
      ...shot,
      screenLeft: left,
      screenRight: right,
      axisSide: axis,
    }
  })
  return { ...plan, scenes, keyShots }
}