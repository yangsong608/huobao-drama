import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('../app/', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const locale = lang => JSON.parse(read(`locales/${lang}.json`))

test('导演预演使用单 canvas 的 3D 关键镜头板，不再逐卡创建 WebGL 上下文', () => {
  const board = read('components/DirectorShotBoard.vue')
  assert.equal((board.match(/<canvas/g) || []).length, 1)
  assert.match(board, /import\('three'\)/)
  assert.match(board, /buildDirectorStageLayout/)
  assert.match(board, /ResizeObserver/)
  assert.doesNotMatch(board, /setInterval\s*\(/)
  assert.doesNotMatch(board, /<canvas[\s\S]*<canvas/)
})

test('弹窗接入关键镜头板并保留草图/只读说明', () => {
  const page = read('views/drama/episode.vue')
  // 计划点7：导演预演弹窗迁至 components/episode/DirectorPreviewDialog.vue
  const dialog = read('components/episode/DirectorPreviewDialog.vue')
  assert.match(dialog, /<DirectorShotBoard/)
  assert.match(page, /directorKeyShots/)
  assert.match(page, /directorSketchUrls/)
  const board = read('components/DirectorShotBoard.vue')
  assert.match(board, /directorBoardSchematic/)
  assert.doesNotMatch(page, /JSON\.stringify\(shot\.coverage\)/)
})

test('角色有3D资产时用GLTFLoader加载，无资产回退内置白模', () => {
  const board = read('components/DirectorShotBoard.vue')
  assert.match(board, /GLTFLoader/)
  assert.match(board, /characterModels/)
  assert.match(board, /cloneCharacterModel/)
  assert.match(board, /if \(!model\)/)
  const page = read('views/drama/episode.vue')
  const dialog = read('components/episode/DirectorPreviewDialog.vue')
  assert.match(page, /directorCharacterModels/)
  assert.match(dialog, /:character-models="directorCharacterModels"/)
  assert.match(page, /model3d_url/)
  assert.match(page, /generateModel3d/)
})

test('四语言包含角色3D资产生成文案', () => {
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const asset = locale(lang).episode?.asset || {}
    for (const key of ['model3dReady', 'model3dHint', 'model3dDone']) {
      assert.ok(asset[key], `${lang} missing episode.asset.${key}`)
    }
  }
})

test('四语言包含 3D 关键镜头板文案', () => {
  const keys = [
    'directorBoardTitle',
    'directorBoardHint',
    'directorBoardStageView',
    'directorBoardCameraView',
    'directorBoardSchematic',
    'directorBoardShotLabel',
    'directorBoardShotSize',
    'directorBoardAngle',
    'directorBoardMovement',
    'directorBoardCameraSide',
    'directorBoardAxis',
    'directorBoardCast',
    'directorBoardPurpose',
    'directorBoardSketch',
    'directorBoardNoShots',
    'directorBoardWebGL',
    'directorBoardScreenLeft',
    'directorBoardScreenRight',
    'directorBoardEntryExit',
    'directorBoardEntry',
    'directorBoardExit',
    'directorBoardEntryUnrecorded',
    'directorBoardBlocking',
    'directorBoardNoBlocking',
    'directorBoardPlanTitle',
    'directorBoardAngleTitle',
    'directorBoardCameraLabel',
    'directorBoardTilt',
    'directorBoardHeight',
    'directorBoardDistance',
    'directorBoardPlanHint',
    'directorBoardAngleHint',
    'directorBoardInferred',
    'directorBoardEntryUnrecordedHint',
  ]
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const preview = locale(lang).storyboardV2?.preview || {}
    for (const key of keys) assert.ok(preview[key], `${lang} missing storyboardV2.preview.${key}`)
  }
})
