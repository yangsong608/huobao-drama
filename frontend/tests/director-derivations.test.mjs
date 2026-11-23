import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

const dialog = fs.readFileSync(new URL('../app/components/episode/DirectorPreviewDialog.vue', import.meta.url), 'utf8')
const locales = ['zh', 'en', 'ja', 'ko'].map(lang => [
  lang,
  JSON.parse(fs.readFileSync(new URL(`../app/locales/${lang}.json`, import.meta.url), 'utf8')),
])
const keys = [
  'directorDerivations',
  'directorDerivationSource',
  'directorDerivationResult',
  'directorDerivationReason',
  'directorDerivationTarget',
]

test('导演预览展示改写依据（源文→改写结果→理由→目标）', () => {
  assert.match(dialog, /const derivations = computed/)
  assert.match(dialog, /directorDerivations/)
  assert.match(dialog, /directorDerivationSource/)
  assert.match(dialog, /directorDerivationResult/)
  assert.match(dialog, /directorDerivationReason/)
  assert.match(dialog, /directorDerivationTarget/)
  assert.match(dialog, /derivationSource\(item\)/)
  assert.match(dialog, /derivationTarget\(item\)/)
})

test('四语言都提供改写依据文案', () => {
  for (const [lang, data] of locales) {
    const preview = data.storyboardV2?.preview
    assert.ok(preview, `${lang} 缺少 storyboardV2.preview`)
    for (const key of keys) {
      assert.equal(typeof preview[key], 'string', `${lang} 缺少 ${key}`)
      assert.ok(preview[key].trim(), `${lang} 的 ${key} 不能为空`)
    }
    assert.match(preview.directorDerivations, /\{n\}/, `${lang} 的 directorDerivations 需要 {n}`)
  }
})