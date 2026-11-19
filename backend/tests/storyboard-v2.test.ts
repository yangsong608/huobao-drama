import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildStoryboardPlanV2, validateStoryboardPlanV2 } from '../src/services/storyboard-v2.ts'
import { estimateLineSeconds } from '../src/services/voice-timing-fit.ts'
import { V2_COVERAGE_PRESETS } from '../src/services/storyboard-v2-presets.ts'
import { v2PlanToPlannedShots } from '../src/services/storyboard-v2-production.ts'

const SCENE_GROUPS = [{
  key: '唐记食铺',
  name: '唐记食铺',
  canonicalId: 38,
  aliasIds: [],
  usage: 12,
}]

const dialogueScript = `## S01 | 外景 · 星火社摊位 | 上午

曹斌：这人适合技术组。脸皮厚，能扛骂。

沈砚：还能修东西。

曹斌：会修什么？

沈砚：水龙头、自行车、宿舍床板、辅导员的打印机。

曹斌：为什么修打印机？

沈砚：因为打印成绩单的时候，它总在最关键的时候坏。

曹斌：（点头）人才。`

test('V2 按语义节拍生成 Master 与反打，不按固定句数切', () => {
  const plan = buildStoryboardPlanV2({ script: dialogueScript, shotStart: 1, maxDuration: 15, minDuration: 2 })
  assert.equal(plan.issues.length, 0)
  assert.equal(plan.shots.length, 2)
  assert.equal(plan.shots[0].coverage, 'master')
  assert.equal(plan.shots[0].lines.length, 5)
  assert.equal(plan.shots[1].coverage, 'reverse')
  assert.equal(plan.shots[1].lines.length, 2)
  assert.ok(plan.shots.every(shot => shot.duration <= 15))
})

test('V2 同时并行动作先生成场景导演计划，再生成连续长镜头段', () => {
  const characters = ['赵一鸣', '陈大壮', '沈砚', '郭凯'].map(name => ({ name }))
  const script = `## S01 | 内景 · 317宿舍 | 清晨

△ 赵一鸣抱着电脑坐在床上，鞋只穿了一只，手指在键盘上敲得飞快。陈大壮在阳台刷牙，泡沫挂在嘴角。

赵一鸣（盯着屏幕，念出声）：星火社，性价比二星，奶茶补偿五星。

陈大壮（牙刷往外一指，含着泡沫）：能不能先吃饭？

△ 沈砚把书包甩上肩，从桌上抓起一张奶茶券，券角还沾着水渍。

沈砚（把券晃了一下）：招新棚有奶茶。

△ 同时：郭凯从床上坐起，头发乱着，手已经摸到车钥匙，扣得咔哒一响；赵一鸣头也不抬，把电脑往怀里一抱，另一只脚在地上摸索那只没穿的鞋。

郭凯（钥匙在指间转）：我出车，四个人一起走。

沈砚（把券塞进兜里）：停车场到操场十五分钟。

郭凯（站起来，扯了扯衣领）：开车有面子。

沈砚（拉开门，回头）：面子不能省十五分钟。

△ 陈大壮吐掉泡沫，把杯子往台上一放，抓起毛巾抹了把嘴。

陈大壮（毛巾甩上肩）：走。

△ 赵一鸣终于踩上那只鞋，抱着电脑冲到门口，被门框绊了一下，电脑在怀里颠了颠。

赵一鸣（护住电脑，急）：等等我，我还没看完评论——`
  const plan = buildStoryboardPlanV2({
    script,
    shotStart: 1,
    characters,
    minDuration: 6,
    maxDuration: 15,
  })
  assert.equal(plan.issues.length, 0)
  assert.equal(plan.scenes?.length, 1)
  assert.equal(plan.scenes?.[0].strategy, 'long_take')
  assert.deepEqual(plan.scenes?.[0].cast, ['赵一鸣', '陈大壮', '沈砚', '郭凯'])
  assert.equal(plan.longTakeUnits?.length, 1)
  assert.ok((plan.longTakeUnits?.[0].beatIds.length || 0) > 0)
  assert.ok(plan.shots.length >= 2, 'S01 内容应拆成多个连续生成段，而不是一个短镜')
  assert.ok(plan.shots.every(shot => shot.coverage === 'long_take' && shot.renderMode === 'long_take_segment'))
  assert.equal(plan.shots[0].cutReason, 'scene_open')
  assert.equal(plan.shots[1].cutReason, 'long_take_continue')
  assert.ok(plan.shots.every(shot => JSON.stringify(shot.camera) === JSON.stringify(plan.shots[0].camera)))
  assert.ok(plan.shots.every(shot => shot.duration >= 6 && shot.duration <= 15))
  assert.equal(plan.shots.reduce((sum, shot) => sum + shot.duration, 0), plan.longTakeUnits?.[0].duration)
  assert.equal(plan.diagnostics.longTakeSegmentCount, plan.shots.length)
  const planned = v2PlanToPlannedShots(plan, { script, shotStart: 1 })
  assert.equal(planned[1].renderMode, 'long_take_segment')
  assert.equal(planned[1].transition, 'seamless')
  assert.ok(planned.every(shot => shot.renderMode === 'long_take_segment'))
})

