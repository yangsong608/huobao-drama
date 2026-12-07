/**
 * 回归测试：D1/D0 漏写 coverageMode 时，系统从关键镜 coverage 确定性补齐场次规则，
 * 不让「无调度声明 → OTS 不被拦」的缺口出现。不新增创作选择，只归纳已写事实。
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
  const tmp = path.join(here, '.tmp-mode-fallback.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const cli = path.join(root, 'node_modules/tsx/dist/cli.mjs')
  try { return execFileSync(process.execPath, [cli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 }) }
  finally { fs.unlinkSync(tmp) }
}
test('D1/D0 都漏写 coverageMode 时系统从关键镜归纳出禁 OTS 声明', () => {
  if (!fs.existsSync(REAL_DB)) return
  const out = run(`
    import Database from 'better-sqlite3';
    const db = new Database('${REAL_DB}', { readonly: true });
    const d1 = JSON.parse(db.prepare('select plan_json from storyboard_v2_plans where id=70').get().plan_json).plan;
    db.close();
    const bare = { ...d1, coverageMode: '' };
    const fixed = autofixDirectorPlan('production', bare, { d0Plan: { plan: { ...bare, coverageMode: '' } } });
    const rules = deriveSceneCoverageRules({ document: { plan: fixed } });
    console.log(JSON.stringify({
      mode: String(fixed.coverageMode || ''),
      forbidden: rules.globalForbidden,
    }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.ok(r.mode.includes('不用 OTS'), '应从关键镜 coverage 归纳出禁 OTS 声明')
  assert.ok(r.forbidden.includes('ots'), '派生规则应禁 OTS')
})

test('D1 有 coverageMode 时优先保留，不被归纳覆盖', () => {
  if (!fs.existsSync(REAL_DB)) return
  const out = run(`
    import Database from 'better-sqlite3';
    const db = new Database('${REAL_DB}', { readonly: true });
    const d1 = JSON.parse(db.prepare('select plan_json from storyboard_v2_plans where id=70').get().plan_json).plan;
    db.close();
    const custom = { ...d1, coverageMode: '本集允许 OTS 做正反打。' };
    const fixed = autofixDirectorPlan('production', custom, { d0Plan: { plan: d1 } });
    console.log(JSON.stringify({ mode: String(fixed.coverageMode || '') }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.equal(r.mode, '本集允许 OTS 做正反打。', '显式声明应优先')
})
