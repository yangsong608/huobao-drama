import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBeatSheet, buildShotPlan } from '../src/services/beat-shot-plan.ts'
import {
  DEFAULT_EDITORIAL_POLICY,
  buildEditorialPlan,
  renderEditorialPlanHtml,
  renderEditorialPlanMarkdown,
} from '../src/services/editorial-plan.ts'

const CAST = ['阿青', '小满', '老板'].map(name => ({ name }))

function p1(script: string, options = {}) {
  const sheet = buildBeatSheet({ script, characters: CAST })
  // P2 单测需要多镜/短镜样本；maxShotSeconds=2 只在这里构造测试输入，不代表生产配置。
  return { sheet, plan: buildShotPlan(sheet, { maxShotSeconds: 2, ...options }) }
}

const SAMPLE = `## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。

老板：面来了。`

const RELAXED = {
  sixSecondMaxShare: 1,
  singleBeatMaxShare: 1,
  singleLineMaxShare: 1,
  minAverageDuration: 0,
  maxConsecutiveSixSecondShots: 99,
}

test('P2 只重排/定时 P1 镜头：Shot 数量与 ID 不变，时间线首尾连续', () => {
  const { sheet, plan } = p1(SAMPLE, { shotTargetSeconds: 4 })
  const editorial = buildEditorialPlan(sheet, plan)
  assert.equal(editorial.shots.length, plan.shots.length)
  assert.deepEqual(editorial.shots.map(shot => shot.shotId), plan.shots.map(shot => shot.shotId))
  assert.equal(editorial.sourceShotCount, plan.shots.length)
  let cursor = 0
  for (const shot of editorial.shots) {
    assert.equal(shot.startSeconds, cursor)
    assert.equal(shot.endSeconds, shot.startSeconds + shot.durationSeconds)
    cursor = shot.endSeconds
  }
  assert.equal(editorial.totalDuration, cursor)
  assert.equal(editorial.metrics.totalDuration, editorial.totalDuration)
})

test('节奏指标按剪辑时长计算，单 Beat/单句镜可统计', () => {
  const { sheet, plan } = p1(SAMPLE, { shotTargetSeconds: 4 })
  const editorial = buildEditorialPlan(sheet, plan)
  assert.equal(editorial.metrics.shotCount, editorial.shots.length)
  assert.ok(editorial.metrics.sixSecondCount > 0)
  assert.ok(editorial.metrics.singleBeatCount > 0)
  assert.ok(editorial.metrics.singleLineCount > 0)
  assert.ok(editorial.metrics.singleBeatShare > 0)
  assert.ok(editorial.metrics.singleLineShare > 0)
  assert.ok(editorial.metrics.averageDuration > 0)
})

test('单句短镜才计入单句门禁，长单句镜只报告', () => {
  const long = p1(`## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。`, { shotTargetSeconds: 8 })
  const longEditorial = buildEditorialPlan(long.sheet, long.plan, {
    policy: { ...RELAXED, singleLineMaxShare: 0 },
  })
  assert.equal(longEditorial.metrics.singleLineShortCount, 0)
  assert.ok(!longEditorial.issues.some(item => item.ruleId === 'P2-RHYTHM-03'))

  const short = p1(`## S01 | 内景 · 面馆 | 夜

阿青：好。

小满：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了。

阿青：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。`, { shotTargetSeconds: 2 })
  const shortEditorial = buildEditorialPlan(short.sheet, short.plan, {
    policy: { ...RELAXED, singleLineMaxShare: 0 },
  })
  assert.ok(shortEditorial.metrics.singleLineShortCount > 0)
  assert.ok(shortEditorial.issues.some(item => item.ruleId === 'P2-RHYTHM-03'))
})

test('默认策略会报告节奏门禁失败，但不改写 P1 覆盖', () => {
  const { sheet, plan } = p1(SAMPLE, { shotTargetSeconds: 4 })
  const editorial = buildEditorialPlan(sheet, plan)
  assert.equal(editorial.gate.passed, false)
  assert.ok(editorial.issues.some(item => item.ruleId === 'P2-RHYTHM-01' && item.severity === 'error'))
  assert.ok(editorial.issues.some(item => item.ruleId === 'P2-RHYTHM-02' && item.severity === 'error'))
  assert.deepEqual(editorial.shots.map(shot => shot.beatIds), plan.shots.map(shot => shot.beatIds))
  assert.deepEqual(editorial.shots.map(shot => shot.function), plan.shots.map(shot => shot.function))
})

test('剧集级阈值可覆盖；放宽后只报告、不生成，门禁可通过', () => {
  const { sheet, plan } = p1(SAMPLE, { shotTargetSeconds: 4 })
  const editorial = buildEditorialPlan(sheet, plan, { policy: RELAXED })
  assert.equal(editorial.gate.passed, true)
  assert.equal(editorial.policy.sixSecondMaxShare, 1)
  assert.equal(editorial.metrics.shotCount, plan.shots.length)
})

