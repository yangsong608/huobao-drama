import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CONTINUITY_NOTE_MARK,
  buildContinuityNote,
  appendContinuityNote,
  ensureContinuityNote,
} from '../src/services/video-prompt-continuity-note.ts'

const PROMPT = [
  '【信息头】S01-02｜insert high_angle static｜时长 5 秒｜轴线 无｜画面内：@陆昭｜道具：@弹袋',
  '【画面调度】坡脚断水泥板后头，@陆昭 半跪在板后，机身位压到左前方高处俯拍。',
  '【时间帧】',
  '0–5秒：@陆昭 取弹、压弹、复位枪机。',
  '【负面约束】不得出现计划外人物。',
].join('\n')

test('同场切镜生成承接说明，点明上一镜镜号', () => {
  const note = buildContinuityNote({ previousShotNumber: 1, sameScene: true })
  assert.equal(note.includes(CONTINUITY_NOTE_MARK), true)
  assert.equal(note.includes('镜头1'), true)
  assert.equal(note.includes('普通参考图'), true)
  assert.equal(note.includes('不设为首帧'), true)
  assert.equal(note.includes('首帧字段留空'), true)
  assert.equal(note.includes('不沿用其景别与构图'), true)
})

test('首镜与换场不生成说明', () => {
  assert.equal(buildContinuityNote({ previousShotNumber: 1, sameScene: false }), '')
  assert.equal(buildContinuityNote({ previousShotNumber: null, sameScene: true }), '')
  assert.equal(buildContinuityNote({ previousShotNumber: 0, sameScene: true }), '')
  assert.equal(buildContinuityNote({}), '')
})

test('说明追加到画面调度行尾，不新增标题、不动时间轴', () => {
  const out = ensureContinuityNote(PROMPT, { previousShotNumber: 1, sameScene: true })
  const lines = out.split('\n')
  assert.equal(lines.filter(line => line.startsWith('【画面调度】')).length, 1)
  assert.equal(lines.filter(line => line.includes(CONTINUITY_NOTE_MARK)).length, 1)
  assert.equal(out.includes(lines[2]), true)
  assert.equal(out.split('【时间帧】')[1], PROMPT.split('【时间帧】')[1])
  assert.equal(lines[1].includes(CONTINUITY_NOTE_MARK), true)
})

test('幂等：已有说明时不重复追加', () => {
  const once = ensureContinuityNote(PROMPT, { previousShotNumber: 1, sameScene: true })
  const twice = ensureContinuityNote(once, { previousShotNumber: 1, sameScene: true })
  assert.equal(twice, once)
  assert.equal(twice.split(CONTINUITY_NOTE_MARK).length - 1, 1)
})

test('无画面调度段时不注入，避免破坏四分区结构', () => {
  const flat = '一段没有分区的提示词'
  assert.equal(appendContinuityNote(flat, buildContinuityNote({ previousShotNumber: 2, sameScene: true })), flat)
})

test('说明不含会被解析成显式尾帧的 @镜头N末帧 token', () => {
  const note = buildContinuityNote({ previousShotNumber: 3, sameScene: true })
  assert.equal(/@(?:图片\d+)?镜头\d+末帧/.test(note), false)
})
