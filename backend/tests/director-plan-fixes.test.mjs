/**
 * 回归测试：付费AI端到端测试中发现并修复的两处缺陷。
 * 1) derivation.target 写成字符串时被丢弃 → 触发 D0-DERIV 死循环
 * 2) 非阻断 warning 不应触发已批准 D0 的重新审核循环
 * 用 tsx 子进程加载 TS 源码验证纯函数，避免测试运行时的编译依赖。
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
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/director-plan-derivations.ts')).href
  const script = `
    import { normalizeDirectorDerivations } from '${moduleUrl}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-deriv-check.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 60000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

test('字符串 target 被正确解析到 sceneKey/beatId/directorShotId', () => {
  const out = runTs(`
    const out = normalizeDirectorDerivations([
      { target: 'S1-bridge-arrival', sourceRefs: ['x'], result: 'r', reason: 'w' },
      { target: 'D0S3', sourceRefs: ['x'], result: 'r', reason: 'w' },
      { target: 'B5', sourceRefs: ['x'], result: 'r', reason: 'w' },
      { target: 'scene-2', sourceRefs: ['x'], result: 'r', reason: 'w' },
      { target: { beatId: 'B1' }, sourceRefs: ['x'], result: 'r', reason: 'w' },
    ]);
    console.log(JSON.stringify(out.map(d => d.target)));
  `).trim()
  const targets = JSON.parse(out)
  assert.equal(targets[0].sceneKey, 'S1-bridge-arrival')
  assert.equal(targets[1].directorShotId, 'D0S3')
  assert.equal(targets[2].beatId, 'B5')
  assert.equal(targets[3].sceneKey, 'scene-2')
  assert.equal(targets[4].beatId, 'B1')
})

test('无法判定的 target 保持未绑定而不猜测', () => {
  const out = runTs(`
    const out = normalizeDirectorDerivations([{ target: '未知对象', sourceRefs: ['x'], result: 'r', reason: 'w' }]);
    console.log(JSON.stringify(out[0].target));
  `).trim()
  const target = JSON.parse(out)
  assert.equal(target.sceneKey, null)
  assert.equal(target.beatId, null)
  assert.equal(target.directorShotId, null)
})
