import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildSlicePrompt,
  computeSliceChainHash,
  parseStoryboardSlices,
  reusableSliceState,
  splitPromptSections,
  type V3GenerationSlice,
} from '../src/services/video-slice-plan.js'

function makeSlices(): V3GenerationSlice[] {
  return [
    { sliceId: 's1-g01', shotId: 's1', index: 1, count: 2, generationSeconds: 5, timelineStart: 10, timelineEnd: 14.5, timelineSeconds: 4.5, trimSeconds: 0.5, seam: 'none' },
    { sliceId: 's1-g02', shotId: 's1', index: 2, count: 2, generationSeconds: 10, timelineStart: 14.5, timelineEnd: 24, timelineSeconds: 9.5, trimSeconds: 0.5, seam: 'seamless' },
  ]
}

const BASE_PROMPT = [
  '出场人物：林川｜场景：废弃仓库',
  '画面调度：中景缓推，人物从左向右走',
  '0-3秒：林川推门进入，环顾四周',
  '3-6秒：林川说：「谁在里面？」，脚步停住',
  '6-9秒：阴影里走出黑影',
  '声音：环境风声，低频铺垫',
  '负面约束：不要字幕，不要水印',
].join('\n')

test('parseStoryboardSlices 过滤非法条目并按 index 排序', () => {
  assert.deepEqual(parseStoryboardSlices(null), [])
  assert.deepEqual(parseStoryboardSlices('not-json'), [])
  assert.deepEqual(parseStoryboardSlices('{}'), [])
  const slices = parseStoryboardSlices(JSON.stringify([
    { sliceId: 'a', shotId: 's', index: 2, count: 2, generationSeconds: 10, timelineStart: 14.5, timelineEnd: 24, seam: 'seamless' },
    { sliceId: 'b', shotId: 's', index: 1, count: 2, generationSeconds: 5, timelineStart: 10, timelineEnd: 14.5, seam: 'none' },
    { index: 3, count: 2 },
  ]))
  assert.equal(slices.length, 2)
  assert.equal(slices[0].index, 1)
  assert.equal(slices[0].sliceId, 'b')
  assert.equal(slices[1].seam, 'seamless')
})

test('splitPromptSections 识别时间帧、头部与尾部', () => {
  const { headers, frames, tails } = splitPromptSections(BASE_PROMPT)
  assert.deepEqual(headers, ['出场人物：林川｜场景：废弃仓库', '画面调度：中景缓推，人物从左向右走'])
  assert.equal(frames.length, 3)
  assert.deepEqual(frames.map(f => [f.start, f.end]), [[0, 3], [3, 6], [6, 9]])
  assert.equal(frames[1].text, '林川说：「谁在里面？」，脚步停住')
  assert.deepEqual(tails, ['声音：环境风声，低频铺垫', '负面约束：不要字幕，不要水印'])
})

test('splitPromptSections 兼容英文 s 单位', () => {
  const { frames } = splitPromptSections('0-3s: walk in\n3-6s: speak')
  assert.equal(frames.length, 2)
  assert.equal(frames[0].unit, 's')
})

test('splitPromptSections 兼容 H3 shim 编译后的 [N-Ms] 标记', () => {
  const compiled = [
    'Characters: Lin Chuan | Scene: warehouse',
    'Blocking: slow push in',
    '[0-3s] Lin Chuan enters and looks around',
    '[3-6s] Lin Chuan says: "Who is in there?"',
    '[6-9s] A shadow steps out',
    'Sound: wind, low rumble',
  ].join('\n')
  const { headers, frames, tails } = splitPromptSections(compiled)
  assert.deepEqual(headers, ['Characters: Lin Chuan | Scene: warehouse', 'Blocking: slow push in'])
  assert.equal(frames.length, 3)
  assert.equal(frames[0].style, 'bracket')
  assert.deepEqual(frames.map(f => [f.start, f.end]), [[0, 3], [3, 6], [6, 9]])
  assert.deepEqual(tails, ['Sound: wind, low rumble'])
})

test('shim 切片 2 的时间帧按 [N-Ms] 格式重排', () => {
  const compiled = [
    'Blocking: slow push in',
    '[0-3s] enters',
    '[3-6s] speaks',
    '[6-9s] shadow appears',
  ].join('\n')
  const slices = makeSlices()
  const prompt = buildSlicePrompt(compiled, slices[1], slices, { isLocalShim: true })
  assert.match(prompt, /segment 2\/2 of one continuous shot/)
  assert.match(prompt, /\[0-1\.5s\] speaks/)
  assert.match(prompt, /\[1\.5-4\.5s\] shadow appears/)
  assert.doesNotMatch(prompt, /\[0-3s\] enters/)
})

test('splitPromptSections 支持单点时间帧', () => {
  const { frames } = splitPromptSections('3秒：转头\n[7s] turn back')
  assert.equal(frames.length, 2)
  assert.deepEqual([frames[0].start, frames[0].end], [3, 3])
  assert.deepEqual([frames[1].start, frames[1].end], [7, 7])
})

