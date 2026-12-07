/**
 * 回归测试（修复方案阶段 0.1）：导演映射门禁失败时，必须按镜头粒度应用，
 * 不能因为个别镜头有 error 就让全部 75 个镜头都丢失导演机位。
 *
 * 验收基线（方案第 2 节 0.1）：构造 1 个 D1 error + 若干正常镜头，
 * 断言正常镜头拿到 directorShotIds 与机位，只有 error 命中的镜头被跳过。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

function runTs(code) {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/director-shot-map.ts')).href
  const script = `
    import { buildDirectorShotMappings } from '${moduleUrl}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-mapping-partial-check.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

test('门禁失败时只跳过 error 命中的镜头，其余镜头仍应用导演机位', () => {
  const output = runTs(`
    const shotPlan = {
      shots: ['S01-01', 'S01-02', 'S01-03'].map((id, i) => ({
        shotId: id,
        sceneId: 1,
        sceneLabel: 'S01',
        beatIds: ['beat-' + (i + 1)],
        function: 'master',
        subject: '陆昭',
        castOnScreen: ['陆昭'],
        castOffScreen: [],
        screenLeft: '陆昭',
        screenRight: '郑铎',
        axisSide: 'A',
        foregroundShoulder: null,
        camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' },
        blockingStart: '',
        blockingEnd: '',
        gazeTarget: null,
        props: [],
        durationIntent: 5,
        durationBasis: 'content_estimate',
        reason: '',
        sourceExcerpt: '原文' + (i + 1),
        flags: [],
      })),
      scenes: [{ sceneId: 1, label: 'S01', cast: ['陆昭', '郑铎'], spaceSource: 'explicit', beats: [] }],
      totalDurationIntent: 15,
      averageDuration: 5,
      unclaimedBeatIds: [],
      flags: [],
    };
    const sheet = {
      scenes: [{ sceneId: 1, label: 'S01', location: '坡脚', cast: ['陆昭', '郑铎'], beats: [1, 2, 3] }],
      beats: [1, 2, 3].map((n) => ({
        beatId: 'beat-' + n, sceneId: 1, kind: 'action', speaker: '', text: '原文' + n,
        dialogueText: '', os: false, osCue: '', subjects: [], participants: [],
        target: null, prop: null, emotion: null, cameraHint: null, vocalAction: null,
        events: 1, estimatedSeconds: 5, changes: [], sourceStart: n * 10, sourceEnd: n * 10 + 5,
      })),
      sourceChars: [],
    };
    const directorPlan = {
      document: { plan: {
        scenes: [{ sceneKey: 'S1', location: '坡脚', cast: ['陆昭', '郑铎'], space: null }],
        keyShots: [
          { directorShotId: 'D1-01', sceneKey: 'S1', purpose: '建立', coverage: 'wide / eye_level / static', beatIds: ['beat-1'], blocking: '', performance: '', sourceRefs: [] },
          { directorShotId: 'D1-BAD', sceneKey: 'S1', purpose: '冲突', coverage: 'close_up / eye_level / static', beatIds: ['B999'], blocking: '', performance: '', sourceRefs: [] },
          { directorShotId: 'D1-03', sceneKey: 'S1', purpose: '收尾', coverage: 'wide / low_angle / follow', beatIds: ['beat-3'], blocking: '', performance: '', sourceRefs: [] },
        ],
        keyBeats: [],
      } },
      episode_id: 1,
      episode_number: 1,
    };
    const result = buildDirectorShotMappings(shotPlan, directorPlan, sheet);
    console.log(JSON.stringify({
      passed: result.gate.passed,
      errors: result.issues.filter(i => i.severity === 'error').map(i => i.ruleId),
      shotMappings: result.mappings.map(m => m.shotId),
      appliedIds: shotPlan.shots.map(s => ({ id: s.shotId, directorIds: s.directorShotIds || [], shotSize: s.camera.shotSize })),
    }));
  `)
  const result = JSON.parse(output.trim().split('\n').at(-1))
  // 门禁仍然失败（方案要求：门禁结论不变）
  assert.equal(result.passed, false, '门禁结论应保持 failed')
  assert.ok(result.errors.includes('D1-MAP-18') || result.errors.includes('D1-MAP-17'),
    '应包含 D1-BAD 的 Beat 身份错误')

  // 正常镜头仍拿到导演映射（方案核心验收点）
  const third = result.appliedIds.find(s => s.id === 'S01-03')
  assert.ok(third.directorIds.includes('D1-03'), 'S01-03 应拿到 D1-03 映射（它没有任何 error）')
  assert.equal(third.shotSize, 'wide', 'S01-03 景别应由导演覆盖为 wide')

  // error 命中的镜头（S01-01 有 D1-MAP-13/D1-MAP-05）被跳过，保留 P1 原值
  const first = result.appliedIds.find(s => s.id === 'S01-01')
  assert.equal(first.directorIds.length, 0, 'S01-01 有 error，不应应用任何 D1 映射')
  assert.equal(first.shotSize, 'medium', 'S01-01 保留 P1 原景别')
})

test('D1-MAP-20 列出零映射镜头，D1-MAP-21 拦住双人同框→单人过肩矛盾', () => {
  const output = runTs(`
    const shotPlan = {
      shots: [
        { shotId: 'S01-01', sceneId: 1, sceneLabel: 'S01', beatIds: ['beat-1'], function: 'ots',
          subject: '陆昭', castOnScreen: ['陆昭'], castOffScreen: [], screenLeft: '陆昭', screenRight: '郑铎',
          axisSide: 'A', foregroundShoulder: '陆昭',
          camera: { shotSize: 'medium_close', angle: 'over_shoulder', movement: 'static' },
          blockingStart: '', blockingEnd: '', gazeTarget: null, props: [], durationIntent: 5,
          durationBasis: 'content_estimate', reason: '', sourceExcerpt: '原文1', flags: [] },
        { shotId: 'S01-02', sceneId: 1, sceneLabel: 'S01', beatIds: ['beat-2'], function: 'master',
          subject: '陆昭', castOnScreen: ['陆昭', '郑铎'], castOffScreen: [], screenLeft: '陆昭', screenRight: '郑铎',
          axisSide: 'A', foregroundShoulder: null,
          camera: { shotSize: 'wide', angle: 'eye_level', movement: 'static' },
          blockingStart: '', blockingEnd: '', gazeTarget: null, props: [], durationIntent: 5,
          durationBasis: 'content_estimate', reason: '', sourceExcerpt: '原文2', flags: [] },
      ],
      scenes: [{ sceneId: 1, label: 'S01', cast: ['陆昭', '郑铎'], spaceSource: 'explicit', beats: [] }],
      totalDurationIntent: 10, averageDuration: 5, unclaimedBeatIds: [], flags: [],
    };
    const sheet = {
      scenes: [{ sceneId: 1, label: 'S01', location: '坡脚', cast: ['陆昭', '郑铎'], beats: [1, 2] }],
      beats: [1, 2].map((n) => ({
        beatId: 'beat-' + n, sceneId: 1, kind: 'dialogue', speaker: '陆昭', text: '对话' + n,
        dialogueText: '对话' + n, os: false, osCue: '', subjects: ['陆昭'], participants: ['陆昭', '郑铎'],
        target: null, prop: null, emotion: null, cameraHint: null, vocalAction: null,
        events: 1, estimatedSeconds: 5, changes: [], sourceStart: n * 10, sourceEnd: n * 10 + 5,
      })),
      sourceChars: [],
    };
    const directorPlan = {
      document: { plan: {
        scenes: [{ sceneKey: 'S1', location: '坡脚', cast: ['陆昭', '郑铎'], space: null }],
        keyShots: [
          { directorShotId: 'D1-01', sceneKey: 'S1', purpose: '同框', coverage: 'wide / eye_level / static 双人同框；不切单人近景藏距离', beatIds: ['beat-1'], blocking: '', performance: '', sourceRefs: [] },
        ],
        keyBeats: [],
      } },
      episode_id: 1, episode_number: 1,
    };
    const result = buildDirectorShotMappings(shotPlan, directorPlan, sheet);
    console.log(JSON.stringify({
      map20: result.issues.find(i => i.ruleId === 'D1-MAP-20') || null,
      map21: result.issues.find(i => i.ruleId === 'D1-MAP-21') || null,
      applied: shotPlan.shots.map(s => ({ id: s.shotId, ids: s.directorShotIds || [], size: s.camera.shotSize })),
    }));
  `)
  const r = JSON.parse(output.trim().split('\n').at(-1))
  assert.ok(r.map20, '应产生 D1-MAP-20 零映射提示')
  assert.equal(r.map20.severity, 'warning', 'D1-MAP-20 是 warning')
  assert.ok(r.map20.shotIds.includes('S01-02'), '未映射的 S01-02 应被列出')
  assert.ok(r.map21, '应产生 D1-MAP-21 矛盾错误')
  assert.equal(r.map21.severity, 'error', 'D1-MAP-21 是 error')
  const first = r.applied.find(s => s.id === 'S01-01')
  assert.equal(first.ids.length, 0, '矛盾镜不应应用 D1 映射')
  assert.equal(first.size, 'medium_close', '矛盾镜保留 P1 原景别（证明在 apply 前判定）')
})