test('长镜头优先预设让纯对白场景也使用连续长镜头', () => {
  const preset = V2_COVERAGE_PRESETS.find(item => item.key === 'long-take')!
  const plan = buildStoryboardPlanV2({ script: dialogueScript, shotStart: 1, maxDuration: 15, minDuration: 6 }, { coveragePreset: preset })
  assert.equal(plan.scenes?.[0].strategy, 'long_take')
  assert.ok(plan.shots.every(shot => shot.coverage === 'long_take'))
  assert.equal(plan.shots[0].cutReason, 'scene_open')
})

test('V2 内心OS保留角色归属、嘴唇闭合和画面调度', () => {
  const script = `## S01 | 外景 · 庙会主街 | 傍晚

△ 吕树把吕小鱼挡在身后，嘴唇闭着。

吕树（内心OS，嘴唇闭合）：查消防……用麻醉针？

△ 黑风衣人抬眼看向吕树。`
  const plan = buildStoryboardPlanV2({
    script,
    shotStart: 1,
    characters: [{ name: '吕树' }, { name: '黑风衣人' }],
    maxDuration: 15,
    minDuration: 6,
  })
  assert.equal(plan.issues.length, 0)
  const line = plan.shots.flatMap(shot => shot.lines).find(item => item.os)
  assert.ok(line)
  assert.equal(line?.speaker, '吕树')
  assert.match(line?.osCue || '', /内心OS/)
  const osShot = plan.shots.find(shot => shot.lines.some(item => item.os))
  assert.ok(osShot?.actions.length)
  assert.ok(osShot?.lines.some(item => item.os))
  const planned = v2PlanToPlannedShots(plan, { script, shotStart: 1 })
  assert.ok(planned.some(shot => shot.speechSegments.some(item => item.os)))
})

test('V2 同一主体连续动作并入其台词镜，不固定切成短动作镜', () => {
  const characters = [{ id: 53, name: '沈砚' }, { id: 54, name: '陆小满' }, { id: 55, name: '周屿' }]
  const script = `## S01 | 外景 · 操场星火社招新棚 | 上午

沈砚把推车推回棚下，蹲下去摸刹车片，发现松了半圈。

沈砚：手没事吧？

陆小满：手没事。

周屿：我去拿扳手。

周屿从配电箱旁起身，走向工具箱。

周屿：扳手在第二层。`
  const plan = buildStoryboardPlanV2({ script, characters, shotStart: 1, maxDuration: 15, minDuration: 2 })
  assert.equal(plan.issues.length, 0)
  assert.equal(plan.shots.length, 1)
  assert.equal(plan.shots[0].coverage, 'master')
  assert.ok(plan.shots[0].actions.some(action => action.subject === '沈砚'))
  assert.ok(plan.shots[0].lines.some(line => line.speaker === '沈砚'))
  assert.ok(plan.shots[0].lines.some(line => line.speaker === '周屿'))
})

test('V2 最小分镜时长 6 秒，规划不再产出短镜', () => {
  const plan = buildStoryboardPlanV2({ script: dialogueScript, shotStart: 1, maxDuration: 15, minDuration: 6 })
  assert.equal(plan.issues.length, 0)
  assert.ok(plan.shots.length > 0)
  assert.ok(plan.shots.every(shot => shot.duration >= 6))
})

test('V2 计划时长按 6 字/秒下限容纳全部台词', () => {
  const characters = [{ id: 60, name: '赵一鸣' }, { id: 57, name: '罗晴' }]
  const script = `## S01 | 外景 · 报名桌 | 上午

赵一鸣：小程序崩了。页面还在转。

罗晴：转多久？

赵一鸣：保守估计，到招新结束。

罗晴：那就先线下。`
  const plan = buildStoryboardPlanV2({ script, characters, shotStart: 1, maxDuration: 15, minDuration: 6 })
  assert.equal(plan.issues.length, 0)
  for (const shot of plan.shots) {
    const needed = shot.lines.reduce((sum, line) => sum + estimateLineSeconds(line.text, null), 0)
    assert.ok(shot.duration + 0.01 >= needed, `${shot.shotId} 计划 ${shot.duration}s 容纳不下 ${needed.toFixed(2)}s 台词`)
  }
})

