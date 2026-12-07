/**
 * 回归测试（方案阶段 4.2）：D1 旧格式 Beat 引用由系统解析后写回 D1，不让用户改 D1。
 *
 * 可解析的引用写回后重算不再报 D1-MAP-17；真歧义（多个候选）保持 warning 不猜。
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
  const map = pathToFileURL(path.join(root, 'src/services/director-shot-map.ts')).href
  const script = `
    import { buildDirectorShotMappings } from '${map}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-beat-writeback-test.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const cli = path.join(root, 'node_modules/tsx/dist/cli.mjs')
  try { return execFileSync(process.execPath, [cli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 }) }
  finally { fs.unlinkSync(tmp) }
}

const LOAD = `
  import Database from 'better-sqlite3';
  const db = new Database('${REAL_DB}', { readonly: true });
  const d1row = db.prepare('select * from storyboard_v2_plans where id=70').get();
  const v3row = db.prepare('select * from storyboard_v2_plans where id=75').get();
  db.close();
  const d1 = { id: d1row.id, version: d1row.version, plan_hash: d1row.plan_hash, document: JSON.parse(d1row.plan_json), episode_id: d1row.episode_id, episode_number: 1 };
  const v3 = JSON.parse(v3row.plan_json);
`

test('可解析的旧 Beat 引用被写回本集 V3 Beat ID，重算不再产生 rewrite', () => {
  if (!fs.existsSync(REAL_DB)) return
  const out = run(`
    ${LOAD}
    const r1 = buildDirectorShotMappings(structuredClone(v3.layers.shotPlan), d1, v3.layers.beatSheet);
    const first = r1.beatRewrites.length;
    for (const w of r1.beatRewrites) {
      const shot = d1.document.plan.keyShots.find((k) => k.directorShotId === w.directorShotId);
      if (shot) shot.beatIds = [...w.to];
    }
    const r2 = buildDirectorShotMappings(structuredClone(v3.layers.shotPlan), d1, v3.layers.beatSheet);
    console.log(JSON.stringify({
      first,
      second: r2.beatRewrites.length,
      sample: r1.beatRewrites.slice(0, 2).map((w) => ({ id: w.directorShotId, from: w.from, to: w.to })),
    }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.ok(r.first > 0, 'ep10 的旧格式引用应产生写回项')
  assert.equal(r.second, 0, '写回后重算不应再产生写回项（幂等）')
  assert.ok(r.sample[0].from.some(id => /^B\d+$/.test(id)), '原引用应是旧格式 B\\d+')
  assert.ok(r.sample[0].to.every(id => id.startsWith('beat-')), '写回值应是本集 V3 Beat ID')
})

test('真歧义引用不写回，保持 warning 与确定性回退', () => {
  if (!fs.existsSync(REAL_DB)) return
  const out = run(`
    ${LOAD}
    const r = buildDirectorShotMappings(structuredClone(v3.layers.shotPlan), d1, v3.layers.beatSheet);
    const sh6 = r.beatRewrites.find((w) => w.directorShotId === 'D1-06-SH6');
    const issues = r.issues.filter((i) => i.ruleId === 'D1-MAP-17' && i.shotIds.includes('D1-06-SH6'));
    console.log(JSON.stringify({
      rewritten: Boolean(sh6),
      severity: issues[0]?.severity || null,
    }));
  `)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.equal(r.rewritten, false, '歧义引用不得写回（猜错会绑错 Beat）')
  assert.equal(r.severity, 'warning', '歧义保持 warning + 确定性回退')
})
