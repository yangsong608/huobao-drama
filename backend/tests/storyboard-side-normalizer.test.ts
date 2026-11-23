import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeShotPlanSceneSides } from '../src/services/storyboard-side-normalizer.ts'

function shot(shotId: string, overrides: Record<string, unknown> = {}) {
  return { shotId, sceneId: 1, sceneLabel: 'S01', function: 'master', screenLeft: '甲', screenRight: '乙', axisSide: 'A', ...overrides }
}

test('补缺省左右和轴线，不覆盖已有三人场人物对及插入镜', () => {
  const plan = { shots: [shot('1'), shot('2', { screenRight: '丙' }), shot('3', { screenLeft: null, screenRight: null, axisSide: null }), shot('4', { function: 'insert', screenLeft: null, screenRight: null, axisSide: null })] } as any
  assert.equal(normalizeShotPlanSceneSides(plan, [{ shotId: '1' }] as any), 1)
  assert.deepEqual(plan.shots.map((s: any) => [s.screenLeft, s.screenRight, s.axisSide]), [['甲', '乙', 'A'], ['甲', '丙', 'A'], ['甲', '丙', 'A'], [null, null, null]])
})

test('合法越轴后的缺省镜头沿用新轴，不改批准的越轴镜', () => {
  const plan = { shots: [shot('1'), shot('2', { screenLeft: '乙', screenRight: '甲', axisSide: 'B', axisCrossingReason: '连续运动越轴' }), shot('3', { screenLeft: null, screenRight: null, axisSide: null })] } as any
  normalizeShotPlanSceneSides(plan, [{ shotId: '1' }, { shotId: '2' }] as any)
  assert.deepEqual(plan.shots.slice(1).map((s: any) => [s.screenLeft, s.screenRight, s.axisSide]), [['乙', '甲', 'B'], ['乙', '甲', 'B']])
  assert.equal(plan.shots[1].axisCrossingReason, '连续运动越轴')
})

test('无理由翻转也保持原值，交给连续性门禁而不是静默修正', () => {
  const plan = { shots: [shot('1'), shot('2', { screenLeft: '乙', screenRight: '甲', axisSide: 'B' })] } as any
  assert.equal(normalizeShotPlanSceneSides(plan), 0)
  assert.equal(plan.shots[1].axisSide, 'B')
})

test('同名不同sceneId不串场；sceneId为空时按label隔离', () => {
  const plan = { shots: [shot('1'), shot('2', { sceneId: 2, screenLeft: '丙', screenRight: '丁', axisSide: 'B' }), shot('3', { sceneId: 2, screenLeft: null, screenRight: null, axisSide: null }), shot('4', { sceneId: null, sceneLabel: 'S02', screenLeft: null, screenRight: null, axisSide: null })] } as any
  normalizeShotPlanSceneSides(plan)
  assert.deepEqual([plan.shots[2].screenLeft, plan.shots[2].screenRight, plan.shots[2].axisSide], ['丙', '丁', 'B'])
  assert.equal(plan.shots[3].screenLeft, null)
})

test('部分显式人物与新轴不匹配时不凭空补成另一对', () => {
  const plan = { shots: [shot('1'), shot('2', { screenLeft: '丙', screenRight: null, axisSide: 'B' })] } as any
  assert.equal(normalizeShotPlanSceneSides(plan), 0)
  assert.equal(plan.shots[1].screenRight, null)
})

test('新轴上明确左右但缺轴线的后续镜头继承B轴，不重置A轴', () => {
  const plan = { shots: [shot('1', { screenLeft: '乙', screenRight: '甲', axisSide: 'B' }), shot('2', { screenLeft: '乙', screenRight: '甲', axisSide: null })] } as any
  normalizeShotPlanSceneSides(plan)
  assert.equal(plan.shots[1].axisSide, 'B')
})
