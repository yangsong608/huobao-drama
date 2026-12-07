/**
 * 口型契约回归：
 * - 时间帧每一行都要明确「谁嘴齿张合、谁嘴齿闭合」；
 * - 开口的说话人张合，同一时间画面内其他人物闭合；
 * - 旁白/内心OS/画外音段，画面内所有人嘴齿闭合；
 * - 空镜不写口型（避免「全员闭嘴」把人物勾进画面）；
 * - 重复补齐幂等，不叠加子句；
 * - H3 编译后 <d> 前仍是正确说话人，口型子句留在标签外。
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

const header = cast =>
  `【信息头】S01-06｜medium eye_level follow｜时长 9.8 秒｜轴线 A｜画面内：${cast}｜道具：@夹核桃糖葫芦`

const noLinePrompt = [
  header('@吕树'),
  '【时间帧】',
  '0–1.0秒：@吕树 穿旧棉服站在画右，头微转向画右后方。',
  '1.0–2.0秒：@吕树 目光停在糖葫芦车上，喉头动一下。',
  '2.0–2.8秒：@吕树 视线仍朝画右后糖葫芦车，下颌微收。',
  '【负面约束】不得出现计划外人物',
].join('\n')

const dialoguePrompt = [
  header('@吕树、@吕小鱼、@糖葫芦老板'),
  '【时间帧】',
  '0–1.6秒：@吕树 在画右偏中站定，头转向画右后方的 @糖葫芦车。',
  '7.2–8.6秒：@吕树 目光停在老板脸上，开口说：「老板，夹核桃的这种多少钱？」。',
  '8.6–9.8秒：@糖葫芦老板 嘴角上扬，开口说：「5块，给妹妹买一串吧。」。',
  '【负面约束】不得出现计划外人物',
].join('\n')
const dialogueDesc = '吕树：「老板，夹核桃的这种多少钱？」 糖葫芦老板：「5块，给妹妹买一串吧。」'

const osPrompt = [
  header('@吕树、@吕小鱼'),
  '【时间帧】',
  '0–3.8秒：@吕树 站在画右，视线落向画左的 @吕小鱼。',
  '【口播｜画外音｜0.0–3.8 秒】吕树（内心OS，嘴唇闭合） 说：「这价钱有点贵。」',
  '【负面约束】不得出现计划外人物',
].join('\n')
const osDesc = '吕树（内心OS，嘴唇闭合）：「这价钱有点贵。」'

const multiPrompt = [
  header('@吕树、@吕小鱼'),
  '【时间帧】',
  '0–3.8秒：@吕树 转头看向 @吕小鱼，@吕树 开口说：「快走。」，@吕小鱼 开口说：「哥你呢？」。',
  '【负面约束】不得出现计划外人物',
].join('\n')
const multiDesc = '吕树：「快走。」 吕小鱼：「哥你呢？」'

const narrationPrompt = [
  header('@吕树'),
  '【时间帧】',
  '0–3.8秒：@吕树 站在桥头，雨水打湿肩头。',
  '【负面约束】x',
].join('\n')

const emptyPrompt = [
  '【信息头】S01-01｜wide eye_level static｜时长 3 秒｜画面内：无',
  '【时间帧】',
  '0–3秒：雨夜石桥空镜，雨水打在石板上。',
  '【负面约束】x',
].join('\n')

const legacyPrompt = noLinePrompt.replace(
  '2.0–2.8秒：@吕树 视线仍朝画右后糖葫芦车，下颌微收。',
  '2.0–2.8秒：@吕树 视线仍朝画右后糖葫芦车，下颌微收。口型：@吕树 嘴唇闭合。',
)

const tmp = path.join(here, 'tests', `.tmp-mouth-${Date.now()}.ts`)
fs.writeFileSync(tmp, `
  import { ensureMouthContract, ensureDialogueVerbatim } from '${dialogueUrl}';
  import { compileH3Prompt } from '${h3Url}';
  const noLine = ${JSON.stringify(noLinePrompt)};
  const dialogue = ${JSON.stringify(dialoguePrompt)};
  const dialogueDesc = ${JSON.stringify(dialogueDesc)};
  const osPrompt = ${JSON.stringify(osPrompt)};
  const osDesc = ${JSON.stringify(osDesc)};
  const multi = ${JSON.stringify(multiPrompt)};
  const multiDesc = ${JSON.stringify(multiDesc)};
  const narration = ${JSON.stringify(narrationPrompt)};
  const empty = ${JSON.stringify(emptyPrompt)};
  const legacy = ${JSON.stringify(legacyPrompt)};
  const once = ensureDialogueVerbatim(dialogue, dialogueDesc, 9.8);
  console.log(JSON.stringify({
    noLine: ensureMouthContract(noLine),
    dialogue: once,
    twice: ensureDialogueVerbatim(once, dialogueDesc, 9.8),
    multi: ensureDialogueVerbatim(multi, multiDesc, 3.8),
    empty: ensureMouthContract(empty),
    emptyUnchanged: ensureMouthContract(empty) === empty,
    os: ensureDialogueVerbatim(osPrompt, osDesc, 3.8),
    narration: ensureDialogueVerbatim(narration, '旁白（画外音）：「三年前的雨夜，他还在这里。」', 3.8),
    legacy: ensureMouthContract(legacy),
    compiled: compileH3Prompt(once, 'native'),
  }));
`, 'utf-8')

let r
try {
  r = JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], { cwd: here, encoding: 'utf-8', timeout: 90000 }))
} finally {
  fs.unlinkSync(tmp)
}

const framesOf = value => value.split('\n').filter(line => /^\s*\d+(?:\.\d+)?\s*[–\-—~至]\s*\d+(?:\.\d+)?\s*秒\s*[：:]/.test(line))
const lineAt = (value, prefix) => value.split('\n').find(line => line.startsWith(prefix))

test('无台词镜：每个时间帧行都标全员嘴齿闭合', () => {
  const frames = framesOf(r.noLine)
  assert.equal(frames.length, 3)
  for (const line of frames) assert.match(line, /口型：@吕树 嘴齿闭合。$/)
})

test('有台词镜：说话人张合，同镜其他人闭合', () => {
  assert.match(lineAt(r.dialogue, '7.2–8.6秒'), /口型：@吕树 嘴齿张合；@吕小鱼、@糖葫芦老板 嘴齿闭合。/)
  assert.match(lineAt(r.dialogue, '8.6–9.8秒'), /口型：@糖葫芦老板 嘴齿张合；@吕树、@吕小鱼 嘴齿闭合。/)
  assert.match(lineAt(r.dialogue, '0–1.6秒'), /口型：@吕树、@吕小鱼、@糖葫芦老板 嘴齿闭合。/)
})

test('同一行多句对白：两个说话人都张合', () => {
  const line = lineAt(r.multi, '0–3.8秒')
  assert.match(line, /口型：@吕树、@吕小鱼 嘴齿张合。/)
  assert.doesNotMatch(line, /嘴齿闭合/)
})

test('空镜：不写口型子句', () => {
  assert.equal(r.emptyUnchanged, true)
  assert.doesNotMatch(r.empty, /口型：/)
})

test('幂等：重复补齐不叠加、不丢台词', () => {
  assert.equal(r.twice, r.dialogue)
  assert.match(r.twice, /「老板，夹核桃的这种多少钱？」/)
  assert.match(r.twice, /「5块，给妹妹买一串吧。」/)
})

test('内心OS：口播行写嘴齿闭合，时间帧全员闭合', () => {
  const cue = r.os.split('\n').find(line => line.includes('【口播｜画外音'))
  assert.match(cue, /吕树（内心OS，嘴齿闭合）/)
  assert.doesNotMatch(cue, /嘴唇闭合/)
  assert.match(lineAt(r.os, '0–3.8秒'), /口型：@吕树、@吕小鱼 嘴齿闭合。/)
})

test('旁白（画外音）：口播行保留旁白归属，画面全员闭合', () => {
  const cue = r.narration.split('\n').find(line => line.includes('【口播｜画外音'))
  assert.match(cue, /】旁白 说：「三年前的雨夜，他还在这里。」/)
  assert.match(lineAt(r.narration, '0–3.8秒'), /嘴齿闭合/)
})

test('旧稿残留的嘴唇闭合子句会被替换，不重复', () => {
  assert.doesNotMatch(r.legacy, /口型：@吕树 嘴唇闭合/)
  assert.equal((r.legacy.match(/口型：/g) || []).length, 3)
})

test('H3 编译：<d> 前是正确说话人，口型子句留在标签外', () => {
  assert.match(r.compiled, /吕树 says, <d>\[Chinese\] 老板，夹核桃的这种多少钱？<\/d>/)
  assert.match(r.compiled, /糖葫芦老板 says, <d>\[Chinese\] 5块，给妹妹买一串吧。<\/d>/)
  assert.match(r.compiled, /口型：吕树 嘴齿张合；吕小鱼、糖葫芦老板 嘴齿闭合。/)
  assert.doesNotMatch(r.compiled, /开口 says,/)
})
