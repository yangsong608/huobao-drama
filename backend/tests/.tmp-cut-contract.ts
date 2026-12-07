
import { DIRECTOR_SEGMENT_SHAPE, CINEMATOGRAPHER_SHAPE, buildSchema, looseParse } from "file:///F:/work/huobao/huobao-drama/backend/src/services/director-segment-contract.ts"
import { normalizeSegmentPlans, validateSegmentPlans, compileSegmentPlan } from "file:///F:/work/huobao/huobao-drama/backend/src/services/director-segment-plan.ts"
import { deriveSegmentShots } from "file:///F:/work/huobao/huobao-drama/backend/src/services/segment-shot-plan.ts"
import { buildShotPlanFromSegmentPlans } from "file:///F:/work/huobao/huobao-drama/backend/src/services/beat-shot-plan.ts"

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
