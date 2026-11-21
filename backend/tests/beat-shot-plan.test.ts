import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildBeatSheet,
  buildShotPlan,
  renderBeatShotPlanMarkdown,
  validateShotPlan,
} from '../src/services/beat-shot-plan.ts'

const CAST = ['阿青', '小满', '老板', '黑风衣', '表演者'].map(name => ({ name }))

function plan(script: string, options: Parameters<typeof buildShotPlan>[1] = {}) {
  const sheet = buildBeatSheet({ script, characters: CAST })
  return { sheet, plan: buildShotPlan(sheet, options) }
}

test('Beat Sheet 与 Shot Plan 分离：每个 Beat 都被覆盖，短戏不按 6 秒灌水', () => {
  const { sheet, plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

△ 阿青把碗推到小满面前。

阿青：吃吧。

小满：你呢？

阿青：我不饿。`)

  assert.equal(sheet.scenes.length, 1)
  assert.equal(sheet.beats.length, 4)
  assert.deepEqual(result.unclaimedBeatIds, [])
  assert.ok(result.shots.every(shot => shot.beatIds.length >= 1))
  assert.ok(result.shots.every(shot => shot.durationBasis === 'content_estimate'))
  assert.ok(result.shots.every(shot => shot.durationIntent < 6), '短戏不应被抬到固定 6 秒')
  assert.ok(result.shots.some(shot => shot.durationIntent > 1))
})

test('短对话默认双人 Master：不因一次换说话人就切成单人镜', () => {
  const { plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：吃吧。

小满：你呢？

阿青：我不饿。`)

  const opening = result.shots[0]
  assert.equal(opening.function, 'master')
  assert.deepEqual(opening.castOnScreen, ['阿青', '小满'])
  assert.deepEqual(opening.speakers, ['阿青', '小满'])
  assert.equal(result.shots.filter(shot => shot.function === 'ots').length, 0)
  assert.equal(result.shots.filter(shot => shot.flags.includes('clean_single_needs_reason')).length, 0)
})

test('同场连续内容按分组目标成镜，不按 Beat 或说话人逐条切', () => {
  const { plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：吃吧。

小满：你呢？

阿青：我不饿。

小满：那我也先不吃。

阿青：随你。`)

  assert.equal(result.shots.length, 1)
  assert.ok(result.shots[0].beatIds.length >= 5)
  assert.deepEqual(result.shots[0].speakers, ['阿青', '小满'])
  assert.equal(result.shots.filter(shot => shot.function === 'ots').length, 0)
  assert.ok(!result.shots[0].flags.includes('consolidated'))
})

test('长对话按内容分组，第二组进入过肩反打并保持双方入画', () => {
  const { plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。`, {
    shotTargetSeconds: 8,
  })

  const ots = result.shots.find(shot => shot.function === 'ots')
  assert.ok(ots, '长对话缺少过肩反打')
  assert.ok(ots.castOnScreen.includes(ots.speaker!))
  assert.ok(ots.castOnScreen.includes(ots.listener!))
  assert.ok(ots.castOnScreen.length >= 2)
})

test('双人长对话分组后，首个 Master 仍保留听者', () => {
  const { plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。`, {
    shotTargetSeconds: 8,
  })

  const opening = result.shots[0]
  assert.ok(result.shots.length >= 2, '长对话应分成多组')
  assert.equal(opening.function, 'master')
  assert.deepEqual(opening.castOnScreen, ['阿青', '小满'])
  assert.equal(opening.listener, '小满')
  const ots = result.shots.find(shot => shot.function === 'ots')
  assert.ok(ots, '第二组应进入过肩反打')
  assert.ok(ots.castOnScreen.includes('阿青') && ots.castOnScreen.includes('小满'))
  assert.equal(ots.listener, '阿青')
})

test('多人场只给单人 Master 时标记 clean single 理由', () => {
  const { plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在你如果还是不吃我就只能自己把它吃掉了别怪我没有提醒你这一碗面真的很贵你听清楚了吗我再说最后一遍真的真的你听见了没有。

△ 小满站起来。

△ 老板走过来。

△ 小满抬手。

△ 老板转身。

△ 小满坐下。`, {
    shotTargetSeconds: 15,
  })

  const opening = result.shots[0]
  assert.equal(opening.function, 'master')
  assert.deepEqual(opening.castOnScreen, ['阿青'])
  assert.equal(opening.listener, null)
  assert.ok(opening.flags.includes('clean_single_needs_reason'), '多人场的单人 Master 需要理由标记')
})

