import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

test('任务路由不再拦截多切片镜，链式执行下沉到服务层', () => {
  const route = read('src/routes/tasks.ts')

  // 旧的“尚未接入多段切片”拦截必须移除
  assert.doesNotMatch(route, /尚未接入多段切片/)
  // 多切片入口只记录日志，不返回 badRequest
  assert.match(route, /v3-slice-chain/)
  // 单切片/多切片统一按切片生成时长提交
  assert.match(route, /slices\.length >= 1/)
})

test('generateVideo 在服务层接入切片链：扇出、复用与续段参数', () => {
  const service = read('src/services/generation.ts')

  // 任务创建时写入切片序列/状态/指纹与分段基准 prompt
  assert.match(service, /v3Slices: slices/)
  assert.match(service, /v3SliceChainHash: computeSliceChainHash/)
  assert.match(service, /v3BasePrompt: params\.prompt/)
  // 成本保护：上一失败任务已下载分段可复用
  assert.match(service, /reusableSliceState\(parseTaskParams\(failed\.params\)/)
  // 完成回调进入切片链分支
  assert.match(service, /isV3SliceChainParams\(initialParams\)/)
  assert.match(service, /handleV3SliceChain\(record, videoUrl, duration, audioMode\)/)
  // 已消费的 resultUrl 直接推进链路，不重复下载计费
  assert.match(service, /params\.sliceConsumedUrl === videoUrl/)
  // 续段：末帧作首帧 + 切片窗口 prompt
  assert.match(service, /continueV3SliceChain/)
  assert.match(service, /extractVideoFrame\(preparedPath, 'last'/)
  // 末段合并走共享完成尾部
  assert.match(service, /finalizeV3SliceChain/)
  assert.match(service, /completeStoryboardDelivery\(record, localPath, mergedDuration/)
})

test('切片合并执行器与纯逻辑模块存在且被引用', () => {
  const merge = read('src/services/ffmpeg-merge.ts')
  assert.match(merge, /export async function mergeStoryboardSlices/)
  assert.match(merge, /export interface StoryboardSliceClip/)

  const plan = read('src/services/video-slice-plan.ts')
  assert.match(plan, /export function parseStoryboardSlices/)
  assert.match(plan, /export function buildSlicePrompt/)
  assert.match(plan, /export function splitPromptSections/)
  assert.match(plan, /export function reusableSliceState/)

  const generation = read('src/services/generation.ts')
  assert.match(generation, /import \{[\s\S]*?mergeStoryboardSlices[\s\S]*?\} from '\.\/ffmpeg-merge\.js'/)
  assert.match(generation, /from '\.\/video-slice-plan\.js'/)
})
