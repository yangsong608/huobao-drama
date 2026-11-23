import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

const dialog = fs.readFileSync(new URL('../app/components/episode/DirectorPreviewDialog.vue', import.meta.url), 'utf8')
const locales = ['zh', 'en', 'ja', 'ko'].map(lang => [
  lang,
  JSON.parse(fs.readFileSync(new URL(`../app/locales/${lang}.json`, import.meta.url), 'utf8')),
])
const keys = ['directorContinuity', 'directorContinuityChange', 'directorContinuityStable']

test('导演预览展示跨镜连续性状态与变化', () => {
  assert.match(dialog, /const continuityStates = computed/)
  assert.match(dialog, /directorContinuity/)
  assert.match(dialog, /directorContinuityChange/)
  assert.match(dialog, /directorContinuityStable/)
  assert.match(dialog, /continuityChanges\(item\)/)
})

test('四语言都提供跨镜连续性文案', () => {
  for (const [lang, data] of locales) {
    const preview = data.storyboardV2?.preview
    assert.ok(preview, `${lang} 缺少 storyboardV2.preview`)
    for (const key of keys) {
      assert.equal(typeof preview[key], 'string', `${lang} 缺少 ${key}`)
      assert.ok(preview[key].trim(), `${lang} 的 ${key} 不能为空`)
    }
    assert.match(preview.directorContinuity, /\{n\}/, `${lang} 的 directorContinuity 需要 {n}`)
  }
})
// Execute the real component computed, so ignoring a supported container fails.
const { default: vm } = await import('node:vm')
const { normalizeDirectorContinuityStates } = await import('../../backend/src/services/director-plan-continuity.ts')
function displayedStates(plan) {
  const body = /const continuityStates = computed\(\(\) => \{([\s\S]*?)\n\}\)/.exec(dialog)?.[1]
  assert.ok(body)
  return vm.runInNewContext(`(() => {${body}})()`, { props: { directorPlan: plan }, normalizeDirectorContinuityStates })
}
const fact = { shotRef: 'D1-SH01', sceneKey: 'S01', entry: { propHand: '左手', heldProp: '破碗' }, exit: { propHand: '左手', heldProp: '破碗' }, changes: [] }
for (const [shape, value] of [['array', [fact]], ['shots', { shots: [fact] }], ['states', { states: [fact] }]]) {
  test(`导演预览${shape}格式显示完整入出状态`, () => {
    const states = displayedStates({ continuityStates: value })
    assert.equal(states.length, 1)
    assert.equal(states[0].entry.propHand, '左手')
    assert.equal(states[0].exit.heldProp, '破碗')
    assert.equal(states[0].entryProvided, true)
  })
}
test('旧版continuity.shots也按同一边界解析', () => {
  assert.equal(displayedStates({ continuity: { shots: [fact] } })[0].shotRef, 'D1-SH01')
})

function problem(plan) {
  const body = /const continuityProblem = computed\(\(\) => \{([\s\S]*?)\n\}\)/.exec(dialog)?.[1]
  assert.ok(body, '预览需要暴露缺失/坏格式状态')
  return vm.runInNewContext(`(() => {${body}})()`, { props: { directorPlan: plan }, continuityStates: { value: displayedStates(plan) } })
}
for (const [name, plan, expected] of [['missing', {}, 'missing'], ['empty', { continuityStates: [] }, 'empty'], ['invalid', { continuityStates: 'bad' }, 'invalid'], ['incomplete', { continuityStates: [{ shotRef: 'D1-1' }] }, 'incomplete']]) {
  test(`连续性${name}不能误报状态稳定`, () => assert.equal(problem(plan), expected))
}
