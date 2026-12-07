/**
 * 剪辑层必须收口单镜时长上限。
 *
 * 真实故障（ep14 落镜后实测）：D1 按节拍秒数校验 ≤15 秒并通过，但剪辑层
 * `duration = 内容秒数 + 尾帧保持(hold)` 又加回 0.3–0.8 秒，落库变成 15.1 / 15.6 秒，
 * 出片时再被模型上限拦一次。剪辑层是**最终时长**的唯一口径，就必须由它来收口。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, unlinkSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

const editorialModule = pathToFileURL(path.join(root, 'src/services/editorial-plan.ts')).href

const script = `
import { buildEditorialPlan } from ${JSON.stringify(editorialModule)}

const beat = (id, seconds) => ({
  beatId: id, kind: 'action', text: id, speaker: '', subjects: [], participants: [],
  estimatedSeconds: seconds, prop: null, os: false, target: null, dialogueText: '',
})
const sheet = {
  sourceChars: 10,
  scenes: [{ sceneId: 1, label: 'S01', location: '街道', cast: ['吕树'], beats: [beat('b1', 15)] }],
  beats: [beat('b1', 15)],
}
const makeShot = (intent) => ({
  shotId: 'S01-01', sceneId: 1, sceneLabel: 'S01', beatIds: ['b1'],
  function: 'reaction', camera: { shotSize: 'medium_close', angle: 'eye_level', movement: 'static' },
  subject: '吕树', durationIntent: intent, flags: [],
  speakers: [], castOnScreen: [], castOffScreen: [], props: [],
})
const shotPlan = (intent) => ({
  version: 3,
  scenes: [{ sceneId: 1, label: 'S01', shots: ['S01-01'] }],
  shots: [makeShot(intent)],
})
// 不传上限（走默认 15）：reaction 的 hold 是 0.8 秒
const atLimit = buildEditorialPlan(sheet, shotPlan(15), {}).shots[0].durationSeconds
const nearLimit = buildEditorialPlan(sheet, shotPlan(14.5), {}).shots[0].durationSeconds
// 显式放宽上限时不该被压（上限来自 P1 配置，不是写死）
const relaxed = buildEditorialPlan(sheet, shotPlan(15), { maxShotSeconds: 20 }).shots[0].durationSeconds
console.log(JSON.stringify({ atLimit, nearLimit, relaxed }))
`

const tmpFile = path.join(root, 'tests', '.tmp-editorial-cap.ts')
writeFileSync(tmpFile, script, 'utf8')
let results
try {
  const stdout = execFileSync(process.execPath, [tsxCli, tmpFile], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  results = JSON.parse(stdout.trim().split('\n').pop())
} finally {
  try { unlinkSync(tmpFile) } catch { /* 清理失败不影响断言 */ }
}

test('内容秒数已到上限时，尾帧保持不得把它顶过上限', () => {
  assert.equal(results.atLimit, 15, '15 秒 + reaction 的 0.8 秒保持，必须收口在 15')
})

test('接近上限时同样收口（14.5 + 0.8 = 15.3 → 15）', () => {
  assert.equal(results.nearLimit, 15)
})

test('上限来自 P1 配置，放宽时按放宽值走', () => {
  assert.equal(results.relaxed, 15.8, '显式给 20 秒上限时保持原有 15.8，说明不是写死 15')
})
