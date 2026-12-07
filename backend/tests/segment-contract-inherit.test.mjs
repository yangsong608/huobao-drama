/**
 * 「旧段级方案不得被继承进新计划」的合同回归。
 *
 * 真实故障（ep14 v12，2026-12-06 02:50）：
 *   - 用户点「重新生成导演拍摄方案」，D1 AI 没交付，系统按已批准的 D0 生成基础版；
 *   - 兜底版把**上一版**的段级方案原样继承进来（3 段 / 20 镜）；
 *   - 那 3 段是契约升级之前产出的，缺 kind / propsOnScreen / shotFunction / cutType；
 *   - 新门禁拿当前契约校验它，必然报 9 个 error（5 个单镜超长 + 4 个画内矛盾）；
 *   - 有 error 就不采用，于是 D1 永远停在 draft，段级补齐（只在采用后跑）永远跑不到；
 *   - 用户每次点「重新生成草案」都得到同一个结果 —— 死循环。
 *
 * 修法：继承前做契约体检，缺字段的段不带进新计划，交给段级补齐按新契约重新产出；
 * 合格的段照常沿用，不白花 AI 的钱。另外段级产出被门禁拦下时带条目自修一次。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

function moduleUrl(relative) {
  return pathToFileURL(path.join(root, relative)).href
}

const segmentModule = moduleUrl('src/services/director-segment-plan.ts')
const contractModule = moduleUrl('src/services/director-segment-contract.ts')

const script = `
import { auditSegmentPlanContract, buildDirectorSegmentPrompt } from ${JSON.stringify(segmentModule)}
import { DIRECTOR_SEGMENT_SHAPE, buildSchema, looseParse } from ${JSON.stringify(contractModule)}

const out = {}

// 契约升级前的真实形态：站位只有 name/side/depth/note，镜头没有 propsOnScreen/shotFunction/cutType
const legacy = {
  segmentLabel: 'S01', sceneKey: 'S1',
  space: {
    location: '庙会街道', time: '冬日傍晚',
    positions: [
      { name: '吕小鱼', side: '画中偏左', depth: 'near', note: '站在吕树身前' },
      { name: '吕树', side: '画中偏右', depth: 'near', note: '站在吕小鱼身后' },
      { name: '糖葫芦车', side: '画右中段', depth: 'mid', note: '场景固定物' },
    ],
    axisSide: 'A', screenLeft: '吕小鱼', screenRight: '吕树',
  },
  shots: [
    { shotId: 'S01-SH01', beatIds: ['b1'], castOnScreen: [], purpose: '建立空间',
      blocking: '空镜：晚霞压在街道上', cutReason: '',
      camera: { shotSize: 'wide', angle: 'eye_level', movement: 'static' } },
    { shotId: 'S01-SH02', beatIds: ['b2', 'b3'], castOnScreen: ['吕小鱼', '吕树'], purpose: '建立身高差',
      blocking: '吕小鱼拉吕树衣袖指向画右', cutReason: '换机位：切入兄妹中景',
      camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
  ],
}
out.legacy = auditSegmentPlanContract([legacy])

// 满足当前契约的同一段
const current = {
  ...legacy,
  space: {
    ...legacy.space,
    positions: [
      { name: '吕小鱼', kind: 'character', side: '画中偏左', depth: 'near', note: '站在吕树身前' },
      { name: '吕树', kind: 'character', side: '画中偏右', depth: 'near', note: '站在吕小鱼身后' },
      { name: '糖葫芦车', kind: 'landmark', side: '画右中段', depth: 'mid', note: '场景固定物' },
    ],
  },
  shots: [
    { shotId: 'S01-SH01', beatIds: ['b1'], castOnScreen: [], propsOnScreen: [], shotFunction: 'establishing',
      purpose: '建立空间', blocking: '空镜：晚霞压在街道上', cutReason: '', cutType: '',
      camera: { shotSize: 'wide', angle: 'eye_level', movement: 'static' } },
    { shotId: 'S01-SH02', beatIds: ['b2', 'b3'], castOnScreen: ['吕小鱼', '吕树'], propsOnScreen: ['夹核桃糖葫芦'],
      shotFunction: 'master', purpose: '建立身高差', blocking: '吕小鱼拉吕树衣袖指向画右',
      cutReason: '换主体', cutType: 'subject_change',
      camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
  ],
}
out.current = auditSegmentPlanContract([current])

// 混合：一段旧、一段新 —— 只丢旧的，新的照常沿用
out.mixed = auditSegmentPlanContract([legacy, { ...current, segmentLabel: 'S02' }])

// 只缺一个字段也要丢：第 2 镜没有切换点类型
const missingCutType = JSON.parse(JSON.stringify(current))
delete missingCutType.shots[1].cutType
out.missingCutType = auditSegmentPlanContract([missingCutType])

// 返修要求必须真的写进任务书，否则「重试一次」只是把同一份输入再花一次钱
out.repairPrompt = buildDirectorSegmentPrompt({
  segmentLabel: 'S01', sceneKey: 'S1', location: '庙会街道', time: '冬日傍晚',
  cast: ['吕小鱼', '吕树'],
  beats: [{ beatId: 'b1', kind: 'action', text: '吕小鱼拉吕树衣袖', estimatedSeconds: 4 }],
  coverageMode: '',
  repairRequirements: ['S01-SH09 覆盖 8 个节拍共 61.8 秒，超过单镜上限 15 秒（拆成有画面变化的多个镜）'],
})

// 解析器必须吃「裸段对象」：模型常直接返回 {segmentLabel, space, shots}，不再包一层 segments
const directorSchema = buildSchema(DIRECTOR_SEGMENT_SHAPE)
out.bareObject = looseParse(directorSchema, current, 'segments')
// 反过来：一旦上游把对象 String() 成 "[object Object]"，解析必然失败——这正是踩过的坑
out.stringified = looseParse(directorSchema, '[object Object]', 'segments')

console.log(JSON.stringify(out))
`

const tmpFile = path.join(root, 'tests', '.tmp-segment-inherit.ts')
writeFileSync(tmpFile, script, 'utf8')
let results
try {
  const stdout = execFileSync(process.execPath, [tsxCli, tmpFile], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  results = JSON.parse(stdout.trim().split('\n').pop())
} finally {
  try { unlinkSync(tmpFile) } catch { /* 清理失败不影响断言 */ }
}

