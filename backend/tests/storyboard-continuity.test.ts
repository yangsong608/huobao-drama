import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBeatSheet, buildShotPlan } from '../src/services/beat-shot-plan.ts'
import { buildEditorialPlan } from '../src/services/editorial-plan.ts'
import { buildContinuityGate } from '../src/services/storyboard-continuity.ts'

const CAST = ['阿青', '小满'].map(name => ({ name }))
const SCRIPT = `## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。`

function build() {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const plan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  const editorial = buildEditorialPlan(sheet, plan)
  return { sheet, plan, editorial }
}

test('P4 干净计划通过连续性门禁（声音缺失只警告）', () => {
  const { plan, editorial } = build()
  const result = buildContinuityGate({ shotPlan: plan, editorialPlan: editorial })
  assert.equal(result.gate.passed, true)
  assert.ok(result.edges.length >= 1)
  assert.ok(result.issues.some(issue => issue.ruleId === 'P4-C3' && issue.severity === 'warning'))
})

test('P4 相邻镜头轴线/屏幕方向翻转被阻断', () => {
  const { plan, editorial } = build()
  plan.shots[1].axisSide = 'B'
  const result = buildContinuityGate({ shotPlan: plan, editorialPlan: editorial })
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'P4-C1' && issue.severity === 'error'))
})

test('P4 有明确理由的越轴转为人工复核警告，无理由翻转仍阻断', () => {
  const { plan, editorial } = build()
  plan.shots[1].axisSide = 'B'
  plan.shots[1].axisCrossingReason = '人物横穿两人之间建立新轴，先用中性正面镜头交代空间'
  const result = buildContinuityGate({ shotPlan: plan, editorialPlan: editorial })
  assert.equal(result.gate.passed, true)
  const issue = result.issues.find(item => item.ruleId === 'P4-C1-EXCEPTION')
  assert.equal(issue?.severity, 'warning')
  assert.match(issue?.message || '', /有意越轴理由/)
})

test('P4 场景缺少建立/Master 被阻断', () => {
  const { plan, editorial } = build()
  for (const shot of plan.shots) shot.function = 'ots'
  for (const shot of editorial.shots) shot.function = 'ots'
  const result = buildContinuityGate({ shotPlan: plan, editorialPlan: editorial })
  assert.ok(result.issues.some(issue => issue.ruleId === 'P4-C2' && issue.severity === 'error'))
})

test('P4 声音计划覆盖场景时通过，只有 BGM 时阻断', () => {
  const { plan, editorial } = build()
  const sceneKey = `${editorial.scenes[0].sceneId ?? ''}|${editorial.scenes[0].label}`
  const covered = buildContinuityGate({
    shotPlan: plan,
    editorialPlan: editorial,
    soundUnits: [{ sceneKey, kinds: ['ambience'] }],
  })
  assert.equal(covered.gate.passed, true)
  assert.ok(!covered.issues.some(issue => issue.ruleId === 'P4-C3' && issue.severity === 'error'))
  const uncovered = buildContinuityGate({
    shotPlan: plan,
    editorialPlan: editorial,
    soundUnits: [{ sceneKey, kinds: ['bgm'] }],
  })
  assert.ok(uncovered.issues.some(issue => issue.ruleId === 'P4-C3' && issue.severity === 'error'))
})

test('P4 同镜切片非无缝接缝被阻断', () => {
  const { plan, editorial } = build()
  const shotId = plan.shots[0].shotId
  const result = buildContinuityGate({
    shotPlan: plan,
    editorialPlan: editorial,
    slices: [
      { sliceId: `${shotId}-g01`, shotId, index: 1, count: 2, generationSeconds: 6, timelineStart: 0, timelineEnd: 6, timelineSeconds: 6, trimSeconds: 0, seam: 'none', boundarySource: 'duration' },
      { sliceId: `${shotId}-g02`, shotId, index: 2, count: 2, generationSeconds: 6, timelineStart: 6, timelineEnd: 12, timelineSeconds: 6, trimSeconds: 0, seam: 'none', boundarySource: 'duration' },
    ],
  })
  assert.ok(result.issues.some(issue => issue.ruleId === 'P4-C4' && issue.severity === 'error'))
})
