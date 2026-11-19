import { test } from 'node:test'
import assert from 'node:assert/strict'

const { validateRepairedShot } = await import('../src/services/storyboard-shot-validation.ts')
const { buildShotIntentPlan } = await import('../src/services/shot-intent-plan.ts')

const promptWith = (frames: string, cast = '@甲') => `出场人物：${cast}｜场景：@街
画面调度：画面左：甲；画面右：无；无过肩；背景地标：无；轴线无；动作起点：甲站立；动作终点：甲完成
${frames}
负面约束：只出现画内人物；不生成字幕`

test('拆分方案单段上限会进入逐镜校验', () => {
  const input = {
    sourceExcerpt: '甲说：「走。」',
    description: '甲开口，@甲说：「走。」',
    videoPrompt: '出场人物：@甲｜场景：@街\n画面调度：画面左：甲；画面右：无；无过肩；背景地标：无；轴线无；动作起点：甲站立；动作终点：甲说完\n0-3秒：甲开口，@甲说：「走。」\n负面约束：只出现画内人物',
    duration: 9,
    shotLabel: '第 1 镜',
  }
  const withoutSchemeLimit = validateRepairedShot(input)
  assert.equal(withoutSchemeLimit.errors.some(item => item.includes('拆分方案单段上限')), false)
  const withSchemeLimit = validateRepairedShot({ ...input, maxAllowedSeconds: 8 })
  assert.ok(withSchemeLimit.errors.some(item => item.includes('超过当前拆分方案单段上限 8 秒')))
})

test('横幅/招牌引号不算计划外台词', () => {
  const banner = '"应急与户外技能协会"'
  const result = validateRepairedShot({
    sourceExcerpt: `棚顶塑料布猛地一响。印着${banner}的横幅往前一荡。一个低头看手机的新生往后退了两步。`,
    description: `棚顶蓝色塑料布猛地一响，印着${banner}的横幅往前一荡。画面右侧新生往后退了两步。本镜无台词，人物不张口说话。`,
    videoPrompt: `出场人物：@新生｜场景：@操场星火社招新棚
画面调度：画面左：纸箱；画面右：@新生 低头看手机；无过肩；背景地标：棚顶蓝色塑料布位于画面上方；轴线无；动作起点：棚顶塑料布猛响；动作终点：新生后退
0-3秒：棚顶蓝色塑料布猛地一响，印着${banner}的横幅往前一荡。
3-6秒：画面右侧 @新生 往后退了两步。
负面约束：只出现画内人物；不生成字幕；不生成任何对话，对白以及旁白`,
    duration: 6,
    shotLabel: '第 1 镜',
  })
  assert.equal(result.errors.some(item => item.includes('自行加了台词')), false)
  assert.equal(result.errors.some(item => item.includes('计划外台词')), false)
})

test('计划台词用冒号格式写在 description 也算保留', () => {
  const line = '你说"别动"的时候。'
  const result = validateRepairedShot({
    sourceExcerpt: `陆小满：${line}`,
    description: `陆小满：${line}`,
    videoPrompt: `出场人物：@陆小满｜场景：@操场
画面调度：画面左：陆小满；画面右：沈砚；无过肩；背景地标：无；轴线A；动作起点：陆小满开口；动作终点：陆小满说完
0-6秒：@陆小满说：「${line}」
负面约束：只出现画内人物；不生成字幕`,
    duration: 6,
    shotLabel: '第 23 镜',
    planSpeechSegments: [{ speaker: '陆小满', text: line }],
  })
  assert.equal(result.errors.some(item => item.includes('没有逐字保留计划台词')), false)
})

test('动作终点的“完成”哨兵不产生不一致', () => {
  const result = validateRepairedShot({
    sourceExcerpt: '郭凯转头看沈砚。',
    description: '郭凯转头看沈砚。',
    videoPrompt: `出场人物：@郭凯、@沈砚｜场景：@饭馆
画面调度：画面左：郭凯；画面右：沈砚；无过肩；背景地标：无；轴线A；动作起点：转头看沈砚；动作终点：转头看沈砚
0-6秒：郭凯转头看沈砚。
负面约束：只出现画内人物；不生成字幕`,
    duration: 6,
    characterIds: [1, 2],
    shotLabel: '第 37 镜',
    expectedShotType: '中景',
    expectedActionStart: '转头看沈砚。',
    expectedActionEnd: '转头看沈砚。完成',
  })
  assert.equal(result.errors.some(item => item.includes('动作终点与计划不一致')), false)
})

