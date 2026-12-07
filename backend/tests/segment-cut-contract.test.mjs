/**
 * 「无效切换点」与「单镜超长」的合同回归。
 *
 * 真实故障（ep14 / 大王饶命 S01 段）：
 *   - D1 导演岗把一段开头写成 3 个镜（空镜 → 兄妹中景 → 推近对白），每刀都写「换机位：…」，
 *     语义上「合法」，于是没有任何关卡拦它；
 *   - `D1-SEG-MERGE` 只判「相邻两镜机位三要素完全相同」，景别递进（wide/medium/medium_close）
 *     一律不触发，连 warning 都没有；
 *   - 另一个镜用**一个镜**盖住 8 个节拍 61.75 秒，分镜层只能按 15 秒上限硬切成 5 个
 *     同机位、同站位、同调度的镜——切点理由自己都写着「仅按时间追加切点」，
 *     观众看到的是一个人站着发呆 63.5 秒。
 *
 * 修法：切换点必须写 cutType 且必须是内容层面的变化（同主体同站位只有 information_turn 成立）；
 * 单镜超过时长上限在 D1 就报 error；分镜层不再按时间硬切。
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

const contractModule = moduleUrl('src/services/director-segment-contract.ts')
const segmentModule = moduleUrl('src/services/director-segment-plan.ts')
const shotModule = moduleUrl('src/services/segment-shot-plan.ts')
const beatModule = moduleUrl('src/services/beat-shot-plan.ts')

const script = `
import { DIRECTOR_SEGMENT_SHAPE, CINEMATOGRAPHER_SHAPE, buildSchema, looseParse } from ${JSON.stringify(contractModule)}
import { normalizeSegmentPlans, validateSegmentPlans, compileSegmentPlan } from ${JSON.stringify(segmentModule)}
import { deriveSegmentShots } from ${JSON.stringify(shotModule)}
import { buildShotPlanFromSegmentPlans } from ${JSON.stringify(beatModule)}

const out = {}

const space = {
  location: '庙会街道', time: '冬日傍晚',
  positions: [
    { name: '吕小鱼', kind: 'character', side: '画中偏左', depth: 'near', note: '站在吕树身前' },
    { name: '吕树', kind: 'character', side: '画中偏右', depth: 'near', note: '站在吕小鱼身后' },
  ],
  axisSide: 'A', screenLeft: '吕小鱼', screenRight: '吕树',
}

const mk = (shots) => ({ segmentLabel: 'S01', sceneKey: 'S1', space, shots })

// ep14 S01 前三镜的真实形态：景别逐档递进、画内人物相同、调度也连续
const reframe = mk([
  { shotId: 'SH01', beatIds: ['b1'], castOnScreen: [], propsOnScreen: [],
    shotFunction: 'establishing', purpose: '建立空间', blocking: '空镜：晚霞压在街道上',
    cutReason: '', cutType: '', camera: { shotSize: 'wide', angle: 'eye_level', movement: 'static' } },
  { shotId: 'SH02', beatIds: ['b2', 'b3'], castOnScreen: ['吕小鱼', '吕树'], propsOnScreen: [],
    shotFunction: 'master', purpose: '建立身高差', blocking: '吕小鱼拉吕树衣袖指向画右',
    cutReason: '换机位：由空镜全景切入兄妹中景', cutType: 'subject_change',
    camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
  { shotId: 'SH03', beatIds: ['b4', 'b5', 'b6'], castOnScreen: ['吕小鱼', '吕树'], propsOnScreen: [],
    shotFunction: 'master', purpose: '承载对白', blocking: '吕小鱼拉吕树衣袖指向画右',
    cutReason: '换机位：推近至中近景', cutType: 'space_change',
    camera: { shotSize: 'medium_close', angle: 'eye_level', movement: 'static' } },
])
out.reframe = validateSegmentPlans(normalizeSegmentPlans([reframe]), new Map([['S01', ['b1', 'b2', 'b3', 'b4', 'b5', 'b6']]]), {
  beatSeconds: new Map([['b1', 2], ['b2', 2], ['b3', 2], ['b4', 13.5], ['b5', 6], ['b6', 4.75]]),
})

// 同主体同站位但调度不同（合法的覆盖变化：master → 过肩）：只提醒，不阻断
const coverage = mk([
  { shotId: 'SH01', beatIds: ['b1'], castOnScreen: ['吕小鱼', '吕树'], propsOnScreen: [],
    shotFunction: 'master', purpose: '双人', blocking: '两人面对面说话，吕小鱼在画左',
    cutReason: '', cutType: '', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
  { shotId: 'SH02', beatIds: ['b2'], castOnScreen: ['吕小鱼', '吕树'], propsOnScreen: [],
    shotFunction: 'ots', purpose: '过肩', blocking: '越过吕树肩膀拍吕小鱼的反应',
    cutReason: '切成过肩，突出吕小鱼的反应', cutType: 'subject_change',
    camera: { shotSize: 'medium_close', angle: 'over_shoulder', movement: 'static' } },
])
out.coverage = validateSegmentPlans(normalizeSegmentPlans([coverage]), new Map([['S01', ['b1', 'b2']]]), {
  beatSeconds: new Map([['b1', 6], ['b2', 6]]),
})

// 同主体同站位，但确实是一次信息/情绪转折：唯一合法的切点类型
const turn = mk([
  { shotId: 'SH01', beatIds: ['b1'], castOnScreen: ['吕小鱼', '吕树'], propsOnScreen: [],
    shotFunction: 'master', purpose: '斗嘴', blocking: '两人面对面斗嘴',
    cutReason: '', cutType: '', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
  { shotId: 'SH02', beatIds: ['b2'], castOnScreen: ['吕小鱼', '吕树'], propsOnScreen: [],
    shotFunction: 'master', purpose: '沉默', blocking: '两人同时沉默',
    cutReason: '吕树说出学费后两人同时沉默', cutType: 'information_turn',
    camera: { shotSize: 'medium_close', angle: 'eye_level', movement: 'static' } },
])
out.turn = validateSegmentPlans(normalizeSegmentPlans([turn]), new Map([['S01', ['b1', 'b2']]]), {
  beatSeconds: new Map([['b1', 6], ['b2', 6]]),
})

// 漏写 cutType：只记 warning，不整段作废
const noCutType = mk([
  { shotId: 'SH01', beatIds: ['b1'], castOnScreen: ['吕小鱼'], propsOnScreen: [],
    shotFunction: 'master', purpose: 'a', blocking: '吕小鱼说话',
    cutReason: '', cutType: '', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
  { shotId: 'SH02', beatIds: ['b2'], castOnScreen: ['吕树'], propsOnScreen: [],
    shotFunction: 'reaction', purpose: 'b', blocking: '吕树听完反应',
    cutReason: '换主体', cutType: '', camera: { shotSize: 'close_up', angle: 'eye_level', movement: 'static' } },
])
out.noCutType = validateSegmentPlans(normalizeSegmentPlans([noCutType]), new Map([['S01', ['b1', 'b2']]]), {
  beatSeconds: new Map([['b1', 6], ['b2', 6]]),
})

// 一个镜盖住 8 个节拍 61.75 秒：必须在 D1 就报 error
const oversize = mk([
  { shotId: 'SH09', beatIds: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'],
    castOnScreen: ['吕树'], propsOnScreen: [], shotFunction: 'master',
    purpose: '内心 OS', blocking: '吕树站着发呆',
    cutReason: '', cutType: '', camera: { shotSize: 'medium_close', angle: 'eye_level', movement: 'static' } },
])
out.oversize = validateSegmentPlans(normalizeSegmentPlans([oversize]),
  new Map([['S01', ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8']]]), {
    beatSeconds: new Map([['b1', 8], ['b2', 8], ['b3', 8], ['b4', 8], ['b5', 8], ['b6', 8], ['b7', 8], ['b8', 5.75]]),
  })

// 画内无人却声明成 master：自相矛盾
const emptyMaster = mk([
  { shotId: 'SH01', beatIds: ['b1'], castOnScreen: [], propsOnScreen: [],
    shotFunction: 'master', purpose: '环境', blocking: '空镜：街道',
    cutReason: '', cutType: '', camera: { shotSize: 'wide', angle: 'eye_level', movement: 'static' } },
])
out.emptyMaster = validateSegmentPlans(normalizeSegmentPlans([emptyMaster]), new Map([['S01', ['b1']]]), {
  beatSeconds: new Map([['b1', 4]]),
})

// 调度写明「不入画」却声明这些人在画内：两句话打架
const offscreen = mk([
  { shotId: 'SH06', beatIds: ['b1'], castOnScreen: ['吕树', '吕小鱼'], propsOnScreen: [],
    shotFunction: 'insert', purpose: '手部特写', blocking: '两人身体不入画或仅入边缘，只拍手与糖葫芦',
    cutReason: '', cutType: '', camera: { shotSize: 'close_up', angle: 'high_angle', movement: 'static' } },
])
out.offscreen = validateSegmentPlans(normalizeSegmentPlans([offscreen]), new Map([['S01', ['b1']]]), {
  beatSeconds: new Map([['b1', 4]]),
})

// 回归 ep14 S02-SH06：画外的是**别人**，在画内的人不能被连坐
const offscreenMixed = mk([
  { shotId: 'SH06', beatIds: ['b1'], castOnScreen: ['吕树'], propsOnScreen: [],
    shotFunction: 'master', purpose: '火球在面前消弭', blocking: '台上火焰表演者收尾；前排近处的吕树正对火球轨迹终点；吕小鱼在画外或边缘',
    cutReason: '', cutType: '', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
])
out.offscreenMixed = validateSegmentPlans(normalizeSegmentPlans([offscreenMixed]), new Map([['S01', ['b1']]]), {
  beatSeconds: new Map([['b1', 4]]),
})

// 环境声里的「画外」不是人物出处，不能当矛盾
const offscreenAmbient = mk([
  { shotId: 'SH07', beatIds: ['b1'], castOnScreen: ['吕树'], propsOnScreen: [],
    shotFunction: 'master', purpose: '回头', blocking: '吕树在画右回头；画外传来一声喊',
    cutReason: '', cutType: '', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
])
out.offscreenAmbient = validateSegmentPlans(normalizeSegmentPlans([offscreenAmbient]), new Map([['S01', ['b1']]]), {
  beatSeconds: new Map([['b1', 4]]),
})

// 镜型声明：落镜必须继承，不再由机位反推
const declared = mk([
  { shotId: 'SH06', beatIds: ['b1'], castOnScreen: [], propsOnScreen: [],
    shotFunction: 'insert', purpose: '手部特写', blocking: '手伸向糖葫芦',
    cutReason: '', cutType: '', camera: { shotSize: 'close_up', angle: 'high_angle', movement: 'static' } },
])
const beat = (id, kind, speaker, participants, seconds, text) => ({
  beatId: id, kind, text, speaker, subjects: [], participants, estimatedSeconds: seconds,
  prop: null, os: false, target: null, dialogueText: kind === 'dialogue' ? text : '',
})
const sheet = { sourceChars: 10, scenes: [{
  sceneId: 1, label: 'S01', location: '庙会街道', screenLeft: '吕小鱼', screenRight: '吕树',
  axisSide: 'A', spaceSource: 'contract', cast: ['吕小鱼', '吕树'], beats: [beat('b1', 'action', '', [], 4, '手伸向糖葫芦')],
}], beats: [beat('b1', 'action', '', [], 4, '手伸向糖葫芦')] }
const plan = buildShotPlanFromSegmentPlans(sheet, [normalizeSegmentPlans([declared])[0]], { maxShotSeconds: 15 })
out.functions = plan.shots.map(s => s.function)
out.functionFlags = plan.shots.map(s => s.flags)

// 契约自检：任务书骨架与 schema 同源
out.directorShape = DIRECTOR_SEGMENT_SHAPE.find(f => f.name === 'shots').array.map(f => f.name)
out.cameraShape = CINEMATOGRAPHER_SHAPE.map(f => f.name)
out.parsed = looseParse(buildSchema(CINEMATOGRAPHER_SHAPE, { relax: ['cutType'] }), {
  shots: [{ shotId: 'SH01', camera: { shotSize: 'wide', angle: 'eye_level', movement: 'static' } }],
}, 'shots')
out.compiled = compileSegmentPlan(normalizeSegmentPlans([turn])[0]).shots.map(s => ({ f: s.shotFunction, c: s.cutType }))

console.log(JSON.stringify(out))
`

const tmpFile = path.join(root, 'tests', '.tmp-cut-contract.ts')
writeFileSync(tmpFile, script, 'utf8')
let results
try {
  const stdout = execFileSync(process.execPath, [tsxCli, tmpFile], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  results = JSON.parse(stdout.trim().split('\n').pop())
} finally {
  try { unlinkSync(tmpFile) } catch { /* 清理失败不影响断言 */ }
}

