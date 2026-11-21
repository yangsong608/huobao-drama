import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBeatSheet, buildShotPlan } from '../src/services/beat-shot-plan.ts'
import { buildDirectorShotMappings } from '../src/services/director-shot-map.ts'
import { buildPlanDocument } from '../src/services/storyboard-plan-document.ts'

const CAST = ['阿青', '小满'].map(name => ({ name }))
const SCRIPT = `## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。`

function d1Plan(overrides: Record<string, any> = {}) {
  return {
    id: 9,
    version: 3,
    plan_hash: 'd1-hash',
    document: {
      plan: {
        scenes: [{ sceneKey: 'S01', beatIds: ['beat-S01-1-1', 'beat-S01-1-2'] }],
        keyShots: [
          {
            directorShotId: 'D1-SH01',
            sceneKey: 'S01',
            beatIds: ['beat-S01-1-1'],
            purpose: '建立空间',
            coverage: { shotSize: 'wide', angle: 'eye_level', movement: 'static' },
            sourceRefs: [{ text: '这碗面' }],
          },
        ],
        ...overrides,
      },
    },
  } as any
}

test('D1 关键镜头映射到 P1 并注入覆盖/运镜提示', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const shotPlan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  const result = buildDirectorShotMappings(shotPlan, d1Plan())
  assert.equal(result.gate.passed, true)
  assert.equal(result.mappings.length, 1)
  assert.equal(result.mappings[0].directorShotId, 'D1-SH01')
  const target = shotPlan.shots.find(shot => shot.shotId === result.mappings[0].shotId)!
  assert.deepEqual(target.directorShotIds, ['D1-SH01'])
  assert.equal(target.camera.shotSize, 'wide')
  assert.match(target.coverageReason || '', /建立空间/)
})

test('D1 场次/关键镜头没有 P1 落点时阻断', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const shotPlan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  const missingScene = d1Plan({ scenes: [{ sceneKey: 'S99', beatIds: [] }] })
  const result = buildDirectorShotMappings(shotPlan, missingScene)
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-MAP-02'))
  const missingShot = d1Plan({ keyShots: [{ directorShotId: 'D1-SH99', sceneKey: 'S99', beatIds: [], purpose: '不存在' }] })
  assert.ok(buildDirectorShotMappings(shotPlan, missingShot).issues.some(issue => issue.ruleId === 'D1-MAP-04'))
})

test('计划信封在缺 D1 时停在 director 层，有 D1 时记录映射与来源 hash', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const missing = buildPlanDocument(sheet, { requireDirectorPlan: true })
  assert.equal(missing.gates.combined.stoppedAt, 'director')
  assert.equal(missing.layers.directorMappings?.length, 0)

  const withD1 = buildPlanDocument(sheet, { directorPlan: d1Plan(), requireDirectorPlan: true })
  assert.equal(withD1.source.directorPlanId, 9)
  assert.equal(withD1.source.directorPlanHash, 'd1-hash')
  assert.equal(withD1.layers.directorMappings?.length, 1)
  assert.equal(withD1.gates.director?.passed, true)
})