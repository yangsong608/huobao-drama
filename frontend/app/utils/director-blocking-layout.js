import {
  directorAngleOf,
  directorMovementOf,
  directorShotSizeOf,
  parseDirectorCoverageSteps,
} from '../../../backend/src/services/director-coverage-contract.ts'

/**
 * 导演关键镜头的 3D 白模布局推导。
 *
 * 当前 D0/D1 只保证景别、角度、运镜和站位文字，不一定有精确世界坐标。
 * 这里把可用的覆盖/站位字段推导成稳定的示意布局，供 Three.js 预览使用；
 * 输出明确标记为示意，不反写计划，也不假装是最终镜头。
 */

export const SHOT_SIZE_PRESETS = {
  wide: { distance: 7.4, fov: 52, height: 1.7 },
  medium: { distance: 4.8, fov: 48, height: 1.55 },
  medium_close: { distance: 3.35, fov: 42, height: 1.5 },
  close_up: { distance: 2.15, fov: 34, height: 1.45 },
}

const ACTOR_COLORS = ['#e58a55', '#5e8bd6', '#6cae88', '#b47ad6', '#c4a34d']

function array(value) {
  return Array.isArray(value) ? value : []
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function unique(values) {
  return [...new Set(values.filter(Boolean))]
}

function splitNames(value) {
  if (Array.isArray(value)) return value.map(text).filter(Boolean)
  return text(value).split(/[，,、/]/).map(text).filter(Boolean)
}

function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function normalizeShotSize(value) {
  return directorShotSizeOf(value) || 'medium'
}

export function normalizeAngle(value) {
  return directorAngleOf(value) || 'eye_level'
}

export function normalizeMovement(value) {
  return directorMovementOf(value) || 'static'
}

/** D0/D1 的 coverage 可能是对象，也可能是「establishing wide → 双人中景」这样的覆盖序列文本。 */
export function parseCoverageText(value) {
  const steps = parseDirectorCoverageSteps(value)
  return { rawText: steps.map(step => step.text).join(' → '), steps }
}

function coverageOf(shot) {
  const raw = shot?.coverage || shot?.camera
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    if (raw.schemaVersion === 1 && Array.isArray(raw.steps)) {
      const parsed = parseCoverageText(raw)
      return { ...raw, rawText: parsed.rawText, steps: parsed.steps }
    }
    return { ...raw, rawText: '', steps: [] }
  }
  if (!text(raw)) return { rawText: '', steps: [] }
  const parsed = parseCoverageText(raw)
  const lastStepField = (key) => {
    for (let index = parsed.steps.length - 1; index >= 0; index--) {
      if (parsed.steps[index][key]) return parsed.steps[index][key]
    }
    return null
  }
  return {
    rawText: parsed.rawText,
    steps: parsed.steps,
    shotSize: lastStepField('shotSize'),
    angle: lastStepField('angle'),
    movement: lastStepField('movement'),
  }
}

