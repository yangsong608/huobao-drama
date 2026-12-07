/**
 * D1 段级拍摄方案与分镜按切换点划分的回归。
 *
 * 对应设计：docs/说明.md 3.2「分镜划分的硬规则」与规则 11/12/13。
 * 重点证明：
 * 1. 段内节拍不重不漏、每镜三要素、每段空间与轴线是硬错误；
 * 2. 分镜按 D1 切换点划分，一个 D1 镜头对应一个大分镜，机位原样继承；
 * 3. 超时长只在段内按时间追加切点，位置/调度/朝向/机位不变；
 * 4. 分镜层的旧启发式不得推翻 D1 定稿，缺段必须阻断。
 *
 * 只起一次 tsx 子进程产出全部结果，避免全量并行时拖慢其它测试。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, unlinkSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

function moduleUrl(relative) {
  return pathToFileURL(path.join(root, relative)).href
}

const segmentModule = moduleUrl('src/services/director-segment-plan.ts')
const shotModule = moduleUrl('src/services/segment-shot-plan.ts')
const beatModule = moduleUrl('src/services/beat-shot-plan.ts')
const mapModule = moduleUrl('src/services/director-shot-map.ts')

const basePlan = {
  segmentLabel: 'S01',
  sceneKey: 'S1-slope-dusk',
  space: {
    location: '碎石坡坡脚与坡后三十步标记桩边',
    time: '落日将尽',
    positions: [
      { name: '陆昭', side: '画左', depth: 'near', note: '坡脚断水泥板后' },
      { name: '郑铎', side: '画右', depth: 'far', note: '坡后三十步标记桩边' },
      { name: '裂背兽', side: '画中', depth: 'far', note: '坡上' },
    ],
    axisSide: 'A',
    screenLeft: '陆昭',
    screenRight: '郑铎',
  },
  shots: [
    { shotId: 'S01-A', beatIds: ['beat-S01-1-1'], purpose: '建立空间与省弹赌注', blocking: '陆昭半跪在断水泥板后，捏出穿甲弹又塞回', cutReason: '', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
    { shotId: 'S01-B', beatIds: ['beat-S01-1-2'], purpose: '把三十步距离交代成事实', blocking: '陆昭在坡脚，郑铎在坡后桩边靠桩', cutReason: '换机位，交代两人距离', camera: { shotSize: 'wide', angle: 'eye_level', movement: 'pull_back' } },
  ],
}

const script = `
import { normalizeSegmentPlans, validateSegmentPlans } from ${JSON.stringify(segmentModule)}
import { deriveSegmentShots } from ${JSON.stringify(shotModule)}
import { buildShotPlanFromSegmentPlans, validateShotPlan } from ${JSON.stringify(beatModule)}
import { buildDirectorShotMappings } from ${JSON.stringify(mapModule)}

const basePlan = ${JSON.stringify(basePlan)}
const out = {}

{
  const plans = normalizeSegmentPlans([basePlan])
  const issues = validateSegmentPlans(plans, new Map([['S01', ['beat-S01-1-1', 'beat-S01-1-2']]]))
  out.complete = issues.filter(i => i.severity === 'error')
}

{
  const broken = { ...basePlan, shots: [
    { shotId: 'S01-A', beatIds: ['beat-S01-1-1'], purpose: 'p', blocking: 'b', cutReason: '', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
    { shotId: 'S01-B', beatIds: ['beat-S01-1-1'], purpose: 'p', blocking: 'b', cutReason: '', camera: { shotSize: '', angle: '', movement: '' } },
  ] }
  out.brokenRules = validateSegmentPlans(normalizeSegmentPlans([broken]), new Map([['S01', ['beat-S01-1-1', 'beat-S01-1-2']]])).map(i => i.ruleId)
}

{
  const noSpace = { ...basePlan, space: { ...basePlan.space, positions: [], axisSide: '' } }
  out.noSpaceRules = validateSegmentPlans(normalizeSegmentPlans([noSpace]), new Map([['S01', ['beat-S01-1-1', 'beat-S01-1-2']]])).map(i => i.ruleId)
}

{
  // 纵深缺失不得默认成 mid：必须报错，并原样留空。
  const noDepth = { ...basePlan, space: { ...basePlan.space,
    positions: [{ name: '陆昭', side: '画左', depth: '', note: '' }, { name: '郑铎', side: '画右', depth: 'far', note: '' }] } }
  const normalized = normalizeSegmentPlans([noDepth])
  out.noDepth = {
    depth: normalized[0].space.positions[0].depth,
    rules: validateSegmentPlans(normalized, new Map([['S01', ['beat-S01-1-1', 'beat-S01-1-2']]])).map(i => i.ruleId),
  }
}

{
  // 镜号重复
  const dup = { ...basePlan, shots: [
    { shotId: 'S01-A', beatIds: ['beat-S01-1-1'], purpose: 'p', blocking: 'b', cutReason: '', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
    { shotId: 'S01-A', beatIds: ['beat-S01-1-2'], purpose: 'p', blocking: 'b', cutReason: '换机位', camera: { shotSize: 'wide', angle: 'eye_level', movement: 'static' } },
  ] }
  out.dupRules = validateSegmentPlans(normalizeSegmentPlans([dup]), new Map([['S01', ['beat-S01-1-1', 'beat-S01-1-2']]])).map(i => i.ruleId)
}

{
  // 相邻同机位 + 同调度 = 同一镜被切成两段（error）
  const sameCamera = { ...basePlan, shots: [
    { shotId: 'S01-A', beatIds: ['beat-S01-1-1'], purpose: 'p', blocking: 'b', cutReason: '', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
    { shotId: 'S01-B', beatIds: ['beat-S01-1-2'], purpose: 'p', blocking: 'b', cutReason: '继续', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
  ] }
  out.mergeRules = validateSegmentPlans(normalizeSegmentPlans([sameCamera]), new Map([['S01', ['beat-S01-1-1', 'beat-S01-1-2']]]))
}

{
  // 同机位但主体不同（两个插入特写）= 合法切点，只报警告
  const inserts = { ...basePlan, shots: [
    { shotId: 'S01-A', beatIds: ['beat-S01-1-1'], purpose: '弹袋特写', blocking: '陆昭把两发穿甲弹捏出弹袋', cutReason: '', camera: { shotSize: 'close_up', angle: 'high_angle', movement: 'static' } },
    { shotId: 'S01-B', beatIds: ['beat-S01-1-2'], purpose: '望远镜特写', blocking: '望远镜搁在桩顶，镜筒还留着指印', cutReason: '插入另一件道具细节', camera: { shotSize: 'close_up', angle: 'high_angle', movement: 'static' } },
  ] }
  out.insertRules = validateSegmentPlans(normalizeSegmentPlans([inserts]), new Map([['S01', ['beat-S01-1-1', 'beat-S01-1-2']]]))
}

{
  const sheet = { scenes: [], beats: [
    { beatId: 'beat-S01-1-1', text: 'a', estimatedSeconds: 3, speaker: '陆昭' },
    { beatId: 'beat-S01-1-2', text: 'b', estimatedSeconds: 4, speaker: '郑铎' },
  ] }
  out.derived = deriveSegmentShots(sheet, [basePlan])
}

{
  const longPlan = { ...basePlan, shots: [{
    shotId: 'S01-A', beatIds: ['beat-S01-1-1', 'beat-S01-1-2', 'beat-S01-1-3'],
    purpose: '连续动作', blocking: '陆昭扣扳机到兽甲壳歪开', cutReason: '',
    camera: { shotSize: 'medium', angle: 'low_angle', movement: 'follow' },
  }] }
  const sheet = { scenes: [], beats: [
    { beatId: 'beat-S01-1-1', text: 'a', estimatedSeconds: 8, speaker: '' },
    { beatId: 'beat-S01-1-2', text: 'b', estimatedSeconds: 8, speaker: '' },
    { beatId: 'beat-S01-1-3', text: 'c', estimatedSeconds: 4, speaker: '' },
  ] }
  out.longSplit = deriveSegmentShots(sheet, [longPlan], 15)
}

{
  const beat = (id, kind, speaker, participants, seconds, text) => ({
    beatId: id, kind, text, speaker, subjects: [], participants, estimatedSeconds: seconds,
    prop: null, os: false, target: null, dialogueText: kind === 'dialogue' ? text : '',
  })
  const sheet = { sourceChars: 2, scenes: [{
    sceneId: 1, label: 'S01', location: '坡脚', time: '黄昏', cast: ['陆昭', '郑铎'],
    screenLeft: '陆昭', screenRight: '郑铎', axisSide: 'A', spaceSource: 'contract',
    beats: [beat('beat-S01-1-1', 'action', '', ['陆昭'], 3, '陆昭压弹'),
      beat('beat-S01-1-2', 'dialogue', '郑铎', ['郑铎'], 4, '你这一发，瞄的是背甲，还是肚子？')],
  }], beats: [{ beatId: 'beat-S01-1-1' }, { beatId: 'beat-S01-1-2' }] }
  const plan = buildShotPlanFromSegmentPlans(sheet, [basePlan])
  out.shotPlan = {
    count: plan.shots.length,
    cameras: plan.shots.map(s => s.camera),
    screenLeft: plan.shots.map(s => s.screenLeft),
    axis: plan.shots.map(s => s.axisSide),
    directorShotIds: plan.shots.map(s => s.directorShotIds),
    staging: plan.shots.map(s => s.stagingPositions),
    unclaimed: plan.unclaimedBeatIds.length,
  }
}

{
  const sheet = { sourceChars: 1, scenes: [{
    sceneId: 1, label: 'S01', location: '坡脚', time: '黄昏', cast: ['陆昭'],
    screenLeft: null, screenRight: null, axisSide: null, spaceSource: 'inferred',
    beats: [{ beatId: 'beat-S01-1-1', kind: 'action', text: '压弹', speaker: '', subjects: ['陆昭'], participants: ['陆昭'], estimatedSeconds: 3, prop: null, os: false, target: null, dialogueText: '' }],
  }], beats: [{ beatId: 'beat-S01-1-1' }] }
  const plan = buildShotPlanFromSegmentPlans(sheet, [])
  out.noPlan = { shots: plan.shots.length, unclaimed: plan.unclaimedBeatIds.length }
}

{
  const beat = (id, kind, speaker, participants, seconds, text) => ({
    beatId: id, kind, text, speaker, subjects: [], participants, estimatedSeconds: seconds,
    prop: null, os: false, target: null, dialogueText: kind === 'dialogue' ? text : '',
  })
  const sheet = { sourceChars: 2, scenes: [{
    sceneId: 1, label: 'S01', location: '坡脚', time: '黄昏', cast: ['陆昭', '郑铎'],
    screenLeft: '陆昭', screenRight: '郑铎', axisSide: 'A', spaceSource: 'inferred',
    beats: [beat('beat-S01-1-1', 'dialogue', '陆昭', ['陆昭'], 4.5, '老郑，别从桩子里出来')],
  }], beats: [{ beatId: 'beat-S01-1-1' }] }
  const plan = [{
    segmentLabel: 'S01', sceneKey: 'S1',
    space: { screenLeft: '陆昭', screenRight: '郑铎', axisSide: 'A', positions: [] },
    shots: [{ shotId: 'S01-A', beatIds: ['beat-S01-1-1'], purpose: '隔空喊话', blocking: '陆昭在坡脚喊话，郑铎在坡后桩边',
      cutReason: '', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } }],
  }]
  const shotPlan = buildShotPlanFromSegmentPlans(sheet, plan)
  const result = validateShotPlan(sheet, shotPlan, { maxShotSeconds: 15 })
  out.gateExempt = {
    duration: shotPlan.shots[0].durationIntent,
    onScreen: shotPlan.shots[0].castOnScreen,
    flags: shotPlan.shots[0].flags,
    errors: result.issues.filter(i => i.severity === 'error').map(i => i.ruleId),
  }
}

{
  const sheet = { sourceChars: 1, scenes: [
    { sceneId: 1, label: 'S01', location: 'a', time: 't', cast: ['陆昭'], screenLeft: null, screenRight: null, axisSide: null, spaceSource: 'inferred',
      beats: [{ beatId: 'beat-S01-1-1', kind: 'action', text: 'a', speaker: '', subjects: ['陆昭'], participants: ['陆昭'], estimatedSeconds: 5, prop: null, os: false, target: null, dialogueText: '' }] },
    { sceneId: 2, label: 'S02', location: 'b', time: 't', cast: ['陆昭'], screenLeft: null, screenRight: null, axisSide: null, spaceSource: 'inferred',
      beats: [{ beatId: 'beat-S02-1-1', kind: 'action', text: 'b', speaker: '', subjects: ['陆昭'], participants: ['陆昭'], estimatedSeconds: 5, prop: null, os: false, target: null, dialogueText: '' }] },
  ], beats: [{ beatId: 'beat-S01-1-1' }, { beatId: 'beat-S02-1-1' }] }
  const plan = [{ segmentLabel: 'S01', sceneKey: 'A',
    space: { screenLeft: '陆昭', screenRight: '', axisSide: 'A', positions: [] },
    shots: [{ shotId: 'S01-A', beatIds: ['beat-S01-1-1'], purpose: 'p', blocking: '陆昭', cutReason: '',
      camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } }] }]
  const shotPlan = buildShotPlanFromSegmentPlans(sheet, plan)
  const result = validateShotPlan(sheet, shotPlan, { maxShotSeconds: 15 })
  out.gatePartial = {
    shots: shotPlan.shots.length,
    flags: shotPlan.flags,
    errors: result.issues.filter(i => i.severity === 'error').map(i => i.ruleId),
  }
}

{
  const shotPlan = { scenes: [], shots: [{
    shotId: 'S01-01', sceneLabel: 'S01', beatIds: ['beat-S01-1-1'],
    camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' },
    screenLeft: '陆昭', screenRight: '郑铎', axisSide: 'A', flags: [],
  }], totalDurationIntent: 5, averageDuration: 5, unclaimedBeatIds: [], flags: [] }
  const directorPlan = { id: 1, version: 1, status: 'approved', stale: false, document: { plan: {
    segmentPlans: [{ segmentLabel: 'S01', sceneKey: 'S1', space: { axisSide: 'A', screenLeft: '陆昭', screenRight: '郑铎', positions: [] },
      shots: [{ shotId: 'S01-A', beatIds: ['beat-S01-1-1'], purpose: 'p', blocking: 'b', cutReason: '',
        camera: { shotSize: 'wide', angle: 'eye_level', movement: 'pull_back' } }] }],
  } }, issues: [], gate: { passed: true, errorCount: 0, warningCount: 0 } }
  const result = buildDirectorShotMappings(shotPlan, directorPlan)
  out.mapCamera = {
    gate: result.gate,
    cameraErrors: result.issues.filter(i => i.ruleId === 'D1-MAP-CAMERA').map(i => i.message),
    mappings: result.mappings.length,
  }
}

{
  const shotPlan = { scenes: [{ label: 'S01' }, { label: 'S02' }], shots: [{
    shotId: 'S01-01', sceneLabel: 'S01', beatIds: ['beat-S01-1-1'],
    camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' },
    screenLeft: null, screenRight: null, axisSide: null, flags: [],
  }], totalDurationIntent: 5, averageDuration: 5, unclaimedBeatIds: [], flags: [] }
  const directorPlan = { id: 1, version: 1, status: 'approved', stale: false, document: { plan: {
    segmentPlans: [{ segmentLabel: 'S01', sceneKey: 'S1', space: { axisSide: 'A', screenLeft: '', screenRight: '', positions: [] },
      shots: [{ shotId: 'S01-A', beatIds: ['beat-S01-1-1'], purpose: 'p', blocking: 'b', cutReason: '',
        camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } }] }],
  } }, issues: [], gate: { passed: true, errorCount: 0, warningCount: 0 } }
  const result = buildDirectorShotMappings(shotPlan, directorPlan)
  out.mapMissing = { gate: result.gate, rules: result.issues.map(i => i.ruleId) }
}

console.log(JSON.stringify(out))
`

const tmp = path.join(here, `.tmp-segment-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
writeFileSync(tmp, script, 'utf-8')
let results
try {
  results = JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], {
    cwd: root, encoding: 'utf-8', timeout: 90000,
  }).trim())
} finally {
  unlinkSync(tmp)
}

test('段级方案：完整方案零 error', () => {
  assert.deepEqual(results.complete, [])
})

test('段级方案：漏节拍 / 重复覆盖 / 缺机位 / 缺切换理由都是 error', () => {
  const rules = results.brokenRules
  assert.ok(rules.includes('D1-SEG-BEAT-MISS'), '漏节拍必须报错')
  assert.ok(rules.includes('D1-SEG-BEAT-DUP'), '重复覆盖必须报错')
  assert.ok(rules.includes('D1-SEG-CUT'), '非段首镜缺切换理由必须报错')
  assert.ok(rules.includes('D1-SEG-CAMERA'), '缺机位三要素必须报错')
})

test('段级方案：缺场景位置或轴线是 error', () => {
  assert.ok(results.noSpaceRules.filter(r => r === 'D1-SEG-SPACE').length >= 2)
})

test('段级方案：纵深缺失报错且不默认成中景', () => {
  assert.equal(results.noDepth.depth, '', '缺失纵深必须留空，不得默认 mid')
  assert.ok(results.noDepth.rules.includes('D1-SEG-SPACE'), '缺纵深必须报 D1-SEG-SPACE')
})

test('段级方案：镜号重复与相邻同机位同调度都是 error', () => {
  assert.ok(results.dupRules.includes('D1-SEG-SHOT-DUP'), '镜号重复必须报错')
  const mergeErrors = results.mergeRules.filter(i => i.severity === 'error')
  assert.ok(mergeErrors.some(i => i.ruleId === 'D1-SEG-MERGE'), '同机位同调度必须报错')
})

test('段级方案：同机位但主体不同只报警告，不阻断合法插入切点', () => {
  const errors = results.insertRules.filter(i => i.severity === 'error')
  const warnings = results.insertRules.filter(i => i.severity === 'warning')
  assert.deepEqual(errors, [], '两个不同道具的插入特写是合法切点')
  assert.ok(warnings.some(i => i.ruleId === 'D1-SEG-MERGE'), '同机位仍要提示导演确认')
})

test('分镜划分：一个 D1 镜头对应一个大分镜，机位原样继承', () => {
  assert.equal(results.derived.length, 2, '不超时长上限不得细切')
  assert.deepEqual(results.derived.map(s => s.shotId), ['S01-A', 'S01-B'])
  assert.deepEqual(results.derived[1].camera, { shotSize: 'wide', angle: 'eye_level', movement: 'pull_back' })
  assert.equal(results.derived[1].oversize, false)
})

test('分镜划分：超时长不再按时间硬切，保留为一个镜并留痕', () => {
  const shots = results.longSplit
  assert.equal(shots.length, 1, '超时长不得由分镜层切成多个同机位镜')
  const shot = shots[0]
  assert.deepEqual(shot.camera, { shotSize: 'medium', angle: 'low_angle', movement: 'follow' }, '机位原样继承')
  assert.equal(shot.blocking, '陆昭扣扳机到兽甲壳歪开', '调度原样继承')
  assert.equal(shot.oversize, true, '超上限必须留痕，由 P1-G8 阻断并指回 D1')
  assert.deepEqual(shot.beatIds, ['beat-S01-1-1', 'beat-S01-1-2', 'beat-S01-1-3'], '节拍不丢不重')
  assert.equal(shot.durationIntent, 20, '时长按节拍累加')
})

test('分镜划分：ShotPlan 构建继承 D1 站位与机位，不跑启发式', () => {
  const plan = results.shotPlan
  assert.equal(plan.count, 2, '镜数必须等于 D1 镜头数')
  assert.deepEqual(plan.cameras[1], { shotSize: 'wide', angle: 'eye_level', movement: 'pull_back' })
  assert.deepEqual(plan.screenLeft, ['陆昭', '陆昭'], '站位继承 D1')
  assert.deepEqual(plan.axis, ['A', 'A'], '轴线继承 D1')
  assert.deepEqual(plan.directorShotIds, [['S01-A'], ['S01-B']], '保留 D1 镜号映射')
  assert.deepEqual(plan.staging[0], [
    { name: '陆昭', side: '画左', depth: 'near' },
    { name: '郑铎', side: '画右', depth: 'far' },
    { name: '裂背兽', side: '画中', depth: 'far' },
  ], '纵深必须原样继承到分镜计划，不能只留左右')
  assert.equal(plan.unclaimed, 0)
})

test('分镜划分：D1 没有段级方案时 P1 不得用启发式冒充', () => {
  assert.equal(results.noPlan.shots, 0, '没有段级方案时不得自行造镜')
  assert.equal(results.noPlan.unclaimed, 1, '未覆盖节拍要如实报告')
})

test('门禁：D1 定稿的镜头不被旧启发式推翻', () => {
  const gate = results.gateExempt
  assert.equal(gate.duration, 4.5)
  assert.deepEqual([...gate.onScreen].sort(), ['陆昭', '郑铎'].sort(), '画内人物取自 D1 的 blocking')
  assert.ok(gate.flags.includes('from_segment_plan'))
  assert.deepEqual(gate.errors, [], 'D1 定稿的短镜与单人镜不得被 G3/G6 判错')
})

test('门禁：缺段级方案时按未覆盖节拍阻断，不静默补切', () => {
  assert.equal(results.gatePartial.shots, 1, '只按已有段级方案出镜，不给 S02 造镜')
  assert.ok(results.gatePartial.flags.some(f => f.includes('S02')), '缺段必须写进计划提示')
  assert.ok(results.gatePartial.errors.includes('P1-G1'), '缺段导致节拍未覆盖时必须阻断')
})

test('映射门禁：P1 机位被默认查表覆盖时阻断', () => {
  const map = results.mapCamera
  assert.equal(map.mappings, 1, '段级镜头仍要建立映射')
  assert.equal(map.gate.passed, false, '机位不一致必须阻断')
  assert.equal(map.cameraErrors.length, 1)
  assert.match(map.cameraErrors[0], /D1=wide\/eye_level\/pull_back/)
  assert.match(map.cameraErrors[0], /P1=medium\/eye_level\/static/)
})

test('映射门禁：缺段级方案时阻断，不靠 P1 默认调度兜底', () => {
  assert.equal(results.mapMissing.gate.passed, false)
  assert.ok(results.mapMissing.rules.includes('D1-MAP-SEGMENT'), '缺 S02 段级方案必须阻断')
})