test('景别递进且调度不变：判为同一镜被切成两段（error）', () => {
  const weak = results.reframe.filter(i => i.ruleId === 'D1-SEG-CUT-WEAK')
  assert.equal(weak.length, 1, 'SH02→SH03 画内人物与调度都相同、只换景别，必须报错')
  assert.equal(weak[0].severity, 'error')
  assert.match(weak[0].message, /只换了景别/)
  assert.match(weak[0].action, /合并这两镜/)
  // SH01→SH02 是空镜转人物镜（画内人物不同），属于合法切点，不得被误伤
  assert.equal(weak.filter(i => /SH01/.test(i.evidence)).length, 0, '换主体的切点必须放行')
})

test('同主体但调度不同（过肩/反打覆盖）：只提醒，不阻断', () => {
  const weak = results.coverage.filter(i => i.ruleId === 'D1-SEG-CUT-WEAK')
  assert.equal(weak.length, 1, '同主体换覆盖方式要提示导演确认')
  assert.equal(weak[0].severity, 'warning', '标准的过肩/反打覆盖不能被判成错误')
  assert.deepEqual(results.coverage.filter(i => i.severity === 'error'), [], '不得有 error')
})

test('information_turn 是同主体切点的唯一合法类型', () => {
  const weak = results.turn.filter(i => i.ruleId === 'D1-SEG-CUT-WEAK')
  assert.deepEqual(weak, [], '信息/情绪转折是合法切点')
})

