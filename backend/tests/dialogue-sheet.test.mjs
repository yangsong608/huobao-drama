/**
 * 架构级回归：配音文本模式（配音对白）的交付判定。
 *
 * 事故形态：用户明确不合成语音、只交付配音对白文本，但历史 TTS 失败把台词写成
 * status=failed，状态机据此判定“台词未就绪”，dub 永远无法完成，混音/字幕/剪辑/导出
 * 全部被死锁。文本交付的完成依据只能是「对白文本 + 说话人 + 音色」，与音频生成结果无关。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const modelUrl = pathToFileURL(path.join(root, 'src/services/dialogue-sheet-model.ts')).href
const {
  dialogueSheetReady,
  episodeDubMode,
  estimateSpeechMs,
} = await import(modelUrl)

const row = (overrides = {}) => ({
  speaker: '林砚',
  text: '别动。',
  voiceId: 20,
  ...overrides,
})

test('剧集未标注配音形态时按真实录音处理，只有 text 才是文本交付', () => {
  assert.equal(episodeDubMode(null), 'audio')
  assert.equal(episodeDubMode({}), 'audio')
  assert.equal(episodeDubMode({ dubMode: 'audio' }), 'audio')
  assert.equal(episodeDubMode({ dubMode: 'TEXT' }), 'text')
})

test('文本交付只校验说话人、台词与音色，不看音频字段', () => {
  assert.equal(dialogueSheetReady({ rows: [] }), true)
  assert.equal(dialogueSheetReady({ rows: [row({ status: 'failed', hasAudio: false, audioStale: true })] }), true)
  assert.equal(dialogueSheetReady({ rows: [row({ speaker: '未绑定' })] }), false)
  assert.equal(dialogueSheetReady({ rows: [row({ text: '  ' })] }), false)
  assert.equal(dialogueSheetReady({ rows: [row({ voiceId: null })] }), false)
})

test('口播时长按中文字数与语速估算，标点不计数', () => {
  const plain = estimateSpeechMs('别动')
  assert.ok(plain > 0)
  assert.equal(estimateSpeechMs('别动，'), plain)
  assert.ok(estimateSpeechMs('别动', 2) < plain)
  assert.equal(estimateSpeechMs(''), 0)
})