function baseName(name) {
  return text(name).replace(/[（(].*$/, '').trim()
}

function aliasesOf(name) {
  const base = baseName(name)
  if (!base) return []
  const aliases = new Set([base])
  aliases.add(base.replace(/(?:人|成员|群演|们)$/g, ''))
  if (base.length > 2) {
    aliases.add(base.slice(-2))
    aliases.add(base.slice(-3))
  }
  return [...aliases].filter(alias => alias.length >= 2)
}

function mentions(textValue, name) {
  return aliasesOf(name).some(alias => textValue.includes(alias))
}

function foregroundFromBlocking(blockingText, names) {
  for (const name of names) {
    for (const alias of aliasesOf(name)) {
      const escaped = escapeRegExp(alias)
      if (new RegExp(`过\\s*${escaped}\\s*的?肩`).test(blockingText)) return name
      if (new RegExp(`${escaped}[^。；，]{0,2}(?:左|右)前景|(?:左|右)前景[、，]?\\s*${escaped}`).test(blockingText)) return name
    }
  }
  return ''
}

function sidesFromBlocking(blockingText, names) {
  const explicit = new Map()
  for (const name of names) {
    for (const alias of aliasesOf(name)) {
      let index = blockingText.indexOf(alias)
      while (index >= 0) {
        // 「A 在 B 右侧」里的 B 不是右侧人物，跳过被「在」引出的参照名。
        if (blockingText[index - 1] !== '在') {
          const after = blockingText.slice(index + alias.length, index + alias.length + 14)
          const match = /^(?:在|站在|位于|处于)?[^，。；]{0,12}?(左|右|中)/.exec(after)
          if (match && !explicit.has(name)) explicit.set(name, match[1])
        }
        index = blockingText.indexOf(alias, index + alias.length)
      }
    }
  }
  const left = []
  const right = []
  const center = []
  for (const [name, side] of explicit) {
    if (side === '左') left.push(name)
    else if (side === '右') right.push(name)
    else center.push(name)
  }
  if (names.length === 2 && explicit.size === 1 && !center.length) {
    const [knownName, side] = [...explicit.entries()][0]
    const other = names.find(name => name !== knownName)
    if (other) {
      if (side === '左') right.push(other)
      if (side === '右') left.push(other)
    }
  }
  return { left: unique(left), right: unique(right), center: unique(center) }
}

export function facingYaw(facing) {
  const raw = text(facing)
  if (raw === 'right') return Math.PI / 2
  if (raw === 'left') return -Math.PI / 2
  return 0
}

function castOf(shot, scene, blockingText, coverage) {
  const blocking = record(shot?.blocking)
  // 关键镜头自己的 cast/画面左右优先于场景全员；否则三人场会把无关路人
  // 错标成画面左/右。镜头 cast 漏人时，用调度文字里实际出现的同场人物补齐。
  const shotNames = unique([
    ...array(shot?.performanceCast).map(text),
    ...array(shot?.cast).map(text),
    ...splitNames(shot?.screenLeft),
    ...splitNames(shot?.screenRight),
    ...(text(coverage.foregroundShoulder) ? [text(coverage.foregroundShoulder)] : []),
    ...(text(blocking.foregroundShoulder) ? [text(blocking.foregroundShoulder)] : []),
  ])
  const sceneNames = unique([
    ...array(scene?.cast).map(text),
    ...splitNames(scene?.screenLeft),
    ...splitNames(scene?.screenRight),
  ])
  if (shotNames.length && blockingText) {
    for (const name of sceneNames) {
      if (name && !shotNames.includes(name) && mentions(blockingText, name)) shotNames.push(name)
    }
  }
  if (!shotNames.length && blockingText) {
    const mentioned = sceneNames.filter(name => mentions(blockingText, name))
    if (mentioned.length) {
      // 调度文字常用「兄妹/两人/众人」指代主角；保留场次前两位主要人物，
      // 再补实际被点名的配角，避免后台/群像镜头把主角漏掉。
      return unique([...sceneNames.slice(0, 2), ...mentioned]).slice(0, 4)
    }
  }
  const names = shotNames.length ? shotNames : sceneNames
  return names.slice(0, 4)
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function blockingTextOf(shot) {
  const rawBlocking = shot?.blocking
  const blocking = record(rawBlocking)
  return [
    typeof rawBlocking === 'string' ? rawBlocking : '',
    blocking.start,
    blocking.end,
    blocking.text,
    shot?.blockingText,
  ]
    .map(text)
    .filter(Boolean)
    .join('；')
}

function actorMovementOf(name, blockingText, blocking) {
  if (!name) return { entrance: false, exit: false }
  const escaped = escapeRegExp(name)
  const entryWords = '走进|走入|进入|入场|冲进|跑进|上台|出现|跨进|踏进|推门进'
  const exitWords = '走出|离开|退场|退出|下台|消失|转身走|跑出|冲出'
  const hasNameAround = (words) => new RegExp(`${escaped}[^。；，\\n]{0,12}(?:${words})|(?:${words})[^。；，\\n]{0,8}${escaped}`).test(blockingText)
  const entrance = hasNameAround(entryWords) || array(blocking.entrances).map(text).includes(name)
  const exit = hasNameAround(exitWords) || array(blocking.exits).map(text).includes(name)
  return { entrance, exit }
}

function sideMap(shot, scene, blockingText, names) {
  let left = unique([
    ...splitNames(shot?.screenLeft),
    ...splitNames(scene?.screenLeft),
  ])
  let right = unique([
    ...splitNames(shot?.screenRight),
    ...splitNames(scene?.screenRight),
  ])
  if (blockingText && names.length && (!left.length || !right.length)) {
    const parsed = sidesFromBlocking(blockingText, names)
    left = unique([...left, ...parsed.left.filter(name => !right.includes(name))])
    right = unique([...right, ...parsed.right.filter(name => !left.includes(name))])
  }
  return { left, right }
}

export function buildDirectorShotMeta(shot, scene) {
  const rawShot = shot || {}
  const rawScene = scene || {}
  const coverage = coverageOf(rawShot)
  const blockingText = blockingTextOf(rawShot)
  const contextText = [blockingText, coverage.rawText, text(rawShot.purpose)].filter(Boolean).join('；')
  const names = castOf(rawShot, rawScene, contextText, coverage)
  const sides = sideMap(rawShot, rawScene, contextText, names)
  // 两人场可以按人物顺序推断左右；三人以上没有明确左右时不伪造，
  // 否则很容易把不相关的人标成“画面左/右”。
  const leftInferred = !sides.left.length && names.length === 2
  const rightInferred = !sides.right.length && names.length === 2
  const inferredLeft = sides.left.length ? sides.left : leftInferred ? [names[0]] : []
  const inferredRight = sides.right.length ? sides.right : rightInferred ? [names[names.length - 1]] : []
  const foregroundShoulder = text(coverage.foregroundShoulder || coverage.foreground_shoulder || rawShot.foregroundShoulder)
    || foregroundFromBlocking(contextText, names)
  return {
    directorShotId: text(rawShot.directorShotId || rawShot.shotId) || 'SH',
    sceneKey: text(rawShot.sceneKey || rawScene.sceneKey) || 'S01',
    purpose: text(rawShot.purpose) || '未写镜头目的',
    beatIds: array(rawShot.beatIds).map(text).filter(Boolean),
    shotSize: coverage.shotSize || normalizeShotSize(coverage.shotSize || coverage.shot_size),
    angle: coverage.angle || normalizeAngle(coverage.angle),
    movement: coverage.movement || normalizeMovement(coverage.movement),
    cameraSide: text(coverage.cameraSide || coverage.camera_side || rawShot.cameraSide),
    axisSide: text(coverage.axisSide || coverage.axis_side || rawShot.axisSide),
    foregroundShoulder,
    cast: names,
    screenLeft: inferredLeft,
    screenRight: inferredRight,
    screenLeftInferred: leftInferred,
    screenRightInferred: rightInferred,
    screenSidesInferred: leftInferred || rightInferred,
    blockingText,
    coverageText: coverage.rawText || '',
    coverageSteps: coverage.steps || [],
  }
}

function fallbackActorName() {
  return '人物 1'
}

export function buildDirectorStageLayout(shot, scene, options = {}) {
  const meta = buildDirectorShotMeta(shot, scene)
  const coverage = record(shot?.coverage || shot?.camera)
  const preset = SHOT_SIZE_PRESETS[meta.shotSize] || SHOT_SIZE_PRESETS.medium
  const names = meta.cast.length ? meta.cast : [fallbackActorName()]
  const leftNames = meta.screenLeft.length ? meta.screenLeft : names.length > 1 ? [names[0]] : []
  const rightNames = meta.screenRight.length ? meta.screenRight : names.length > 1 ? [names[names.length - 1]] : []
  const leftSet = new Set(leftNames)
  const rightSet = new Set(rightNames)
  const textForMovement = meta.blockingText || ''
  const blocking = record(shot?.blocking)
  const leftGroup = names.filter(name => leftSet.has(name))
  const rightGroup = names.filter(name => rightSet.has(name))
  const groupX = (group, name, base) => base + (group.indexOf(name) - (group.length - 1) / 2) * 0.75
  const actors = names.map((name, index) => {
    const placeholder = !meta.cast.length
    let x = 0
    if (leftSet.has(name)) x = groupX(leftGroup, name, -1.15)
    else if (rightSet.has(name)) x = groupX(rightGroup, name, 1.15)
    else if (names.length > 1) x = (index - (names.length - 1) / 2) * 0.95
    const facing = x < 0 ? 'right' : x > 0 ? 'left' : 'center'
    const movement = actorMovementOf(name, textForMovement, blocking)
    return {
      id: `${meta.directorShotId}-actor-${index + 1}`,
      name,
      x,
      z: 0,
      facing,
      colorIndex: index % ACTOR_COLORS.length,
      foregroundShoulder: Boolean(meta.foregroundShoulder && meta.foregroundShoulder === name),
      placeholder,
      entrance: movement.entrance,
      exit: movement.exit,
    }
  })
  const shoulder = actors.find(actor => actor.foregroundShoulder)
  if (shoulder) shoulder.z = 0.55
  const bySide = /right|右/i.test(meta.cameraSide)
    ? 1
    : /left|左/i.test(meta.cameraSide)
      ? -1
      : shoulder
        ? Math.sign(shoulder.x || -1)
        : 0
  const cameraHeight = meta.angle === 'high_angle' ? 2.35 : meta.angle === 'low_angle' ? 0.85 : preset.height
  const targetHeight = 1.15
  const angleDegrees = Math.round(Math.atan2(cameraHeight - targetHeight, preset.distance) * 180 / Math.PI * 10) / 10
  const camera = {
    position: [bySide * (meta.angle === 'over_shoulder' ? 0.72 : 0.42), cameraHeight, preset.distance],
    target: [0, targetHeight, 0],
    fov: preset.fov,
    distance: preset.distance,
    height: cameraHeight,
    targetHeight,
    angleDegrees,
    shotSize: meta.shotSize,
    angle: meta.angle,
    movement: meta.movement,
    aspectRatio: text(options.aspectRatio) || '16:9',
  }
  const axis = actors.length > 1
    ? {
        from: [Math.min(...actors.map(actor => actor.x)) - 0.2, 0.02, 0],
        to: [Math.max(...actors.map(actor => actor.x)) + 0.2, 0.02, 0],
        label: meta.axisSide || '轴线',
      }
    : null
  return {
    shotId: meta.directorShotId,
    sceneKey: meta.sceneKey,
    purpose: meta.purpose,
    meta,
    camera,
    actors,
    axis,
    blockingText: meta.blockingText,
    entryExitKnown: actors.some(actor => actor.entrance || actor.exit),
    colors: actors.map(actor => ACTOR_COLORS[actor.colorIndex]),
    notes: [
      '白模示意，不是最终画面',
      meta.cast.length ? '按场次/覆盖/站位字段推导，缺少精确坐标' : '未提供人物数据，使用单人占位示意',
    ],
    coverage: {
      foregroundShoulder: meta.foregroundShoulder,
      backgroundLandmarks: array(coverage.backgroundLandmarks).map(text).filter(Boolean),
    },
  }
}
