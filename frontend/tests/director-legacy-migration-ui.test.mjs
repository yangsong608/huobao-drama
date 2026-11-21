import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('../app/', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const locale = lang => JSON.parse(read(`locales/${lang}.json`))

test('导演预演空态提供旧剧集迁移入口，且走统一 API', () => {
  const page = read('views/drama/episode.vue')
  const api = read('composables/useApi.ts')
  assert.match(page, /legacyStatus/)
  assert.match(page, /seedLegacyDirectorDraft/)
  assert.match(page, /directorLegacySeedD0/)
  assert.match(page, /directorLegacySeedD1/)
  assert.match(api, /legacyStatus:/)
  assert.match(api, /createLegacyDraft:/)
  assert.match(api, /legacy-draft/)
})

test('四语言包含旧剧集迁移文案', () => {
  const keys = [
    'directorLegacySummary',
    'directorLegacySeedD0',
    'directorLegacySeedD1',
    'directorLegacySeedHint',
    'directorLegacySeeded',
    'directorLegacyNoScript',
    'directorLegacyNeedD0',
  ]
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const preview = locale(lang).storyboardV2?.preview || {}
    for (const key of keys) {
      assert.ok(preview[key], `${lang} missing storyboardV2.preview.${key}`)
    }
  }
})
