/**
 * 逐字对白落位回归：
 * - 画内对白只写在时间帧所属行（带时间锚点与口型），不进【口播】行；
 * - 画外音（内心OS/旁白）只进【口播】行，声明嘴唇闭合；
 * - 同一句台词在提示词里只能出现一次，直角引号副本也要剥离。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(here, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const modUrl = pathToFileURL(path.join(here, 'src/services/video-prompt-dialogue.ts')).href

const LINE = '老郑，别从桩子里出来，你要出来我今晚就白忙活了。'
const desc = `陆昭：「${LINE}」`
const prompt = [
  '【信息头】S01-03｜master eye_level static｜时长 3.8 秒｜轴线 A｜画面内：@陆昭｜道具：无',
  '【画面调度】坡脚断水泥板后，@陆昭 半跪抵枪。',
  '【时间帧】',
  '0.0–1.2秒：@陆昭 半跪在断水泥板后，开口起势。',
  '1.2–2.6秒：@陆昭 朝画面右侧坡后喊话，口型随台词推进。',
  '2.6–3.8秒：@陆昭 话音收住，画面静止收束。',
  '【负面约束】不得出现计划外人物',
].join('\n')

/** ep15 镜15 的真实结构：口播行 + 时间帧里带直角引号的重复副本。 */
const shot15 = [
  '【信息头】S01-15｜medium eye_level static｜时长 3.8 秒｜轴线 A｜画面内：@吕小鱼、@吕树｜道具：@夹核桃糖葫芦',
  '【画面调度】庙会街道街心，@吕小鱼 与@吕树 相对站在近景处。',
  '【时间帧】',
  '【口播｜第 1/2 句，0.0–0.5 秒】@吕小鱼 逐字说出：「好吃！」',
  '【口播｜第 2/2 句，0.8–1.3 秒】@吕树 逐字说出：「吃货。」',
  '台词按上述时间窗先后说出，每句只说一次，不得重复、不得调换顺序、不得改字或插话。',
  '0.0–0.5秒：@吕小鱼 在画左抬起右手，把竹签递向画右@吕树 的手，嘴张开说出「好吃！」。',
  '0.5–0.8秒：@吕小鱼 左手手背抹一下嘴角，手放下。',
  '0.8–1.3秒：@吕树 在画右伸手接过竹签，握住签尾，嘴张开说出「吃货。」。',
  '1.3–2.4秒：@吕树 把签子收到胸前，低头看一眼。',
  '2.4–3.8秒：@吕小鱼 仰头看@吕树，两人站定。',
  '【负面约束】不得出现计划外人物',
].join('\n')
const desc15 = '吕小鱼：「好吃！」 吕树：「吃货。」'

/** 摄影自写的裸【口播】行（没有｜），里面混了画内对白：必须整行删除，否则又是两份。 */
const shot15RawCue = [
  '【信息头】S01-15｜medium eye_level static｜时长 3.8 秒｜画面内：@吕小鱼、@吕树',
  '【时间帧】',
  '0.0–0.5秒：@吕小鱼 抬起右手，嘴张开，@吕小鱼 开口说：「好吃！」。',
  '0.8–1.3秒：@吕树 伸手接过竹签，@吕树 开口说：「吃货。」。',
  '2.4–3.8秒：@吕小鱼 仰头看@吕树。',
  '【口播】1.2–2.4秒 @吕小鱼：「好吃！」；2.4–3.5秒 @吕树：「吃货。」',
  '【负面约束】不得出现计划外人物',
].join('\n')

/** ep15 镜6 的真实结构：A-B 轮流对白，口播窗口在前、画面开口在后。 */
const shot6 = [
  '【信息头】S01-06｜medium eye_level follow｜时长 9.8 秒｜轴线 A｜画面内：@吕树、@吕小鱼、@糖葫芦老板｜道具：@夹核桃糖葫芦',
  '【画面调度】庙会街道街心。',
  '【时间帧】',
  '【口播｜第 1/2 句，0.0–2.8 秒】@吕树 逐字说出：「老板，夹核桃的这种多少钱？」',
  '【口播｜第 2/2 句，3.0–5.4 秒】@糖葫芦老板 逐字说出：「5块，给妹妹买一串吧。」',
  '0–2.2秒：@吕树 在画右偏中站定，头转向画右后方的 @糖葫芦车 看一眼。',
  '2.2–4.0秒：@吕树 抬起右手在棉服口袋外面按了按，肩膀下沉。',
  '4.0–6.5秒：@吕树 抬脚向画右后方的 @糖葫芦车 走去。',
  '6.5–8.2秒：@吕树 走到车前停步，开口问价。',
  '8.2–9.8秒：@糖葫芦老板 手指停在玻璃窗前，@吕树 站在车前看向他。',
  '【负面约束】不得出现计划外人物',
].join('\n')
const desc6 = '吕树：「老板，夹核桃的这种多少钱？」 糖葫芦老板：「5块，给妹妹买一串吧。」'

