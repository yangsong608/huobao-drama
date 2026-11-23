/**
 * 剧集页初始加载态契约：加载中不得空白，且与错误面板互斥；四语言文案齐全。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = relative => fs.readFileSync(new URL(relative, import.meta.url), 'utf8')

test('剧集页加载中显示状态面板，且与错误面板互斥', () => {
  const source = read('../app/views/drama/episode.vue')
  assert.match(source, /v-if="!drama && !loadError"[^>]*role="status"/)
  assert.match(source, /t\('episode\.loadingTitle'\)/)
  assert.match(source, /t\('episode\.loadingHint'\)/)
  assert.match(source, /v-if="!drama && loadError"/)
  const loadingIndex = source.indexOf('!drama && !loadError')
  const errorIndex = source.indexOf('!drama && loadError')
  assert.ok(loadingIndex > 0 && errorIndex > loadingIndex)
})

for (const locale of ['zh', 'en', 'ja', 'ko']) {
  test(`${locale} 提供剧集加载态文案`, () => {
    const source = read(`../app/locales/${locale}.json`)
    assert.match(source, /"loadingTitle"\s*:\s*"[^"]+"/)
    assert.match(source, /"loadingHint"\s*:\s*"[^"]+"/)
  })
}