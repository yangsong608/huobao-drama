import test from 'node:test'
import assert from 'node:assert/strict'
import { isCueLine, extractCueLines, mergeCueLinesIntoPrompt } from '../app/utils/prompt-cue-lines.js'

const SHOT4 = `【信息头】S01-04｜medium_close over_shoulder static｜时长 11.5 秒｜轴线 A｜画面内：@郑铎、@陆昭｜道具：@标记桩
【画面调度】坡后三十步的@标记桩 边，@郑铎 在桩身右侧。 延续承接：本镜与上一镜（镜头3）同属一场，上一镜末帧将作为普通参考图随本镜发送，不设为首帧。
【时间帧】
【口播｜口播约 9.8 秒｜贯穿全镜 0.0–11.5 秒】@郑铎 逐字说出：「十四年前我也这么冲人喊过，喊完，回来的人没几个全乎。省弹随你——我就问一句，你这一发，瞄的是背甲，还是肚子？」
0–2.5秒：@郑铎 双手把望远镜从眼前摘下，目光仍朝@陆昭。
2.5–4.5秒：@郑铎 随手把望远镜搁在@标记桩 桩顶上。
4.5–6.5秒：@郑铎 人往桩身一靠，开口：“你倒替我把主意拿了。”
6.5–9秒：@郑铎 慢吞吞地：“十四年前我也这么冲人喊过，喊完，回来的人没几个全乎。”
9–11.5秒：@郑铎 目光不离@陆昭：“省弹随你——我就问一句，你这一发，瞄的是背甲，还是肚子？”
【负面约束】不得出现计划外人物、道具或场景元素。`

test('口播行识别：｜ 与 | 两种分隔都算，时间帧行不算', () => {
  assert.equal(isCueLine('【口播｜口播约 9.8 秒｜贯穿全镜 0.0–11.5 秒】@郑铎 逐字说出：「…」'), true)
  assert.equal(isCueLine('【口播|口播约 2.0 秒】旁白 逐字说出：「…」'), true)
  assert.equal(isCueLine('0–2.5秒：@郑铎 摘下望远镜'), false)
  assert.equal(isCueLine('【画面调度】@郑铎 靠在桩边'), false)
})

test('第4镜：口播行整行抽出，行内 0.0–11.5 秒不被当成时间帧', () => {
  const cues = extractCueLines(SHOT4)
  assert.equal(cues.length, 1)
  assert.match(cues[0], /^【口播[｜|]口播约 9\.8 秒/)
  assert.match(cues[0], /贯穿全镜 0\.0–11\.5 秒】/)
  // 原文一整行保留，没有被从「贯穿全镜」处截断
  assert.ok(cues[0].endsWith('瞄的是背甲，还是肚子？」'))
})

test('第4镜：回写后口播在【时间帧】之后、时间帧之前，且唯一', () => {
  const cues = extractCueLines(SHOT4)
  // 模拟编辑器：先把口播行从原文摘掉，再把时间帧按自己的格式回写
  const withoutCues = SHOT4.split('\n').filter(line => !isCueLine(line)).join('\n')
  const editorRebuilt = withoutCues.replace('【时间帧】', `【时间帧】\n${cues.join('\n')}`)
  const merged = mergeCueLinesIntoPrompt(editorRebuilt, cues)
  const lines = merged.split('\n')
  const cuePos = lines.findIndex(isCueLine)
  const frameTitlePos = lines.findIndex(l => l.trim() === '【时间帧】')
  const firstTimeFramePos = lines.findIndex(l => /^\d/.test(l.trim()))
  assert.ok(frameTitlePos >= 0 && cuePos === frameTitlePos + 1, '口播行必须紧跟【时间帧】标题')
  assert.ok(cuePos < firstTimeFramePos, '口播行必须在具体时间帧之前')
  assert.equal(lines.filter(isCueLine).length, 1, '口播行只能有一条，不能重复')
  assert.equal((merged.match(/逐字说出：「十四年前/g) || []).length, 1, '台词不能出现两遍')
})

test('幂等：已有口播行时再合并不会叠加', () => {
  const once = mergeCueLinesIntoPrompt(SHOT4, extractCueLines(SHOT4))
  const twice = mergeCueLinesIntoPrompt(once, extractCueLines(once))
  assert.equal(twice, once)
  assert.equal(twice.split('\n').filter(isCueLine).length, 1)
})

test('无口播行时不改动正文', () => {
  const plain = '【信息头】S01-01｜时长 3 秒\n【时间帧】\n0–3秒：@陆昭 举枪。'
  assert.equal(mergeCueLinesIntoPrompt(plain, []), plain)
})