/** 合同行里的台词引用（动作终点=…说完“原文”）在 H3 编译时也会变成 <d>，必须一起剥离。 */
const shot6ContractQuote = [
  '【信息头】S01-06｜medium eye_level follow｜时长 9.8 秒｜画面内：@吕树、@糖葫芦老板',
  '【画面调度·合同】景别=中景；动作起点=@吕树 走向糖葫芦车；动作终点=@糖葫芦老板 说完“5块，给妹妹买一串吧。”',
  '【时间帧】',
  '6.0–7.8秒：@吕树 走到车前停步，@吕树 开口说：「老板，夹核桃的这种多少钱？」。',
  '7.8–9.8秒：@糖葫芦老板 抬手，@糖葫芦老板 开口说：「5块，给妹妹买一串吧。」。',
  '【负面约束】不得出现计划外人物',
].join('\n')

const cases = {
  '漏写台词': { prompt, desc },
  '镜15重复副本': { prompt: shot15, desc: desc15 },
  '摄影自写裸口播': { prompt: shot15RawCue, desc: desc15 },
  '镜6轮次对白': { prompt: shot6, desc: desc6 },
  '镜6合同行引用': { prompt: shot6ContractQuote, desc: desc6 },
  '旧内联台词': { prompt: prompt.replace('口型随台词推进。', `口型随台词推进，逐字说出：「${LINE}」。`), desc },
  '内心OS': {
    prompt: '【时间帧】\n0.0–1.0秒：@陆昭 眼神停顿。\n1.0–2.0秒：@陆昭 保持不动。\n',
    desc: '陆昭（内心OS，嘴唇闭合）：「这枪今天不能先响。」',
  },
  '旁白': {
    prompt: '【时间帧】\n0.0–1.0秒：@陆昭 眼神停顿。\n1.0–2.0秒：@陆昭 保持不动。\n',
    desc: '旁白（画外音）：「那一夜他没有睡。」',
  },
  '两句都漏': {
    prompt,
    desc: '陆昭：「老郑，别从桩子里出来。」 陆昭：「你出来我今晚就白忙活了。」',
  },
  '结构异常': { prompt: '一段没有分区的提示词。', desc },
}

const tmp = path.join(here, 'tests', `.tmp-dialogue-${Date.now()}.ts`)
fs.writeFileSync(tmp, `
  import { ensureDialogueVerbatim, extractPromptDialogue, voiceOverLineFor, planVoiceOverWindows } from '${modUrl}';
  const cases = ${JSON.stringify(cases)};
  const out = {};
  for (const [key, value] of Object.entries(cases)) {
    out[key] = ensureDialogueVerbatim(value.prompt, value.desc, 3.8);
  }
  out.__extract = extractPromptDialogue('陆昭：「第一句。」 旁白：「第二句。」 陆昭（内心OS）：「第三句。」');
  out.__voice = voiceOverLineFor({ speaker: '陆昭', text: '${LINE}', inner: true, kind: 'os', start: 0, end: 3.8 }, 0, 1);
  out.__windows = planVoiceOverWindows([{ speaker: '旁白', text: '甲。', inner: true, kind: 'narration' }], 8);
  console.log(JSON.stringify(out));
`, 'utf-8')
let results
try {
  results = JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], { cwd: here, encoding: 'utf-8', timeout: 90000 }))
} finally {
  fs.unlinkSync(tmp)
}

const frameLines = value => value.split('\n').filter(line => /^\s*\d+(?:\.\d+)?\s*[–-]/.test(line))
const cueLines = value => value.split('\n').filter(line => /^\s*【口播[｜|]/.test(line))

test('画内对白写进时间帧行内，不进口播行', () => {
  const out = results['漏写台词']
  assert.equal(cueLines(out).length, 0, '画内对白不得再写成口播行')
  const frames = frameLines(out)
  assert.equal(frames.some(line => line.includes(LINE)), true, '台词必须落在时间帧行内')
  assert.match(out, /【时间帧】\n画内对白只写在所属时间帧行内/)
})

