/**
 * 落镜资产解析回归：同名主体记录不再抛「请先确认身份」硬错，
 * 由确定性规则选出一条，且输出可复现（同一输入永远同一结果）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const choiceUrl = pathToFileURL(path.join(root, 'src/services/plan-asset-choice.ts')).href

const stakeRows = [
  { id: 17, name: '标记桩', identityKey: 'asset-stake', imageUrl: 'static/projects/1/images/stake.png', finalPrompt: '旧桩定稿' },
  { id: 23, name: '标记桩', identityKey: 'asset-stake', assetState: '{"condition":"旧划痕"}' },
]
const cases = {
  '同名双记录无绑定': { rows: stakeRows, used: [], bound: [], name: '标记桩' },
  '同名双记录绑定指向无图状态': { rows: stakeRows, used: [], bound: [23], name: '标记桩' },
  '本集已关联状态记录时选已关联': {
    rows: [stakeRows[0], { ...stakeRows[1], imageUrl: 'state.png' }], used: [23], bound: [], name: '标记桩',
  },
  '跨类别绑定冲突': { rows: stakeRows, used: [], bound: [17, 23], name: '标记桩' },
  '绑定指向已删除记录时回退名字': { rows: stakeRows, used: [], bound: [999], name: '标记桩' },
  '不同主体同名时尊重绑定': {
    rows: [{ id: 31, name: '标记桩', identityKey: 'asset-A' }, { id: 32, name: '标记桩', identityKey: 'asset-B' }],
    used: [], bound: [32], name: '标记桩',
  },
  '近名匹配': {
    rows: [{ id: 8, name: '郑铎（老年）' }, { id: 9, name: '郑铎（青年）' }], used: [], bound: [], name: '郑铎',
  },
  '无任何匹配': { rows: stakeRows, used: [], bound: [], name: '望远镜' },
}

const tmp = path.join(here, `.tmp-plan-asset-${Date.now()}.ts`)
fs.writeFileSync(tmp, `
  import { choosePlanAsset } from '${choiceUrl}';
  const cases = ${JSON.stringify(cases)};
  const out = {};
  for (const [key, value] of Object.entries(cases)) {
    out[key] = choosePlanAsset(value.rows, new Set(value.used), value.bound, value.name);
  }
  console.log(JSON.stringify(out));
`, 'utf-8')
let results
try {
  results = JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 }))
} finally {
  fs.unlinkSync(tmp)
}

test('同名资产确定性选中带参考图的主体，不抛歧义', () => {
  assert.equal(results['同名双记录无绑定'].assetId, 17)
  assert.equal(results['同名双记录无绑定'].ambiguity, true)
  assert.match(results['同名双记录无绑定'].note, /无需人工确认/)
})

test('绑定指向状态记录时不覆盖本集已有参考图主体', () => {
  assert.equal(results['同名双记录绑定指向无图状态'].assetId, 17)
})

test('本集已关联的资产优先，即使它没有参考图', () => {
  assert.equal(results['本集已关联状态记录时选已关联'].assetId, 23)
})

test('跨类别冲突绑定与失效绑定都不再阻断落镜', () => {
  assert.equal(results['跨类别绑定冲突'].assetId, 17)
  assert.equal(results['绑定指向已删除记录时回退名字'].assetId, 17)
  assert.equal(results['绑定指向已删除记录时回退名字'].source, 'exact')
})

test('不同主体同名时尊重已确认绑定', () => {
  assert.equal(results['不同主体同名时尊重绑定'].assetId, 32)
})

test('近名与无匹配有确定结果', () => {
  assert.equal(results['近名匹配'].assetId, 8)
  assert.equal(results['近名匹配'].source, 'near')
  assert.equal(results['无任何匹配'].assetId, undefined)
  assert.equal(results['无任何匹配'].source, 'none')
})
