/**
 * 回归测试（方案阶段 6 第 4 项）：合同校验收口到落库函数内部。
 *
 * 正常计划不得被误拦；字段缺失必须报错，不能静默落库让提示词写「未写」。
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
  const mod = pathToFileURL(path.join(root, 'src/services/shot-contract-validation.ts')).href
  const script = `
    import { validateShotContracts } from '${mod}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-shot-contract.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const cli = path.join(root, 'node_modules/tsx/dist/cli.mjs')
  try { return execFileSync(process.execPath, [cli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 }) }
  finally { fs.unlinkSync(tmp) }
}

test('字段完整的镜头合同零 issue', () => {
  const out = run(`
    const r = validateShotContracts([{
      shotId: 'S01-01', function: 'master', subject: '陆昭',
      shotSize: 'wide', angle: 'eye_level', movement: 'static',
      screenLeft: ['陆昭'], screenRight: ['郑铎'], axisSide: 'A', castOnScreen: ['陆昭'],
      durationIntent: 8, blockingStart: '陆昭半跪据枪', blockingEnd: '陆昭朝坡后喊',
    }]);
    console.log(JSON.stringify({ errors: r.errors.length, warnings: r.warnings.length }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.equal(r.errors, 0)
  assert.equal(r.warnings, 0)

test('insert/establishing/narration 镜允许无在场人物，但必须有主体', () => {
  const out = run(`
    const mk = (shotId, fn, subject) => ({
      shotId, function: fn, subject,
      shotSize: 'close_up', angle: 'high_angle', movement: 'static',
      screenLeft: [], screenRight: [], axisSide: null, castOnScreen: [],
      durationIntent: 2, blockingStart: 'x', blockingEnd: 'y',
    });
    const r = validateShotContracts([
      mk('S01-03', 'insert', '裂背兽'),
      mk('S02-05', 'insert', '关键动作细节'),
      mk('S03-01', 'establishing', '坡脚全景'),
      mk('S03-09', 'narration', '旁白'),
      mk('S03-10', 'insert', ''),
    ]);
    console.log(JSON.stringify({ errors: r.errors.map((e) => e.message) }));
  `)
  const { errors } = JSON.parse(out.trim().split('\n').at(-1))
  assert.equal(errors.length, 1, '只有缺主体的 insert 镜应报错')
  assert.match(errors[0], /S03-10/, '应指出缺主体的镜号')
  assert.ok(!errors.some(m => /S01-03|S02-05|S03-01|S03-09/.test(m)), '有主体的无人物镜不得被拦')
})
})

test('景别/角度/运镜/在场/时长缺失必须 error', () => {
  const out = run(`
    const r = validateShotContracts([{
      shotId: 'S01-02', shotSize: null, angle: '', movement: null,
      screenLeft: ['陆昭'], screenRight: ['郑铎'], axisSide: 'A', castOnScreen: [],
      durationIntent: 0, blockingStart: 'x', blockingEnd: 'y',
    }]);
    console.log(JSON.stringify({ fields: r.errors.map((e) => e.field) }));
  `)
  const { fields } = JSON.parse(out.trim().split('\n').at(-1))
  for (const field of ['shotSize', 'angle', 'movement', 'castOnScreen', 'durationIntent']) {
    assert.ok(fields.includes(field), `${field} 缺失必须是 error`)
  }
})

test('站位/轴线/动作缺失只 warning，不阻断落镜', () => {
  const out = run(`
    const r = validateShotContracts([{
      shotId: 'S01-03', shotSize: 'wide', angle: 'eye_level', movement: 'static',
      screenLeft: [], screenRight: [], axisSide: null, castOnScreen: ['陆昭'],
      durationIntent: 8, blockingStart: '', blockingEnd: '',
    }]);
    console.log(JSON.stringify({ errors: r.errors.length, warnFields: r.warnings.map((w) => w.field) }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.equal(r.errors, 0, '非阻断项不得变成 error')
  assert.ok(r.warnFields.includes('screenLeft/screenRight'))
  assert.ok(r.warnFields.includes('axisSide'))
  assert.ok(r.warnFields.includes('blocking'))
})

test('落镜函数内部已接校验（收口，不依赖调用方）', () => {
  const src = fs.readFileSync(path.join(root, 'src/services/storyboard-plan-apply.ts'), 'utf-8')
  assert.ok(src.includes('validateShotContracts('), '落镜事务内应调用合同校验')
  assert.ok(/分镜合同不完整，无法落镜/.test(src), '校验失败应抛出可读原因')
})