test('台词只出现一次（不因口播行+时间帧双写而重复）', () => {
  const out = results['漏写台词']
  assert.equal((out.match(new RegExp(LINE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length, 1)
})

test('镜15：两句台词各落一行，直角引号副本被剥离且不进口播', () => {
  const out = results['镜15重复副本']
  assert.equal(cueLines(out).length, 0, '画内对白不该有口播行')
  const frames = frameLines(out)
  assert.equal(frames.filter(line => line.includes('好吃！')).length, 1, '「好吃！」只能出现一次')
  assert.equal(frames.filter(line => line.includes('吃货。')).length, 1, '「吃货。」只能出现一次')
  assert.equal((out.match(/好吃！/g) || []).length, 1)
  assert.equal((out.match(/吃货。/g) || []).length, 1)
  assert.doesNotMatch(out, /台词按上述时间窗先后说出/, '多句画内对白靠行顺序，不需要全局排序规则')
})

test('摄影自写的裸【口播】行被整行删除，不留下第二份台词', () => {
  const out = results['摄影自写裸口播']
  assert.doesNotMatch(out, /^【口播】/m, '裸【口播】行必须删除')
  assert.equal(cueLines(out).length, 0, '画内对白不该有口播行')
  assert.equal((out.match(/好吃！/g) || []).length, 1)
  assert.equal((out.match(/吃货。/g) || []).length, 1)
})

test('镜6：A-B 轮流对白按画面动作顺序落位，不提前说', () => {
  const out = results['镜6轮次对白']
  const frames = frameLines(out)
  const ask = frames.findIndex(line => line.includes('老板，夹核桃的这种多少钱？'))
  const answer = frames.findIndex(line => line.includes('5块，给妹妹买一串吧。'))
  assert.ok(ask >= 0, '问价必须落在时间帧里')
  assert.ok(answer >= 0, '报价必须落在时间帧里')
  assert.ok(ask < answer, '问价行必须在报价行之前')
  assert.match(frames[ask], /开口|说/, '问价应落在有开口动作的行')
})

test('合同行里的台词引用被剥离，不再编译成第二个语音标签', () => {
  const out = results['镜6合同行引用']
  assert.equal((out.match(/5块，给妹妹买一串吧。/g) || []).length, 1, '合同行里的引用必须去掉')
  assert.match(out, /动作终点=@糖葫芦老板 说完/)
  const frames = frameLines(out)
  assert.equal(frames.some(line => line.includes('5块，给妹妹买一串吧。')), true, '台词要落在时间帧')
})

test('旧内联台词被迁到时间帧，不再留两份', () => {
  const out = results['旧内联台词']
  assert.equal((out.match(/老郑，别从桩子里出来/g) || []).length, 1)
  assert.equal(frameLines(out).some(line => line.includes(LINE)), true)
})

test('内心OS 只进出口播行并声明嘴齿闭合', () => {
  const out = results['内心OS']
  const cues = cueLines(out)
  assert.equal(cues.length, 1)
  assert.match(cues[0], /画外音/)
  assert.match(cues[0], /内心OS，嘴齿闭合/)
  assert.match(out, /画外音规则/)
  assert.equal(frameLines(out).some(line => line.includes('这枪今天不能先响')), false)
})

test('旁白进出口播行且不写成角色开口', () => {
  const out = results['旁白']
  const cues = cueLines(out)
  assert.equal(cues.length, 1)
  assert.match(cues[0], /旁白 说：「那一夜他没有睡。」/)
  assert.doesNotMatch(cues[0], /旁白（内心OS/)
})

test('多句画内对白分别落位', () => {
  const out = results['两句都漏']
  const frames = frameLines(out)
  assert.equal(frames.some(line => line.includes('老郑，别从桩子里出来。')), true)
  assert.equal(frames.some(line => line.includes('你出来我今晚就白忙活了。')), true)
})

test('没有时间帧结构时台词不丢失', () => {
  assert.match(results['结构异常'], /老郑，别从桩子里出来/)
})

test('语音类型抽取正确', () => {
  const lines = results.__extract
  assert.deepEqual(lines.map(item => item.text), ['第一句。', '第二句。', '第三句。'])
  assert.equal(lines[0].kind, 'spoken')
  assert.equal(lines[1].kind, 'narration')
  assert.equal(lines[2].kind, 'os')
})

test('画外音行格式带类型、窗口与嘴齿闭合', () => {
  assert.match(results.__voice, /^【口播｜画外音｜0\.0–3\.8 秒】陆昭（内心OS，嘴齿闭合） 说：「/)
})

test('单条旁白窗口贯穿全镜，不被估算时长截断', () => {
  const [window] = results.__windows
  assert.equal(window.start, 0)
  assert.equal(window.end, 8)
})
