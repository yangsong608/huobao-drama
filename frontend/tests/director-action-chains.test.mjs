import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

const dialog = fs.readFileSync(new URL('../app/components/episode/DirectorPreviewDialog.vue', import.meta.url), 'utf8')
const locales = ['zh', 'en', 'ja', 'ko'].map(lang => [
  lang,
  JSON.parse(fs.readFileSync(new URL(`../app/locales/${lang}.json`, import.meta.url), 'utf8')),
])
const keys = ['directorActionChains', 'directorActionPhases', 'directorActionCoverage']

test('导演预览展示动作事件链、事件顺序与覆盖', () => {
  assert.match(dialog, /const actionChains = computed/)
  assert.match(dialog, /directorActionChains/)
  assert.match(dialog, /directorActionPhases/)
  assert.match(dialog, /directorActionCoverage/)
  assert.match(dialog, /actionPhases\(chain\)/)
  assert.match(dialog, /actionCoverage\(chain\)/)
  assert.match(dialog, /actionScore\(chain\)/)
})

test('四语言都提供动作事件链文案', () => {
  for (const [lang, data] of locales) {
    const preview = data.storyboardV2?.preview
    assert.ok(preview, `${lang} 缺少 storyboardV2.preview`)
    for (const key of keys) {
      assert.equal(typeof preview[key], 'string', `${lang} 缺少 ${key}`)
      assert.ok(preview[key].trim(), `${lang} 的 ${key} 不能为空`)
    }
    assert.match(preview.directorActionChains, /\{n\}/, `${lang} 的 directorActionChains 需要 {n}`)
  }
})