test('P1 门禁：逐句碎片被 G3/G5 阻断', () => {
  const { sheet, plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：这碗面给你留了很久。

小满：我今天真的不想吃。

阿青：那你想吃点什么？

小满：我什么都不想吃。

阿青：你总得吃一点吧。

小满：我说了不想吃。`, { shotTargetSeconds: 2, maxShotSeconds: 2 })
  const validation = validateShotPlan(sheet, result)
  assert.equal(validation.gate.passed, false)
  assert.ok(validation.issues.some(issue => issue.ruleId === 'P1-G3'))
  assert.ok(validation.issues.some(issue => issue.ruleId === 'P1-G5'))
})

test('P1 门禁：超过内容上限的普通镜被 G8 阻断', () => {
  const { sheet, plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。

阿青：你听清楚了吗我再说最后一遍真的真的。`, { shotTargetSeconds: 30, maxShotSeconds: 30 })
  const validation = validateShotPlan(sheet, result, { maxShotSeconds: 15 })
  assert.equal(validation.gate.passed, false)
  assert.ok(validation.issues.some(issue => issue.ruleId === 'P1-G8' && issue.severity === 'error'))
})

test('P1 门禁：正常双人长对话通过', () => {
  const { sheet, plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。`, { shotTargetSeconds: 8 })
  const validation = validateShotPlan(sheet, result)
  assert.equal(validation.gate.passed, true, validation.issues.map(issue => issue.ruleId + ':' + issue.message).join('；'))
})

test('P1 门禁：尾部短段并入后不再产生短尾镜', () => {
  const { sheet, plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。

阿青：嗯。`, { shotTargetSeconds: 5.9 })
  const last = result.shots[result.shots.length - 1]
  assert.ok(last.durationIntent > 6, '尾段应并入前组')
  const validation = validateShotPlan(sheet, result)
  assert.ok(!validation.issues.some(issue => issue.ruleId === 'P1-G9'))
  assert.equal(validation.gate.passed, true, validation.issues.map(issue => issue.ruleId + ':' + issue.message).join('；'))
})

test('P1 门禁：多人场单人 Master 无理由阻断，有理由放行', () => {
  const { sheet, plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在你如果还是不吃我就只能自己把它吃掉了别怪我没有提醒你这一碗面真的很贵你听清楚了吗我再说最后一遍真的真的你听见了没有。

△ 小满站起来。

△ 老板走过来。

△ 小满抬手。

△ 老板转身。

△ 小满坐下。`, { shotTargetSeconds: 15 })
  const opening = result.shots[0]
  const blocked = validateShotPlan(sheet, result)
  assert.ok(blocked.issues.some(issue => issue.ruleId === 'P1-G6' && issue.shotIds.includes(opening.shotId)))
  const allowed = validateShotPlan(sheet, result, { cleanSingleReasons: { [opening.shotId]: '有意隔离，强调阿青独自说话' } })
  assert.ok(!allowed.issues.some(issue => issue.ruleId === 'P1-G6' && issue.shotIds.includes(opening.shotId)))
})

test('P1 门禁：同场轴线翻转被 G7 阻断', () => {
  const { sheet, plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。`, { shotTargetSeconds: 8 })
  const mutated = JSON.parse(JSON.stringify(result))
  mutated.shots[1].axisSide = 'B'
  const validation = validateShotPlan(sheet, mutated)
  assert.ok(validation.issues.some(issue => issue.ruleId === 'P1-G7' && issue.shotIds.includes(mutated.shots[1].shotId)))
})

test('多个剧本场景映射到同一场景资产时 Beat ID 仍唯一', () => {
  const sceneGroups = [{ key: '唐记食铺', name: '唐记食铺', canonicalId: 38, aliasIds: [], usage: 2 }]
  const sheet = buildBeatSheet({
    script: `## S01 | 内景 · 唐记食铺 | 清晨

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，你听清楚了吗我再说最后一遍真的真的。

## S02 | 内景 · 唐记食铺 | 夜晚

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上，你听清楚了吗我再说最后一遍真的真的。`,
    characters: CAST,
    sceneGroups,
  })
  const ids = sheet.beats.map(beat => beat.beatId)
  assert.equal(new Set(ids).size, ids.length, 'Beat ID 不应因场景资产复用而重复')
  const result = buildShotPlan(sheet)
  const validation = validateShotPlan(sheet, result)
  assert.equal(validation.gate.errorCount, 0, validation.issues.map(issue => issue.ruleId + ':' + issue.message).join('；'))
})

