
import { auditSegmentPlanContract, buildDirectorSegmentPrompt } from "file:///F:/work/huobao/huobao-drama/backend/src/services/director-segment-plan.ts"
import { DIRECTOR_SEGMENT_SHAPE, buildSchema, looseParse } from "file:///F:/work/huobao/huobao-drama/backend/src/services/director-segment-contract.ts"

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
