
import { buildShotPlanFromSegmentPlans, validateShotPlan } from "file:///F:/work/huobao/huobao-drama/backend/src/services/beat-shot-plan.ts"
import { normalizeSegmentPlans, validateSegmentPlans, resolveSegmentShotCast, noCastSubject } from "file:///F:/work/huobao/huobao-drama/backend/src/services/director-segment-plan.ts"
import { validateShotContracts } from "file:///F:/work/huobao/huobao-drama/backend/src/services/shot-contract-validation.ts"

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