test('长 OS 不按句切镜：同组内容一起承载，不在每句 OS 上切反应', () => {
  const { plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

△ 阿青眼睛盯着小满吃面。

阿青（内心OS，嘴唇闭合）：这碗面里到底放了什么，为什么他吃到一半之后整个人都开始发抖，连筷子都快要拿不稳了。

阿青（内心OS，嘴唇闭合）：而且后厨那个人一直躲在帘子后面看我们，他已经看了很久，像是在等一个信号。`, {
    shotTargetSeconds: 20,
  })

  assert.equal(result.shots.length, 1)
  const shot = result.shots[0]
  assert.ok(shot.beatIds.length >= 3)
  assert.ok(shot.flags.includes('os_on_speaker'))
  assert.equal(shot.speakerOffscreen, null)
  assert.ok(shot.castOnScreen.includes('阿青'))
  assert.ok(shot.castOnScreen.includes('小满'))
})

test('内心 OS 没有视线对象时留在当前分组，不随机切到旁人', () => {
  const { plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

△ 阿青站在门口，小满坐在桌边。

阿青（内心OS，嘴唇闭合）：这件事不能再拖下去了，今天晚上必须有一个结果，否则明天所有人都会知道我们做了什么。`, {
    shotTargetSeconds: 20,
  })

  assert.equal(result.shots.length, 1)
  const osShot = result.shots[0]
  assert.ok(osShot.flags.includes('os_on_speaker'))
  assert.ok(osShot.castOnScreen.includes('阿青'))
  assert.ok(osShot.castOnScreen.includes('小满'))
  assert.equal(osShot.speakerOffscreen, null)
})

test('关键细节动作生成插入镜，视线移动不重复插入', () => {
  const { plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

△ 阿青从兜里掏出一张皱巴巴的10块钱递过去。

△ 阿青的目光从钱移到黑风衣腰间鼓起的轮廓。`)

  const inserts = result.shots.filter(shot => shot.function === 'insert')
  assert.ok(inserts.some(shot => shot.subject === '钱/找零'))
  assert.ok(!inserts.some(shot => shot.subject === '腰间'))
  assert.ok(!inserts.some(shot => shot.subject === '针管'))
})

test('开场 Master 不包含未来出场人物，人物进入后及时加入画内', () => {
  const { sheet, plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，你听见了没有啊。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。

老板：面来了。`, {
    shotTargetSeconds: 8,
  })

  assert.deepEqual(sheet.scenes[0].cast, ['阿青', '小满', '老板'])
  const opening = result.shots[0]
  assert.equal(opening.function, 'master')
  assert.ok(opening.castOnScreen.includes('小满'), '开场 Master 应包含同场对话对手')
  assert.ok(!opening.castOnScreen.includes('老板'), '老板尚未出场就进入了开场 Master')
  assert.ok(result.shots.some(shot => shot.castOnScreen.includes('老板')))
})

test('角色简称统一到角色资产全名，不重复出现在画内名单', () => {
  const characters = [{ name: '糖葫芦摊老板' }, { name: '吕树' }, { name: '吕小鱼' }]
  const sheet = buildBeatSheet({
    script: `## S01 | 外景 · 糖葫芦摊 | 黄昏

吕树：老板，多少钱？

老板：5块。`,
    characters,
  })
  const result = buildShotPlan(sheet)
  assert.deepEqual(sheet.scenes[0].cast, ['吕树', '糖葫芦摊老板'])
  assert.ok(result.shots[0].castOnScreen.includes('糖葫芦摊老板'))
  assert.ok(!result.shots[0].castOnScreen.includes('老板'))
  assert.deepEqual(result.shots[0].speakers, ['吕树', '糖葫芦摊老板'])
})

test('群像同时动作作为一个 Master 覆盖，不拆成多个单人镜', () => {
  const { plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

△ 同时：阿青在柜台后收碗；小满把椅子搬回墙边；老板掀开后厨帘子；黑风衣从门口走进来。`)

  const groupShot = result.shots[0]
  assert.equal(groupShot.function, 'master')
  assert.deepEqual(groupShot.castOnScreen, ['阿青', '小满', '老板', '黑风衣'])
  assert.equal(result.shots.length, 1)
})

test('超过常见模型上限只标记切片，不提前改写镜头设计', () => {
  const action = Array.from({ length: 20 }, (_, index) => `阿青${index % 2 ? '跑' : '走'}向第${index + 1}个门口`).join('，')
  const { plan: result } = plan(`## S01 | 外景 · 长街 | 夜

△ ${action}。`)

  const shot = result.shots[0]
  assert.ok(shot.durationIntent > 15)
  assert.ok(shot.flags.includes('exceeds_likely_model_cap'))
  assert.equal(shot.durationBasis, 'content_estimate')
  assert.ok(result.flags.some(flag => flag.includes('超过常见模型上限')))
})

test('P1 审核稿包含 Beat、Shot、空间与边界说明', () => {
  const { sheet, plan: result } = plan(`## S01 | 内景 · 面馆 | 夜

阿青：吃吧。

小满：你呢？`)
  const markdown = renderBeatShotPlanMarkdown(sheet, result, '第一集 · P1 审核')
  assert.match(markdown, /# 第一集 · P1 审核/)
  assert.match(markdown, /## 二、Beat Sheet/)
  assert.match(markdown, /## 三、Shot Plan/)
  assert.match(markdown, /不接模型、不生成媒体/)
})
