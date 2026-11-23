import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const dialog = read('app/components/episode/DirectorPreviewDialog.vue')
const episode = read('app/views/drama/episode.vue')
const repair = read('app/composables/useDirectorPlanRepair.js')

test('D0/D1 弹窗显示阶段说明和各自的专属内容', () => {
  assert.match(dialog, /directorD0StageTitle/)
  assert.match(dialog, /directorD1StageTitle/)
  assert.match(dialog, /directorKeyBeats/)
  assert.match(dialog, /keyBeats/)
  assert.match(dialog, /directorD1Mapping/)
  assert.match(dialog, /d1Mappings/)
  assert.match(dialog, /directorSketchPurpose/)
  assert.match(dialog, /directorPreview\.stage === 'production'[^>]*directorKeyShots\.length/)
})

test('D1 生成前先检查已批准 D0', () => {
  assert.match(episode, /approvedDirectorView/)
  assert.match(episode, /generateDirectorPlan[\s\S]*stage === 'production'[\s\S]*approvedDirectorView\('preproduction'\)/)
})

test('D1 场次缺 beatIds 时提供按关键镜头补全入口', () => {
  assert.match(dialog, /needsSceneBeats/)
  assert.match(dialog, /directorSceneBeatsRepair/)
  assert.match(dialog, /deriveSceneBeats/)
  assert.match(episode, /useDirectorPlanRepair/)
  assert.match(episode, /derive-scene-beats/)
  assert.match(repair, /deriveSceneBeats/)
  assert.match(repair, /directorSceneBeatsRepaired/)
})

test('四语言包含阶段差异与草图用途文案', () => {
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const preview = JSON.parse(read(`app/locales/${lang}.json`)).storyboardV2.preview
    for (const key of [
      'directorD0StageTitle',
      'directorD0StageDesc',
      'directorD1StageTitle',
      'directorD1StageDesc',
      'directorKeyBeats',
      'directorCoverageLadder',
      'directorCoverageEstablishing',
      'directorCoverageMaster',
      'directorCoverageOts',
      'directorCoverageReaction',
      'directorD1Mapping',
      'directorSceneBeats',
      'directorSketchPurpose',
      'directorSceneBeatsRepair',
      'directorSceneBeatsRepairHint',
      'directorSceneBeatsRepaired',
      'directorSceneBeatsRepairFailed',
      'directorSceneBeatsNone',
    ]) {
      assert.ok(preview[key], `${lang}.storyboardV2.preview.${key}`)
    }
  }
})