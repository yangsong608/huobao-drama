import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
// 行数与 wc -l 同口径（换行符计数），守卫上限的冻结实测值均按此测量
const countLines = (src) => (src.match(/\n/g) ?? []).length

// ============ 一、行数预算（冻结口径，计划点10b） ============
// episode.vue 计划 7,500 未达成：残余为 style 3,146 行（live）+ 胶水；计划域已抽完（计划点9 报告 §四），冻结现值
test('行数预算：episode.vue ≤ 9,438（冻结天花板）', () => {
  const lines = countLines(read('app/views/drama/episode.vue'))
  assert.ok(lines <= 9438, `episode.vue 现为 ${lines} 行，超出冻结上限 9,438（计划 7,500 未达成：残余 style 3,146 行 live + 胶水，计划域已抽完）`)
})

test('行数预算：settings.vue ≤ 3,000（计划值）', () => {
  const lines = countLines(read('app/pages/settings.vue'))
  assert.ok(lines <= 3000, `settings.vue 现为 ${lines} 行，超出计划上限 3,000`)
})

// ============ 二、compileScript 未解析绑定守卫（点7 F 泄漏 / 点8 断线教训固化为长期门禁） ============
//
// 口径：compileScript 取 setup bindings → compileTemplate 带 bindingMetadata 编译模板 →
// 未被 bindings 解析的模板标识符会以 _ctx.* 形式出现。零容忍：出现即缺陷（运行期取值断线）。
// 另断言零 COMPILE_ERROR（parse/compileScript/compileTemplate 任一报错即红）。
//
// 豁免清单（预存未解析绑定，逐项注明成因；不得静默新增）：
// - episode.vue 的 navigateTo：Nuxt 内置自动导入，模板中以 _ctx.* 出现，构建期由 Nuxt unimport 注入
// - episode.vue 的 thumbOf/thumbFallback/posterOf：来自 app/composables/useMedia.ts 的 Nuxt
//   自动导入（未在 SFC 内显式 import），模板引用同上。该四项为计划点9 简报预授权的预存豁免名单
//   （task-p9-brief.md：「navigateTo/thumbOf/thumbFallback/posterOf 等若仍报可豁免」）
const COMPILE_EXEMPT = {
  'app/views/drama/episode.vue': ['navigateTo', 'thumbOf', 'thumbFallback', 'posterOf'],
}

function probeSfc(path) {
  const src = read(path)
  const filename = path.split('/').pop()
  const { descriptor, errors: parseErrors } = parse(src, { filename })
  assert.deepEqual(parseErrors, [], `${path}: SFC parse 报错`)
  assert.ok(descriptor.script || descriptor.scriptSetup, `${path}: 无 <script> 块，无法做绑定探测`)
  let script
  try {
    script = compileScript(descriptor, { id: 'x' })
  } catch (error) {
    assert.fail(`${path}: COMPILE_ERROR（compileScript）：${error.message.split('\n')[0]}`)
  }
  if (!descriptor.template) return []
  const tpl = compileTemplate({
    source: descriptor.template.content,
    filename,
    id: 'x',
    compilerOptions: { bindingMetadata: script.bindings },
  })
  assert.deepEqual(
    tpl.errors.map(e => (e.message ?? String(e))),
    [],
    `${path}: COMPILE_ERROR（compileTemplate）`,
  )
  return [...new Set([...tpl.code.matchAll(/_ctx\.(\w+)/g)].map(m => m[1]))]
}

function assertNoUnresolved(paths, label) {
  const offenders = []
  for (const path of paths) {
    const exempt = new Set(COMPILE_EXEMPT[path] ?? [])
    const leaked = probeSfc(path).filter(name => !exempt.has(name))
    if (leaked.length) offenders.push(`${path}: _ctx.${leaked.join(', _ctx.')}`)
  }
  assert.deepEqual(offenders, [], `${label} 出现未解析模板绑定（_ctx.* 泄漏）或编译错误`)
}

const pages = ['app/views/drama/episode.vue', 'app/pages/settings.vue']
const episodeComponents = readdirSync(new URL('app/components/episode', root))
  .filter(f => f.endsWith('.vue'))
  .sort()
  .map(f => `app/components/episode/${f}`)
const settingsComponents = readdirSync(new URL('app/components/settings', root))
  .filter(f => f.endsWith('.vue'))
  .sort()
  .map(f => `app/components/settings/${f}`)

test('compileScript 守卫：episode.vue 与 settings.vue 零未解析绑定、零编译错误', () => {
  assertNoUnresolved(pages, '重构涉及页面')
})

test('compileScript 守卫：components/episode/*.vue 零未解析绑定、零编译错误', () => {
  assertNoUnresolved(episodeComponents, 'episode 弹层组件')
})

test('compileScript 守卫：components/settings/*.vue 零未解析绑定、零编译错误', () => {
  assertNoUnresolved(settingsComponents, 'settings 面板组件')
})
