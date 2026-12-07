/**
 * 回归测试（修复方案阶段 0.2）：自愈必须修数据，不能只降级门禁。
 *
 * 验收基线（方案第 2 节 0.2）：对被污染的 plan 数据跑带数据修复的自愈，
 * 断言 shotPlan.shots[].directorShotIds 从全 None 变为有值，
 * 且被降级的 ruleId / 修复镜头数被记录。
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
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/storyboard-plan-document.ts')).href
  const script = `
    import { healPlanDataWithDirectorMappings } from '${moduleUrl}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-heal-data-check.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

test('自愈重跑映射，把导演机位写回被污染的镜头', () => {
  const output = runTs(`
    const document = {
      layers: {
        beatSheet: {
          scenes: [{ sceneId: 1, label: 'S01', location: '坡脚', cast: ['陆昭', '郑铎'], beats: [1, 2, 3] }],
          beats: [1, 2, 3].map(n => ({
            beatId: 'beat-' + n, sceneId: 1, kind: 'action', speaker: '', text: '原文' + n,
            dialogueText: '', os: false, osCue: '', subjects: [], participants: [],
            target: null, prop: null, emotion: null, cameraHint: null, vocalAction: null,
            events: 1, estimatedSeconds: 5, changes: [], sourceStart: n * 10, sourceEnd: n * 10 + 5,
          })),
          sourceChars: [],
        },
        shotPlan: {
          shots: ['S01-01', 'S01-02', 'S01-03'].map((id, i) => ({
            shotId: id, sceneId: 1, sceneLabel: 'S01', beatIds: ['beat-' + (i + 1)],
            function: 'master', subject: '陆昭', castOnScreen: ['陆昭'], castOffScreen: [],
            screenLeft: '陆昭', screenRight: '郑铎', axisSide: 'A', foregroundShoulder: null,
            camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' },
            blockingStart: '', blockingEnd: '', gazeTarget: null, props: [],
            durationIntent: 5, durationBasis: 'content_estimate', reason: '',
            sourceExcerpt: '原文' + (i + 1), flags: [],
          })),
          scenes: [{ sceneId: 1, label: 'S01', cast: ['陆昭', '郑铎'], spaceSource: 'explicit', beats: [] }],
          totalDurationIntent: 15, averageDuration: 5, unclaimedBeatIds: [], flags: [],
        },
        directorMappings: [],
      },
      gates: {
        director: { passed: false, errorCount: 1, warningCount: 0 },
        combined: { passed: false, errorCount: 1, warningCount: 0 },
        directorIssues: [{ ruleId: 'D1-MAP-17', severity: 'error', shotIds: ['D1-BAD'], message: '旧 Beat', evidence: '', action: '' }],
      },
    };
    const directorPlan = {
      document: { plan: {
        scenes: [{ sceneKey: 'S1', location: '坡脚', cast: ['陆昭', '郑铎'], space: null }],
        keyShots: [
          { directorShotId: 'D1-01', sceneKey: 'S1', purpose: '建立', coverage: 'wide / eye_level / static', beatIds: ['beat-1'], blocking: '', performance: '', sourceRefs: [] },
          { directorShotId: 'D1-03', sceneKey: 'S1', purpose: '收尾', coverage: 'wide / low_angle / follow', beatIds: ['beat-3'], blocking: '', performance: '', sourceRefs: [] },
        ],
        keyBeats: [],
      } },
      episode_id: 1, episode_number: 1,
    };
    const result = healPlanDataWithDirectorMappings(document, directorPlan);
    console.log(JSON.stringify({
      repaired: result.repairedShotIds,
      demoted: result.demotedRuleIds,
      applied: document.layers.shotPlan.shots.map(s => ({ id: s.shotId, ids: s.directorShotIds || [], size: s.camera.shotSize })),
      mappings: document.layers.directorMappings.length,
    }));
  `)
  const result = JSON.parse(output.trim().split('\n').at(-1))

  // 方案验收：映射从无到有
  assert.ok(result.repaired.length >= 2, '至少两个镜头被修复')
  assert.ok(result.demoted.length >= 1, '被降级的 ruleId 被记录')
  const first = result.applied.find(s => s.id === 'S01-01')
  const third = result.applied.find(s => s.id === 'S01-03')
  assert.ok(first.ids.includes('D1-01'), 'S01-01 拿到 D1-01')
  assert.equal(first.size, 'wide', 'S01-01 景别被修复为 wide')
  assert.ok(third.ids.includes('D1-03'), 'S01-03 拿到 D1-03')
  assert.equal(result.mappings, 2, 'directorMappings 被回填')
})
