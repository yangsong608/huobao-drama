/**
 * H3 语音编译回归：
 * - 一句台词只能编译成一个 <d>（重复副本必须去掉）；
 * - 画内对白必须带 `X says,` 绑定，画外音必须带 `Off-screen`；
 * - 每条规则里都要有「无背景音乐」与「只有说话人动嘴」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(here, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const modUrl = pathToFileURL(path.join(here, 'src/services/h3-prompt.ts')).href

/** ep15 镜15 的历史稿：口播行 2 句 + 时间帧 2 个直角引号副本，编译后曾出 5 个 <d>。 */
const legacy15 = [
  '【信息头】S01-15｜medium eye_level static｜时长 3.8 秒｜画面内：吕小鱼、吕树',
  '【时间帧】',
  '【口播｜第 1/2 句，0.0–0.5 秒】吕小鱼 逐字说出：「好吃！」',
  '【口播｜第 2/2 句，0.8–1.3 秒】吕树 逐字说出：「吃货。」',
  '台词按上述时间窗先后说出，每句只说一次。',
  '0.0–0.5秒：吕小鱼 抬起右手，嘴张开说出「好吃！」。',
  '0.8–1.3秒：吕树 伸手接过竹签，嘴张开说出「吃货。」。',
  '2.4–3.8秒：吕小鱼 仰头看吕树。',
].join('\n')

/** 修复后的稿：画内对白只写在时间帧行内，且带说话人（由 ensureDialogueVerbatim 写入）。 */
const fixed15 = [
  '【信息头】S01-15｜medium eye_level static｜时长 3.8 秒｜画面内：吕小鱼、吕树',
  '【时间帧】',
  '画内对白只写在所属时间帧行内，每句只说一次；其它行与【口播】行不得重复台词原文。',
  '0.0–0.5秒：吕小鱼 抬起右手，嘴张开，吕小鱼 开口说：「好吃！」。',
  '0.8–1.3秒：吕树 伸手接过竹签，嘴张开，吕树 开口说：「吃货。」。',
  '2.4–3.8秒：吕小鱼 仰头看吕树。',
].join('\n')

const innerOs = [
  '【时间帧】',
  '0.0–2.0秒：吕树 眼神停顿，嘴唇闭合。',
  '【口播｜画外音｜0.0–3.8 秒】吕树（内心OS，嘴唇闭合） 说：「这钱不能这么花。」',
].join('\n')

const narration = [
  '【时间帧】',
  '0.0–2.0秒：庙会街道人流走过。',
  '【口播｜画外音｜0.0–3.8 秒】旁白 说：「那一夜他没有睡。」',
].join('\n')

const silentShot = [
  '【时间帧】',
  '0.0–2.0秒：吕小鱼 仰头看吕树，两人站定。',
  '2.0–3.8秒：糖葫芦车玻璃窗反光。',
].join('\n')

const tmp = path.join(here, 'tests', `.tmp-h3-${Date.now()}.ts`)
fs.writeFileSync(tmp, `
  import { compileLocalH3Prompt } from '${modUrl}';
  const cases = ${JSON.stringify({ legacy15, fixed15, innerOs, narration, silentShot })};
  const out = {};
  for (const [key, value] of Object.entries(cases)) {
    out[key] = await compileLocalH3Prompt(value, 'native', { translationEnabled: false });
  }
  out.__silentMode = await compileLocalH3Prompt(cases.silentShot, 'silent', { translationEnabled: false });
  console.log(JSON.stringify(out));
`, 'utf-8')
let out
try {
  out = JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], { cwd: here, encoding: 'utf-8', timeout: 90000 }))
} finally {
  fs.unlinkSync(tmp)
}

const tags = value => (value.match(/<d>\[Chinese\][\s\S]*?<\/d>/g) || [])
  .map(tag => tag.replace(/<d>\[Chinese\]\s*/, '').replace(/<\/d>$/, '').trim())

test('历史稿的重复台词被去重，不再念两遍', () => {
  const list = tags(out.legacy15)
  assert.deepEqual(list.sort(), ['吃货。', '好吃！'].sort(), `实际编译出 ${list.length} 个标签：${list.join(' / ')}`)
})

test('历史稿每句仍只出现一次', () => {
  assert.equal((out.legacy15.match(/好吃！/g) || []).length, 1)
  assert.equal((out.legacy15.match(/吃货。/g) || []).length, 1)
})

test('画内对白带说话人绑定，H3 知道谁在说', () => {
  const value = out.fixed15
  assert.match(value, /吕小鱼 says, <d>\[Chinese\] 好吃！<\/d>/)
  assert.match(value, /吕树 says, <d>\[Chinese\] 吃货。<\/d>/)
  assert.equal(tags(value).length, 2)
})

test('两个角色的台词不被合并成一句', () => {
  const list = tags(out.fixed15)
  assert.equal(list.some(tag => tag.includes('好吃') && tag.includes('吃货')), false, `台词被合并：${list.join(' / ')}`)
})

test('画内对白保留时间锚点', () => {
  assert.match(out.fixed15, /\[0-0\.5s\]|\[0\.0-0\.5s\]/)
})

test('内心OS 编译成画外音，不让角色张嘴', () => {
  assert.match(out.innerOs, /Off-screen voice of 吕树 says, <d>\[Chinese\] 这钱不能这么花。<\/d>/)
  assert.doesNotMatch(out.innerOs, /(?:^|\n)吕树 says, <d>/, '内心OS 不能编译成角色开口')
})

test('旁白编译成画外旁白', () => {
  assert.match(out.narration, /Off-screen narrator says, <d>\[Chinese\] 那一夜他没有睡。<\/d>/)
})

test('有台词镜带「只念 d 标签」+「无背景音乐」+「只有说话人动嘴」', () => {
  const value = out.fixed15
  assert.match(value, /Only text inside <d> tags is spoken/)
  assert.match(value, /No background music, no soundtrack, no melodic score, no singing/)
  assert.match(value, /Only the character whose line is inside a <d> tag moves their mouth/)
})

test('无台词镜带「不念任何台词」+「无背景音乐」+「嘴唇闭合」', () => {
  const value = out.silentShot
  assert.match(value, /This shot has no spoken dialogue/)
  assert.match(value, /No background music, no soundtrack, no melodic score, no singing/)
  assert.match(value, /every other character keeps their lips closed and silent/)
})

test('silent 模式不写音乐规则（本来就没有音轨）', () => {
  assert.doesNotMatch(out.__silentMode, /No background music/)
})
