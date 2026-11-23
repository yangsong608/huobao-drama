import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBeatSheet, buildShotPlan } from '../src/services/beat-shot-plan.ts'
import { buildDirectorShotMappings } from '../src/services/director-shot-map.ts'
import { buildPlanDocument, renderPlanDocumentMarkdown } from '../src/services/storyboard-plan-document.ts'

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

test('D1 文本覆盖注入景别/角度/左右轴，并同步到同场所有镜头', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const shotPlan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  const result = buildDirectorShotMappings(shotPlan, d1Plan({
    keyShots: [{
      directorShotId: 'D1-SH01',
      sceneKey: 'S01',
      beatIds: ['beat-S01-1-1'],
      purpose: '过肩反打',
      coverage: '钱币特写 → 兄妹 OTS 反打（阿青左、小满右，保持同侧）',
      blocking: '阿青在画面左、小满在画面右，轴线A',
      sourceRefs: [{ text: '这碗面' }],
    }],
  }))
  assert.equal(result.gate.passed, true)
  const target = shotPlan.shots.find(shot => shot.shotId === result.mappings[0].shotId)!
  assert.equal(target.screenLeft, '阿青')
  assert.equal(target.screenRight, '小满')
  assert.equal(target.axisSide, 'A')
  const sceneShots = shotPlan.shots.filter(shot => shot.sceneLabel === 'S01')
  assert.ok(sceneShots.length > 0)
  for (const shot of sceneShots) {
    assert.equal(shot.screenLeft, '阿青')
    assert.equal(shot.screenRight, '小满')
    assert.equal(shot.axisSide, 'A')
  }
})

test('D1 单步文本覆盖注入景别/角度/运镜', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const shotPlan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  const result = buildDirectorShotMappings(shotPlan, d1Plan({
    keyShots: [{
      directorShotId: 'D1-SH01',
      sceneKey: 'S01',
      beatIds: ['beat-S01-1-1'],
      purpose: '低角度跟拍',
      coverage: '中近景低角度跟拍',
      blocking: '阿青在画面左、小满在画面右，轴线A',
      sourceRefs: [{ text: '这碗面' }],
    }],
  }))
  const target = shotPlan.shots.find(shot => shot.shotId === result.mappings[0].shotId)!
  assert.equal(target.camera.shotSize, 'medium_close')
  assert.equal(target.camera.angle, 'low_angle')
  assert.equal(target.camera.movement, 'follow')
})

test('V1 多步 coverage 按原顺序展开到连续 P1 镜头并保留每步机位', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const shotPlan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  const result = buildDirectorShotMappings(shotPlan, d1Plan({
    keyShots: [{
      directorShotId: 'D1-SEQUENCE',
      sceneKey: 'S01',
      beatIds: ['beat-S01-1-1'],
      purpose: '从道具信息切到人物反应',
      coverage: {
        schemaVersion: 1,
        steps: [
          { text: '钱币插入特写', shotSize: 'close_up', angle: 'eye_level', movement: 'static' },
          { text: '阿青过肩中近景低角度跟拍', shotSize: 'medium_close', angle: 'low_angle', movement: 'follow' },
        ],
      },
      sourceRefs: [{ text: '这碗面' }],
    }],
  }))

  assert.equal(result.gate.passed, true)
  assert.equal(result.mappings.length, 2)
  assert.deepEqual(result.mappings.map(mapping => mapping.coverageStepIndex), [0, 1])
  assert.deepEqual(result.mappings.map(mapping => mapping.coverageSchemaVersion), [1, 1])
  const mapped = result.mappings.map(mapping => shotPlan.shots.find(shot => shot.shotId === mapping.shotId)!)
  assert.equal(mapped[0].camera.shotSize, 'close_up')
  assert.equal(mapped[0].camera.movement, 'static')
  assert.equal(mapped[1].camera.shotSize, 'medium_close')
  assert.equal(mapped[1].camera.angle, 'low_angle')
  assert.equal(mapped[1].camera.movement, 'follow')
  assert.match(mapped[0].coverageReason || '', /coverage 1: 钱币插入特写/)
  assert.match(mapped[1].coverageReason || '', /coverage 2: 阿青过肩中近景低角度跟拍/)
})

