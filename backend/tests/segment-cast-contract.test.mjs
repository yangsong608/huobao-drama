/**
 * 段级镜的「画内人物」合同回归。
 *
 * 真实故障（ep13 / S03）：D1 段级方案里有 5 个环境镜与细节镜（坡脚土尘、桩底旧划痕、
 * 镇灯拖痕、车灯光柱、桩影灯焰），画面里本来就没有人。分镜层却用机位反推镜型
 * （wide → master、medium/high_angle → master），落镜合同按「普通叙事镜必须有在场人物」
 * 判 error，于是报「分镜合同不完整，无法落镜：S03-01 没有在场人物；S03-03 …」。
 *
 * 修法：画内人物是 D1 的合同字段（castOnScreen，导演必须写，空镜写 []），
 * 分镜层原样继承；画面里没人的镜如实落成 establishing/insert 并写明主体。
 *
 * 这里同时证明：落镜合同校验（validateShotContracts）对段级镜零 error。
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

const beatModule = moduleUrl('src/services/beat-shot-plan.ts')
const segmentModule = moduleUrl('src/services/director-segment-plan.ts')
const contractModule = moduleUrl('src/services/shot-contract-validation.ts')

const script = `
import { buildShotPlanFromSegmentPlans, validateShotPlan } from ${JSON.stringify(beatModule)}
import { normalizeSegmentPlans, validateSegmentPlans, resolveSegmentShotCast, noCastSubject } from ${JSON.stringify(segmentModule)}
import { validateShotContracts } from ${JSON.stringify(contractModule)}

const beat = (id, kind, speaker, participants, seconds, text) => ({
  beatId: id, kind, text, speaker, subjects: [], participants, estimatedSeconds: seconds,
  prop: null, os: false, target: null, dialogueText: kind === 'dialogue' ? text : '',
})

// ep13 S03 的真实形状：三个环境/细节镜 + 一个「半跪人影」镜 + 一个有人的对话镜。
const sheet = {
  sourceChars: 4,
  scenes: [{
    sceneId: 3, label: 'S03', location: '沟沿另一侧', time: '深夜', cast: ['陆昭', '焦小满'],
    screenLeft: '焦小满', screenRight: '陆昭', axisSide: 'A', spaceSource: 'contract',
    beats: [
      beat('beat-S03-3-1', 'action', '', [], 3, '坡脚土尘贴地散开露出碎石'),
      beat('beat-S03-3-2', 'action', '', [], 3, '石缝空弹壳壳口朝上'),
      beat('beat-S03-3-3', 'action', '', [], 3, '风从镇子那头倒卷，桩底白漆横道露出旧划痕'),
      beat('beat-S03-3-4', 'action', '', [], 4, '光柱压到半跪人影，拖痕湿土干土清楚'),
      beat('beat-S03-3-5', 'dialogue', '陆昭', ['陆昭'], 4, '灯照得比娘还细'),
    ],
  }],
  beats: [
    { beatId: 'beat-S03-3-1' }, { beatId: 'beat-S03-3-2' }, { beatId: 'beat-S03-3-3' },
    { beatId: 'beat-S03-3-4' }, { beatId: 'beat-S03-3-5' },
  ],
}

const space = {
  location: '沟沿另一侧', time: '深夜', axisSide: 'A', screenLeft: '焦小满', screenRight: '陆昭',
  positions: [
    { name: '陆昭', side: '画右', depth: 'mid', note: '沟沿另一侧兽尸旁半跪，后腿压肩，枪横膝上' },
    { name: '焦小满', side: '画左', depth: 'mid', note: '路灯杆底下，脚不往前迈，把油灯塞进桩根碎石缝' },
    { name: '标记桩', side: '画中', depth: 'mid', note: '桩底白漆横道与旧划痕' },
  ],
}

const declared = [{
  segmentLabel: 'S03', sceneKey: 'S3', space,
  shots: [
    { shotId: 'S03-SH01', beatIds: ['beat-S03-3-1', 'beat-S03-3-2'], castOnScreen: [],
      purpose: '静态环境交代', blocking: '坡脚土尘贴地散开露出碎石；石缝空弹壳壳口朝上', cutReason: '',
      camera: { shotSize: 'wide', angle: 'high_angle', movement: 'static' } },
    { shotId: 'S03-SH02', beatIds: ['beat-S03-3-3'], castOnScreen: [],
      purpose: '插入细节', blocking: '风从镇子那头倒卷，桩底白漆横道露出旧划痕', cutReason: '换主体并插入细节',
      camera: { shotSize: 'medium_close', angle: 'high_angle', movement: 'static' } },
    { shotId: 'S03-SH03', beatIds: ['beat-S03-3-4'], castOnScreen: ['陆昭'],
      purpose: '车灯扫过坡脚人影', blocking: '光柱压到半跪人影，拖痕湿土干土清楚', cutReason: '换机位',
      camera: { shotSize: 'wide', angle: 'low_angle', movement: 'follow' } },
    { shotId: 'S03-SH04', beatIds: ['beat-S03-3-5'], castOnScreen: ['陆昭'],
      purpose: '陆昭回话', blocking: '陆昭把按弹袋的手往下压死，偏肩挡光喊', cutReason: '换主体',
      camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
  ],
}]

const contractOf = (shots) => validateShotContracts(shots.map(shot => ({
  shotId: shot.shotId, function: shot.function, subject: shot.subject,
  shotSize: shot.camera?.shotSize, angle: shot.camera?.angle, movement: shot.camera?.movement,
  screenLeft: shot.screenLeft, screenRight: shot.screenRight, axisSide: shot.axisSide,
  castOnScreen: shot.castOnScreen, durationIntent: shot.durationIntent,
  blockingStart: shot.blockingStart, blockingEnd: shot.blockingEnd,
})))

const out = {}

// ① D1 声明了 castOnScreen：原样继承；空数组 = 画面没人，如实落成 establishing/insert。
{
  const plan = buildShotPlanFromSegmentPlans(sheet, declared)
  const shots = plan.shots
  out.declared = {
    functions: shots.map(s => s.function),
    onScreen: shots.map(s => s.castOnScreen),
    subjects: shots.map(s => s.subject),
    flags: shots.map(s => s.flags),
    contractErrors: contractOf(shots).errors.map(i => i.message),
    p1Errors: validateShotPlan(sheet, plan, { maxShotSeconds: 15 }).issues.filter(i => i.severity === 'error').map(i => i.ruleId),
  }
}

// ② D1 没写 castOnScreen（历史方案 / AI 漏写）：确定性兜底 + 留痕，且同样不阻断落镜。
{
  const legacy = declared.map(segment => ({
    ...segment,
    shots: segment.shots.map(({ castOnScreen, ...rest }) => rest),
  }))
  const plan = buildShotPlanFromSegmentPlans(sheet, legacy)
  out.legacy = {
    functions: plan.shots.map(s => s.function),
    onScreen: plan.shots.map(s => s.castOnScreen),
    flags: plan.shots.map(s => s.flags),
    contractErrors: contractOf(plan.shots).errors.map(i => i.message),
  }
}

// ③ 校验：声明为空数组是合法的；漏写只 warning，不阻断（否则 AI 偶发漏字段整段作废）。
{
  const normalized = normalizeSegmentPlans(declared)
  const expected = new Map([['S03', sheet.scenes[0].beats.map(b => b.beatId)]])
  out.validate = {
    errors: validateSegmentPlans(normalized, expected).filter(i => i.severity === 'error').map(i => i.ruleId),
    warnings: validateSegmentPlans(normalized, expected).filter(i => i.severity === 'warning').map(i => i.ruleId),
  }
  const missing = normalizeSegmentPlans(declared.map(s => ({ ...s, shots: s.shots.map(({ castOnScreen, ...r }) => r) })))
  out.validateMissing = {
    errors: validateSegmentPlans(missing, expected).filter(i => i.severity === 'error').map(i => i.ruleId),
    warnings: validateSegmentPlans(missing, expected).filter(i => i.severity === 'warning').map(i => i.ruleId),
    keptNull: missing[0].shots.map(s => s.castOnScreen),
  }
  const unknown = normalizeSegmentPlans(declared.map(s => ({
    ...s, shots: s.shots.map((shot, index) => index === 3 ? { ...shot, castOnScreen: ['查无此人'] } : shot),
  })))
  out.validateUnknown = validateSegmentPlans(unknown, expected).filter(i => i.ruleId === 'D1-SEG-CAST-UNKNOWN').map(i => i.message)
}

// ④ 解析器本身：点名 → 说话人 → 节拍参与者 → 未点名人形对回站位表；无法对回就不编造身份。
{
  out.resolve = {
    named: resolveSegmentShotCast({ blocking: '陆昭在画左坡脚半跪，郑铎在画右桩边', cast: ['陆昭', '郑铎'], beats: [] }),
    speaker: resolveSegmentShotCast({ blocking: '两人隔着坡对喊', cast: ['陆昭', '郑铎'], beats: [{ kind: 'dialogue', speaker: '陆昭', os: false, participants: [] }] }),
    participants: resolveSegmentShotCast({ blocking: '坡上碎石滚落', cast: ['陆昭'], beats: [{ kind: 'action', participants: ['陆昭'] }] }),
    silhouette: resolveSegmentShotCast({ blocking: '光柱压到半跪人影', cast: ['陆昭', '焦小满'], beats: [], positions: space.positions }),
    silhouetteTie: resolveSegmentShotCast({ blocking: '两个人影站在一起', cast: ['陆昭', '焦小满'], beats: [], positions: space.positions }),
    empty: resolveSegmentShotCast({ blocking: '石缝空弹壳壳口朝上', cast: ['陆昭', '焦小满'], beats: [] }),
    subject: noCastSubject('坡脚土尘贴地散开露出碎石；石缝空弹壳壳口朝上'),
  }
}

console.log(JSON.stringify(out))
`

const tmp = path.join(here, `.tmp-segment-cast-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
writeFileSync(tmp, script, 'utf-8')
let results
try {
  results = JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], {
    cwd: root, encoding: 'utf-8', timeout: 90000,
  }).trim())
} finally {
  unlinkSync(tmp)
}

test('D1 声明的画内人物原样继承，分镜层不再从调度文本猜', () => {
  assert.deepEqual(results.declared.onScreen[0], [], '导演写空数组 = 画面里没有人')
  assert.deepEqual(results.declared.onScreen[2], ['陆昭'], '导演点名的人必须原样继承')
  assert.deepEqual(results.declared.onScreen[3], ['陆昭'], '对话镜的画内人物来自 D1 声明')
  assert.ok(results.declared.flags.every(flags => !flags.includes('cast_backfilled')),
    'D1 声明过就不该再打兜底标记')
})

test('画面里没人的段级镜如实落成 establishing/insert，并写明主体', () => {
  assert.equal(results.declared.functions[0], 'establishing', '全景环境镜落成 establishing')
  assert.equal(results.declared.functions[1], 'insert', '细节镜落成 insert')
  assert.ok(results.declared.subjects[0], '空镜必须写明可拍主体，否则落镜合同会判缺主体')
  assert.ok(results.declared.subjects[1], '细节镜必须写明主体')
  assert.ok(results.declared.flags[0].includes('no_cast_by_design'), '空镜要留痕，便于审核与界面识别')
})

test('ep13 的 5 类镜不再被落镜合同拦下（这是本次报错的直接原因）', () => {
  assert.deepEqual(results.declared.contractErrors, [],
    `段级镜必须能通过落镜合同校验：${results.declared.contractErrors.join('；')}`)
  assert.deepEqual(results.declared.p1Errors, [], 'P1 门禁不得因空镜新增错误')
})

test('D1 没写画内人物时确定性兜底并留痕，同样不阻断落镜', () => {
  assert.ok(results.legacy.flags.every(flags => flags.includes('cast_backfilled')),
    '兜底必须留痕，不能冒充导演声明')
  assert.deepEqual(results.legacy.onScreen[2], ['陆昭'], '「半跪人影」应对回站位表里的陆昭')
  assert.deepEqual(results.legacy.contractErrors, [], '兜底后同样必须能落镜')
})

test('合同校验：空数组合法、漏写只 warning、不认识的角色名要提示', () => {
  assert.deepEqual(results.validate.errors, [], '声明完整时零 error')
  assert.ok(!results.validate.warnings.includes('D1-SEG-CAST'), '写了空数组不算漏写')
  assert.deepEqual(results.validateMissing.keptNull, [null, null, null, null],
    '没写必须留 null，不能默认成空数组——「没写」与「没人」是两件事')
  assert.deepEqual(results.validateMissing.errors, [], '漏写不阻断：AI 偶发漏字段不该让整段作废')
  assert.ok(results.validateMissing.warnings.includes('D1-SEG-CAST'), '漏写必须留痕')
  assert.ok(results.validateUnknown.length === 1, '写了站位表里没有的名字必须提示')
})

test('画内人物解析器：点名 → 说话人 → 节拍参与者 → 人形对回，不编造身份', () => {
  const r = results.resolve
  assert.deepEqual([...r.named].sort(), ['郑铎', '陆昭'].sort(), '调度里点名的人都在画内')
  assert.deepEqual(r.speaker, ['陆昭'], '没点名时开口说话的人在画内')
  assert.deepEqual(r.participants, ['陆昭'], '节拍写明在场的人在画内')
  assert.deepEqual(r.silhouette, ['陆昭'], '「半跪人影」对回同一姿态的角色')
  assert.deepEqual(r.silhouetteTie, [], '对不回唯一身份时不得编造，按空镜处理')
  assert.deepEqual(r.empty, [], '环境/道具镜没有画内人物')
  assert.equal(r.subject, '坡脚土尘贴地散开露出碎石', '空镜主体取调度首个分句')
})
