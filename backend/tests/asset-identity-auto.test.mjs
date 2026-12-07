/**
 * 回归测试：资产身份不再要求用户确认。
 * 同项目、同类别、同名主体必须自动归到同一身份：
 * 持久状态一致或只有临时痕迹 → 复用；持久状态不同 → 建同一主体的关联状态；
 * 同名但类别不同 → 才另立身份。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

function runTs(code) {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/asset-resolution.ts')).href
  const script = `
    import { decideAssetIdentity, durableStateKey } from '${moduleUrl}';
    const out = await (async () => { ${code} })();
    console.log(JSON.stringify(out));
  `
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-identity-'))
  // 临时脚本必须放在 backend 内：node 按最近的 package.json 决定 ESM，
  // 放系统临时目录会被当成 CJS，遇到 db/index.ts 的 top-level await 直接失败。
  const tmp = path.join(here, `.tmp-identity-${path.basename(tmpDir)}.ts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    const stdout = execFileSync(process.execPath, [tsxCli, tmp], {
      cwd: root,
      encoding: 'utf-8',
      timeout: 90000,
      env: { ...process.env, SQLITE_PATH: path.join(tmpDir, 'identity.sqlite3') },
    })
    return JSON.parse(stdout.trim().split('\n').pop())
  } finally {
    fs.unlinkSync(tmp)
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

const candidate = (id, extra = {}) => ({
  id,
  name: '半枚兽核',
  type: '物品/关键物证',
  identityKey: 'asset-same-subject',
  assetState: '{}',
  imageUrl: id === 1 ? 'img.png' : null,
  deletedAt: null,
  ...extra,
})

test('同名单候选且本次没有状态：复用已有身份', () => {
  const decision = runTs(`
    return decideAssetIdentity({
      kind: 'items',
      incoming: { name: '半枚兽核', type: '物品/关键物证' },
      candidateDetails: [${JSON.stringify(candidate(1))}],
    });
  `)
  assert.equal(decision.command, 'reuse')
  assert.equal(decision.assetId, 1)
})

test('同一身份键下已有同状态记录：复用那条状态而不是新建', () => {
  const decision = runTs(`
    return decideAssetIdentity({
      kind: 'items',
      incoming: { name: '半枚兽核', type: '物品/关键物证', state: { condition: '战损' } },
      candidateDetails: [
        ${JSON.stringify(candidate(1))},
        ${JSON.stringify(candidate(2, { imageUrl: null, assetState: '{"condition":"战损"}' }))},
      ],
    });
  `)
  assert.equal(decision.command, 'reuse')
  assert.equal(decision.assetId, 2)
})

test('持久状态不同：作为同一主体的新状态保存，不新建主体', () => {
  const decision = runTs(`
    return decideAssetIdentity({
      kind: 'items',
      incoming: { name: '半枚兽核', type: '物品/关键物证', state: { condition: '战损' } },
      candidateDetails: [${JSON.stringify(candidate(1))}],
    });
  `)
  assert.equal(decision.command, 'create')
  assert.equal(decision.parentAssetId, 1)
  assert.equal(decision.assetId, undefined)
})

test('只有临时使用痕迹（沾土/抹过）不另建状态', () => {
  const decision = runTs(`
    return decideAssetIdentity({
      kind: 'items',
      incoming: { name: '半枚兽核', type: '物品/关键物证', state: { condition: '镜筒沾土，被袖口抹过一圈' } },
      candidateDetails: [${JSON.stringify(candidate(1))}],
    });
  `)
  assert.equal(decision.command, 'reuse')
  assert.equal(decision.assetId, 1)
})

test('类型细分写法变化（观测器械/工具）仍是同一主体，不新建重复条目', () => {
  const decision = runTs(`
    return decideAssetIdentity({
      kind: 'items',
      incoming: { name: '半枚兽核', type: '物品/工具' },
      candidateDetails: [${JSON.stringify(candidate(1))}],
    });
  `)
  assert.equal(decision.command, 'reuse')
  assert.equal(decision.assetId, 1)
})

test('没有候选：返回 null，由调用方按新身份处理', () => {
  const decision = runTs(`
    return decideAssetIdentity({ kind: 'items', incoming: { name: '半枚兽核' }, candidateDetails: [] });
  `)
  assert.equal(decision, null)
})

test('持久状态键忽略临时痕迹，保留结构性状态', () => {
  const keys = runTs(`
    return {
      transient: durableStateKey({ state: { condition: '枪身沾土' } }, 'items'),
      durable: durableStateKey({ state: { condition: '战损' } }, 'items'),
    };
  `)
  assert.equal(keys.transient, '[]')
  assert.equal(keys.durable, '[["condition","战损"]]')
})
