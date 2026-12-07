/**
 * 回归测试（修复方案阶段 4.2）：D0→D1 迁移遗留的旧格式 Beat 引用（B8/B9）
 * 歧义时不得让用户去改 approved D1；系统降级为 warning + 确定性回退落镜并留痕。
 * 用 ep10 真实 plan 70/75 验证。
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
  const script = `import { buildDirectorShotMappings } from '${moduleUrl}';\n${code}`
  const tmp = path.join(here, '.tmp-legacy-beat-check.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const REAL_DB = 'F:/tmp_hb_snap.sqlite3'

test('ep10 旧格式 B8/B9 歧义降为 warning，SH6 仍确定性落镜', () => {
  if (!fs.existsSync(REAL_DB)) return // 无真实库快照时跳过（CI 环境）
  const output = runTs(`
    import Database from 'better-sqlite3';
    const db = new Database('${REAL_DB}', { readonly: true });
    const d1row = db.prepare('select * from storyboard_v2_plans where id=70').get();
    const v3row = db.prepare('select * from storyboard_v2_plans where id=75').get();
    db.close();
    const d1 = { id: d1row.id, version: d1row.version, plan_hash: d1row.plan_hash,
      document: JSON.parse(d1row.plan_json), episode_id: d1row.episode_id, episode_number: 1 };
    const v3 = JSON.parse(v3row.plan_json);
    const r = buildDirectorShotMappings(v3.layers.shotPlan, d1, v3.layers.beatSheet);
    const legacy = r.issues.filter(i => i.ruleId === 'D1-MAP-17');
    console.log(JSON.stringify({
      legacy: legacy.map(i => ({ severity: i.severity, mentionsLegacy: /旧格式/.test(i.message) })),
      sh6Mapped: r.mappings.some(m => m.directorShotId === 'D1-06-SH6'),
      sh6Applied: v3.layers.shotPlan.shots.some(s => (s.directorShotIds || []).includes('D1-06-SH6')),
    }));
  `)
  const r = JSON.parse(output.trim().split('\n').at(-1))
  assert.ok(r.legacy.length >= 2, 'ep10 应有 B8/B9 两条 D1-MAP-17')
  assert.ok(r.legacy.every(i => i.severity === 'warning' && i.mentionsLegacy), '旧格式引用应降为 warning 且留痕')
  assert.ok(r.sh6Mapped, 'SH6 应仍被映射（数据不丢弃）')
  assert.ok(r.sh6Applied, 'SH6 应仍应用导演机位')
})