test('旧段级方案（缺 kind/propsOnScreen/shotFunction/cutType）不得被继承', () => {
  assert.equal(results.legacy.compatible.length, 0, '缺当前契约必填字段的段必须整段丢弃')
  assert.equal(results.legacy.dropped.length, 1)
  assert.equal(results.legacy.dropped[0].segmentLabel, 'S01')
  assert.match(results.legacy.dropped[0].reason, /身份（kind）/, '理由要指向第一个缺失字段，用户才知道补什么')
})

test('满足当前契约的段原样沿用，不白花 AI 的钱', () => {
  assert.equal(results.current.compatible.length, 1)
  assert.equal(results.current.dropped.length, 0)
  assert.equal(results.current.compatible[0].shots.length, 2)
})

test('混合场景只丢旧段，新段照常沿用', () => {
  assert.deepEqual(results.mixed.compatible.map(plan => plan.segmentLabel), ['S02'])
  assert.deepEqual(results.mixed.dropped.map(item => item.segmentLabel), ['S01'])
})

test('只缺一个必填字段也要丢：第 2 镜没有切换点类型', () => {
  assert.equal(results.missingCutType.compatible.length, 0)
  assert.match(results.missingCutType.dropped[0].reason, /切换点类型/)
})

test('段级返修要求真的写进导演任务书', () => {
  assert.match(results.repairPrompt, /上一次这一段的方案被门禁拦下/)
  assert.match(results.repairPrompt, /S01-SH09 覆盖 8 个节拍共 61\.8 秒/)
  assert.match(results.repairPrompt, /拆成有画面变化的多个镜/)
})

test('解析器必须吃「裸段对象」：模型不包 segments 层也要认', () => {
  assert.equal(results.bareObject.ok, true, '模型直接返回 {segmentLabel, space, shots} 时必须能解析')
  assert.equal(results.bareObject.items.length, 1)
})

test('上游不得把对象转成字符串再交给解析器', () => {
  // 实测回归：parseDirector 里多写了一句 String(raw)，对象变成 "[object Object]"，
  // 三段全部报「AI 没有返回可解析的 JSON」，而模型其实返回了 6425 字合法 JSON。
  assert.equal(results.stringified.ok, false)
  assert.match(results.stringified.issues, /没有返回可解析的 JSON/)
  const automation = readFileSync(path.join(root, 'src/services/director-segment-automation.ts'), 'utf-8')
  assert.ok(!/String\(raw \?\? ''\)/.test(automation), 'looseParse 前不得把 raw 字符串化')
})