test('人工顺序必须覆盖全部 Shot；缺项时报可操作错误并回退 P1 顺序', () => {
  const { sheet, plan } = p1(SAMPLE, { shotTargetSeconds: 4 })
  const editorial = buildEditorialPlan(sheet, plan, { shotOrder: [plan.shots[0].shotId] })
  assert.ok(editorial.issues.some(item => item.ruleId === 'P2-ORDER-01' && item.message.includes('全部')))
  assert.deepEqual(editorial.shots.map(shot => shot.shotId), plan.shots.map(shot => shot.shotId))
})

test('相邻可合并内容形成候选，但 P2 不自动合并', () => {
  const { sheet, plan } = p1(SAMPLE, { shotTargetSeconds: 4 })
  const editorial = buildEditorialPlan(sheet, plan)
  assert.ok(editorial.mergeCandidates.length > 0)
  assert.ok(editorial.mergeCandidates.every(candidate => candidate.requiresShotPlanRevision))
  assert.equal(editorial.shots.length, plan.shots.length)
})

test('短镜保留理由登记在计划里，并抑制该镜的“可合并未合并”警告', () => {
  const { sheet, plan } = p1(SAMPLE, { shotTargetSeconds: 4 })
  const shortShot = buildEditorialPlan(sheet, plan).shots.find(shot => shot.isShort && shot.mergeCandidateWith)
  assert.ok(shortShot)
  const reason = '刻意的孤立反应，承担信息停顿'
  const editorial = buildEditorialPlan(sheet, plan, {
    policy: RELAXED,
    shortShotReasons: {
      [shortShot.shotId]: reason,
      [shortShot.mergeCandidateWith!]: '相邻内容保留原有覆盖',
    },
  })
  const preserved = editorial.shots.find(shot => shot.shotId === shortShot.shotId)
  assert.equal(preserved?.shortReason, reason)
  assert.ok(preserved?.flags.includes('short_reason'))
  assert.ok(!editorial.issues.some(item => item.shotIds.includes(shortShot.shotId) && item.ruleId === 'P2-RHYTHM-06'))
})

test('转场可自动判定动作接，也可人工覆盖为淡入/叠化', () => {
  const auto = p1(`## S01 | 外景 · 巷口 | 夜

△ 阿青推开门，走进屋里，抬手打开灯，转身看向桌边，拿起信封，捏紧，又放下，坐下，低头，抬头，叹气，揉眉。

△ 阿青掏出手机，拨通电话，等待，皱眉，挂断，站起身，走到窗边，停下，推开窗，探身，收回，关门。`, { shotTargetSeconds: 8 })
  const autoEditorial = buildEditorialPlan(auto.sheet, auto.plan)
  assert.ok(autoEditorial.metrics.transitionCounts.action_cut >= 1, '连续动作没有形成动作接')

  const { sheet, plan } = p1(SAMPLE, { shotTargetSeconds: 4 })
  const second = plan.shots[1]
  const editorial = buildEditorialPlan(sheet, plan, {
    transitionOverrides: { [second.shotId]: 'dissolve' },
  })
  const shot = editorial.shots.find(item => item.shotId === second.shotId)
  assert.equal(shot?.transitionIn, 'dissolve')
  assert.ok(shot?.flags.includes('transition_override'))
  assert.ok(editorial.metrics.transitionCounts.dissolve >= 1)
})

test('Markdown 审核稿包含时间线、门禁问题和合并候选，且说明 P2 边界', () => {
  const { sheet, plan } = p1(SAMPLE, { shotTargetSeconds: 4 })
  const editorial = buildEditorialPlan(sheet, plan)
  const markdown = renderEditorialPlanMarkdown(editorial, '第一集 · P2 审核')
  assert.match(markdown, /# 第一集 · P2 审核/)
  assert.match(markdown, /## 二、时间线/)
  assert.match(markdown, /## 三、节奏门禁问题/)
  assert.match(markdown, /## 四、合并候选/)
  assert.match(markdown, /不新建 Shot、不切片、不生成/)
  assert.match(markdown, /P2-RHYTHM-01/)
})

test('HTML animatic 预览包含时间线、指标、门禁与转义', () => {
  const { sheet, plan } = p1(SAMPLE, { shotTargetSeconds: 4 })
  const editorial = buildEditorialPlan(sheet, plan)
  const html = renderEditorialPlanHtml(editorial, '<第一集>')
  assert.match(html, /<div class="timeline">/)
  assert.match(html, /class="bar"/)
  assert.match(html, /6 秒及以下/)
  assert.match(html, /P2-RHYTHM-01/)
  assert.match(html, /&lt;第一集&gt;/)
  assert.doesNotMatch(html, /<title><第一集><\/title>/)
})

test('策略默认值符合冻结口径', () => {
  assert.equal(DEFAULT_EDITORIAL_POLICY.sixSecondMaxShare, 0.3)
  assert.equal(DEFAULT_EDITORIAL_POLICY.singleBeatMaxShare, 0.2)
  assert.equal(DEFAULT_EDITORIAL_POLICY.singleLineMaxShare, 0.2)
  assert.equal(DEFAULT_EDITORIAL_POLICY.minAverageDuration, 8)
})