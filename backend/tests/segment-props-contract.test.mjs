/**
 * 段级方案的「站位身份 + 画面内道具」合同回归。
 *
 * 真实故障（ep14 / 大王饶命）：D1 段级方案把「糖葫芦车」和角色并列写进 space.positions，
 * 契约里既没有身份字段也没有道具字段，于是：
 *   - 资产抽取层判它是场景陈设、不提取（正确）；
 *   - 提示词层却照资产给它加 @，发出 `@糖葫芦车` 这种指向不存在资产的空引用；
 *   - 真正该绑的道具「夹核桃糖葫芦」因为节拍 prop 全为 null，29 个镜 props 全空，
 *     连已有的参考图都没绑上。
 *
 * 修法：站位主体必须写 kind（character/prop/crowd/landmark），每镜必须写 propsOnScreen
 * （只写本集道具资产清单里的名字）；落镜按 D1 声明绑道具；发送稿剥离未解析的 @。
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
const beatModule = moduleUrl('src/services/beat-shot-plan.ts')
const mentionModule = moduleUrl('src/services/video-prompt-mentions.ts')

const script = `
import { DIRECTOR_SEGMENT_SHAPE, buildSchema, describeDirectorShape, looseParse } from ${JSON.stringify(contractModule)}
import { normalizeSegmentPlans, validateSegmentPlans, buildDirectorSegmentPrompt } from ${JSON.stringify(segmentModule)}
import { buildShotPlanFromSegmentPlans } from ${JSON.stringify(beatModule)}
import { stripUnresolvedMentions } from ${JSON.stringify(mentionModule)}

const out = {}

const beat = (id, kind, speaker, participants, seconds, text, prop) => ({
  beatId: id, kind, text, speaker, subjects: [], participants, estimatedSeconds: seconds,
  prop: prop || null, os: false, target: null, dialogueText: kind === 'dialogue' ? text : '',
})

const sheet = {
  sourceChars: 2,
  scenes: [{
    sceneId: 8, label: 'S01', location: '庙会街道·糖葫芦车旁', time: '傍晚',
    cast: ['吕小鱼', '吕树', '糖葫芦老板'], screenLeft: '吕小鱼', screenRight: '吕树',
    axisSide: 'A', spaceSource: 'contract',
    beats: [
      beat('beat-S01-1-1', 'action', '', ['吕小鱼', '吕树'], 3, '吕小鱼拉着吕树的衣袖指向路边的糖葫芦车'),
      beat('beat-S01-1-2', 'action', '', ['吕树', '糖葫芦老板'], 4, '老板把一串夹核桃的糖葫芦递到吕树手里', '夹核桃糖葫芦'),
    ],
  }],
  beats: [{ beatId: 'beat-S01-1-1' }, { beatId: 'beat-S01-1-2' }],
}

const space = {
  location: '庙会街道·糖葫芦车旁', time: '傍晚', axisSide: 'A',
  screenLeft: '吕小鱼（近处偏左）', screenRight: '吕树（近处偏右）、糖葫芦车与老板（中段偏右）',
  positions: [
    { name: '吕小鱼', kind: 'character', side: '画中偏左', depth: 'near', note: '' },
    { name: '吕树', kind: 'character', side: '画中偏右', depth: 'near', note: '' },
    { name: '糖葫芦老板', kind: 'character', side: '画右', depth: 'mid', note: '' },
    { name: '糖葫芦车', kind: 'landmark', side: '画右', depth: 'mid', note: '玻璃罩窗里插满糖葫芦' },
  ],
}

const declared = [{
  segmentLabel: 'S01', sceneKey: 'S1', space,
  shots: [
    { shotId: 'S01-SH01', beatIds: ['beat-S01-1-1'], castOnScreen: ['吕小鱼', '吕树'], propsOnScreen: [],
      shotFunction: 'master', cutType: '',
      purpose: '交代两人与糖葫芦车的空间关系', blocking: '吕小鱼拉吕树衣袖，指向画右中段的糖葫芦车', cutReason: '',
      camera: { shotSize: 'wide', angle: 'eye_level', movement: 'static' } },
    { shotId: 'S01-SH02', beatIds: ['beat-S01-1-2'], castOnScreen: ['吕树', '糖葫芦老板'], propsOnScreen: ['夹核桃糖葫芦'],
      shotFunction: 'master', cutType: 'subject_change',
      purpose: '交接道具', blocking: '老板把一串夹核桃的糖葫芦递到吕树手里', cutReason: '换主体',
      camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
  ],
}]

// ① 契约骨架与 schema 同源：kind 与 propsOnScreen 都是必填，漏写被严格 schema 拒绝。
{
  const skeleton = describeDirectorShape('S01', 'S1')
  const strict = buildSchema(DIRECTOR_SEGMENT_SHAPE)
  const relaxed = buildSchema(DIRECTOR_SEGMENT_SHAPE, { relax: ['castOnScreen', 'propsOnScreen', 'kind', 'shotFunction'] })
  const full = { segmentLabel: 'S01', sceneKey: 'S1', space, shots: declared[0].shots }
  const noProps = { ...full, shots: [{ ...full.shots[0], propsOnScreen: undefined }] }
  const noKind = { ...full, space: { ...space, positions: [{ name: '吕小鱼', side: '画左', depth: 'near' }] } }
  out.contract = {
    skeletonHasKind: skeleton.includes('"kind"'),
    skeletonHasProps: skeleton.includes('"propsOnScreen"'),
    strictOk: looseParse(strict, full, 'segments').ok,
    strictNoPropsOk: looseParse(strict, noProps, 'segments').ok,
    strictNoPropsIssues: looseParse(strict, noProps, 'segments').ok ? '' : looseParse(strict, noProps, 'segments').issues,
    strictNoKindOk: looseParse(strict, noKind, 'segments').ok,
    relaxedNoPropsOk: looseParse(relaxed, noProps, 'segments').ok,
    relaxedNoKindOk: looseParse(relaxed, noKind, 'segments').ok,
  }
}

// ② 归一化：没写 propsOnScreen 必须是 null（与「写了空数组」严格区分）；非法 kind 留空不猜。
{
  const normalized = normalizeSegmentPlans(declared)
  const missing = normalizeSegmentPlans(declared.map(segment => ({
    ...segment,
    shots: segment.shots.map(({ propsOnScreen, ...rest }) => rest),
    space: { ...segment.space, positions: segment.space.positions.map(({ kind, ...p }) => p) },
  })))
  out.normalize = {
    declared: normalized[0].shots.map(s => s.propsOnScreen),
    kinds: normalized[0].space.positions.map(p => p.kind),
    missingProps: missing[0].shots.map(s => s.propsOnScreen),
    missingKinds: missing[0].space.positions.map(p => p.kind),
  }
}

// ③ 校验：landmark 写进画内人物、道具名不在资产清单、字段漏写——都只 warning，不阻断。
{
  const expected = new Map([['S01', sheet.scenes[0].beats.map(b => b.beatId)]])
  const knownProps = ['夹核桃糖葫芦', '麻醉针管']
  const ok = validateSegmentPlans(normalizeSegmentPlans(declared), expected, { knownProps })
  const bad = normalizeSegmentPlans(declared.map(segment => ({
    ...segment,
    shots: segment.shots.map((shot, index) => index === 0
      ? { ...shot, castOnScreen: ['吕小鱼', '糖葫芦车'], propsOnScreen: ['糖葫芦车'] }
      : shot),
  })))
  const badIssues = validateSegmentPlans(bad, expected, { knownProps })
  const missing = normalizeSegmentPlans(declared.map(segment => ({
    ...segment,
    shots: segment.shots.map(({ propsOnScreen, ...rest }) => rest),
    space: { ...segment.space, positions: segment.space.positions.map(({ kind, ...p }) => p) },
  })))
  out.validate = {
    okErrors: ok.filter(i => i.severity === 'error').map(i => i.ruleId),
    okWarnings: ok.filter(i => i.severity === 'warning').map(i => i.ruleId),
    badErrors: badIssues.filter(i => i.severity === 'error').map(i => i.ruleId),
    badWarnings: badIssues.filter(i => i.severity === 'warning').map(i => i.ruleId),
    missingWarnings: validateSegmentPlans(missing, expected, { knownProps })
      .filter(i => i.severity === 'warning').map(i => i.ruleId),
  }
}

// ④ 落镜：计划镜道具 = D1 声明 ∪ 节拍 prop；D1 没声明时留痕。
{
  const withProps = buildShotPlanFromSegmentPlans(sheet, declared)
  const legacy = buildShotPlanFromSegmentPlans(sheet, declared.map(segment => ({
    ...segment,
    shots: segment.shots.map(({ propsOnScreen, ...rest }) => rest),
  })))
  out.shotPlan = {
    props: withProps.shots.map(s => s.props),
    flags: withProps.shots.map(s => s.flags),
    legacyProps: legacy.shots.map(s => s.props),
    legacyFlags: legacy.shots.map(s => s.flags),
  }
}

// ⑤ 任务书必须把道具清单和 landmark 口径写给导演。
{
  const prompt = buildDirectorSegmentPrompt({
    segmentLabel: 'S01', sceneKey: 'S1', location: '庙会街道·糖葫芦车旁', time: '傍晚',
    cast: ['吕小鱼', '吕树'], coverageMode: '',
    beats: [{ beatId: 'beat-S01-1-1', kind: 'action', text: '吕小鱼指向糖葫芦车', estimatedSeconds: 3 }],
    props: ['夹核桃糖葫芦', '麻醉针管'],
  })
  out.prompt = {
    hasList: prompt.includes('夹核桃糖葫芦') && prompt.includes('麻醉针管'),
    hasKind: prompt.includes('landmark'),
    hasPropsRule: prompt.includes('propsOnScreen'),
  }
}

// ⑥ 发送稿：未进参考图的 @ 一律剥掉，已解析的保留，台词引号内不动，幂等。
{
  const known = ['吕小鱼', '吕树', '庙会街道·糖葫芦车旁']
  const prompt = [
    '人物：@吕小鱼、@吕树｜道具：@糖葫芦车',
    '轴线=以@吕小鱼—@吕树—糖葫芦车连线为关系轴线',
    '吕树说：「我要吃@糖葫芦」',
  ].join('\\n')
  const first = stripUnresolvedMentions(prompt, known)
  const second = stripUnresolvedMentions(first.prompt, known)
  out.mentions = {
    prompt: first.prompt,
    stripped: first.stripped,
    idempotent: second.prompt === first.prompt && second.stripped.length === 0,
  }
}

console.log(JSON.stringify(out))
`

const tmp = path.join(here, `.tmp-segment-props-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
writeFileSync(tmp, script, 'utf-8')
let results
try {
  results = JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], {
    cwd: root, encoding: 'utf-8', timeout: 90000,
  }).trim())
} finally {
  unlinkSync(tmp)
}

test('契约：站位身份与画面内道具都是必填字段，漏写被严格 schema 拒绝', () => {
  assert.equal(results.contract.skeletonHasKind, true, '任务书骨架必须写明 kind')
  assert.equal(results.contract.skeletonHasProps, true, '任务书骨架必须写明 propsOnScreen')
  assert.equal(results.contract.strictOk, true, '写全了必须通过严格 schema')
  assert.equal(results.contract.strictNoPropsOk, false, '漏写 propsOnScreen 必须被严格 schema 拒绝')
  assert.match(results.contract.strictNoPropsIssues, /propsOnScreen/, '报错必须点名 propsOnScreen')
  assert.equal(results.contract.strictNoKindOk, false, '漏写 kind 必须被严格 schema 拒绝')
  assert.equal(results.contract.relaxedNoPropsOk, true, '自修路径必须能解出漏写的方案（否则整段作废）')
  assert.equal(results.contract.relaxedNoKindOk, true, '自修路径同样要能解出漏写 kind 的方案')
})

test('归一化：没写道具必须是 null，非法身份留空不猜', () => {
  assert.deepEqual(results.normalize.declared[0], [], '写了空数组 = 这一镜没有道具')
  assert.deepEqual(results.normalize.declared[1], ['夹核桃糖葫芦'], '声明的道具原样保留')
  assert.deepEqual(results.normalize.kinds, ['character', 'character', 'character', 'landmark'])
  assert.deepEqual(results.normalize.missingProps, [null, null], '「没写」与「没有」是两件事')
  assert.deepEqual(results.normalize.missingKinds, ['', '', '', ''], '缺身份不得默认成角色')
})

test('校验：地标写进画内人物、道具不在资产清单、字段漏写都只 warning', () => {
  assert.deepEqual(results.validate.okErrors, [], '声明完整时零 error')
  assert.deepEqual(results.validate.okWarnings, [], '声明完整时零 warning')
  assert.deepEqual(results.validate.badErrors, [], '资产缺口不阻断：AI 写错名字不该让整段作废')
  assert.ok(results.validate.badWarnings.includes('D1-SEG-CAST-NOT-PERSON'), '地标写进画内人物必须留痕')
  assert.ok(results.validate.badWarnings.includes('D1-SEG-PROPS-UNKNOWN'), '道具不在资产清单必须留痕')
  assert.ok(results.validate.missingWarnings.includes('D1-SEG-PROPS'), '漏写道具必须留痕')
  assert.ok(results.validate.missingWarnings.includes('D1-SEG-POS-KIND'), '漏写身份必须留痕')
})

test('落镜：计划镜道具由 D1 供给，节拍 prop 只作补充', () => {
  assert.deepEqual(results.shotPlan.props[0], [], 'D1 写空数组 = 这一镜不绑道具')
  assert.deepEqual(results.shotPlan.props[1], ['夹核桃糖葫芦'], 'D1 声明的道具必须落进计划镜')
  assert.ok(!results.shotPlan.flags[1].includes('props_not_declared'), '声明过就不该打漏写标记')
  assert.deepEqual(results.shotPlan.legacyProps[1], ['夹核桃糖葫芦'],
    'D1 没写时退回节拍 prop——节拍有就仍然绑得上')
  assert.ok(results.shotPlan.legacyFlags.every(flags => flags.includes('props_not_declared')),
    'D1 没写必须留痕，不能冒充导演声明')
})

test('任务书：把本集道具清单与地标口径写给导演', () => {
  assert.equal(results.prompt.hasList, true, '任务书必须列出本集道具资产清单')
  assert.equal(results.prompt.hasKind, true, '任务书必须解释 landmark 是什么')
  assert.equal(results.prompt.hasPropsRule, true, '任务书必须要求写 propsOnScreen')
})

test('发送稿：未进参考图的 @ 一律剥掉，已解析的保留，台词不动，幂等', () => {
  const text = results.mentions.prompt
  assert.ok(text.includes('@吕小鱼') && text.includes('@吕树'), '进了参考图的名字必须保留 @')
  assert.ok(!text.includes('@糖葫芦车'), '资产库里没有的名字不能带 @——那是空引用')
  assert.ok(text.includes('道具：糖葫芦车'), '只去 @，文字本身必须保留')
  assert.ok(text.includes('「我要吃@糖葫芦」'), '台词引号内的原文一个字都不能改')
  assert.deepEqual(results.mentions.stripped, ['糖葫芦车'], '被剥掉的名字要留给调用方留痕')
  assert.equal(results.mentions.idempotent, true, '重复执行不得再改一个字')
})
