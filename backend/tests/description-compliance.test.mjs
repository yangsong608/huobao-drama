/**
 * 画面描述合规回归测试：禁抽象描述 + 表演强度克制
 *
 * 守住两条规范：
 * 1. 画面描述只用「名词+动词」，禁止悲伤/愤怒/绝望/压迫感等抽象情绪词与文学化描写。
 * 2. 表演默认自然克制，禁止无依据出现流泪/脸红/眼睛发光/身体颤抖等强烈生理反应；
 *    只有剧本原文明确写出才允许。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(here, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const modUrl = pathToFileURL(path.join(here, 'src/services/description-compliance.ts')).href
const tmp = path.join(here, 'tests', `.tmp-desc-${Date.now()}.ts`)

fs.writeFileSync(tmp, `
  import {
    findAbstractEmotionWords,
    findUngroundedReactions,
    inspectDescriptionCompliance,
    stripQuotedDialogue,
    DESCRIPTION_COMPLIANCE_RULES,
  } from '${modUrl}';

  const out = {
    // 抽象情绪词
    abstractHit: findAbstractEmotionWords('他满脸悲伤地站在原地'),
    abstractMulti: findAbstractEmotionWords('气氛压抑，带着压迫感'),
    abstractClean: findAbstractEmotionWords('他抬手抹过眼角，肩膀垮下，视线落向地面'),
    // 引号内台词不参与判定
    abstractInQuote: findAbstractEmotionWords('陆昭开口：「我真是愤怒」'),
    // 无依据的强烈生理反应
    reactionUngrounded: findUngroundedReactions('他眼泪滑落，脸涨红，身体颤抖', '郑铎靠向桩身，摘下望远镜'),
    reactionGrounded: findUngroundedReactions('他眼泪滑落', '剧本写明：他眼泪滑落'),
    reactionClean: findUngroundedReactions('他眼神移开，停顿两秒，手指收紧', '郑铎靠向桩身'),
    reactionEyes: findUngroundedReactions('瞳孔异常发光，眼睛发光', ''),
    // 组合
    combined: inspectDescriptionCompliance('他满脸愤怒，眼泪滑落', '郑铎靠向桩身'),
    strip: stripQuotedDialogue('他说：「我很悲伤」然后转身'),
    rulesCount: DESCRIPTION_COMPLIANCE_RULES.length,
    rules: [...DESCRIPTION_COMPLIANCE_RULES],
  };
  console.log(JSON.stringify(out));
`)

let r
try {
  const stdout = execFileSync(process.execPath, [tsxCli, tmp], { encoding: 'utf8' })
  r = JSON.parse(stdout.trim().split('\n').pop())
} finally {
  fs.unlinkSync(tmp)
}

test('检出抽象情绪词', () => {
  assert.ok(r.abstractHit.some(h => h.word === '悲伤'), '应检出「悲伤」')
  assert.equal(r.abstractHit[0].kind, 'abstract_emotion')
  const multi = r.abstractMulti.map(h => h.word)
  assert.ok(multi.includes('压抑'), '应检出「压抑」')
  assert.ok(multi.includes('压迫感'), '应检出「压迫感」')
})

test('名词+动词的具体描述不误判', () => {
  assert.equal(r.abstractClean.length, 0, '具体动作描述不应被判抽象')
})

test('台词引号内的情绪词不参与判定（对白必须一字不改）', () => {
  assert.equal(r.abstractInQuote.length, 0, '台词原文里的情绪词不应判为画面描述违规')
})

test('检出原文未写的强烈生理反应', () => {
  const words = r.reactionUngrounded.map(h => h.word)
  assert.ok(words.includes('眼泪滑落'))
  assert.ok(words.includes('脸涨红'))
  assert.ok(words.includes('身体颤抖'))
  for (const hit of r.reactionUngrounded) assert.equal(hit.kind, 'ungrounded_reaction')
  assert.ok(r.reactionEyes.some(h => h.word === '眼睛发光'))
  assert.ok(r.reactionEyes.some(h => h.word === '瞳孔异常发光'))
})

test('原文明写的强烈生理反应放行', () => {
  assert.equal(r.reactionGrounded.length, 0, '剧本原文写了就该允许')
})

test('克制的表演写法不误判', () => {
  assert.equal(r.reactionClean.length, 0, '眼神/停顿/手指等克制写法不应判违规')
})

test('组合检查同时覆盖两类问题', () => {
  const kinds = new Set(r.combined.map(h => h.kind))
  assert.ok(kinds.has('abstract_emotion'))
  assert.ok(kinds.has('ungrounded_reaction'))
})

test('剥离引号保留字符位置，便于定位', () => {
  assert.equal(r.strip.length, '他说：「我很悲伤」然后转身'.length)
  assert.ok(!r.strip.includes('悲伤'))
})

test('生成端约束文案覆盖三条核心要求', () => {
  assert.equal(r.rulesCount, 4)
  const joined = r.rules.join('\n')
  assert.match(joined, /名词\+动词/)
  assert.match(joined, /禁止写「悲伤」「愤怒」「绝望」「压迫感」/)
  assert.match(joined, /自然克制/)
  assert.match(joined, /流泪、眼泪滑落、眼眶泛红/)
  assert.match(joined, /只有剧本原文或当前镜头描述里明确写出/)
  assert.match(joined, /悲伤只写眼神与眉眼的轻微变化/)
})

test('提示词生成规则引用了合规约束', () => {
  const src = fs.readFileSync(path.join(here, 'src/services/video-prompts.ts'), 'utf8')
  assert.match(src, /DESCRIPTION_COMPLIANCE_RULES/)
})

test('审核规则注册了两类合规拦截', () => {
  const src = fs.readFileSync(path.join(here, 'src/services/storyboard-audit-rules.ts'), 'utf8')
  assert.match(src, /'description_abstract_emotion'/)
  assert.match(src, /'description_ungrounded_reaction'/)
  assert.match(src, /inspectDescriptionCompliance/)
})

test('审核岗不再把表演克制与抽象描述当风格偏好放过', () => {
  for (const rel of [
    'src/agents/index.ts',
    'workspace/prompts/storyboard_auditor.md',
    'workspace/skills/storyboard-auditor/SKILL.md',
  ]) {
    const src = fs.readFileSync(path.join(here, rel), 'utf8')
    assert.match(src, /不属于风格偏好/, `${rel} 应写明这三类不算风格偏好`)
  }
})