test('内心OS必须绑定可见画面并保持嘴唇闭合', () => {
  const base = {
    sourceExcerpt: '△ 吕树把吕小鱼挡在身后，嘴唇闭着。\n吕树（内心OS，嘴唇闭合）：查消防……用麻醉针？',
    planSpeechSegments: [{ speaker: '吕树', text: '查消防……用麻醉针？', os: true }],
    characterIds: [1],
    characters: [{ id: 1, name: '吕树' }],
    duration: 6,
    shotLabel: '第 4 镜',
  }
  const valid = validateRepairedShot({
    ...base,
    description: '吕树站在画面左，把吕小鱼挡在身后，嘴唇闭着。吕树（内心OS，嘴唇闭合）：「查消防……用麻醉针？」',
    videoPrompt: `出场人物：@吕树｜场景：@庙会
画面调度：画面左：吕树；画面右：无；无过肩；背景地标：无；轴线无；动作起点：吕树站着；动作终点：吕树嘴唇闭合
0-6秒：吕树站在画面左，嘴唇闭着。吕树（内心OS，嘴唇闭合）：「查消防……用麻醉针？」
负面约束：只出现画内人物；不生成字幕`,
  })
  assert.equal(valid.errors.some(item => item.includes('内心OS')), false)

  const missing = validateRepairedShot({
    ...base,
    description: '吕树嘴唇闭着。',
    videoPrompt: `出场人物：@吕树｜场景：@庙会
画面调度：画面左：吕树；画面右：无；无过肩；背景地标：无；轴线无；动作起点：吕树站着；动作终点：吕树嘴唇闭合
0-6秒：吕树站在画面左。
负面约束：只出现画内人物；不生成字幕`,
  })
  assert.ok(missing.errors.some(item => item.includes('内心OS')))
})

test('多人分镜必须写清两侧站位和轴线', () => {
  const result = validateRepairedShot({
    sourceExcerpt: '张三和李四同时抬头。',
    description: '张三在画面左抬头，李四在画面右抬头。',
    videoPrompt: `出场人物：@张三、@李四｜场景：@房间
画面调度：画面左：张三；画面右：无；无过肩；背景地标：无；轴线无；动作起点：张三抬头；动作终点：张三抬头
0-6秒：张三在画面左抬头，李四在画面右抬头。
负面约束：只出现画内人物；不生成字幕`,
    duration: 6,
    characterIds: [1, 2],
    characters: [{ id: 1, name: '张三' }, { id: 2, name: '李四' }],
    shotLabel: '第 3 镜',
  })
  assert.ok(result.errors.some(item => item.includes('两侧站位')))
  assert.ok(result.errors.some(item => item.includes('缺少画内角色站位')))
  assert.ok(result.errors.some(item => item.includes('轴线 A 或 B')))
})

test('写下/补上一行的板面文字不算计划外台词', () => {
  const result = validateRepairedShot({
    sourceExcerpt: '赵一鸣在立牌背面写：线下登记。下面又补一行：加群后可调换时段。赵一鸣：小程序崩了。',
    description: '赵一鸣在立牌背面写下「线下登记」，又低头补上一行「加群后可调换时段」。赵一鸣：小程序崩了。',
    videoPrompt: `出场人物：@赵一鸣｜场景：@报名桌
画面调度：画面左：赵一鸣；画面右：报名桌；无过肩；背景地标：无；轴线无；动作起点：赵一鸣写字；动作终点：赵一鸣抬头
0-6秒：赵一鸣写下「线下登记」，补上一行「加群后可调换时段」。
负面约束：只出现画内人物；不生成字幕`,
    duration: 6,
    shotLabel: '第 19 镜',
    planSpeechSegments: [{ speaker: '赵一鸣', text: '小程序崩了。' }],
  })
  assert.equal(result.errors.some(item => item.includes('出现计划外台词')), false)
})

test('开场上下文旁白不被当成计划外台词', () => {
  const excerpt = '邓州西市，清晨的街面渐渐热闹起来，唐记食铺门前排起了长队。'
  const plan = buildShotIntentPlan({ duration: 8, sourceExcerpt: excerpt, characterCount: 0, isOpeningShot: true })
  assert.equal(plan.narration.mode, 'source')
  const line = plan.narration.lines[0]
  const result = validateRepairedShot({
    sourceExcerpt: excerpt,
    description: `清晨的邓州西市街面。旁白（画外音）：「${line}」`,
    videoPrompt: promptWith(`0-4秒：清晨街面渐热闹。旁白（画外音）：「${line}」\n4-8秒：唐记门前排起长队。`, '无'),
    duration: 8,
    intentPlan: plan,
    planSpeechSegments: [],
  })
  assert.equal(result.errors.some(item => item.includes('计划外台词') || item.includes('自行加了台词')), false)
})

