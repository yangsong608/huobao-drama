import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildDirectorShotMeta,
  buildDirectorStageLayout,
  facingYaw,
  normalizeShotSize,
  parseCoverageText,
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

test('D1 文本 coverage/blocking 能解析成景别、左右和覆盖顺序', () => {
  const meta = buildDirectorShotMeta({
    directorShotId: 'D1-01-SH1',
    sceneKey: 'S1',
    purpose: '建立街景与兄妹关系',
    coverage: 'establishing wide（街景纵深）→ 顺势落到兄妹双人中景',
    blocking: '吕小鱼在吕树右前方半步、身高及腰，仰头拽袖；糖葫芦车在画面右后景。',
  }, { sceneKey: 'S1', cast: ['吕树', '吕小鱼', '糖葫芦老板'] })
  assert.equal(meta.shotSize, 'medium')
  assert.equal(meta.angle, 'eye_level')
  assert.equal(meta.movement, 'static')
  assert.deepEqual(meta.screenRight, ['吕小鱼'])
  assert.deepEqual(meta.screenLeft, ['吕树'])
  assert.match(meta.blockingText, /吕小鱼在吕树右前方/)
  assert.equal(meta.coverageSteps.length, 2)
  assert.equal(meta.coverageSteps[1].shotSize, 'medium')
})

test('D1 文本能识别低角度、OTS、前景肩和跟拍', () => {
  const low = buildDirectorShotMeta({
    directorShotId: 'D1-06-SH6',
    sceneKey: 'S4',
    purpose: '后台压迫',
    coverage: '后台入口 establishing → 兄妹跑入背影跟拍 → 黑风衣群像低角度 → 麻醉针插入特写 → 表演者倒地中景',
    blocking: '黑风衣四五人呈半包围；吕树在左前景、吕小鱼在右前景；杂技班成员贴墙。',
  }, { sceneKey: 'S4', cast: ['吕树', '吕小鱼', '黑风衣人', '杂技班成员'] })
  assert.equal(low.angle, 'low_angle')
  assert.equal(low.movement, 'follow')
  assert.equal(low.shotSize, 'medium')

  const ots = buildDirectorShotMeta({
    directorShotId: 'D1-07-SH7',
    sceneKey: 'S4',
    purpose: '集尾对峙',
    coverage: '吕小鱼反应近景（仰视）→ 黑风衣说话人 OTS（过吕树肩，吕树左前景、黑风衣右）→ 吕树沉默反应近景收尾',
    blocking: '吕小鱼在吕树右前方半步；吕树在左前景；黑风衣一人上前半步说话。',
  }, { sceneKey: 'S4', cast: ['吕树', '吕小鱼', '黑风衣人'] })
  assert.equal(ots.angle, 'over_shoulder')
  assert.equal(ots.foregroundShoulder, '吕树')
  assert.deepEqual(ots.screenLeft, ['吕树'])
  assert.ok(ots.screenRight.includes('吕小鱼'))
  assert.ok(ots.screenRight.includes('黑风衣人'))

  const pov = buildDirectorShotMeta({
    directorShotId: 'D1-04-SH4',
    sceneKey: 'S3',
    purpose: '火球逼近',
    coverage: '观众越肩 POV → 火球短促特写 → 吕树面部近景',
    blocking: '吕树在最前排偏中；吕小鱼在他右侧稍矮。',
  }, { sceneKey: 'S3', cast: ['吕树', '吕小鱼'] })
  assert.equal(pov.angle, 'over_shoulder')
})

test('版本化结构化 coverage 在预演中按序展示并保留逐步机位', () => {
  const meta = buildDirectorShotMeta({
    directorShotId: 'D1-SEQUENCE',
    sceneKey: 'S01',
    purpose: '从道具信息切到人物反应',
    coverage: {
      schemaVersion: 1,
      steps: [
        { text: '钱币插入特写', shotSize: 'close_up', angle: 'eye_level', movement: 'static' },
        { text: '阿青过肩中近景低角度跟拍', shotSize: 'medium_close', angle: 'low_angle', movement: 'follow' },
      ],
    },
  }, { sceneKey: 'S01', cast: ['阿青', '小满'] })
  assert.deepEqual(meta.coverageSteps.map(step => step.index), [0, 1])
  assert.deepEqual(meta.coverageSteps.map(step => step.shotSize), ['close_up', 'medium_close'])
  assert.deepEqual(meta.coverageSteps.map(step => step.angle), ['eye_level', 'low_angle'])
  assert.deepEqual(meta.coverageSteps.map(step => step.movement), ['static', 'follow'])
})

test('预演解析统一识别旧文本，并保留逐步来源和轴线字段', () => {
  const legacy = parseCoverageText('establishing wide → 过肩中近景推镜')
  assert.deepEqual(legacy.steps.map(step => [step.shotSize, step.angle, step.movement]), [
    ['wide', null, null],
    ['medium_close', 'over_shoulder', 'push_in'],
  ])
  const structured = parseCoverageText({ schemaVersion: 1, steps: [{
    text: '阿青左、小满右，越轴后反打', beatIds: ['beat-2'], sourceRefs: [{ id: 'src-1' }],
    screenLeft: '阿青', screenRight: '小满', axisSide: 'B', axisCrossingReason: '人物穿越轴线',
  }] })
  assert.deepEqual(structured.steps[0].beatIds, ['beat-2'])
  assert.deepEqual(structured.steps[0].sourceRefs, [{ id: 'src-1' }])
  assert.equal(structured.steps[0].axisSide, 'B')
  assert.equal(structured.steps[0].axisCrossingReason, '人物穿越轴线')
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
