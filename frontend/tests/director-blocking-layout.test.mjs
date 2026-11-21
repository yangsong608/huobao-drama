import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildDirectorShotMeta,
  buildDirectorStageLayout,
  facingYaw,
  normalizeShotSize,
} from '../app/utils/director-blocking-layout.js'

const scene = {
  sceneKey: 'S01',
  cast: ['吕树', '吕小鱼'],
  screenLeft: ['吕树'],
  screenRight: ['吕小鱼'],
}

function shot(overrides = {}) {
  return {
    directorShotId: 'D1-01-SH1',
    sceneKey: 'S01',
    purpose: '建立两人的空间关系',
    coverage: {
      shotSize: 'medium',
      angle: 'over_shoulder',
      movement: 'static',
      foregroundShoulder: '吕树',
      cameraSide: 'left',
    },
    performanceCast: ['吕树', '吕小鱼'],
    screenLeft: ['吕树'],
    screenRight: ['吕小鱼'],
    blocking: { start: '吕树 开口', end: '吕小鱼 转头' },
    ...overrides,
  }
}

test('景别决定镜头距离：远景比特写更远', () => {
  assert.equal(normalizeShotSize('wide'), 'wide')
  assert.equal(normalizeShotSize('close-up'), 'close_up')
  assert.equal(normalizeShotSize('unknown'), 'medium')
  const wide = buildDirectorStageLayout(shot({ coverage: { shotSize: 'wide', angle: 'eye_level', movement: 'static' } }), scene)
  const close = buildDirectorStageLayout(shot({ coverage: { shotSize: 'close_up', angle: 'eye_level', movement: 'static' } }), scene)
  assert.ok(wide.camera.distance > close.camera.distance)
  assert.equal(wide.camera.shotSize, 'wide')
  assert.equal(close.camera.shotSize, 'close_up')
})

test('screenLeft/screenRight 决定人物左右和朝向', () => {
  const layout = buildDirectorStageLayout(shot(), scene)
  const left = layout.actors.find(actor => actor.name === '吕树')
  const right = layout.actors.find(actor => actor.name === '吕小鱼')
  assert.ok(left && right)
  assert.ok(left.x < 0)
  assert.ok(right.x > 0)
  assert.equal(left.facing, 'right')
  assert.equal(right.facing, 'left')
})

test('过肩镜头把前景肩人物放近并偏移机位', () => {
  const layout = buildDirectorStageLayout(shot(), scene)
  const shoulder = layout.actors.find(actor => actor.name === '吕树')
  assert.equal(shoulder.foregroundShoulder, true)
  assert.ok(shoulder.z > 0)
  assert.ok(layout.camera.position[0] < 0)
  assert.equal(layout.camera.angle, 'over_shoulder')
})

test('缺少人物数据时给单个人物占位并标注示意', () => {
  const layout = buildDirectorStageLayout(shot({
    performanceCast: [],
    screenLeft: [],
    screenRight: [],
    coverage: { shotSize: 'medium', angle: 'eye_level', movement: 'static' },
  }), { sceneKey: 'S02', cast: [] })
  assert.equal(layout.actors.length, 1)
  assert.equal(layout.actors[0].placeholder, true)
  assert.ok(layout.notes.some(note => note.includes('示意')))
})

test('镜头元信息输出可读标签，不要求界面解析 coverage JSON', () => {
  const meta = buildDirectorShotMeta(shot(), scene)
  assert.equal(meta.shotSize, 'medium')
  assert.equal(meta.angle, 'over_shoulder')
  assert.equal(meta.movement, 'static')
  assert.equal(meta.cast.includes('吕树'), true)
  assert.equal(meta.purpose, '建立两人的空间关系')
  assert.equal(meta.screenLeft.includes('吕树'), true)
  assert.equal(meta.screenRight.includes('吕小鱼'), true)
})

test('关键镜头自己的 cast 优先，场景路人不会混入画面左右', () => {
  const meta = buildDirectorShotMeta(shot(), { ...scene, cast: ['吕树', '吕小鱼', '糖葫芦摊老板'] })
  assert.equal(meta.cast.includes('糖葫芦摊老板'), false)
  assert.deepEqual(meta.screenLeft, ['吕树'])
  assert.deepEqual(meta.screenRight, ['吕小鱼'])
})

test('缺少 screenLeft/screenRight 时按人物顺序推断左右并标记推断', () => {
  const meta = buildDirectorShotMeta(shot({ screenLeft: [], screenRight: [] }), { sceneKey: 'S01', cast: ['吕树', '吕小鱼'] })
  assert.deepEqual(meta.screenLeft, ['吕树'])
  assert.deepEqual(meta.screenRight, ['吕小鱼'])
  assert.equal(meta.screenSidesInferred, true)
})

test('明确记录的左侧不标记推断，只标记真正推断的右侧', () => {
  const meta = buildDirectorShotMeta(
    shot({ screenLeft: ['吕树'], screenRight: [], performanceCast: ['吕树', '吕小鱼'] }),
    { sceneKey: 'S01', cast: ['吕树', '吕小鱼'] },
  )
  assert.deepEqual(meta.screenLeft, ['吕树'])
  assert.deepEqual(meta.screenRight, ['吕小鱼'])
  assert.equal(meta.screenLeftInferred, false)
  assert.equal(meta.screenRightInferred, true)
})

test('镜头 cast 缺少同场人物时，从调度文字补入实际出场人物', () => {
  const meta = buildDirectorShotMeta(
    shot({
      performanceCast: ['吕树'],
      screenLeft: ['吕树'],
      screenRight: [],
      blocking: { start: '后台帆布帘被吕小鱼一把掀开，吕树跟着冲进来', end: '吕树抬手挡住吕小鱼的眼睛' },
    }),
    { sceneKey: 'S05', cast: ['吕树', '吕小鱼', '黑风衣'] },
  )
  assert.deepEqual(meta.cast, ['吕树', '吕小鱼'])
  assert.deepEqual(meta.screenRight, ['吕小鱼'])
  assert.equal(meta.cast.includes('黑风衣'), false)
})

test('机位侧视图能显示高度/距离和俯角', () => {
  const eye = buildDirectorStageLayout(shot({ coverage: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } }), scene)
  const high = buildDirectorStageLayout(shot({ coverage: { shotSize: 'medium', angle: 'high_angle', movement: 'static' } }), scene)
  assert.ok(eye.camera.height >= 1)
  assert.ok(eye.camera.distance > 0)
  assert.ok(high.camera.angleDegrees > eye.camera.angleDegrees)
  assert.match(eye.camera.angleDegrees.toString(), /^\d+(\.\d+)?$/)
})

test('人物朝向：画面左的人转向画面右，画面右的人转向画面左', () => {
  assert.equal(facingYaw('right'), Math.PI / 2)
  assert.equal(facingYaw('left'), -Math.PI / 2)
  assert.equal(facingYaw('center'), 0)
})

test('从调度文字识别人物入场/出场，未写时不伪造', () => {
  const withMovement = buildDirectorStageLayout(shot({
    blocking: { start: '吕树走进画面，站到摊前', end: '吕小鱼退场' },
  }), scene)
  const lushu = withMovement.actors.find(actor => actor.name === '吕树')
  const luxiaoyu = withMovement.actors.find(actor => actor.name === '吕小鱼')
  assert.equal(lushu.entrance, true)
  assert.equal(luxiaoyu.exit, true)
  const noMovement = buildDirectorStageLayout(shot({ blocking: {} }), scene)
  assert.equal(noMovement.actors.every(actor => actor.entrance === false && actor.exit === false), true)
  assert.equal(noMovement.entryExitKnown, false)
})
