import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(here)

function loadRulesModule() {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/scene-coverage-rules.ts')).href
  const script = `
    import { deriveSceneCoverageRules, ruleForScene } from '${moduleUrl}';
    const d1 = {
      document: { plan: {
        coverageMode: '隔空对话场以 wide 双人同框为主，不设前景肩、不用 OTS；动作爆点用 medium + insert 特写；S2 用 two_shot 承载交接；S3 用 wide 交代双光源与距离，收尾用 medium 悬置。',
        scenes: [{ sceneKey: 'S1' }, { sceneKey: 'S2' }, { sceneKey: 'S3' }],
      }},
    };
    const rules = deriveSceneCoverageRules(d1);
    console.log(JSON.stringify({
      globalForbidden: rules.globalForbidden,
      s01: ruleForScene(rules, 'S01'),
      s02: ruleForScene(rules, 'S02'),
      s03: ruleForScene(rules, 'S03'),
      empty: deriveSceneCoverageRules({ document: { plan: {} } }),
    }));
  `
  const tmp = path.join(root, '.tmp-rules-test.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    const output = execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
    return JSON.parse(output.trim().split('\n').at(-1))
  } finally {
    fs.unlinkSync(tmp)
  }
}

test('D1 coverageMode 派生全局禁 OTS，S1/S2/S3 都生效', () => {
  const r = loadRulesModule()
  assert.ok(r.globalForbidden.includes('ots'), '全局禁令应含 ots')
  for (const key of ['s01', 's02', 's03']) {
    assert.ok(r[key], `${key} 应有规则`)
    assert.ok(r[key].forbidden.includes('ots'), `${key} 应禁 ots`)
  }
  assert.ok(r.s02.preferred.includes('two_shot'), 'S2 首选 two_shot')
  assert.ok(!r.s02.preferred.includes('insert'), 'S2 不应继承全片 insert 首选')
})

test('D1 没写 coverageMode 时不干预', () => {
  const r = loadRulesModule()
  assert.deepEqual(r.empty.globalForbidden, [])
  assert.deepEqual(r.empty.rules, [])
})

test('P1 生成期按场次规则拦截 OTS（S01 禁 OTS 时降级为双人同框）', () => {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/beat-shot-plan.ts')).href
  const script = `
    import { buildShotPlan } from '${moduleUrl}';
    const mkBeat = (id, text, speaker) => ({
      beatId: id, sceneId: 1, kind: 'dialogue', speaker, text, dialogueText: text, os: false, osCue: '',
      subjects: [speaker], participants: ['陆昭', '郑铎'], target: null, prop: null, emotion: null,
      cameraHint: null, vocalAction: null, events: 1, estimatedSeconds: 4, changes: [],
      sourceStart: 0, sourceEnd: 10, sourceRefs: [], keyBeat: false,
    });
    const b1 = mkBeat('b1', '陆昭：你这一发瞄背甲还是肚子？', '陆昭');
    const b2 = mkBeat('b2', '郑铎：瞄脚底碎石。', '郑铎');
    const sheet = {
      scenes: [{ sceneId: 1, label: 'S01', location: '坡脚', time: '落日',
        cast: ['陆昭', '郑铎'], screenLeft: '陆昭', screenRight: '郑铎', axisSide: 'A', beats: [b1, b2],
        spaceSource: 'explicit' }],
      beats: [b1, b2], sourceChars: [],
    };
    const withoutRules = buildShotPlan(sheet, {});
    const withRules = buildShotPlan(sheet, { sceneCoverageRules: {
      rules: [{ sceneLabel: 'S01', forbidden: ['ots'], preferred: ['master'], evidence: '不用 OTS' }],
      globalForbidden: ['ots'], sources: ['不用 OTS'],
    }});
    console.log(JSON.stringify({
      without: withoutRules.shots.map(s => s.function),
      with: withRules.shots.map(s => s.function),
      flags: withRules.shots.map(s => s.flags),
    }));
  `
  const tmp = path.join(root, '.tmp-p1-rule-test.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  let output
  try {
    output = execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
  const r = JSON.parse(output.trim().split('\n').at(-1))
  assert.ok(!r.with.includes('ots'), '禁 OTS 后不应产出 ots')
  assert.ok(r.with.every(fn => fn === 'master' || fn === 'two_shot'), '应降级为双人同框镜型')
})

test('ep10 真实 beatSheet：禁 OTS 规则把全片过肩镜归零且不新增门禁错误', () => {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/beat-shot-plan.ts')).href
  const rulesUrl = pathToFileURL(path.join(root, 'src/services/scene-coverage-rules.ts')).href
  const script = `
    import fs from 'node:fs';
    import { buildShotPlan, validateShotPlan } from '${moduleUrl}';
    import { deriveSceneCoverageRules } from '${rulesUrl}';
    const dbPath = 'F:/tmp_hb_snap.sqlite3';
    const Database = (await import('better-sqlite3')).default;
    const db = new Database(dbPath, { readonly: true });
    const v3 = JSON.parse(db.prepare('select plan_json from storyboard_v2_plans where id=75').get().plan_json);
    const d1 = JSON.parse(db.prepare('select plan_json from storyboard_v2_plans where id=70').get().plan_json);
    db.close();
    const sheet = v3.layers.beatSheet;
    const rules = deriveSceneCoverageRules(d1);
    const baseline = buildShotPlan(sheet, {});
    const applied = buildShotPlan(sheet, { sceneCoverageRules: rules });
    const validated = validateShotPlan(sheet, applied, { sceneCoverageRules: rules });
    const plain = validateShotPlan(sheet, baseline, {});
    console.log(JSON.stringify({
      baselineOts: baseline.shots.filter(s => s.function === 'ots').length,
      appliedOts: applied.shots.filter(s => s.function === 'ots').length,
      forced: applied.shots.filter(s => s.flags.includes('scene_coverage_forced')).length,
      allWide: applied.shots.filter(s => s.flags.includes('scene_coverage_forced')).every(s => s.camera.shotSize === 'wide'),
      baselineErrors: plain.gate.errorCount,
      appliedErrors: validated.gate.errorCount,
    }));
  `
  const tmp = path.join(root, '.tmp-ep10-coverage-test.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  let output
  try {
    output = execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
  const r = JSON.parse(output.trim().split('\n').at(-1))
  assert.ok(r.baselineOts > 0, 'ep10 基线应有 OTS')
  assert.equal(r.appliedOts, 0, '禁 OTS 规则后应归零')
  assert.equal(r.forced, r.baselineOts, '每个被降级的镜都应留痕')
  assert.ok(r.allWide, '降级镜景别应为 wide 双人同框')
  assert.equal(r.appliedErrors, r.baselineErrors, '规则不应新增门禁错误')
})
