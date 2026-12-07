/**
 * 回归测试（方案阶段 3.1）：coverageLadder 存规则而不只是计数快照。
 *
 * 结构化 allowed/forbidden 优先于 coverageMode 散文解析 —— 导演显式写了的规则
 * 必须被代码直接读到，不再靠正则从自然语言猜。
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
  const rules = pathToFileURL(path.join(root, 'src/services/scene-coverage-rules.ts')).href
  const script = `
    import { autofixDirectorPlan } from '${auto}';
    import { deriveSceneCoverageRules } from '${rules}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-ladder-structured.ts')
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

test('autofix 写出的 coverageLadder 含 allowed/forbidden/insert', () => {
  if (!fs.existsSync(REAL_DB)) return
  const out = run(`
    ${LOAD}
    const fixed = autofixDirectorPlan('production', d1, { d0Plan: null });
    console.log(JSON.stringify({ ladder: fixed.coverageLadder }));
  `)
  const { ladder } = JSON.parse(out.trim().split('\n').at(-1))
  assert.ok(Array.isArray(ladder.allowed), '应有结构化 allowed')
  assert.ok(Array.isArray(ladder.forbidden), '应有结构化 forbidden')
  assert.equal(typeof ladder.insert, 'number', '应补 insert 计数')
  assert.ok(ladder.forbidden.includes('ots'), 'ep10 的「不用 OTS」应进结构化 forbidden')
})

test('结构化 forbidden 优先于散文解析', () => {
  if (!fs.existsSync(REAL_DB)) return
  const out = run(`
    ${LOAD}
    const fixed = autofixDirectorPlan('production', d1, { d0Plan: null });
    const explicit = {
      ...fixed,
      coverageMode: '',
      coverageLadder: { ...fixed.coverageLadder, forbidden: ['ots', 'reverse'], allowed: ['two_shot'] },
    };
    const r = deriveSceneCoverageRules({ document: { plan: explicit } });
    console.log(JSON.stringify({
      globalForbidden: r.globalForbidden,
      rule: r.rules.map((x) => ({ s: x.sceneLabel, f: x.forbidden, p: x.preferred })),
    }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.deepEqual(r.globalForbidden, ['ots', 'reverse'], '显式 forbidden 应直接生效')
  assert.equal(r.rule[0].s, '*', '无场次点名时应有全片兜底规则')
  assert.deepEqual(r.rule[0].p, ['two_shot'], '显式 allowed 应作为首选镜型')
})

test('结构化声明接受中英文写法，未识别项丢弃不猜', () => {
  const out = run(`
    const plan = { coverageLadder: { forbidden: ['过肩', 'reverse', '某种没听过的镜型'], allowed: ['双人同框'] }, coverageMode: '' };
    const r = deriveSceneCoverageRules({ document: { plan } });
    console.log(JSON.stringify({ forbidden: r.globalForbidden, preferred: r.rules[0]?.preferred || [] }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.ok(r.forbidden.includes('ots'), '「过肩」应归一化为 ots')
  assert.ok(r.forbidden.includes('reverse'))
  assert.ok(!r.forbidden.includes('某种没听过的镜型'), '未识别项不得被猜成某个镜型')
  assert.ok(r.preferred.includes('two_shot'), '「双人同框」应归一化为 two_shot')
})

test('系统兜底版写的 ots=0 不是导演禁令', () => {
  // 回归 ep14：buildD1Plan 按 D0 关键镜机械生成 coverageLadder（note 自述「由系统…生成」），
  // ots=0 被当成「本集不用反打」，于是 S03 一个正常的 reverse 镜被 P1-COVERAGE-01 判 error，
  // 整份分镜计划卡在 P1。系统默认值不能当艺术禁令用。
  const out = run(`
    const plan = {
      coverageMode: '对话段以 Master 承载',
      coverageLadder: { ots: 0, allowed: ['master'], forbidden: [], note: '由系统按已批准 D0 的关键镜头结构生成' },
      deliveryProvenance: { mode: 'deterministic_from_d0' },
    };
    const r = deriveSceneCoverageRules({ document: { plan } });
    console.log(JSON.stringify({ forbidden: r.globalForbidden, preferred: r.rules[0]?.preferred || [] }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.deepEqual(r.forbidden, [], '兜底版的 ots=0 不得变成全片禁用反打')
})

test('导演自己写的 ots=0 仍然生效', () => {
  const out = run(`
    const plan = { coverageMode: '', coverageLadder: { ots: 0 } };
    const r = deriveSceneCoverageRules({ document: { plan } });
    console.log(JSON.stringify({ forbidden: r.globalForbidden }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.ok(r.forbidden.includes('reverse'), '没有兜底痕迹时 ots=0 仍是导演禁令')
})
