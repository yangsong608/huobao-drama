import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

const episode = fs.readFileSync(new URL('../app/views/drama/episode.vue', import.meta.url), 'utf8')
const component = fs.readFileSync(new URL('../app/components/episode/AcceptanceAudioReview.vue', import.meta.url), 'utf8')
const composable = fs.readFileSync(new URL('../app/composables/useFrameAssets.js', import.meta.url), 'utf8')
const api = fs.readFileSync(new URL('../app/composables/useApi.ts', import.meta.url), 'utf8')
const locales = ['zh', 'en', 'ja', 'ko'].map(lang => [
  lang,
  JSON.parse(fs.readFileSync(new URL(`../app/locales/${lang}.json`, import.meta.url), 'utf8')),
])

test('验收面板提供逐条音频听审、定位、四维状态与保存动作', () => {
  assert.match(episode, /<AcceptanceAudioReview/)
  assert.match(episode, /:cues="acceptanceReport\.audio\.cues"/)
  assert.match(component, /audioReviewSummary/)
  assert.match(component, /audioSpeaker/)
  assert.match(component, /audioContent/)
  assert.match(component, /audioTiming/)
  assert.match(component, /audioOverlap/)
  assert.match(component, /reviewAudioCue\(cue, \$event\.target\.value, \$event\)/)
  assert.match(composable, /AUDIO_REVIEW_ACTIONS/)
  assert.match(composable, /reviewAcceptanceAudio/)
  assert.match(api, /reviewAcceptanceAudio/)
})

test('四语言都提供音频听审、来源、匹配与动作文案', () => {
  for (const [lang, data] of locales) {
    const block = data.episode?.visualCheck
    assert.ok(block, `${lang} 缺少 episode.visualCheck`)
    for (const key of ['audioReview', 'audioReviewSummary', 'audioLoudness', 'audioSpeaker', 'audioContent', 'audioTiming', 'audioOverlap', 'audioMatch', 'audioAction', 'audioSource']) {
      assert.ok(block[key], `${lang} 缺少 ${key}`)
    }
    for (const key of ['pending', 'ok', 'mismatch']) {
      assert.equal(typeof block.audioMatch[key], 'string', `${lang} audioMatch 缺少 ${key}`)
    }
    for (const key of ['pending', 'accepted', 'rejected', 'speakerMismatch', 'contentMismatch', 'timingMismatch', 'overlapMismatch', 'retry']) {
      assert.equal(typeof block.audioAction[key], 'string', `${lang} audioAction 缺少 ${key}`)
    }
    for (const key of ['tts_take', 'line_audio', 'planned', 'narrator']) {
      assert.equal(typeof block.audioSource[key], 'string', `${lang} audioSource 缺少 ${key}`)
    }
  }
})