test('多步 coverage 没有足够的连续 P1 镜头时阻断映射', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const shotPlan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  shotPlan.shots = shotPlan.shots.filter((shot, index) => index === 0)
  const result = buildDirectorShotMappings(shotPlan, d1Plan({
    keyShots: [{
      directorShotId: 'D1-SEQUENCE',
      sceneKey: 'S01',
      beatIds: ['beat-S01-1-1'],
      purpose: '镜头序列',
      coverage: '钱币插入特写 → 阿青过肩中近景低角度跟拍',
      sourceRefs: [{ text: '这碗面' }],
    }],
  }))
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-MAP-07'))
})

test('V1 coverage 顺序与逐镜机位进入可审核的五层计划文档', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const document = buildPlanDocument(sheet, {
    p1: { shotTargetSeconds: 8 },
    directorPlan: d1Plan({
      keyShots: [{
        directorShotId: 'D1-SEQUENCE',
        sceneKey: 'S01',
        beatIds: [sheet.beats[0].beatId],
        purpose: '从道具信息切到人物反应',
        coverage: {
          schemaVersion: 1,
          steps: [
            { text: '钱币插入特写', shotSize: 'close_up', angle: 'eye_level', movement: 'static' },
            { text: '阿青过肩中近景低角度跟拍', shotSize: 'medium_close', angle: 'low_angle', movement: 'follow' },
          ],
        },
        sourceRefs: [{ text: '这碗面' }],
      }],
    }),
  })
  const markdown = renderPlanDocumentMarkdown(document)
  assert.equal(document.gates.director?.passed, true, JSON.stringify(document.gates.directorIssues))
  assert.match(markdown, /coverage 1\/2: 钱币插入特写/)
  assert.match(markdown, /coverage 2\/2: 阿青过肩中近景低角度跟拍/)
  assert.match(markdown, /close_up \/ eye_level \/ static/)
  assert.match(markdown, /medium_close \/ low_angle \/ follow/)
})

test('逐步 coverage 的 beat/source 和轴线进入 ShotPlan，场次外 Beat 会阻断', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const shotPlan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  const result = buildDirectorShotMappings(shotPlan, d1Plan({
    keyShots: [{
      directorShotId: 'D1-REFERENCES', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], purpose: '逐步证据',
      sourceRefs: [{ id: 'script-line-1', text: '这碗面' }],
      coverage: { schemaVersion: 1, steps: [{
        text: '阿青过肩中近景', shotSize: 'medium_close', angle: 'over_shoulder', movement: 'static',
        pairId: 'PAIR-S01-01', cutReason: '切到阿青视点，接收小满拒绝后的反应',
        beatIds: [sheet.beats[0].beatId], sourceRefs: [{ id: 'script-line-1', text: '这碗面' }],
        screenLeft: '阿青', screenRight: '小满', axisSide: 'B', axisCrossingReason: '人物从镜头前穿越轴线',
      }] },
    }],
  }))
  const mapped = shotPlan.shots.find(shot => shot.shotId === result.mappings[0].shotId)!
  assert.equal(result.gate.passed, true)
  assert.deepEqual(mapped.coverageStepBeatIds, [sheet.beats[0].beatId])
  assert.deepEqual(mapped.coverageStepSourceRefs, [{ id: 'script-line-1', text: '这碗面' }])
  assert.equal(mapped.coverageStepPairId, 'PAIR-S01-01')
  assert.equal(mapped.coverageStepCutReason, '切到阿青视点，接收小满拒绝后的反应')
  assert.equal(result.mappings[0].coverageStepPairId, 'PAIR-S01-01')
  assert.equal(result.mappings[0].coverageStepCutReason, '切到阿青视点，接收小满拒绝后的反应')
  assert.equal(mapped.screenLeft, '阿青')
  assert.equal(mapped.screenRight, '小满')
  assert.equal(mapped.axisSide, 'B')
  assert.equal(mapped.axisCrossingReason, '人物从镜头前穿越轴线')

  const invalid = buildDirectorShotMappings(shotPlan, d1Plan({ keyShots: [{
    directorShotId: 'D1-BAD-REFERENCE', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], purpose: '无效引用',
    coverage: { schemaVersion: 1, steps: [{ text: '中景', beatIds: ['missing-beat'] }] },
  }] }))
  assert.ok(invalid.issues.some(issue => issue.ruleId === 'D1-MAP-08'))

  const invalidSource = buildDirectorShotMappings(shotPlan, d1Plan({ keyShots: [{
    directorShotId: 'D1-BAD-SOURCE', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], purpose: '未声明来源',
    sourceRefs: [{ id: 'known-source' }],
    coverage: { schemaVersion: 1, steps: [{ text: '中景', sourceRefs: [{ id: 'missing-source' }] }] },
  }] }))
  assert.ok(invalidSource.issues.some(issue => issue.ruleId === 'D1-MAP-10'))
})

