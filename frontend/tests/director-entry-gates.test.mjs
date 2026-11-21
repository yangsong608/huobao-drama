import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const episode = fs.readFileSync(path.join(root, 'app/views/drama/episode.vue'), 'utf8')

test('剧本阶段有 D0 入口，视频阶段有 D1 入口', () => {
  assert.match(episode, /openDirectorPreview\('preproduction'\)/)
  assert.match(episode, /openDirectorPreview\('production'\)/)
  assert.match(episode, /directorGates\.preproduction/)
  assert.match(episode, /directorGates\.production/)
})

test('改写前校验 D0，拆分前校验 D1', () => {
  assert.match(episode, /function doRewriteSegment[\s\S]{0,400}requireDirectorGate\('preproduction'\)/)
  assert.match(episode, /function doRewrite\(\)[\s\S]{0,300}requireDirectorGate\('preproduction'\)/)
  assert.match(episode, /function doSegmentBreakdown[\s\S]{0,400}requireDirectorGate\('production'\)/)
  assert.match(episode, /function doBreakdown\(\)[\s\S]{0,300}requireDirectorGate\('production'\)/)
})

test('四语言都有 D0/D1 入口和门禁提示', () => {
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const locale = JSON.parse(fs.readFileSync(path.join(root, `app/locales/${lang}.json`), 'utf8'))
    const preview = locale.storyboardV2.preview
    for (const key of ['directorD0Entry', 'directorD1Entry', 'directorD0EntryHint', 'directorD1EntryHint', 'directorGateNeedD0', 'directorGateNeedD1']) {
      assert.equal(typeof preview[key], 'string', `${lang}.${key}`)
      assert.ok(preview[key].length > 0, `${lang}.${key}`)
    }
  }
})