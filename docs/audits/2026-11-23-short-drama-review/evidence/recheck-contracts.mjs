// Run from backend with Node 22 --import tsx. No DB/provider imports.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { buildBeatSheet, buildShotPlan } from '../../../../backend/src/services/beat-shot-plan.ts'
import { buildDirectorShotMappings } from '../../../../backend/src/services/director-shot-map.ts'
import { normalizeShotPlanSceneSides } from '../../../../backend/src/services/storyboard-side-normalizer.ts'
import { normalizeDirectorContinuityStates } from '../../../../backend/src/services/director-plan-continuity.ts'
const script = '## S01 | 内景 · 面馆 | 夜\n\n阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。\n\n小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。'
const sheet = buildBeatSheet({ script, characters: ['阿青', '小满'].map(name => ({ name })) })
const shotPlan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
const coverage = { schemaVersion: 1, steps: [
  { text: '建立空间', shotSize: 'wide', angle: 'eye_level', movement: 'static', screenLeft: '阿青', screenRight: '小满', axisSide: 'A' },
  { text: '连续越轴后重建空间', shotSize: 'medium', angle: 'eye_level', movement: 'follow', screenLeft: '小满', screenRight: '阿青', axisSide: 'B', axisCrossingReason: '摄影机连续跨轴，观众可见空间变化' },
] }
const d1 = { document: { plan: { scenes: [{ sceneKey: 'S01', cast: ['阿青', '小满'] }], keyShots: [{ directorShotId: 'D1-1', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], coverage }] } } }
const mapping = buildDirectorShotMappings(shotPlan, d1, sheet)
assert.equal(mapping.gate.passed, true)
const second = shotPlan.shots.find(s => s.shotId === mapping.mappings[1].shotId)
assert.equal(second.axisSide, 'B')
const beforeNormalize = structuredClone(second)
normalizeShotPlanSceneSides(shotPlan, mapping.mappings)
assert.equal(second.axisSide, 'A')
assert.equal(mapping.mappings[1].axisSide, 'B')
const thirdParty = { shots: [{ shotId: 'X1', sceneId: 1, sceneLabel: 'S01', function: 'master', screenLeft: '甲', screenRight: '乙', axisSide: 'A' }, { shotId: 'X2', sceneId: 1, sceneLabel: 'S01', function: 'ots', screenLeft: '甲', screenRight: '丙', axisSide: 'A' }] }
normalizeShotPlanSceneSides(thirdParty, [{ shotId: 'X1' }])
assert.equal(thirdParty.shots[1].screenRight, '乙')
const sameLabel = { shots: [{ shotId: 'L1', sceneId: 1, sceneLabel: '面馆', function: 'master', screenLeft: '甲', screenRight: '乙', axisSide: 'A' }, { shotId: 'L2', sceneId: 2, sceneLabel: '面馆', function: 'master', screenLeft: '丙', screenRight: '丁', axisSide: 'B' }] }
normalizeShotPlanSceneSides(sameLabel)
assert.equal(sameLabel.shots[1].screenLeft, '甲')
const overlapPlan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
const overlapD1 = structuredClone(d1)
overlapD1.document.plan.keyShots.push({ directorShotId: 'D1-2', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], coverage: { shotSize: 'close_up', angle: 'high_angle', movement: 'static' } })
const overlap = buildDirectorShotMappings(overlapPlan, overlapD1, sheet)
const shared = overlap.mappings.filter(m => m.shotId === overlap.mappings[0].shotId)
assert.equal(shared.length, 2)
assert.equal(overlap.gate.passed, true)
const overwritten = overlapPlan.shots.find(s => s.shotId === shared[0].shotId)
assert.equal(overwritten.camera.shotSize, 'close_up')
const sfc = fs.readFileSync(new URL('../../../../frontend/app/components/episode/DirectorPreviewDialog.vue', import.meta.url), 'utf8')
const body = /const continuityStates = computed\(\(\) => \{([\s\S]*?)\n\}\)/.exec(sfc)?.[1]
assert.ok(body)
const state = { shotRef: 'D1-1', sceneKey: 'S01', entry: {}, exit: {}, changes: [] }
const shapes = [['array', [state]], ['shots', { shots: [state] }], ['states', { states: [state] }]].map(([shape, value]) => {
  const frontend = vm.runInNewContext(`(() => {${body}})()`, { props: { directorPlan: { continuityStates: value } } })
  const backend = normalizeDirectorContinuityStates(value)
  assert.equal(backend.length, 1)
  assert.equal(frontend.length, shape === 'array' ? 1 : 0)
  return { shape, backendCount: backend.length, frontendCount: frontend.length }
})
console.log(JSON.stringify({ axisPipeline: { mapping: mapping.mappings[1], beforeNormalize, afterNormalize: second }, thirdPartyOverwrite: thirdParty.shots, sameLabelDifferentScene: sameLabel.shots, overlap: { gate: overlap.gate, mappings: shared, finalCamera: overwritten.camera, issues: overlap.issues }, continuityShapes: shapes }, null, 2))
