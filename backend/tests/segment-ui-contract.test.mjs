/**
 * 段级拍摄方案的界面与接口契约回归。
 *
 * 对应 docs/说明.md：
 * - 「页面不得把 D0、D1 或任何历史引擎阶段并列显示为主阶段」——入口只能挂在分镜分组里；
 * - 「镜头板必须紧跟概览条，不能被流程清单挤出首屏」——入口不得常驻概览条下方；
 * - 「界面不存在手动批准按钮，文案不能说批准」——只用「采用/补齐」；
 * - 37 个工作动作四语齐全。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const frontend = path.resolve(root, '..', 'frontend')
const read = (relative) => readFileSync(path.join(frontend, relative), 'utf-8')

const workflow = read('app/components/episode/StoryboardV3Workflow.vue')

test('入口只在「计划与落镜」分组展开时出现，不常驻概览条', () => {
  assert.match(workflow, /v-if="canGenerateSegmentPlan && activeGroup === 'plan'"/,
    '入口必须限定在 plan 分组展开时，避免把镜头板挤出首屏')
})

test('入口不依赖 D0/D1 作为并列主阶段', () => {
  assert.ok(!/v3-segment-bar[^>]*>\s*<strong>\s*D1/.test(workflow), '不得把 D1 渲染成阶段标题')
})

test('入口文案不使用「批准」', () => {
  const zh = JSON.parse(read('app/locales/zh.json'))
  const segment = zh.episode.v3.compact.segment
  assert.ok(segment, '必须有 compact.segment 文案命名空间')
  for (const [key, value] of Object.entries(segment)) {
    assert.ok(!value.includes('批准'), `segment.${key} 不得出现「批准」`)
  }
})

test('段级文案四语齐全', () => {
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const data = JSON.parse(read(`app/locales/${lang}.json`))
    const segment = data.episode.v3.compact.segment
    assert.ok(segment, `${lang} 缺少 compact.segment`)
    for (const key of ['cta', 'busy', 'hint', 'done', 'failed']) {
      assert.ok(segment[key], `${lang} 缺少 segment.${key}`)
    }
    assert.ok(segment.hint.includes('{missing}'), `${lang} 的 hint 必须带缺口数量`)
  }
})

test('段级文案不放进「被挡住时的 CTA」命名空间', () => {
  for (const lang of ['zh', 'en', 'ja', 'ko']) {
    const data = JSON.parse(read(`app/locales/${lang}.json`))
    const cta = data.episode.v3.compact.blockedCta || {}
    assert.deepEqual(Object.keys(cta).filter(key => key.includes('segment')), [],
      `${lang} 的 blockedCta 不应混入段级 key`)
  }
})

test('已有段级方案的段不重复生成', () => {
  const automation = readFileSync(path.join(root, 'src/services/director-segment-automation.ts'), 'utf-8')
  assert.match(automation, /allLabels\.filter\(label => !existing\.has\(label\)\)/,
    '不传段时只补缺的段')
  const state = readFileSync(path.join(root, 'src/services/episode-workflow-state.ts'), 'utf-8')
  assert.match(state, /segmentLabels/, 'workflow state 必须暴露已覆盖段')
  assert.match(state, /segmentTotal/, 'workflow state 必须暴露剧本段总数')
})
