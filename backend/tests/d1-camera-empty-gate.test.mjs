/**
 * 回归测试（方案阶段 4.1）：D1 结构化机位字段不得因「字段为空」静默通过。
 *
 * - 只写 coverage 散文、结构化字段留空 → 系统用解析器确定性补齐，门禁零告警；
 * - coverage 完全为空、自愈也补不出 → 门禁必须产生 issue，不能放行空壳计划。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const REAL_DB = 'F:/tmp_hb_snap.sqlite3'

function run(code) {
  const auto = pathToFileURL(path.join(root, 'src/services/director-plan-autofix.ts')).href
  const plan = pathToFileURL(path.join(root, 'src/services/director-plan.ts')).href
  const script = `
    import { autofixDirectorPlan } from '${auto}';
    import { validateDirectorPlan } from '${plan}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-d1-camera-empty.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const cli = path.join(root, 'node_modules/tsx/dist/cli.mjs')
  try { return execFileSync(process.execPath, [cli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 }) }
  finally { fs.unlinkSync(tmp) }
}

const LOAD = `
  import Database from 'better-sqlite3';
  const db = new Database('${REAL_DB}', { readonly: true });
  const d1 = JSON.parse(db.prepare('select plan_json from storyboard_v2_plans where id=70').get().plan_json).plan;
  db.close();
`

test('只写 coverage 散文时系统确定性补齐结构化机位', () => {
  if (!fs.existsSync(REAL_DB)) return
  const out = run(`
    ${LOAD}
    const proseOnly = { ...d1, keyShots: d1.keyShots.map((k) => ({
      ...k, shotSize: null, angle: null, camera: null,
      coverage: typeof k.coverage === 'string' ? k.coverage : (k.coverage?.text || ''),
    })) };
    const fixed = autofixDirectorPlan('production', proseOnly, { d0Plan: null });
    console.log(JSON.stringify({
      allFilled: fixed.keyShots.every((k) => k.shotSize && k.angle && k.camera?.movement),
      sample: fixed.keyShots.slice(0, 2).map((k) => ({ id: k.directorShotId, size: k.shotSize, angle: k.angle, mv: k.camera?.movement })),
    }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.equal(r.allFilled, true, '散文 coverage 应被解析器补出结构化机位')
  assert.equal(r.sample[0].angle, 'eye_level', '平视应被正确解析（旧解析器会丢成 null）')
})

test('coverage 全空、自愈补不出时门禁必须报 issue，不得零告警通过', () => {
  if (!fs.existsSync(REAL_DB)) return
  const out = run(`
    ${LOAD}
    const empty = { ...d1, keyShots: d1.keyShots.map((k) => ({ ...k, shotSize: null, angle: null, camera: null, coverage: '' })) };
    const fixed = autofixDirectorPlan('production', empty, { d0Plan: null });
    const v = validateDirectorPlan('production', fixed, {});
    console.log(JSON.stringify({
      cameraIssues: v.issues.filter((i) => i.ruleId === 'D1-SHOT-CAMERA').length,
      gate: v.gate,
    }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.ok(r.cameraIssues > 0, '空字段必须产生 issue，不能静默通过')
  assert.equal(r.gate.passed, false, '空壳计划不得通过门禁')
})
