/**
 * 回归测试（方案阶段 3.2 + 6 第3项）：距离量词必须翻译成可拍画面语言，
 * 且不再照抄「三十步」这类原文数字。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

function run(code) {
  const geo = pathToFileURL(path.join(root, 'src/services/scene-geography-derivation.ts')).href
  const v3 = pathToFileURL(path.join(root, 'src/services/v3-video-prompt.ts')).href
  const prompts = pathToFileURL(path.join(root, 'src/services/video-prompts.ts')).href
  const script = `
    import { deriveDistanceFacts, stripDistanceWords } from '${geo}';
    import { stripDistanceWordsInPromptBody } from '${prompts}';
    import { buildCameraContractLine } from '${v3}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-distance-facts.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const cli = path.join(root, 'node_modules/tsx/dist/cli.mjs')
  try { return execFileSync(process.execPath, [cli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 }) }
  finally { fs.unlinkSync(tmp) }
}

test('ep10 镜2 的「坡后三十步」被翻译成远景+画高占比，不照抄数字', () => {
  const out = run(`
    const blocks = [
      '陆昭说完“老郑，别从桩子里出来，你要出来我今晚就白…”',
      '坡后三十步，标记桩边；郑铎把望远镜从眼前摘下来，随手搁在桩顶上，人往桩身一靠，枪还挂在肩上没端。',
    ];
    const facts = deriveDistanceFacts(blocks, ['陆昭', '郑铎']);
    console.log(JSON.stringify({ facts }));
  `)
  const { facts } = JSON.parse(out.trim().split('\n').at(-1))
  const zheng = facts.find(f => f.subject === '郑铎')
  assert.ok(zheng, '应识别出郑铎的距离事实')
  assert.equal(zheng.distance, 'far', '三十步应判为远景')
  assert.match(zheng.figureRatio, /1\/6|1\/8/, '应给出人物高度占画高比例')
  assert.ok(!/三十步/.test(zheng.promptText), '可拍描述里不应再出现「三十步」')
  assert.match(zheng.promptText, /远景/, '应写明远景')
})

test('剥离距离量词后原文不再含「三十步」，其余文字保留', () => {
  const out = run(`
    const before = '坡后三十步，标记桩边；郑铎把望远镜从眼前摘下来。';
    console.log(JSON.stringify({ after: stripDistanceWords(before) }));
  `)
  const { after } = JSON.parse(out.trim().split('\n').at(-1))
  assert.ok(!/三十步/.test(after), '应剥离「三十步」')
  assert.ok(/标记桩边/.test(after), '其余地理事实保留')
  assert.ok(/郑铎把望远镜/.test(after), '其余动作事实保留')
})

test('编译段输出距离事实，且动作起止不再照抄距离量词', () => {
  const out = run(`
    const line = buildCameraContractLine({
      camera: { shotSize: 'wide', angle: 'eye_level', movement: 'pull_back' },
      screenLeft: ['陆昭'], screenRight: ['郑铎'], axisSide: 'A',
      blockingStart: '陆昭半跪在断水泥板后',
      blockingEnd: '坡后三十步，标记桩边；郑铎把望远镜搁在桩顶上',
      distanceFacts: [{ subject: '郑铎', promptText: '远景（人物高度约画高 1/6 至 1/8）' }],
    });
    console.log(JSON.stringify({ line }));
  `)
  const { line } = JSON.parse(out.trim().split('\n').at(-1))
  assert.match(line, /距离=郑铎：远景（人物高度约画高 1\/6 至 1\/8）/, '编译段应含距离翻译')
  assert.ok(!/三十步/.test(line), '编译段不应再出现「三十步」')
  assert.match(line, /标记桩边/, '其余地理事实仍在')
})


test('散文里的距离量词被剥离，口播台词里的同名数字完整保留', () => {
  const out = run(`
    const prompt = [
      '【信息头】S01-02｜全景 平视 后拉成全景｜时长 8 秒',
      '【画面调度·合同】景别=全景；距离=郑铎：远景（人物高度约画高 1/6 至 1/8）',
      '【画面调度】机位在坡脚，郑铎站在坡后三十步的标记桩边，两人同框。',
      '【时间帧】0–3 秒：陆昭朝坡后喊。',
      '【口播】陆昭：你退三十步，别过来。',
    ].join('\\n');
    console.log(JSON.stringify({ after: stripDistanceWordsInPromptBody(prompt) }));
  `)
  const { after } = JSON.parse(out.trim().split('\n').at(-1))
  assert.ok(!/【画面调度】[^\n]*三十步/.test(after), '散文里不应再有「三十步」')
  assert.ok(/【口播】陆昭：你退三十步，别过来。/.test(after), '口播台词逐字保留')
  assert.ok(/坡后的标记桩边/.test(after), '其余地理事实保留')
})
