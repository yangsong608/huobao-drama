/**
 * 同场切镜承接判定回归。
 *
 * 规则：只有同场、上一镜有成片、本镜没有首帧、参考图还有空位时，
 * 才把上一镜末帧作为普通参考图带进来；换场、无成片、已有首帧、位满都不带。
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
const ruleUrl = pathToFileURL(path.join(root, 'src/services/previous-shot-reference-rule.ts')).href

const baseInput = {
  currentSceneId: 1,
  previousSceneId: 1,
  previousVideoUrl: 'static/projects/1/videos/task-1.mp4',
  currentFirstFrame: null,
  referenceCount: 3,
  referenceLimit: 9,
  alreadyBound: false,
}

function decide(overrides) {
  const tmp = path.join(here, `.tmp-prev-ref-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
  fs.writeFileSync(tmp, `
    import { decidePreviousShotReference } from '${ruleUrl}';
    console.log(JSON.stringify(decidePreviousShotReference(${JSON.stringify({ ...baseInput, ...overrides })})));
  `, 'utf-8')
  try {
    return JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 }))
  } finally {
    fs.unlinkSync(tmp)
  }
}

test('同场、上一镜有成片、无首帧、有空位 → 带上一镜末帧', () => {
  const result = decide({})
  assert.equal(result.attach, true)
  assert.match(result.reason, /同场/)
})

test('换场 → 不带', () => {
  const result = decide({ currentSceneId: 2 })
  assert.equal(result.attach, false)
  assert.match(result.reason, /不同场/)
})

test('上一镜没有成片 → 不带，说明等出片', () => {
  const result = decide({ previousVideoUrl: null })
  assert.equal(result.attach, false)
  assert.match(result.reason, /还没有成片/)
})

test('本镜已有首帧 → 不带，首帧已承担构图', () => {
  const result = decide({ currentFirstFrame: 'static/frames/first.jpg' })
  assert.equal(result.attach, false)
  assert.match(result.reason, /已有首帧/)
})

test('参考图位已满 → 不带，说明占满', () => {
  const result = decide({ referenceCount: 9 })
  assert.equal(result.attach, false)
  assert.match(result.reason, /占满/)
})

test('场景缺信息 → 不带，避免空场次误判成同场', () => {
  const result = decide({ currentSceneId: null, previousSceneId: null })
  assert.equal(result.attach, false)
})
