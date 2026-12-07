/**
 * 连续动作合并回归。
 *
 * 快切不等于把一次发力剪成三截：同机位、同轴线、同一组人、动作没停的两镜
 * 应该合回一镜，用时间帧交代起手/接触/受力。这里锁定“该合的合、该拆的拆”。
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
const continuityUrl = pathToFileURL(path.join(root, 'src/services/action-continuity.ts')).href

function runTs(script) {
  const tmp = path.join(here, `.tmp-action-continuity-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const script = `
  import { mergeContinuousActionShots } from ${JSON.stringify(continuityUrl)}

  const beat = (beatId, kind, seconds) => ({
    beatId, kind, text: beatId, dialogueText: '', estimatedSeconds: seconds,
    participants: ['沈砚', '黑衣人'], speaker: kind === 'dialogue' ? '黑衣人' : '',
    subjects: ['沈砚'], target: null, prop: null, emotion: null, cameraHint: null,
    vocalAction: null, os: false, osCue: '', events: 1, changes: [], sourceStart: 0, sourceEnd: 1,
  })
  const beats = [
    beat('b1', 'action', 2),
    beat('b2', 'action', 2),
    beat('b3', 'action', 2),
    beat('b4', 'dialogue', 2),
    beat('b5', 'action', 2),
    beat('b6', 'action', 2.5),
    beat('b7', 'action', 2.5),
    beat('b8', 'action', 2.5),
  ]
  const sheet = {
    scenes: [{
      sceneId: 1, label: 'S01', location: '石桥', time: '夜', cast: ['沈砚', '黑衣人'],
      screenLeft: '沈砚', screenRight: '黑衣人', axisSide: 'A', landmarkSide: null,
      spaceSource: 'contract', beats,
    }],
    beats, sourceChars: 0,
  }

  const shot = (shotId, beatIds, overrides = {}) => ({
    shotId, sceneId: 1, sceneLabel: 'S01', beatIds,
    function: 'master', speakers: [], speaker: null, listener: null, speakerOffscreen: null,
    subject: '沈砚', castOnScreen: ['沈砚', '黑衣人'], castOffScreen: [],
    screenLeft: '沈砚', screenRight: '黑衣人', axisSide: 'A', foregroundShoulder: null,
    camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' },
    blockingStart: null, blockingEnd: null, gazeTarget: null, props: [],
    durationIntent: 6, durationBasis: 'content_estimate', reason: '同场内容分组', sourceExcerpt: '',
    flags: [], directorShotIds: [],
    ...overrides,
  })

  const build = (shots) => ({
    scenes: [{ sceneId: 1, label: 'S01', location: '石桥', time: '夜', cast: ['沈砚', '黑衣人'], spaceSource: 'contract', shots }],
    shots, totalDurationIntent: 0, averageDuration: 0, unclaimedBeatIds: [], flags: [],
  })

  // 1) 同机位连续两拍：合并，时长按内容算，映射改指向合并后的镜号
  const mergeable = build([
    shot('S01-01', ['b1']),
    shot('S01-02', ['b2']),
    shot('S01-03', ['b3'], { camera: { shotSize: 'medium_close', angle: 'eye_level', movement: 'static' } }),
  ])
  const maps = [{ shotId: 'S01-02' }, { shotId: 'S01-03' }]
  const first = mergeContinuousActionShots(mergeable, sheet, maps)
  const firstShots = mergeable.scenes[0].shots

  // 2) 中间隔了对白：不合并
  const separated = build([shot('S01-01', ['b1']), shot('S01-02', ['b4'], { function: 'master' })])
  const second = mergeContinuousActionShots(separated, sheet, [])

  // 3) 越轴换边：机位相同也不能合并，否则观众会丢失方向
  const directed = build([
    shot('S01-01', ['b1']),
    shot('S01-02', ['b2'], { axisCrossingReason: '反打回到黑衣人一侧，越轴交代眼神' }),
  ])
  const third = mergeContinuousActionShots(directed, sheet, [])

  // 4) 合并后超过中景 6 秒上限：不合并
  const overCap = build([shot('S01-01', ['b6']), shot('S01-02', ['b7']), shot('S01-03', ['b8'])])
  const fourth = mergeContinuousActionShots(overCap, sheet, [])

  // 6) 推近是导演的强调，不能和固定机位合并
  const pushed = build([
    shot('S01-01', ['b1']),
    shot('S01-02', ['b2'], { camera: { shotSize: 'medium', angle: 'eye_level', movement: 'push_in' } }),
  ])
  const sixth = mergeContinuousActionShots(pushed, sheet, [])

  // 5) 慢镜不动
  const slow = build([
    shot('S01-01', ['b1']),
    shot('S01-02', ['b2'], { reason: '升格慢镜：刀锋入水' }),
  ])
  const fifth = mergeContinuousActionShots(slow, sheet, [])

  console.log(JSON.stringify({
    first: {
      merged: first.merged,
      count: firstShots.length,
      ids: firstShots.map(s => s.shotId),
      beats: firstShots[0].beatIds,
      seconds: firstShots[0].durationIntent,
      flags: firstShots[0].flags,
      mapping: maps.map(m => m.shotId),
      issue: first.issues[0]?.ruleId,
    },
    second: second.merged,
    third: third.merged,
    fourth: {
      merged: fourth.merged,
      shots: overCap.scenes[0].shots.map(s => ({ beats: s.beatIds, seconds: s.durationIntent })),
    },
    fifth: fifth.merged,
    sixth: sixth.merged,
  }))
`

test('连续动作同机位合并，隔对白/越轴/超时长/慢镜/推近都不动', () => {
  const out = JSON.parse(runTs(script))
  assert.equal(out.first.merged, 1)
  assert.equal(out.first.count, 2)
  assert.deepEqual(out.first.ids, ['S01-01', 'S01-02'])
  assert.deepEqual(out.first.beats, ['b1', 'b2'])
  assert.equal(out.first.seconds, 4)
  assert.equal(out.first.flags.includes('action_continuity_merge'), true)
  assert.equal(out.first.flags.includes('fast_action_cut'), false)
  // 被吸收的 S01-02 映射改指向合并镜，原 S01-03 递补为 S01-02
  assert.deepEqual(out.first.mapping, ['S01-01', 'S01-02'])
  assert.equal(out.first.issue, 'P1-ACTION-CONTINUITY')
  assert.equal(out.second, 0)
  assert.equal(out.third, 0)
  // 两拍刚好 5 秒可以合，第三拍再加就是 7.5 秒，超过中景连续动作上限，留下另一镜
  assert.equal(out.fourth.merged, 1)
  assert.deepEqual(out.fourth.shots, [
    { beats: ['b6', 'b7'], seconds: 5 },
    { beats: ['b8'], seconds: 6 },
  ])
  assert.equal(out.fifth, 0)
  assert.equal(out.sixth, 0)
})