test('V2 每个原文节拍只被一个镜头 claim', () => {
  const plan = buildStoryboardPlanV2({ script: dialogueScript, shotStart: 1, maxDuration: 15, minDuration: 2 })
  assert.equal(plan.diagnostics.unclaimedBeats.length, 0)
  const claimed = plan.shots.flatMap(shot => shot.beatIds)
  assert.equal(claimed.length, plan.beats.length)
  assert.equal(new Set(claimed).size, claimed.length)
  assert.ok(plan.shots.every(shot => Boolean(shot.cutReason)))
})

test('V2 场景变化必须新开镜并带理由', () => {
  const script = `## S01 | 外景 · 广场 | 上午

沈砚：你好。

## S02 | 外景 · 摊位 | 上午

罗晴：请进。`
  const plan = buildStoryboardPlanV2({ script, shotStart: 1, maxDuration: 15, minDuration: 2 })
  assert.equal(plan.issues.length, 0)
  assert.equal(plan.diagnostics.sceneCount, 2)
  assert.equal(plan.shots[1].cutReason, 'scene_change')
  assert.equal(plan.shots[1].coverage, 'master')
})

test('V2 镜头承接场景契约与景别机位', () => {
  const script = `## S01 | 内景 · 唐记食铺 | 清晨

唐奕：来了。`
  const plan = buildStoryboardPlanV2({
    script,
    shotStart: 1,
    sceneGroups: SCENE_GROUPS,
    sceneContracts: new Map([[38, {
      sceneId: 38,
      sceneName: '唐记食铺',
      screenLeft: '柜台（唐奕）',
      screenRight: '店门（客人）',
      axisSide: '中轴线A',
      landmarkSide: '灶台在后景',
      sourceShotNumber: 5,
    }]]),
    maxDuration: 15,
    minDuration: 2,
  })
  assert.equal(plan.issues.length, 0)
  assert.equal(plan.shots[0].screenLeft, '柜台（唐奕）')
  assert.equal(plan.shots[0].screenRight, '店门（客人）')
  assert.equal(plan.shots[0].axisSide, '中轴线A')
  assert.equal(plan.shots[0].landmarkSide, '灶台在后景')
  assert.equal(plan.shots[0].camera.shotSize, 'medium')
  assert.equal(plan.shots[0].camera.angle, 'eye_level')
})

test('V2 用真实配音档案估算台词时长，缺档案时才用默认值', () => {
  const script = `## S01 | 内景 · 唐记食铺 | 清晨

唐奕：这是一段用来验证真实配音语速会被计划采用的较长台词，不能再用全局固定语速去估算。`
  const normal = buildStoryboardPlanV2({ script, shotStart: 1, maxDuration: 15, minDuration: 2 })
  const fast = buildStoryboardPlanV2({ script, shotStart: 1, maxDuration: 15, minDuration: 2 }, {
    timingProfiles: {
      唐奕: {
        speaker: '唐奕',
        characterId: 1,
        voiceId: 1,
        charsPerSecond: 12,
        pauseSeconds: 0.1,
        sampleCount: 4,
        source: 'line_takes',
      },
    },
  })
  assert.equal(normal.diagnostics.timingProfileSources['唐奕'], 'default')
  assert.equal(fast.diagnostics.timingProfileSources['唐奕'], 'line_takes')
  assert.ok(fast.diagnostics.estimatedDialogueSeconds < normal.diagnostics.estimatedDialogueSeconds)
  assert.ok(fast.shots[0].duration <= normal.shots[0].duration)
})

test('V2 计划校验要求切镜理由、Master 先行和时间线容量', () => {
  const noReason = buildStoryboardPlanV2({ script: dialogueScript, shotStart: 1, maxDuration: 15, minDuration: 6 })
  noReason.shots[0].cutDetail = ''
  assert.ok(validateStoryboardPlanV2(noReason).some(issue => issue.ruleId === 'COV-02'))

  const reverseFirst = buildStoryboardPlanV2({ script: dialogueScript, shotStart: 1, maxDuration: 15, minDuration: 6 })
  reverseFirst.shots[0].coverage = 'reverse'
  assert.ok(validateStoryboardPlanV2(reverseFirst).some(issue => issue.ruleId === 'COV-04'))

  const tooShort = buildStoryboardPlanV2({ script: dialogueScript, shotStart: 1, maxDuration: 15, minDuration: 6 })
  tooShort.shots[0].duration = 1
  assert.ok(validateStoryboardPlanV2(tooShort).some(issue => issue.ruleId === 'SHT-28'))
})

