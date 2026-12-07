/**
 * 架构级回归：剪辑 AI 只决定相对顺序，镜头集合完整性由服务端归位保证，
 * 不允许因为模型漏镜/重复而让整条分镜计划链路卡死。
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
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

function moduleUrl(relative) {
  return pathToFileURL(path.join(root, relative)).href
}

function runTs(script) {
  const tmp = path.join(here, `.tmp-order-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 60000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

function runWithDb(body) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-crew-order-'))
  const dbPath = path.join(tmpDir, 'test.sqlite3')
  const script = `
    process.env.SQLITE_PATH = ${JSON.stringify(dbPath)};
    process.env.HUOBAO_TEST_CLOSE_HOOK = '1';
    const { normalizeShotOrder } = await import(${JSON.stringify(moduleUrl('src/services/crew-plan-automation.ts'))});
    ${body}
  `
  return runTs(script).trim()
}

test('剪辑顺序漏镜时按计划位次补回，不改变已有相对顺序', () => {
  const output = runWithDb(`
    const shots = ['S01-01','S01-02','S01-03','S01-04','S02-01'];
    const result = normalizeShotOrder(['S01-01','S01-03','S02-01'], shots);
    console.log(JSON.stringify(result));
  `)
  const result = JSON.parse(output)
  assert.deepEqual(result.order, ['S01-01', 'S01-02', 'S01-03', 'S01-04', 'S02-01'])
  assert.equal(result.adjusted, true)
})

test('剪辑顺序含未知镜与重复镜时剔除，保留首次出现', () => {
  const output = runWithDb(`
    const shots = ['S01-01','S01-02','S01-03'];
    const result = normalizeShotOrder(['S01-02','S99-09','S01-01','S01-02','S01-03'], shots);
    console.log(JSON.stringify(result));
  `)
  const result = JSON.parse(output)
  assert.deepEqual(result.order, ['S01-02', 'S01-01', 'S01-03'])
  assert.equal(result.adjusted, true)
})

test('剪辑顺序完全无关时退回计划顺序，保证计划可继续', () => {
  const output = runWithDb(`
    const shots = ['S01-01','S01-02'];
    const result = normalizeShotOrder(['X-1','X-2'], shots);
    console.log(JSON.stringify(result));
  `)
  const result = JSON.parse(output)
  assert.deepEqual(result.order, ['S01-01', 'S01-02'])
  assert.equal(result.adjusted, true)
})

test('剪辑顺序本来就完整时不产生任何改动', () => {
  const output = runWithDb(`
    const shots = ['S01-01','S01-02','S01-03'];
    const result = normalizeShotOrder(['S01-02','S01-03','S01-01'], shots);
    console.log(JSON.stringify(result));
  `)
  const result = JSON.parse(output)
  assert.deepEqual(result.order, ['S01-02', 'S01-03', 'S01-01'])
  assert.equal(result.adjusted, false)
})
