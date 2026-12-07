import test from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
function run(code) {
  const m = pathToFileURL(path.join(root, 'src/services/shot-size-guard.ts')).href
  const script = `import { shotSizeLabel, resolveShotSize } from '${m}';\n${code}`
  const tmp = path.join(here, '.tmp-size-guard.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const cli = path.join(root, 'node_modules/tsx/dist/cli.mjs')
  try { return execFileSync(process.execPath, [cli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 }) }
  finally { fs.unlinkSync(tmp) }
}
test('景别防护：镜型不当景别，shot_size 优先', () => {
  const out = run(`console.log(JSON.stringify({
    master: shotSizeLabel('master'), ots: shotSizeLabel('ots'), insert: shotSizeLabel('insert'),
    wide: shotSizeLabel('wide'), mediumClose: shotSizeLabel('medium_close'),
    resolveMaster: resolveShotSize('master'), resolveWide: resolveShotSize('wide'),
    resolveFallback: resolveShotSize(null, 'medium'),
    resolveBadFallback: resolveShotSize(null, 'master'),
  }))`)
  const r = JSON.parse(out.trim().split('\n').at(-1))
  assert.equal(r.master, '', 'master 不是景别')
  assert.equal(r.ots, '')
  assert.equal(r.insert, '')
  assert.equal(r.wide, 'wide')
  assert.equal(r.mediumClose, 'medium_close')
  assert.equal(r.resolveMaster, '', '镜型不能回退成景别')
  assert.equal(r.resolveWide, 'wide')
  assert.equal(r.resolveFallback, 'medium')
  assert.equal(r.resolveBadFallback, '', 'fallback 里的镜型也要挡住')
})
test('首帧与视频提示词链路共用同一防护函数', () => {
  const opening = fs.readFileSync(path.join(root, 'src/services/storyboard-opening-frame.ts'), 'utf-8')
  const prompts = fs.readFileSync(path.join(root, 'src/services/video-prompts.ts'), 'utf-8')
  assert.ok(opening.includes("from './shot-size-guard.js'"), '首帧链路应引用公共防护')
  assert.ok(prompts.includes("resolveShotSize(storyboard.shotSize)"), '视频提示词链路应引用公共防护')
})
