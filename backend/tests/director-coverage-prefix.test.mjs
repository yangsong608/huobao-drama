/**
 * 回归测试（修复方案阶段 1.1/1.2）：D1 解析器只读结构化前缀，散文不参与机位判定。
 *
 * 验收基线（方案第 3 节）：ep10 五条真实 coverage 文本 1/5 → 5/5；
 * 否定句「不切单人近景 / 避免过肩 / 不用特写」不得污染机位。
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
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/director-coverage-contract.ts')).href
  const script = `
    import { parseDirectorCoverageSteps, directorShotSizeOf, directorAngleOf, directorMovementOf } from '${moduleUrl}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-coverage-prefix-check.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const EP10_CASES = [
  ['D1-01-SH1', 'wide / eye_level / static；坡脚断水泥板后陆昭半跪在画左近处，坡后三十步标记桩与郑铎在画右远处，中间是整片碎石坡与斜影。', 'wide', 'eye_level', 'static'],
  ['D1-02-SH2', 'wide / eye_level / static 双人同框（陆昭画左近、郑铎画右远）；不切单人近景藏距离。', 'wide', 'eye_level', 'static'],
  ['D1-03-SH3', 'medium / low_angle / static 从坡脚侧后看兽前爪与碎石堆；随后 insert 特写枪口与炸开的土尘。', 'medium', 'low_angle', 'static'],
  ['D1-04-SH4', 'medium / eye_level / static 兽尸与陆昭同框；insert 特写弹孔卡在缝口、离发亮边缘一指宽。', 'medium', 'eye_level', 'static'],
  ['D1-06-SH6', 'wide / eye_level / static 沟沿拖尸终点、桩根油灯、缓冲带方向三者同框；车灯扫来时用 pull_back 交代距离与逼近。', 'wide', 'eye_level', 'static'],
]

test('ep10 五条真实 coverage 文本解析正确', () => {
  const casesJson = JSON.stringify(EP10_CASES)
  const output = runTs(`
    const cases = ${casesJson};
    console.log(JSON.stringify(cases.map(([id, text]) => {
      const steps = parseDirectorCoverageSteps(text);
      const step = steps[0] || {};
      return { id, size: step.shotSize, angle: step.angle, movement: step.movement };
    })));
  `)
  const results = JSON.parse(output.trim().split('\n').at(-1))
  for (let i = 0; i < EP10_CASES.length; i += 1) {
    const [id, , size, angle, movement] = EP10_CASES[i]
    const r = results[i]
    assert.equal(r.size, size, `${id} 景别应为 ${size}，实为 ${r.size}`)
    assert.equal(r.angle, angle, `${id} 角度应为 ${angle}，实为 ${r.angle}`)
    assert.equal(r.movement, movement, `${id} 运镜应为 ${movement}，实为 ${r.movement}`)
  }
})

test('否定句与散文不污染结构化前缀', () => {
  const cases = [
    ['wide / eye_level / static 双人同框；不切单人近景藏距离', 'wide', 'over_shoulder'],
    ['medium / eye_level / static；避免过肩机位，保持双人同框', 'medium', 'over_shoulder'],
    ['medium / eye_level / static；不用特写，保持中景', 'medium', 'close_up'],
  ]
  const output = runTs(`
    const cases = ${JSON.stringify(cases)};
    console.log(JSON.stringify(cases.map(([text]) => {
      const steps = parseDirectorCoverageSteps(text);
      const s = steps[0] || {};
      return { size: s.shotSize, angle: s.angle, movement: s.movement };
    })));
  `)
  const results = JSON.parse(output.trim().split('\n').at(-1))
  for (let i = 0; i < cases.length; i += 1) {
    const [, size, forbidden] = cases[i]
    const r = results[i]
    assert.equal(r.size, size, `用例 ${i} 景别不应被否定句污染：${r.size}`)
    if (forbidden === 'over_shoulder') assert.notEqual(r.angle, 'over_shoulder', '「避免过肩」不应产生 over_shoulder')
    if (forbidden === 'close_up') assert.notEqual(r.size, 'close_up', '「不用特写」不应产生 close_up')
  }
})


test('结构化 coverage 字段优先，缺失字段逐字段回退文本', () => {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/director-shot-hints.ts')).href
  const script = `
    import { parseDirectorShotHints } from '${moduleUrl}';
    const cast = ['陆昭', '郑铎'];
    const pick = (x) => ({ size: x.shotSize, angle: x.angle, movement: x.movement });
    console.log(JSON.stringify({
      both: pick(parseDirectorShotHints({ coverage: { shotSize: 'wide', angle: 'low_angle', movement: 'pull_back' }, blocking: '' }, cast)),
      partial: pick(parseDirectorShotHints({ coverage: { shotSize: 'wide', angle: null, movement: null, text: 'wide / eye_level / static 双人同框' }, blocking: '' }, cast)),
      textOnly: pick(parseDirectorShotHints({ coverage: 'medium / eye_level / static 双人同框；不切单人近景', blocking: '' }, cast)),
    }));
  `
  const tmp = path.join(here, '.tmp-struct-priority-check.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  let output
  try {
    output = execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
  const r = JSON.parse(output.trim().split('\n').at(-1))
  assert.deepEqual(r.both, { size: 'wide', angle: 'low_angle', movement: 'pull_back' }, '结构化字段优先')
  assert.equal(r.partial.size, 'wide', '结构化景别优先')
  assert.equal(r.partial.angle, 'eye_level', '结构化角度缺失时逐字段回退文本')
  assert.equal(r.partial.movement, 'static', '结构化运镜缺失时逐字段回退文本')
  assert.deepEqual(r.textOnly, { size: 'medium', angle: 'eye_level', movement: 'static' }, '纯文本 coverage 不被否定句污染')
})