test('V2 结构校验能发现被篡改的台词与跨场景节拍', () => {
  const script = `## S01 | 内景 · 唐记食铺 | 清晨

唐奕：来了。

## S02 | 外景 · 长街 | 清晨

沈砚：走。`
  const plan = buildStoryboardPlanV2({ script, shotStart: 1, sceneGroups: SCENE_GROUPS, maxDuration: 15, minDuration: 2 })
  plan.shots[0].lines[0].text = '被改掉的台词'
  plan.shots[0].beatIds.push(plan.shots[1].beatIds[0])
  const issues = validateStoryboardPlanV2(plan)
  assert.ok(issues.some(issue => issue.ruleId === 'SHT-02'))
  assert.ok(issues.some(issue => issue.ruleId === 'COV-03' || issue.ruleId === 'SHT-01'))
})

test('V2 结构校验拦截同场景无依据的屏幕左右翻转', () => {
  const script = `## S01 | 内景 · 唐记食铺 | 清晨

唐奕：来了。

沈砚：走。`
  const plan = buildStoryboardPlanV2({
    script,
    shotStart: 1,
    sceneGroups: SCENE_GROUPS,
    sceneContracts: new Map([[38, {
      sceneId: 38,
      sceneName: '唐记食铺',
      screenLeft: '柜台（唐奕）',
      screenRight: '店门（客人）',
      axisSide: '中轴线A',
      landmarkSide: '灶台在后景',
      sourceShotNumber: 5,
    }]]),
    maxDuration: 2,
    minDuration: 2,
  })
  assert.ok(plan.shots.length >= 2)
  plan.shots[1].screenLeft = '画面左：店门'
  const issues = validateStoryboardPlanV2(plan)
  assert.ok(issues.some(issue => issue.ruleId === 'COV-06'))
})


test('长台词按真实语速拆成多镜且每镜不超上限', () => {
  const long = '这是一段用来验证长台词会被真实语速拆开的内容，包含成本、损耗、回款和面子四个数，谁先算清谁先回家，所以这里继续补充更多文字，确保总时长超过十五秒而必须拆成多个镜头。'
  const plan = buildStoryboardPlanV2({
    script: `## S01 | 内景 · 唐记食铺 | 清晨\n\n唐奕：${long}`,
    shotStart: 1,
    maxDuration: 15,
    minDuration: 2,
    characters: [{ name: '唐奕' }],
  }, {
    timingProfiles: {
      唐奕: {
        speaker: '唐奕',
        characterId: 1,
        voiceId: 1,
        charsPerSecond: 4,
        pauseSeconds: 0,
        sampleCount: 3,
        source: 'line_takes',
      },
    },
  })
  assert.equal(plan.issues.length, 0)
  assert.ok(plan.shots.length >= 2)
  assert.ok(plan.shots.every(shot => shot.duration <= 15))
  const merged = plan.beats.filter(beat => beat.kind === 'dialogue').map(beat => beat.dialogueText).join('')
  assert.equal(merged, long)
})

test('静态描写与首句台词合并为 Master，不生成 2 秒空镜', () => {
  const plan = buildStoryboardPlanV2({
    script: `## S01 | 内景 · 唐记食铺 | 清晨\n\n唐奕坐在柜台后整理木料。\n\n唐奕：今天的木料已经整理好了。`,
    shotStart: 1,
    maxDuration: 15,
    minDuration: 2,
    characters: [{ name: '唐奕' }],
  })
  assert.equal(plan.shots.length, 1)
  assert.equal(plan.shots[0].coverage, 'master')
  assert.equal(plan.shots[0].lines.length, 1)
  assert.ok(plan.shots[0].actions.length >= 1)
  assert.ok(plan.shots[0].duration > 2)
})


test('旁白形态按语音档案计时，不把长叙述当 2 秒动作', () => {
  const prose = '卯时未过，朝阳初升，街面已经人声鼎沸，各色商铺临街而立，贩夫走卒往来穿梭。'
  const plan = buildStoryboardPlanV2({
    script: `## S01 | 外景 · 邓州西市街 | 清晨\n\n${prose}`,
    shotStart: 1,
    maxDuration: 15,
    minDuration: 2,
    narrationForm: 'narration',
  }, {
    timingProfiles: {
      旁白: {
        speaker: '旁白',
        characterId: null,
        voiceId: null,
        charsPerSecond: 4,
        pauseSeconds: 0,
        sampleCount: 3,
        source: 'line_takes',
      },
    },
  })
  assert.equal(plan.issues.length, 0)
  assert.equal(plan.shots[0].actions[0].narration, true)
  assert.equal(plan.shots[0].durationSource, 'narration_audio_estimate')
  assert.ok(plan.shots[0].duration > 2)
})