test('漏写 cutType 只记 warning，不整段作废', () => {
  const errors = results.noCutType.filter(i => i.severity === 'error')
  assert.deepEqual(errors, [], '漏字段不该让两岗 AI 的钱白花')
  assert.ok(results.noCutType.some(i => i.ruleId === 'D1-SEG-CUTTYPE' && i.severity === 'warning'))
})

test('单镜超过时长上限必须在 D1 就报错', () => {
  const length = results.oversize.filter(i => i.ruleId === 'D1-SEG-SHOT-LENGTH')
  assert.equal(length.length, 1, '一个镜盖住 61.75 秒必须被拦住')
  assert.equal(length[0].severity, 'error')
  assert.match(length[0].message, /61\.8 秒/)
  // 返修要求必须给出可直接照抄的切法：只说「拆成多个镜」模型不会算数（ep14 连试两次仍超）
  assert.match(length[0].action, /按节拍边界拆成 \d+ 个镜/)
  assert.match(length[0].action, /每个镜累计不超过 15 秒/)
  assert.match(length[0].action, /第1镜 b\d/)
  assert.match(length[0].action, /castOnScreen/)
})

test('画内无人却声明成人物镜型：自相矛盾必须报错', () => {
  const fn = results.emptyMaster.filter(i => i.ruleId === 'D1-SEG-FUNCTION')
  assert.equal(fn.length, 1)
  assert.equal(fn[0].severity, 'error')
  assert.match(fn[0].message, /画内没有人却声明为 master/)
})

