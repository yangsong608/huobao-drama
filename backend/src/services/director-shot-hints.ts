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
  /** D1 明确写“在画外”的人物；他们不能进画内合同，否则首帧/视频会多出一个人。 */
  castOffScreen: string[]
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
    // “过黑衣人右肩”“过沈砚左肩”是武打/双人镜最常见的写法；
    // 旧正则只认“过X肩”，中间的“右/左/的”会让过肩人物丢失，进而把主体误当肩位、触发轴线翻转。
    if (new RegExp(`过\\s*@?${escaped}\\s*(?:的)?\\s*(?:左|右)?\\s*肩`).test(raw)) return name
    if (new RegExp(`${escaped}[^。；，]{0,4}(?:左|右)前景`).test(raw)) return name
  }
  return null
}

function nameValue(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  const list = array(value).map(text).filter(Boolean)
  return list.length ? list.join('、') : null
}

/**
 * 左右位只保留角色名：“黑衣人（右前景肩）”“沈砚（背影）”分别是过肩位/走位说明，
 * 不是另一个人。带注释会让 P4 连续性把相邻镜判成屏幕左右翻转。
 */
function cleanSideName(value: string | null): string | null {
  if (!value) return null
  const cleaned = value
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/^(?:画面|屏幕)?\s*[左右]\s*[：:]?\s*/, '')
    .trim()
  return cleaned || null
}

/**
 * 只认“名字紧邻画外”的写法（“女子在画外下方”“画外的林砚”）。
 * 目的/氛围里泛泛提到“画外音”不算，避免把 OS 说话人误判成离画。
 */
function offscreenNamesFromText(raw: string, cast: string[]): string[] {
  const found: string[] = []
  for (const name of cast) {
    if (!name) continue
    const aliases = new Set([name])
    if (name.length >= 3) aliases.add(name.slice(-2))
    for (const alias of aliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const before = new RegExp(`${escaped}[^。；，,、]{0,6}(?:在|位于|留在|只在|处于)?\\s*画外(?!音)`)
      const after = new RegExp(`画外(?!音)[^。；，,、]{0,4}(?:的|是|只有|仅有)?\\s*${escaped}`)
      if (before.test(raw) || after.test(raw)) {
        found.push(name)
        break
      }
    }
  }
  return [...new Set(found)]
}

export function parseDirectorShotHints(keyShot: unknown, cast: unknown): DirectorShotHints {
  const shot = record(keyShot) || {}
  const coverage = shot.coverage ?? shot.camera
  const rawText = [text(coverage), text(shot.blocking), text(shot.performance), text(shot.purpose)]
    .filter(Boolean)
    .join('；')
  const coverageObject = record(coverage)
  // 结构化对象可能带 text/step 文本供逐字段回退；旧的 text(coverage) 对对象返回空，
  // 导致「结构化字段优先 + 文本兜底」实际只走结构化，缺字段就丢机位。
  const coverageFallbackText = coverageObject
    ? text(coverageObject.text || coverageObject.step || coverageObject.coverage)
    : ''
  const steps = coverageFallbackText && !array(coverageObject?.steps).length
    ? parseDirectorCoverageSteps(coverageFallbackText)
    : parseDirectorCoverageSteps(coverage)
  const coverageText = coverageObject && steps.length
    ? steps.map(step => step.text).join(' → ')
    : (coverageFallbackText || text(coverage))
  // 阶段 1.3：结构化字段优先；单个字段缺失时逐字段回退到文本解析。
  // 旧实现是 coverageObject 有无的二选一：结构化对象缺一个字段就整镜丢掉该机位。
  const stepCamera = cameraFromSteps(steps)
  const camera = coverageObject
    ? {
        shotSize: directorShotSizeOf(coverageObject.shotSize || coverageObject.shot_size) || stepCamera.shotSize,
        angle: directorAngleOf(coverageObject.angle) || stepCamera.angle,
        movement: directorMovementOf(coverageObject.movement) || stepCamera.movement,
      }
    : stepCamera
  const names = castNamesOf(cast)
  const textSides = sidesFromText(rawText, names)
  const fieldLeft = cleanSideName(nameValue(shot.screenLeft ?? shot.screen_left))
  const fieldRight = cleanSideName(nameValue(shot.screenRight ?? shot.screen_right))
  const sides = fieldLeft && fieldRight
    ? { left: fieldLeft, right: fieldRight }
    : textSides
  const foreground = text(coverageObject?.foregroundShoulder || coverageObject?.foreground_shoulder)
    || nameValue(shot.foregroundShoulder ?? shot.foreground_shoulder)
    || foregroundFromText(rawText, names)
  const axisText = text(shot.axisSide ?? shot.axis_side)
  const axis = /轴线\s*([AB])|axis\s*([AB])/i.exec(rawText)
  const mergedText = [coverageText, text(shot.blocking), text(shot.performance), text(shot.purpose)].filter(Boolean).join('；')
  return {
    rawText: mergedText,
    steps,
    ...camera,
    screenLeft: sides.left,
    screenRight: sides.right,
    axisSide: axisText || (axis ? `${(axis[1] || axis[2]).toUpperCase()}` : (sides.left && sides.right ? 'A' : null)),
    foregroundShoulder: foreground || null,
    castOffScreen: offscreenNamesFromText(mergedText, names),
  }
}
