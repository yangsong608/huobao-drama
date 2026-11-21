import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

// 计划点9：buildVideoGenerationParams 迁至 composables/useVideoGeneration.js；断言零改动，源按页面 + 迁出文件拼接读取
const episode = [
  readFileSync(new URL('../app/views/drama/episode.vue', import.meta.url), 'utf8'),
  readFileSync(new URL('../app/composables/useVideoGeneration.js', import.meta.url), 'utf8'),
].join('\n')

test('分镜首尾帧随视频任务下发，尾帧不单独发送', () => {
  assert.match(episode, /sb\.first_frame_image \|\| sb\.firstFrameImage/)
  assert.match(episode, /sb\.last_frame_image \|\| sb\.lastFrameImage/)
  assert.match(episode, /params\.first_frame_url = firstFrameImage/)
  assert.match(episode, /if \(firstFrameImage && lastFrameImage\) params\.last_frame_url = lastFrameImage/)
})