test('切片 1 只含窗口内时间帧，头部尾部完整保留，无续段指令', () => {
  const slices = makeSlices()
  const prompt = buildSlicePrompt(BASE_PROMPT, slices[0], slices)
  assert.match(prompt, /^出场人物：/)
  assert.match(prompt, /画面调度：/)
  assert.doesNotMatch(prompt, /镜头续段/)
  assert.match(prompt, /0-3秒：林川推门进入/)
  assert.match(prompt, /声音：环境风声/)
  assert.match(prompt, /负面约束：不要字幕/)
  // 6-9秒 的中点 7.5 落在第二段窗口（4.5-14），不得出现在第一段
  assert.doesNotMatch(prompt, /黑影/)
})

test('切片 2 时间帧相对窗口重排并带中文续段指令，台词不重复', () => {
  const slices = makeSlices()
  const prompt = buildSlicePrompt(BASE_PROMPT, slices[1], slices)
  assert.match(prompt, /【镜头续段 第2\/2段】/)
  // 3-6秒 中点 4.5 属于第二段窗口（4.5-14），重排为 0-1.5秒
  assert.match(prompt, /0-1\.5秒：林川说/)
  assert.match(prompt, /1\.5-4\.5秒：阴影里走出黑影/)
  assert.doesNotMatch(prompt, /0-3秒：林川推门进入/)
  assert.match(prompt, /声音：环境风声/)
})

test('本地 shim 续段使用英文指令', () => {
  const slices = makeSlices()
  const prompt = buildSlicePrompt(BASE_PROMPT, slices[1], slices, { isLocalShim: true })
  assert.match(prompt, /segment 2\/2 of one continuous shot/)
  assert.doesNotMatch(prompt, /镜头续段/)
})

test('无时间帧时切片 1 用全文、续段去台词降级', () => {
  const plain = [
    '出场人物：林川',
    '画面调度：特写，林川说：「谁在里面」',
    '声音：风声',
    '负面约束：不要字幕',
  ].join('\n')
  const slices = makeSlices()
  const first = buildSlicePrompt(plain, slices[0], slices)
  assert.equal(first, plain)
  const second = buildSlicePrompt(plain, slices[1], slices)
  assert.match(second, /镜头续段/)
  assert.match(second, /出场人物：林川/)
  assert.doesNotMatch(second, /谁在里面/)
  assert.match(second, /声音：风声/)
  assert.match(second, /负面约束：不要字幕/)
})

test('computeSliceChainHash 对切片与 prompt 敏感', () => {
  const slices = makeSlices()
  const base = computeSliceChainHash(slices, BASE_PROMPT)
  assert.equal(computeSliceChainHash(slices, BASE_PROMPT), base)
  assert.notEqual(computeSliceChainHash(slices, BASE_PROMPT + 'x'), base)
  const changed = slices.map(s => ({ ...s, generationSeconds: s.generationSeconds + 1 }))
  assert.notEqual(computeSliceChainHash(changed, BASE_PROMPT), base)
})

test('reusableSliceState 只复用同配置且文件仍在的已完成分段', () => {
  const slices = makeSlices()
  const hash = computeSliceChainHash(slices, BASE_PROMPT)
  const state = {
    completed: [
      { index: 1, localPath: '/tmp/slice1.mp4', resultUrl: 'https://cdn/a.mp4', durationSeconds: 5, endFramePath: '/tmp/f1.jpg' },
    ],
  }
  const exists = (p: string) => p === '/tmp/slice1.mp4'
  const reused = reusableSliceState({ sliceChainHash: hash, v3SliceState: state }, slices, BASE_PROMPT, exists)
  assert.ok(reused)
  assert.equal(reused!.completed.length, 1)
  assert.equal(reused!.completed[0].index, 1)
  // 配置指纹变化 → 不复用
  assert.equal(reusableSliceState({ sliceChainHash: 'x', v3SliceState: state }, slices, BASE_PROMPT, exists), undefined)
  // 文件丢失 → 不复用
  assert.equal(reusableSliceState({ sliceChainHash: hash, v3SliceState: state }, slices, BASE_PROMPT, () => false), undefined)
  // 全部完成 → 无需复用
  const full = { completed: [state.completed[0], { index: 2, localPath: '/tmp/slice2.mp4' }] }
  assert.equal(reusableSliceState({ sliceChainHash: hash, v3SliceState: full }, slices, BASE_PROMPT, () => true), undefined)
  // 序列不连续 → 不复用
  const gapped = { completed: [{ index: 2, localPath: '/tmp/slice2.mp4' }] }
  assert.equal(reusableSliceState({ sliceChainHash: hash, v3SliceState: gapped }, slices, BASE_PROMPT, () => true), undefined)
  assert.equal(reusableSliceState(null, slices, BASE_PROMPT, exists), undefined)
})