test('改写式旁白通过校验：不要求逐字原文，须写入两处且不超预算', () => {
  const excerpt = '唐奕回到柜台，望着店外忙碌的马老三，一切井然有序。'
  const plan = buildShotIntentPlan({ duration: 10, sourceExcerpt: excerpt, characterCount: 1, narrationForm: 'narration' })
  assert.equal(plan.narration.mode, 'adapted')
  const rewritten = '唐奕回到柜台里，望着店外马老三守着锅灶，一切井然有序。'
  const result = validateRepairedShot({
    sourceExcerpt: excerpt,
    description: `唐奕回到柜台。旁白（画外音）：「${rewritten}」`,
    videoPrompt: promptWith(`0-6秒：唐奕回到柜台后。旁白（画外音）：「${rewritten}」\n6-10秒：唐奕望向店外，嘴唇闭合。`),
    duration: 10,
    intentPlan: plan,
    planSpeechSegments: [],
  })
  assert.deepEqual(result.errors, [])
})

test('改写式旁白超预算被拦截', () => {
  const excerpt = '唐奕回到柜台，望着店外忙碌的马老三，一切井然有序。'
  const plan = buildShotIntentPlan({ duration: 6, sourceExcerpt: excerpt, characterCount: 1, narrationForm: 'narration' })
  const longLine = '唐奕回到柜台里望着店外马老三守着锅灶店内马婶前后支应一切井然有序他嘴角牵起一个弧度拿起柜下半弧木条雕琢琴头'
  const result = validateRepairedShot({
    sourceExcerpt: excerpt,
    description: `旁白（画外音）：「${longLine}」`,
    videoPrompt: promptWith(`0-3秒：唐奕站在柜台后。旁白（画外音）：「${longLine}」\n3-6秒：唐奕望向店外。`),
    duration: 6,
    intentPlan: plan,
    planSpeechSegments: [],
  })
  assert.ok(result.errors.some(item => item.includes('超出本镜预算')))
})

test('改写式旁白只写提示词不写 description 被拦截', () => {
  const excerpt = '唐奕回到柜台，望着店外忙碌的马老三，一切井然有序。'
  const plan = buildShotIntentPlan({ duration: 10, sourceExcerpt: excerpt, characterCount: 1, narrationForm: 'narration' })
  const line = '唐奕回到柜台里，望着店外马老三守着锅灶。'
  const result = validateRepairedShot({
    sourceExcerpt: excerpt,
    description: '唐奕回到柜台。',
    videoPrompt: promptWith(`0-5秒：唐奕回到柜台后。旁白（画外音）：「${line}」\n5-10秒：唐奕望向店外。`),
    duration: 10,
    intentPlan: plan,
    planSpeechSegments: [],
  })
  assert.ok(result.errors.some(item => item.includes('description 缺少旁白')))
})

test('对白与旁白分时共存：对白逐字保留，旁白不算计划外台词', () => {
  const excerpt = '马老三说：「咱就留在这吧。」夫妇俩担起抚养的重担。'
  const speech = [{ speaker: '马老三', text: '咱就留在这吧。' }]
  const plan = buildShotIntentPlan({ duration: 12, sourceExcerpt: excerpt, speechSegments: speech, characterCount: 1, narrationForm: 'narration' })
  assert.equal(plan.narration.mode, 'adapted')
  const narration = '夫妇俩担起抚养的重担'
  const result = validateRepairedShot({
    sourceExcerpt: excerpt,
    description: `@马老三说：「咱就留在这吧。」旁白（画外音）：「${narration}」`,
    videoPrompt: promptWith(`0-4秒：@马老三说：「咱就留在这吧。」\n4-8秒：夫妇俩守在病榻旁。旁白（画外音）：「${narration}」\n8-12秒：马老三扛起货物。`, '@马老三'),
    duration: 12,
    intentPlan: plan,
    planSpeechSegments: speech,
  })
  assert.equal(result.errors.some(item => item.includes('计划外台词')), false)
  assert.equal(result.errors.some(item => item.includes('没有逐字保留计划台词')), false)
})