test('structured coverage 对景别/角度切换理由与过肩配对给出审阅警告', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const shotPlan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  const result = buildDirectorShotMappings(shotPlan, d1Plan({
    keyShots: [{
      directorShotId: 'D1-CUT-REASONS', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], purpose: '关系变化',
      coverage: { schemaVersion: 1, steps: [
        { text: '双方中景', shotSize: 'medium', angle: 'eye_level' },
        { text: '阿青过肩近景', shotSize: 'medium_close', angle: 'over_shoulder' },
      ] },
    }],
  }))
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-MAP-11'))
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-MAP-12'))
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

test('五层计划保留逐步越轴，映射与实际ShotPlan一致且P4保留例外', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const document = buildPlanDocument(sheet, { p1: { shotTargetSeconds: 8 }, p2: { singleBeatMaxShare: 1, minAverageDuration: 0 }, directorPlan: d1Plan({ keyShots: [{
    directorShotId: 'D1-CROSS', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId],
    coverage: { schemaVersion: 1, steps: [
      { text: '建立', shotSize: 'wide', screenLeft: '阿青', screenRight: '小满', axisSide: 'A' },
      { text: '跨轴', shotSize: 'medium', screenLeft: '小满', screenRight: '阿青', axisSide: 'B', axisCrossingReason: '摄影机连续运动建立新轴' },
    ] },
  }] }) })
  const crossing = document.layers.shotPlan.shots.find(s => s.axisCrossingReason)
  assert.ok(crossing)
  assert.equal(crossing.axisSide, 'B')
  assert.equal(crossing.screenLeft, '小满')
  assert.equal(document.layers.directorMappings?.find(m => m.shotId === crossing.shotId)?.axisSide, 'B')
  assert.ok(document.layers.continuity?.issues.some(issue => issue.ruleId === 'P4-C1-EXCEPTION'), JSON.stringify(document.gates))
})

test('无理由跨轴在五层计划中被P4阻断', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const document = buildPlanDocument(sheet, { p1: { shotTargetSeconds: 8 }, p2: { singleBeatMaxShare: 1, minAverageDuration: 0 }, directorPlan: d1Plan({ keyShots: [{
    directorShotId: 'D1-BAD-CROSS', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId],
    coverage: { schemaVersion: 1, steps: [
      { text: '建立', shotSize: 'wide', screenLeft: '阿青', screenRight: '小满', axisSide: 'A' },
      { text: '突然反转', shotSize: 'medium', screenLeft: '小满', screenRight: '阿青', axisSide: 'B' },
    ] },
  }] }) })
  assert.equal(document.gates.combined.passed, false)
  assert.ok(document.layers.continuity?.issues.some(issue => issue.ruleId === 'P4-C1'), JSON.stringify(document.gates))
})

