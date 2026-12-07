/**
 * 声音交付约束回归：
 * 视频生成阶段不允许模型自配音乐，也不允许没台词的角色动嘴。
 * 这两条必须同时存在于「落镜基线」与「提示词渲染补全」两个入口，
 * 否则旧镜（摄影稿覆盖了基线）仍然没有约束。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(here, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const applyUrl = pathToFileURL(path.join(here, 'src/services/storyboard-plan-apply.ts')).href

const tmp = path.join(here, 'tests', `.tmp-sound-negative-${Date.now()}.ts`)
fs.writeFileSync(tmp, `
  import { STORYBOARD_BASELINE_NEGATIVE_CONSTRAINTS } from '${applyUrl}';
  console.log(JSON.stringify(STORYBOARD_BASELINE_NEGATIVE_CONSTRAINTS));
`, 'utf-8')
let baseline
try {
  baseline = JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], { cwd: here, encoding: 'utf-8', timeout: 90000 }))
} finally {
  fs.unlinkSync(tmp)
}

test('落镜基线包含无音乐与闭嘴两条', () => {
  assert.match(baseline, /不得生成背景音乐、歌曲、旋律或配乐/)
  assert.match(baseline, /无台词的角色嘴齿闭合、不出声/)
})

test('渲染时会补全旧稿缺失的声音约束', () => {
  const src = fs.readFileSync(path.join(here, 'src/services/video-prompts.ts'), 'utf-8')
  assert.match(src, /function ensureSoundNegativeConstraints/, '必须有幂等补全函数')
  assert.match(src, /ensureSoundNegativeConstraints\(ensureAssetMentions\(/, 'finalizePromptText 必须调用它')
  assert.match(src, /SOUND_NEGATIVE_ITEMS/, '两条约束必须是常量，不能各写一遍')
})

test('摄影任务书要求把声音交付约束写进负面段', () => {
  const src = fs.readFileSync(path.join(here, 'src/services/video-prompts.ts'), 'utf-8')
  assert.match(src, /声音交付约束必须写进【负面约束】/, '任务书必须明示，否则摄影不敢写')
  assert.doesNotMatch(src, /不得写声音设计、BGM、环境声、音色或混音指令/, '旧的全面禁令会挡住无音乐约束')
})
