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
  const raw = text(value).toLowerCase()
  if (/wide|远景|全景|establishing/.test(raw)) return 'wide'
  if (/medium.?close|中近景|近景/.test(raw)) return 'medium_close'
  if (/close.?up|特写/.test(raw)) return 'close_up'
  return 'medium'
}

export function normalizeAngle(value) {
  const raw = text(value).toLowerCase()
  if (/high|俯|顶拍/.test(raw)) return 'high_angle'
  if (/over.?shoulder|过肩|ots/.test(raw)) return 'over_shoulder'
  return 'eye_level'
}

export function normalizeMovement(value) {
  const raw = text(value).toLowerCase()
  if (/push|推/.test(raw)) return 'push_in'
  if (/follow|跟|移动/.test(raw)) return 'follow'
  return 'static'
}

export function facingYaw(facing) {
  const raw = text(facing)
  if (raw === 'right') return Math.PI / 2
  if (raw === 'left') return -Math.PI / 2
  return 0
}

function castOf(shot, scene, blockingText) {
  const coverage = record(shot?.coverage || shot?.camera)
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
  if (shotNames.length && blockingText) {
    for (const name of array(scene?.cast).map(text)) {
      if (name && !shotNames.includes(name) && blockingText.includes(name)) shotNames.push(name)
    }
  }
  const names = shotNames.length
    ? shotNames
    : unique([
        ...array(scene?.cast).map(text),
        ...splitNames(scene?.screenLeft),
        ...splitNames(scene?.screenRight),
      ])
  return names.slice(0, 4)
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function blockingTextOf(shot) {
  const blocking = record(shot?.blocking)
  return [blocking.start, blocking.end, blocking.text, shot?.blockingText]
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

function sideMap(shot, scene) {
  const left = unique([
    ...splitNames(shot?.screenLeft),
    ...splitNames(scene?.screenLeft),
  ])
  const right = unique([
    ...splitNames(shot?.screenRight),
    ...splitNames(scene?.screenRight),
  ])
  return { left, right }
}

export function buildDirectorShotMeta(shot, scene) {
  const rawShot = shot || {}
  const rawScene = scene || {}
  const coverage = record(rawShot.coverage || rawShot.camera)
  const blockingText = blockingTextOf(rawShot)
  const names = castOf(rawShot, rawScene, blockingText)
  const sides = sideMap(rawShot, rawScene)
  // 两人场可以按人物顺序推断左右；三人以上没有明确左右时不伪造，
  // 否则很容易把不相关的人标成“画面左/右”。
  const leftInferred = !sides.left.length && names.length === 2
  const rightInferred = !sides.right.length && names.length === 2
  const inferredLeft = sides.left.length ? sides.left : leftInferred ? [names[0]] : []
  const inferredRight = sides.right.length ? sides.right : rightInferred ? [names[names.length - 1]] : []
  return {
    directorShotId: text(rawShot.directorShotId || rawShot.shotId) || 'SH',
    sceneKey: text(rawShot.sceneKey || rawScene.sceneKey) || 'S01',
    purpose: text(rawShot.purpose) || '未写镜头目的',
    beatIds: array(rawShot.beatIds).map(text).filter(Boolean),
    shotSize: normalizeShotSize(coverage.shotSize || coverage.shot_size),
    angle: normalizeAngle(coverage.angle),
    movement: normalizeMovement(coverage.movement),
    cameraSide: text(coverage.cameraSide || coverage.camera_side || rawShot.cameraSide),
    axisSide: text(coverage.axisSide || coverage.axis_side || rawShot.axisSide),
    foregroundShoulder: text(coverage.foregroundShoulder || rawShot.foregroundShoulder),
    cast: names,
    screenLeft: inferredLeft,
    screenRight: inferredRight,
    screenLeftInferred: leftInferred,
    screenRightInferred: rightInferred,
    screenSidesInferred: leftInferred || rightInferred,
    blockingText,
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
  const actors = names.map((name, index) => {
    const placeholder = !meta.cast.length
    let x = 0
    if (leftSet.has(name)) x = -1.15
    else if (rightSet.has(name)) x = 1.15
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
  const cameraHeight = meta.angle === 'high_angle' ? 2.35 : preset.height
  const targetHeight = 1.15
  const angleDegrees = Math.round(Math.atan2(Math.max(0, cameraHeight - targetHeight), preset.distance) * 180 / Math.PI * 10) / 10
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
