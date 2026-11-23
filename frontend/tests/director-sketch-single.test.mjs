import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const episode = read('app/views/drama/episode.vue')
const dialog = read('app/components/episode/DirectorPreviewDialog.vue')
const sketches = read('app/composables/useDirectorSketches.js')

test('草图生成函数支持单个关键镜头，并只提交该镜头', () => {
  assert.match(sketches, /async function generateDirectorSketches\(directorShotId\)/)
  assert.match(sketches, /const single = typeof directorShotId === 'string'/)
  assert.match(sketches, /\? \[single\]/)
  assert.match(sketches, /await loadDirectorSketches\(\)/)
  assert.match(sketches, /directorSketchBusyShot/)
  assert.match(episode, /useDirectorSketches\(\{/)
})

test('草图区域提供单镜选择和逐张重新生成', () => {
  assert.match(dialog, /singleSketchId/)
  assert.match(dialog, /generateSingleDirectorSketch/)
  assert.match(dialog, /regenerateDirectorSketch/)
  assert.match(dialog, /directorSketchSelectShot/)
  assert.match(dialog, /directorSketchGenerateSingle/)
  assert.match(dialog, /directorSketchRegenerateOne/)
  assert.match(dialog, /sketchCards/)
  assert.match(dialog, /directorSketchShotLabel/)
  assert.match(dialog, /shotPurpose/)
})

test('四语言包含单镜草图文案', () => {
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const preview = JSON.parse(read(`app/locales/${lang}.json`)).storyboardV2.preview
    for (const key of [
      'directorSketchSelectShot',
      'directorSketchGenerateSingle',
      'directorSketchRegenerateOne',
      'directorSketchSingleHint',
      'directorSketchSingleStarted',
      'directorSketchBusyShot',
      'directorSketchGenerateFailed',
      'directorSketchShotLabel',
    ]) {
      assert.ok(preview[key], `${lang}.storyboardV2.preview.${key}`)
    }
  }
})