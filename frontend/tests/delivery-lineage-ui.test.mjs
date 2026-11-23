import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

const stage = fs.readFileSync(new URL('../app/components/ExportStage.vue', import.meta.url), 'utf8')
const session = fs.readFileSync(new URL('../app/composables/useExportSession.ts', import.meta.url), 'utf8')
const api = fs.readFileSync(new URL('../app/composables/useApi.ts', import.meta.url), 'utf8')
const locales = ['zh', 'en', 'ja', 'ko'].map(lang => [
  lang,
  JSON.parse(fs.readFileSync(new URL(`../app/locales/${lang}.json`, import.meta.url), 'utf8')),
])

test('导出阶段展示交付血缘 stale 对象与恢复动作', () => {
  assert.match(session, /exportAPI\.lineage/)
  assert.match(session, /lineage/)
  assert.match(api, /delivery-lineage/)
  assert.match(stage, /lineage\?\.findings\?\.length/)
  assert.match(stage, /lineageSummary/)
  assert.match(stage, /lineageTargets/)
  assert.match(stage, /lineageActions/)
  assert.match(stage, /lineageReasonLabel/)
})

test('四语言都提供交付血缘、目标、动作与原因文案', () => {
  for (const [lang, data] of locales) {
    const block = data.export
    assert.ok(block, `${lang} 缺少 export`)
    for (const key of ['lineageTitle', 'lineageHint', 'lineageSummary', 'lineageOk', 'lineageTargets', 'lineageActions', 'lineageReasons']) {
      assert.ok(block[key], `${lang} 缺少 export.${key}`)
    }
    for (const key of ['film', 'mix', 'edit', 'export']) {
      assert.equal(typeof block.lineageTargets[key], 'string', `${lang} lineageTargets 缺少 ${key}`)
      assert.equal(typeof block.lineageActions[key], 'string', `${lang} lineageActions 缺少 ${key}`)
    }
    for (const key of ['shotsChanged', 'audioModeChanged', 'filmMissing', 'mixPlanChanged', 'sourceExportStale', 'sourceVideoChanged', 'default']) {
      assert.equal(typeof block.lineageReasons[key], 'string', `${lang} lineageReasons 缺少 ${key}`)
    }
  }
})