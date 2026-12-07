// 命名一致性测试：四语言文案中不得残留 D0/D1/V3 用户可见术语。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const TEST_DIR = dirname(fileURLToPath(import.meta.url))
const LOCALES_DIR = join(TEST_DIR, '..', 'app', 'locales')
const localePath = (lang) => join(LOCALES_DIR, `${lang}.json`)
const LANGS = ['zh', 'en', 'ja', 'ko']

for (const lang of LANGS) {
  test(`${lang} 文案不暴露 D0/D1/V3`, () => {
    const raw = readFileSync(localePath(lang), 'utf-8')
    const data = JSON.parse(raw)
    const bad = []
    function walk(value, path) {
      if (typeof value === 'string') {
        if (/\bD0\b|\bD1\b|\bV3\b/.test(value)) bad.push(`${path}: ${value}`)
      } else if (Array.isArray(value)) {
        value.forEach((v, i) => walk(v, `${path}[${i}]`))
      } else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`)
      }
    }
    walk(data, lang)
    assert.deepEqual(bad, [], `${lang} 仍有内部代号暴露:\n${bad.join('\n')}`)
  })
}

test('中文侧栏使用导演/镜头名称', () => {
  const zh = JSON.parse(readFileSync(localePath('zh'), 'utf-8'))
  assert.equal(zh.episode.workflowState.nodes.d0, '导演')
  assert.equal(zh.episode.workflowState.nodes.d1, '镜头')
  assert.match(zh.episode.script.rewritePrereq, /导演剧本方案/)
})
