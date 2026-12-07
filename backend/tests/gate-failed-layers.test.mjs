/**
 * 回归测试（修复方案阶段 0.3）：计划门禁失败时，不能让所有下游层静默留空。
 * 验收基线（方案第 2 节 0.3）：门禁失败时 generationProfile 非空，
 * editorialPlan 非空或带 degraded 标记。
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
    import { buildPlanDocument } from '${moduleUrl}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-gate-layers-check.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

test('D1 门禁失败时 generationProfile 与 editorialPlan 不留空', () => {
  const output = runTs(`
    const mkBeat = (id, text, sec, start, end) => ({
      beatId: id, sceneId: 1, kind: 'action', speaker: '', text, dialogueText: '', os: false, osCue: '',
      subjects: [], participants: [], target: null, prop: null, emotion: null, cameraHint: null, vocalAction: null,
      events: 1, estimatedSeconds: sec, changes: [], sourceStart: start, sourceEnd: end, sourceRefs: [], keyBeat: false,
    });
    const b1 = mkBeat('b1', '陆昭半跪据枪', 2, 0, 10);
    const b2 = mkBeat('b2', '陆昭装弹', 3, 11, 20);
    const sheet = {
      scenes: [{
        sceneId: 1, label: 'S01', location: '坡脚', time: '落日',
        cast: ['陆昭', '郑铎'], screenLeft: '陆昭', screenRight: '郑铎', axisSide: 'A',
        beats: [b1, b2],
      }],
      beats: [b1, b2],
      sourceChars: [],
    };
    const options = {
      profile: {},
      directorPlan: {
        id: 70, version: 1, plan_hash: 'h', episode_id: 1, episode_number: 1,
        document: { plan: {
          scenes: [{ sceneKey: 'S1', location: '坡脚', cast: ['陆昭', '郑铎'] }],
          keyShots: [{ directorShotId: 'D1-BAD', sceneKey: 'S1', purpose: '冲突', coverage: 'wide / eye_level / static', beatIds: ['B999'], blocking: '', performance: '', sourceRefs: [] }],
          keyBeats: [],
        } },
      },
    };
    const doc = buildPlanDocument(sheet, options);
    console.log(JSON.stringify({
      stoppedAt: doc.gates.combined.stoppedAt,
      passed: doc.gates.combined.passed,
      hasProfile: Boolean(doc.layers.generationProfile),
      hasEditorial: Boolean(doc.layers.editorialPlan),
      degraded: Boolean(doc.gates.degraded),
    }));
  `)
  const result = JSON.parse(output.trim().split('\n').at(-1))
  assert.equal(result.passed, false, '门禁仍应失败')
  assert.equal(result.stoppedAt, 'director', '仍停在 director')
  assert.equal(result.hasProfile, true, 'generationProfile 必须落库（方案 0.3）')
  assert.ok(result.hasEditorial || result.degraded,
    'editorialPlan 非空或带 degraded 标记（方案 0.3）')
})
