/**
 * D1 关键镜头的文本契约解析。
 *
 * D1 目前以人可读的 coverage/blocking 文本保存镜头调度；这里把它解析成
 * V3 ShotPlan 可执行的景别、角度、运镜、屏幕左右、轴线和前景肩。
 * 只做保守解析：多步覆盖不强行压成单一景别，左右不明确时不伪造。
 */

import {
  directorAngleOf,
  directorMovementOf,
  directorShotSizeOf,
  parseDirectorCoverageSteps,
  type DirectorCoverageStep,
  type DirectorShotSize,
  type DirectorAngle,
  type DirectorMovement,
} from './director-coverage-contract.js'

export { directorAngleOf, directorMovementOf, directorShotSizeOf, parseDirectorCoverageSteps } from './director-coverage-contract.js'
export type { DirectorCoverageStep, DirectorShotSize, DirectorAngle, DirectorMovement } from './director-coverage-contract.js'

export interface DirectorShotHints {
  rawText: string
  steps: DirectorCoverageStep[]
  shotSize: DirectorShotSize | null
  angle: DirectorAngle | null
  movement: DirectorMovement | null
  screenLeft: string | null
  screenRight: string | null
  axisSide: string | null
  foregroundShoulder: string | null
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

function cameraFromSteps(steps: DirectorCoverageStep[]): Pick<DirectorShotHints, 'shotSize' | 'angle' | 'movement'> {
  if (!steps.length) return { shotSize: null, angle: null, movement: null }
  if (steps.length === 1) {
    return { shotSize: steps[0].shotSize, angle: steps[0].angle, movement: steps[0].movement }
  }
  // 多步覆盖是“建立→中景/OTS→插入”这类序列，不能把其中一步的特写/角度
  // 强行套到整组关键镜头上；镜头细节由 P1 ShotPlan 按覆盖步骤展开。
  return { shotSize: null, angle: null, movement: null }
}

function castNamesOf(cast: unknown): string[] {
  return array(cast).map(text).filter(Boolean)
}

function explicitSideFor(name: string, raw: string): 'left' | 'right' | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (new RegExp(`(?:画面|屏幕|画)\\s*左\\s*[：:]\\s*@?${escaped}`).test(raw)) return 'left'
  if (new RegExp(`(?:画面|屏幕|画)\\s*右\\s*[：:]\\s*@?${escaped}`).test(raw)) return 'right'
  if (new RegExp(`${escaped}\\s*(?:在)?\\s*(?:画面|屏幕|画)?\\s*左`).test(raw)) return 'left'
  if (new RegExp(`${escaped}\\s*(?:在)?\\s*(?:画面|屏幕|画)?\\s*右`).test(raw)) return 'right'
  return null
}

function sidesFromText(raw: string, cast: string[]): { left: string | null; right: string | null } {
  const left: string[] = []
  const right: string[] = []
  for (const name of cast) {
    const side = explicitSideFor(name, raw)
    if (side === 'left') left.push(name)
    if (side === 'right') right.push(name)
  }
  // 只接受“明确一左一右”，否则不覆盖场景契约，避免把“吕小鱼在吕树右前方”
  // 这类参照关系误判成屏幕左右。
  if (left.length !== 1 || right.length !== 1 || left[0] === right[0]) return { left: null, right: null }
  return { left: left[0], right: right[0] }
}

function foregroundFromText(raw: string, cast: string[]): string | null {
  for (const name of cast) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`过\\s*@?${escaped}\\s*的?\\s*肩`).test(raw)) return name
    if (new RegExp(`${escaped}[^。；，]{0,4}(?:左|右)前景`).test(raw)) return name
  }
  return null
}

function nameValue(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  const list = array(value).map(text).filter(Boolean)
  return list.length ? list.join('、') : null
}

export function parseDirectorShotHints(keyShot: unknown, cast: unknown): DirectorShotHints {
  const shot = record(keyShot) || {}
  const coverage = shot.coverage ?? shot.camera
  const rawText = [text(coverage), text(shot.blocking), text(shot.performance), text(shot.purpose)]
    .filter(Boolean)
    .join('；')
  const coverageObject = record(coverage)
  const steps = parseDirectorCoverageSteps(coverage)
  const coverageText = coverageObject && steps.length
    ? steps.map(step => step.text).join(' → ')
    : text(coverage)
  const camera = coverageObject
    ? {
        shotSize: directorShotSizeOf(coverageObject.shotSize || coverageObject.shot_size),
        angle: directorAngleOf(coverageObject.angle),
        movement: directorMovementOf(coverageObject.movement),
      }
    : cameraFromSteps(steps)
  const names = castNamesOf(cast)
  const textSides = sidesFromText(rawText, names)
  const fieldLeft = nameValue(shot.screenLeft ?? shot.screen_left)
  const fieldRight = nameValue(shot.screenRight ?? shot.screen_right)
  const sides = fieldLeft && fieldRight
    ? { left: fieldLeft, right: fieldRight }
    : textSides
  const foreground = text(coverageObject?.foregroundShoulder || coverageObject?.foreground_shoulder)
    || nameValue(shot.foregroundShoulder ?? shot.foreground_shoulder)
    || foregroundFromText(rawText, names)
  const axisText = text(shot.axisSide ?? shot.axis_side)
  const axis = /轴线\s*([AB])|axis\s*([AB])/i.exec(rawText)
  return {
    rawText: [coverageText, text(shot.blocking), text(shot.performance), text(shot.purpose)].filter(Boolean).join('；'),
    steps,
    ...camera,
    screenLeft: sides.left,
    screenRight: sides.right,
    axisSide: axisText || (axis ? `${(axis[1] || axis[2]).toUpperCase()}` : (sides.left && sides.right ? 'A' : null)),
    foregroundShoulder: foreground || null,
  }
}
