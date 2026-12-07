/**
 * 回归测试（修复方案阶段 4.1）：兜底 D1（deterministic_from_d0）不得空壳——
 * 必须用阶段 1 修好的解析器从 coverage 文本确定性填出 shotSize/angle/camera。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const REAL_DB = 'F:/tmp_hb_snap.sqlite3'

function runTs(code) {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/director-legacy-migration.ts')).href
  const script = `import { buildD1Plan } from '${moduleUrl}';\n${code}`
  const tmp = path.join(here, '.tmp-fallback-structured.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

test('ep10 兜底 D1 的 7 个关键镜头全部填出结构化机位字段', () => {
  if (!fs.existsSync(REAL_DB)) return
  const output = runTs(`
    import Database from 'better-sqlite3';
    const db = new Database('${REAL_DB}', { readonly: true });
    const row = db.prepare('select * from storyboard_v2_plans where id=69').get();
    db.close();
    const view = { id: row.id, version: row.version, plan_hash: row.plan_hash,
      document: JSON.parse(row.plan_json), episode_id: row.episode_id };
    const d1 = buildD1Plan(view);
    console.log(JSON.stringify({
      shots: d1.keyShots.map(k => ({ id: k.directorShotId, size: k.shotSize, angle: k.angle,
        mv: k.camera?.movement, covSize: k.coverage?.shotSize })),
      ladder: d1.coverageLadder,
    }));
  `)
  const r = JSON.parse(output.trim().split('\n').at(-1))
  assert.equal(r.shots.length, 7, 'D1 应有 7 个关键镜头')
  assert.ok(r.shots.every(s => s.size && s.angle && s.mv), '每个关键镜头都应有景别/角度/运镜')
  assert.ok(r.shots.every(s => s.covSize === s.size), 'coverage 结构化字段与顶层一致')
  const sh1 = r.shots.find(s => s.id === 'D1-01-SH1')
  assert.deepEqual([sh1.size, sh1.angle, sh1.mv], ['wide', 'eye_level', 'static'], 'SH1 应从文本正确解析')
  const sh5 = r.shots.find(s => s.id === 'D1-05-SH5')
  assert.equal(sh5.size, 'medium', 'two_shot 应解析为 medium，不能被散文「特写」污染')
  assert.ok(r.ladder.establishing > 0 && r.ladder.master > 0, 'coverageLadder 应反映真实分布')
})

test('D1 解析器认识 two_shot 前缀，不被散文里的「特写」翻转', () => {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/director-coverage-contract.ts')).href
  const script = `
    import { directorShotSizeOf } from '${moduleUrl}';
    console.log(JSON.stringify({
      twoShot: directorShotSizeOf('two_shot / eye_level / static 坡脚兽尸旁；insert 特写核'),
      plain: directorShotSizeOf('双人同框（陆昭画左、郑铎画右）'),
    }));
  `
  const tmp = path.join(here, '.tmp-two-shot-check.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  let output
  try {
    output = execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
  const r = JSON.parse(output.trim().split('\n').at(-1))
  assert.equal(r.twoShot, 'medium', 'two_shot 前缀应为 medium')
  assert.equal(r.plain, 'medium', '双人同框应为 medium')
})
