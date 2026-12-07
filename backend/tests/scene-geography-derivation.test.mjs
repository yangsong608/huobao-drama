import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(here)

function loadDerivation() {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/scene-geography-derivation.ts')).href
  const script = `
    import Database from 'better-sqlite3';
    import { deriveSceneGeography } from '${moduleUrl}';
    const db = new Database('F:/tmp_hb_snap.sqlite3', { readonly: true });
    const d1 = JSON.parse(db.prepare('select plan_json from storyboard_v2_plans where id=70').get().plan_json).plan;
    const v3 = JSON.parse(db.prepare('select plan_json from storyboard_v2_plans where id=75').get().plan_json);
    db.close();
    const s = v3.layers.shotPlan.scenes[0];
    const key = s.label.replace('S0', 'S');
    const blocks = d1.keyShots.filter(k => k.sceneKey === key).map(k => k.blocking);
    console.log(JSON.stringify(deriveSceneGeography(s, blocks)));
  `
  const tmp = path.join(root, '.tmp-geo-test.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    const output = execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
    return JSON.parse(output.trim().split('\n').at(-1))
  } finally {
    fs.unlinkSync(tmp)
  }
}

test('ep10 S01 地理卡派生：地标去重、距词翻译为画高比例', () => {
  const geo = loadDerivation()
  assert.ok(geo.layout.includes('缓冲带'), 'layout 应含场景位置')
  const names = geo.landmarks.map(l => l.name)
  assert.deepEqual(new Set(names).size, names.length, '地标应去重')
  assert.ok(names.includes('断水泥板'), '应识别断水泥板')
  assert.ok(names.includes('标记桩'), '应识别标记桩')
  const board = geo.landmarks.find(l => l.name === '断水泥板')
  assert.equal(board.distance, 'far', '三十步应判为远景')
  assert.ok(board.figureRatio.includes('1/6'), '远景应给出可拍画高比例')
  assert.ok(geo.promptLandmarks.some(l => l.side.includes('1/6')), '提示词地标应含距离翻译')
  assert.ok(geo.axisLine, '轴线应有值')
})

test('无 blocking 时只从 location 派生，不注入新地标', () => {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/scene-geography-derivation.ts')).href
  const script = `
    import { deriveSceneGeography } from '${moduleUrl}';
    console.log(JSON.stringify(deriveSceneGeography({ location: '空旷荒原', screenLeft: null, screenRight: null, axisSide: null }, [])));
  `
  const tmp = path.join(root, '.tmp-geo-empty.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  let output
  try {
    output = execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
  const geo = JSON.parse(output.trim().split('\n').at(-1))
  assert.deepEqual(geo.landmarks, [], '没写地标时不应凭空生成')
  assert.ok(geo.layout.includes('空旷荒原'))
})