test('冲突D1竞争同一目标时阻断，两个设计顺序均不改写输入机位', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const keyShots = [
    { directorShotId: 'D1-WIDE', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], coverage: { shotSize: 'wide', angle: 'eye_level', movement: 'static' } },
    { directorShotId: 'D1-CLOSE', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], coverage: { shotSize: 'close_up', angle: 'high_angle', movement: 'static' } },
  ]
  for (const ordered of [keyShots, [...keyShots].reverse()]) {
    const plan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
    const before = structuredClone(plan)
    const result = buildDirectorShotMappings(plan, d1Plan({ keyShots: ordered }), sheet)
    assert.equal(result.gate.passed, false)
    const issue = result.issues.find(i => i.ruleId === 'D1-MAP-13')
    assert.ok(issue)
    assert.match(issue.evidence, /D1-WIDE/)
    assert.match(issue.evidence, /D1-CLOSE/)
    assert.ok(issue.shotIds.length)
    assert.deepEqual(plan, before, '失败分配必须保持整个ShotPlan不变')
  }
})

test('兼容D1复用同一目标明确合并来源，不丢任一设计', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const plan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  const result = buildDirectorShotMappings(plan, d1Plan({ keyShots: ['D1-A', 'D1-B'].map(directorShotId => ({
    directorShotId, sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], coverage: { shotSize: 'wide', angle: 'eye_level', movement: 'static' },
  })) }), sheet)
  assert.equal(result.gate.passed, true)
  assert.equal(result.mappings.length, 2)
  assert.equal(result.mappings[0].shotId, result.mappings[1].shotId)
  const target = plan.shots.find(s => s.shotId === result.mappings[0].shotId)!
  assert.deepEqual(target.directorShotIds, ['D1-A', 'D1-B'])
  assert.equal(target.camera.shotSize, 'wide')
})

test('后一个coverage步骤与已有设计机位冲突时整个映射不产生部分变更', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const plan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  const before = structuredClone(plan)
  const result = buildDirectorShotMappings(plan, d1Plan({ keyShots: [
    { directorShotId: 'D1-SEQUENCE', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], coverage: { schemaVersion: 1, steps: [
      { text: '建立', shotSize: 'wide', angle: 'eye_level' },
      { text: '反应', shotSize: 'medium', angle: 'eye_level' },
    ] } },
    { directorShotId: 'D1-OVERRIDE', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], coverage: { shotSize: 'close_up', angle: 'high_angle' } },
  ] }), sheet)
  assert.equal(result.gate.passed, false)
  assert.deepEqual(plan, before)
})

test('场级D1默认左右不能覆盖第三人物对或已有越轴例外', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const plan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  plan.shots[1].screenLeft = '阿青'
  plan.shots[1].screenRight = '第三人'
  plan.shots[1].axisSide = 'B'
  plan.shots[1].axisCrossingReason = '跟随第三人入画重建轴线'
  const result = buildDirectorShotMappings(plan, d1Plan({
    scenes: [{ sceneKey: 'S01', cast: ['阿青', '小满', '第三人'] }],
    keyShots: [{ directorShotId: 'D1-EST', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], purpose: '建立', coverage: { shotSize: 'wide' }, screenLeft: '阿青', screenRight: '小满', axisSide: 'A' }],
  }), sheet)
  assert.equal(result.gate.passed, true)
  assert.equal(plan.shots[1].screenRight, '第三人')
  assert.equal(plan.shots[1].axisSide, 'B')
})

test('场级默认不能抹除未映射镜头的无理由轴线矛盾', () => {
  const sheet = buildBeatSheet({ script: SCRIPT, characters: CAST })
  const plan = buildShotPlan(sheet, { shotTargetSeconds: 8 })
  const target = plan.shots[1]
  target.screenLeft = '小满'
  target.screenRight = '阿青'
  target.axisSide = 'B'
  const result = buildDirectorShotMappings(plan, d1Plan({
    scenes: [{ sceneKey: 'S01', cast: ['阿青', '小满'] }],
    keyShots: [{ directorShotId: 'D1-EST', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], purpose: '建立', coverage: { shotSize: 'wide' }, screenLeft: '阿青', screenRight: '小满', axisSide: 'A' }],
  }), sheet)
  assert.equal(result.gate.passed, true)
  assert.ok(!result.mappings.some(mapping => mapping.shotId === target.shotId))
  assert.equal(target.screenLeft, '小满')
  assert.equal(target.screenRight, '阿青')
  assert.equal(target.axisSide, 'B')
})
