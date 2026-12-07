/**
 * 片段感知回归（ep15 镜4 实测缺陷）：
 * - 一句长台词被模型按时间帧切成多段时，每段都要标说话人「嘴齿张合」；
 * - 切片不能被当成「漏写」，把整句又追加一遍；
 * - 合同段（动作起点/终点）不允许出现台词引号；
 * - 时间帧行里孤立的引号要清掉；
 * - 规则行固定在【时间帧】之后，不跟随模型写的位置；
 * - 重复补齐幂等；
 * - 语速超限能被审计出来。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(here, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const dialogueUrl = pathToFileURL(path.join(here, 'src/services/video-prompt-dialogue.ts')).href
const h3Url = pathToFileURL(path.join(here, 'src/services/h3-prompt.ts')).href

const header =
  '【信息头】S01-04｜medium eye_level static｜时长 13.8 秒｜轴线 A｜画面内：@吕树、@吕小鱼｜道具：@夹核桃糖葫芦'

// 模型把 13.8 秒的一句长台词切成三段，每行只有片段（镜4 原始形态）
const splitPrompt = [
  header,
  '【时间帧】',
  '0-3秒：@吕树 在画右低头看向画左的 @吕小鱼，眉头皱起。',
  '3-6.5秒：@吕树 开口说：「吕小鱼！咱们给你买羽绒服的时候就已经说好了的，」，@吕小鱼 仰头听着，肩膀微微收了一下」。',
  '6.5-10.5秒：@吕树 继续说：「想要买这件羽绒服，以后就得省吃俭用，」，他抬起右手在身前压了一下。',
  '10.5-13.8秒：@吕树 说完：「不然我下学期上高三的学费都不够了！」，手放回身侧。',
  '【负面约束】不得出现计划外人物',
  '【画面调度·合同】景别=中景；动作起点=@吕树 在画右皱眉低头看画左的@吕小鱼；动作终点=@吕树 说完“吕小鱼！咱们给你买羽绒服的时候就已经说好…”',
  '画内对白只写在所属时间帧行内，每句只说一次；其它行与【口播】行不得重复台词原文。',
].join('\n')

const splitDesc =
  '吕树：「吕小鱼！咱们给你买羽绒服的时候就已经说好了的，想要买这件羽绒服，以后就得省吃俭用，不然我下学期上高三的学费都不够了！」'

// 语速超限：50 字塞进 3.5 秒
const fastPrompt = [
  '【信息头】S01-10｜medium eye_level static｜时长 14.6 秒｜画面内：@吕小鱼、@吕树、@路人年轻人',
  '【时间帧】',
  '0–3.5秒：@路人年轻人 抬手比划，@路人年轻人 开口说：「你们看到昨天网上的那个新闻没，说是一个老头临死前魂魄竟然能被人看到，结果这个新闻又是被秒删了。」。',
  '【负面约束】x',
].join('\n')

const tmp = path.join(here, 'tests', `.tmp-piece-${Date.now()}.ts`)
fs.writeFileSync(tmp, `
  import { ensureDialogueVerbatim, auditSpeechPace } from '${dialogueUrl}';
  import { compileH3Prompt } from '${h3Url}';
  const split = ${JSON.stringify(splitPrompt)};
  const splitDesc = ${JSON.stringify(splitDesc)};
  const once = ensureDialogueVerbatim(split, splitDesc, 13.8);
  const twice = ensureDialogueVerbatim(once, splitDesc, 13.8);
  const thrice = ensureDialogueVerbatim(twice, splitDesc, 13.8);
  console.log(JSON.stringify({
    once, twice, thrice,
    compiled: compileH3Prompt(once, 'native'),
    pace: auditSpeechPace(${JSON.stringify(fastPrompt)}),
  }));
`, 'utf-8')

let r
try {
  r = JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], { cwd: here, encoding: 'utf-8', timeout: 90000 }))
} finally {
  fs.unlinkSync(tmp)
}

const framesOf = value =>
  value.split('\n').filter(line => /^\s*\d+(?:\.\d+)?\s*[–\-—~至]\s*\d+(?:\.\d+)?\s*秒\s*[：:]/.test(line))
const lineAt = (value, prefix) => value.split('\n').find(line => line.startsWith(prefix))

test('切片台词：每一段都标说话人嘴齿张合', () => {
  for (const prefix of ['3-6.5秒', '6.5-10.5秒', '10.5-13.8秒']) {
    const line = lineAt(r.once, prefix)
    assert.match(line, /口型：@吕树 嘴齿张合；@吕小鱼 嘴齿闭合。/, `${prefix} 应标吕树张合`)
  }
})

test('切片台词：无台词行全员闭合', () => {
  assert.match(lineAt(r.once, '0-3秒'), /口型：@吕树、@吕小鱼 嘴齿闭合。/)
})

test('切片台词：整句不会被追加第二份', () => {
  const occurrences = (r.once.match(/都不够了/g) || []).length
  assert.equal(occurrences, 1)
  // 每行只保留自己的片段，不出现「片段 + 整句」并存
  const line = lineAt(r.once, '3-6.5秒')
  assert.equal((line.match(/说好了的/g) || []).length, 1)
})

test('合同段：动作终点里的台词引号被剥掉', () => {
  const contract = r.once.split('\n').find(line => line.startsWith('【画面调度·合同】'))
  assert.ok(contract, '应保留合同段')
  assert.doesNotMatch(contract, /[「「“"]/)
  assert.match(contract, /动作终点=@吕树 说完/)
})

test('时间帧行：孤立引号被清理', () => {
  const line = lineAt(r.once, '3-6.5秒')
  assert.doesNotMatch(line, /收了一下」/)
  assert.match(line, /收了一下。/)
  const opens = (line.match(/「/g) || []).length
  const closes = (line.match(/」/g) || []).length
  assert.equal(opens, closes)
})

test('规则行固定在【时间帧】之后', () => {
  const lines = r.once.split('\n')
  const frameIdx = lines.findIndex(line => line.includes('【时间帧】'))
  const ruleIdx = lines.findIndex(line => line.includes('画内对白只写在所属时间帧行内'))
  assert.ok(frameIdx >= 0 && ruleIdx >= 0)
  assert.equal(ruleIdx, frameIdx + 1)
  // 不能落在负面约束或合同段之后
  const negIdx = lines.findIndex(line => line.startsWith('【负面约束】'))
  assert.ok(ruleIdx < negIdx)
})

test('幂等：连跑三次完全一致', () => {
  assert.equal(r.twice, r.once)
  assert.equal(r.thrice, r.once)
})

test('语速审计：14 字/秒能被报出来', () => {
  assert.equal(r.pace.length, 1)
  assert.ok(r.pace[0].rate > 6)
  assert.ok(r.pace[0].seconds > 3)
})

test('H3 编译：三个 <d> 都绑定到说话人', () => {
  const tags = r.compiled.match(/<d>[\s\S]*?<\/d>/g) || []
  assert.equal(tags.length, 3)
  for (const tag of tags) {
    const before = r.compiled.slice(Math.max(0, r.compiled.indexOf(tag) - 60), r.compiled.indexOf(tag))
    assert.match(before, /says,/, `每个 <d> 前必须有 says 绑定：${before.slice(-40)}`)
  }
})

test('H3 编译：「说完：」被规范成「说：」，不留裸 <d>', () => {
  assert.doesNotMatch(r.once, /说完：「/)
  assert.match(r.once, /说：「不然我下学期上高三的学费都不够了！」/)
})