test('调度写明不入画却声明人在画内：必须报错', () => {
  const off = results.offscreen.filter(i => i.ruleId === 'D1-SEG-CAST-OFFSCREEN')
  assert.equal(off.length, 1)
  assert.equal(off[0].severity, 'error')
  assert.match(off[0].message, /不入画/)
})

test('画外的是别人时，不得连坐在画内的人', () => {
  // ep14 S02-SH06 实测：调度写「吕小鱼在画外或边缘」，画内只有吕树，
  // 按整条文本匹配会把吕树判成「不入画却声明在画面里」——这是误伤。
  const off = results.offscreenMixed.filter(i => i.ruleId === 'D1-SEG-CAST-OFFSCREEN')
  assert.deepEqual(off, [], '画外的是吕小鱼、画内的是吕树，两句不矛盾')
})

test('环境声里的「画外」不算人物出处', () => {
  const off = results.offscreenAmbient.filter(i => i.ruleId === 'D1-SEG-CAST-OFFSCREEN')
  assert.deepEqual(off, [], '「画外传来一声喊」说的是声音，不是人不在画面里')
})

test('落镜继承 D1 声明的镜型，不再由机位反推', () => {
  assert.deepEqual(results.functions, ['insert'], 'close_up 的细节镜必须落成 insert，不能反推成 reaction')
  assert.ok(!results.functionFlags[0].includes('function_backfilled'), 'D1 声明过就不该打兜底标记')
})

test('契约：导演与摄影两侧都带 shotFunction / cutType', () => {
  assert.ok(results.directorShape.includes('shotFunction'), '导演侧必须声明镜型')
  assert.ok(results.directorShape.includes('cutType'), '导演侧必须声明切换点类型')
  assert.ok(results.cameraShape.includes('cutType'), '摄影侧必须定性这一刀')
  assert.equal(results.parsed.ok, true, '摄影侧漏 cutType 时按放宽 schema 可解析')
  assert.deepEqual(results.compiled[1], { f: 'master', c: 'information_turn' }, '编译结果保留两个新字段')
})
