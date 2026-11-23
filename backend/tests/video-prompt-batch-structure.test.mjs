import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

test('video prompt batch service runs per-shot async agent loop', () => {
  const svc = read('src/services/video-prompts.ts')
  const planApply = read('src/services/storyboard-plan-apply.ts')

  // 默认处理缺少完整 video_prompt（出场人物+时间轴）的分镜；只有声音段也算未完成
  assert.match(svc, /const hasFullPrompt = /)
  assert.match(svc, /filter\(sb => !hasFullPrompt\(sb\)\)/)
  assert.match(svc, /storyboardIds\?\.length/)
  assert.match(svc, /storyboardIds\.includes\(sb\.id\)/)
  // 运行中不重复启动
  assert.match(svc, /status === 'running'\) return \{ started: false, total: -1 \}/)
  // 逐个分镜调用 prompt_generator，以落库结果判定成败
  // （提示词文案已迁到可编辑的「流程规则」，这里校验渲染来源与工具约束仍在）
  const rules = read('src/services/pipeline-rules.ts')
  assert.match(svc, /mastra\.getAgent\('prompt_generator'\)/)
  assert.match(svc, /renderPipelineRule\('video_prompts'/)
  assert.match(rules, /read_storyboard_context/)
  assert.match(rules, /update_storyboard/)
  assert.match(svc, /fresh\?\.videoPrompt/)
  // 进度跟踪与文本模型覆盖
  assert.match(svc, /current_storyboard_id/)
  assert.match(svc, /modelOverride: opts\.model/)
  assert.match(planApply, /【D1-CAMERA-V1】/)
  assert.match(svc, /D1-CAMERA-V1/)
  assert.match(svc, /景别\/角度\/运镜与 coverage 步骤/)
})

test('episodes route exposes video prompt batch endpoints', () => {
  const route = read('src/routes/episodes.ts')

  assert.match(route, /app\.post\('\/:id\/generate-video-prompts'/)
  assert.match(route, /app\.get\('\/:id\/video-prompts-status'/)
  assert.match(route, /startVideoPromptBatch\(ep\.id, ep\.dramaId/)
  assert.match(route, /body\.storyboard_ids/)
  assert.match(route, /already_running/)
})
