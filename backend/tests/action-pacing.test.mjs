/**
 * 动作节奏归一化回归。
 *
 * D1 关键镜头常声明 6-8 秒；默认应压到快切（中景 3.5s / 插入 3.0s），
 * 只有明确慢镜、升格和大型法术才保留长镜。这里锁定这条规则，同时确认对白镜不被误剪。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const pacingUrl = pathToFileURL(path.join(root, 'src/services/action-pacing.ts')).href

function runTs(script) {
  const tmp = path.join(here, `.tmp-action-pacing-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const script = `
  import { applyActionPacing } from ${JSON.stringify(pacingUrl)}

  const beat = (beatId, kind, text, estimatedSeconds) => ({
    beatId, kind, text, dialogueText: '', estimatedSeconds, participants: ['沈砚', '黑衣人'],
    speaker: '', subjects: ['沈砚'], target: null, prop: null, emotion: null,
    cameraHint: null, vocalAction: null, os: false, osCue: '', events: 1,
    changes: [], sourceStart: 0, sourceEnd: 1,
  })
  const sheet = {
    scenes: [{
      label: 'S01', sceneId: 1, location: '石桥', time: '夜', cast: ['沈砚', '黑衣人'],
      screenLeft: '沈砚', screenRight: '黑衣人', axisSide: 'A', landmarkSide: null, spaceSource: 'contract',
      beats: [
        beat('B1', 'action', '沈砚踏水抢刺', 2),
        beat('B2', 'action', '黑衣人侧身让过剑锋，短刀横扫', 2),
        beat('B3', 'dialogue', '把东西留下。', 4),
        beat('B4', 'action', '沈砚旋身劈下', 2),
      ],
    }],
    beats: [], sourceChars: 100,
  }
  sheet.beats = sheet.scenes[0].beats

  const shot = (shotId, fn, beatIds, duration, extra = {}) => ({
    shotId, sceneId: 1, sceneLabel: 'S01', beatIds, function: fn, speakers: [], speaker: null,
    listener: null, speakerOffscreen: null, subject: fn === 'insert' ? '刀锋' : null,
    castOnScreen: ['沈砚', '黑衣人'], castOffScreen: [], screenLeft: '沈砚', screenRight: '黑衣人',
    axisSide: 'A', foregroundShoulder: null,
    camera: { shotSize: fn === 'insert' ? 'close_up' : 'medium', angle: 'eye_level', movement: 'static' },
    blockingStart: '', blockingEnd: '', gazeTarget: null, props: [], durationIntent: duration,
    durationBasis: 'content_estimate', reason: '', sourceExcerpt: '', flags: [], ...extra,
  })

  const plan = {
    scenes: [{ sceneId: 1, label: 'S01', location: '石桥', time: '夜',
      cast: ['沈砚', '黑衣人'], spaceSource: 'contract', shots: [
        shot('S01-01', 'master', ['B1'], 6),
        shot('S01-02', 'insert', ['B2'], 7),
        shot('S01-03', 'ots', ['B3'], 7),
        shot('S01-04', 'master', ['B4'], 8, { reason: '升格慢镜：命中瞬间' }),
      ] }],
    shots: [], totalDurationIntent: 28, averageDuration: 7,
  }
  plan.shots = plan.scenes[0].shots

  const result = applyActionPacing(plan, sheet)
  console.log(JSON.stringify({
    clamped: result.clamped,
    issues: result.issues.map(i => i.ruleId),
    shots: plan.shots.map(s => ({ id: s.shotId, duration: s.durationIntent, flags: s.flags, cut: s.requiredCutStart, reason: s.requiredCutReason })),
    total: plan.totalDurationIntent,
  }))
`

test('纯动作镜默认压到快切，慢镜与对白镜保持原时长', () => {
  const out = JSON.parse(runTs(script))
  assert.equal(out.clamped, 2)
  assert.equal(out.shots[0].duration, 3.5)
  assert.equal(out.shots[0].flags.includes('action_fast_pace'), true)
  // 场首动作镜不需要切点理由；后续快切镜必须带可解释的切点
  assert.equal(Boolean(out.shots[0].cut), false)
  assert.equal(out.shots[1].cut, true)
  assert.equal(out.shots[1].reason.includes('动作快切'), true)
  // 插入镜 3.0s，切点理由由节奏规则补齐
  assert.equal(out.shots[1].duration, 3)
  // 对白镜不参与快切
  assert.equal(out.shots[2].duration, 7)
  // 明确“升格慢镜”的镜头保留 8s
  assert.equal(out.shots[3].duration, 8)
  assert.equal(out.total, 21.5)
})

const sidesUrl = pathToFileURL(path.join(root, 'src/services/storyboard-side-normalizer.ts')).href

test('整场没有显式左右位时按画内人物顺序补出确定轴线', () => {
  const out = JSON.parse(runTs(`
    import { normalizeShotPlanSceneSides } from ${JSON.stringify(sidesUrl)}
    const shot = (shotId) => ({
      shotId, sceneId: 1, sceneLabel: 'S01', beatIds: ['B1'], function: 'master', speakers: [],
      speaker: null, listener: null, speakerOffscreen: null, subject: null,
      castOnScreen: ['沈砚', '黑衣人'], castOffScreen: [], screenLeft: null, screenRight: null,
      axisSide: null, foregroundShoulder: null, camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' },
      blockingStart: '', blockingEnd: '', gazeTarget: null, props: [], durationIntent: 4,
      durationBasis: 'content_estimate', reason: '', sourceExcerpt: '', flags: [],
    })
    const plan = {
      scenes: [{ sceneId: 1, label: 'S01', location: '桥', time: '夜', cast: ['沈砚', '黑衣人'],
        spaceSource: 'inferred', shots: [shot('S01-01'), shot('S01-02')] }],
      shots: [], totalDurationIntent: 8, averageDuration: 4,
    }
    plan.shots = plan.scenes[0].shots
    const changed = normalizeShotPlanSceneSides(plan)
    console.log(JSON.stringify({ changed, sides: plan.shots.map(s => [s.screenLeft, s.screenRight, s.axisSide]) }))
  `))
  assert.equal(out.changed, 2)
  assert.deepEqual(out.sides, [
    ['沈砚', '黑衣人', 'A'],
    ['沈砚', '黑衣人', 'A'],
  ])
})

test('视频提示词的时长按计划秒数改写，不保留旧的 6 秒默认值', () => {
  const out = JSON.parse(runTs(`
    import { enforcePromptDuration } from ${JSON.stringify(pathToFileURL(path.join(root, 'src/services/video-prompts.ts')).href)}
    console.log(JSON.stringify({
      action: enforcePromptDuration('【信息头】S01-05｜master 中景｜时长 6 秒｜无对白', 4),
      half: enforcePromptDuration('【信息头】｜时长：6秒｜轴线A', 4.5),
      equals: enforcePromptDuration('【信息头】｜时长=6秒｜轴线A', 5),
      untouched: enforcePromptDuration('【信息头】｜时长 4.5 秒｜轴线A', 4.5),
    }))
  `))
  assert.equal(out.action.includes('时长 4 秒'), true)
  assert.equal(out.action.includes('6 秒'), false)
  assert.equal(out.half.includes('时长 4.5 秒'), true)
  assert.equal(out.equals.includes('时长 5 秒'), true)
  assert.equal(out.untouched, '【信息头】｜时长 4.5 秒｜轴线A')
})

test('时间帧按计划秒数收口：越界段删除，跨界段压缩', () => {
  const out = JSON.parse(runTs(`
    import { trimPromptTimeline } from ${JSON.stringify(pathToFileURL(path.join(root, 'src/services/video-prompts.ts')).href)}
    const prompt = [
      '【时间帧】',
      '0.0–1.0 秒：起势',
      '1.0–2.0 秒：接触',
      '2.0–4.4 秒：横扫',
      '4.4–5.2 秒：回稳',
      '5.2–6.0 秒：收势',
      '【负面约束】不得出现计划外人物',
    ].join('\\n')
    console.log(JSON.stringify({ trimmed: trimPromptTimeline(prompt, 4), short: trimPromptTimeline(prompt, 6) }))
  `))
  assert.equal(out.trimmed.includes('5.2–6.0'), false)
  assert.equal(out.trimmed.includes('4.4–5.2'), false)
  assert.equal(out.trimmed.includes('2.0–4 秒：横扫'), true)
  assert.equal(out.trimmed.includes('【负面约束】'), true)
  assert.equal(out.short.includes('5.2–6.0 秒：收势'), true)
})
