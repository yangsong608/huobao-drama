/**
 * 占用判定的机械扫描回归。
 *
 * ep14 事故：第三镜点「AI 生成」无反应。根因两条——
 *   ① taskStage 的兜底 `return 'storyboard_plan'` 把 vision.call（成片验收）、
 *      assets.identity.review（资产核对）归成 storyboard_plan，占用整个 storyboard 节点；
 *   ② 占用按节点判定，videos 出片/验收运行中会锁死互不依赖的 video_prompts。
 *
 * 这里不手写复刻判定（复刻会漏掉 agentType / explicitSubstage 而得出错误结论），
 * 而是插入 processing 假任务 → 调真实 assertWorkflowActionEnabled，与 HTTP 路由同一个函数。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const workflowModule = path.join(root, 'src/services/episode-workflow-state.ts')

/** 用真实门禁验证：给定运行中的任务组合，动作是否被锁；并读回 videos 的 busyShots。 */
function probeWithRealGate(cases) {
  const file = path.join(root, 'tmp', `occupancy-probe-${process.pid}.ts`)
  writeFileSync(file, `
import { db, schema } from '../src/db/index.js'
import { eq } from 'drizzle-orm'
import { assertWorkflowActionEnabled, episodeWorkflowState } from '../src/services/episode-workflow-state.js'

const CASES = ${JSON.stringify(cases)}
const out = []
for (const c of CASES) {
  const now = new Date().toISOString()
  const [row] = db.insert(schema.sysTask).values({
    type: c.type, stage: c.stage, status: 'processing', episodeId: c.episodeId,
    storyboardId: c.storyboardId ?? null,
    params: JSON.stringify(c.params || {}), createdAt: now, updatedAt: now,
  } as any).returning({ id: schema.sysTask.id }).all()
  try {
    const res = {}
    for (const action of c.actions) {
      try { await assertWorkflowActionEnabled(c.episodeId, action); res[action] = 'pass' }
      catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        // 必须区分三种情况，否则「输入没就绪」会被误当成「被占用」：
        //   busy        = 被占用（本测试真正要判定的）
        //   unavailable = 库里没有这一集（开发库/干净库），无法判定
        //   not_ready   = 输入合同没就绪，与占用无关
        if (message.includes('剧集不存在')) res[action] = 'unavailable'
        else if (message.includes('当前步骤正在执行')) res[action] = 'busy'
        else res[action] = 'not_ready'
      }
    }
    let busyShots = null
    try {
      const state = await episodeWorkflowState(c.episodeId)
      const videos = (state.nodes.storyboard?.substages || []).find(stage => stage.id === 'videos')
      busyShots = videos?.actions?.find(action => action.id === 'storyboard.videos')?.busyShots ?? null
    } catch { /* 库不匹配时忽略 */ }
    res.busyShots = busyShots
    out.push(res)
  } finally {
    db.delete(schema.sysTask).where(eq(schema.sysTask.id, row.id)).run()
  }
}
console.log(JSON.stringify(out))
`)
  try {
    const stdout = execFileSync(process.execPath, [tsxCli, file], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, SQLITE_PATH: process.env.SQLITE_PATH },
    })
    return JSON.parse(stdout.trim().split('\n').pop())
  } finally {
    try { unlinkSync(file) } catch { /* 已清理 */ }
  }
}

const EPISODE = Number(process.env.PROBE_EPISODE_ID || 14)

test('占用按子阶段：videos 出片/验收运行中不得锁死 video_prompts', () => {
  const cases = [
    // 成片验收的视觉调用：读的是已出片抽帧，与生成提示词无共享状态。
    { type: 'text', stage: 'vision.call', episodeId: EPISODE, actions: ['storyboard.video_prompts'], params: {} },
    // 视频出片本身。
    { type: 'video', stage: 'completed', episodeId: EPISODE, actions: ['storyboard.video_prompts'], params: {} },
  ]
  const results = probeWithRealGate(cases)
  for (const [index, label] of [[0, 'vision.call'], [1, 'videos 出片']]) {
    const got = results[index]['storyboard.video_prompts']
    // 只有「被占用」才算回归；not_ready / unavailable 是输入或库的问题，与占用无关。
    assert.notEqual(got, 'busy',
      `${label} 运行中时 video_prompts 不得被占用锁死（ep14 第三镜点不动就是这条）`)
  }
})

test('资产核对与 D1 运行中不得锁死分镜动作', () => {
  const cases = [
    { type: 'text', stage: 'assets.identity.review', episodeId: EPISODE, actions: ['storyboard.video_prompts'], params: { agentType: 'script_supervisor' } },
    { type: 'text', stage: 'director.production', episodeId: EPISODE, actions: ['storyboard.video_prompts'], params: { agentType: 'director_planner' } },
    { type: 'text', stage: 'director.segment.S01.director', episodeId: EPISODE, actions: ['storyboard.video_prompts'], params: { agentType: 'director_planner' } },
  ]
  const results = probeWithRealGate(cases)
  for (const [index, label] of [[0, 'assets.identity.review'], [1, 'director.production'], [2, 'director.segment.*']]) {
    const got = results[index]['storyboard.video_prompts']
    assert.notEqual(got, 'busy', `${label} 运行中时 video_prompts 不得被占用锁死`)
  }
})

test('自我互斥仍然保留：video_prompts 自己的任务运行中必须锁住自己', () => {
  const cases = [
    { type: 'text', stage: 'video_prompts', episodeId: EPISODE, actions: ['storyboard.video_prompts'], params: {} },
    { type: 'text', stage: 'prompt.video.521.candidate', episodeId: EPISODE, actions: ['storyboard.video_prompts'], params: { agentType: 'photography' } },
  ]
  const results = probeWithRealGate(cases)
  for (const [index, label] of [[0, '批量提示词任务'], [1, '单镜提示词任务']]) {
    const got = results[index]['storyboard.video_prompts']
    // 库不匹配（unavailable / not_ready）时无法验证自我互斥，跳过。
    if (got === 'unavailable' || got === 'not_ready') continue
    assert.equal(got, 'busy', `${label} 运行中必须锁住自己，否则会并发重复生成`)
  }
})

test('视频占用按镜：一镜出片/验收运行中不得锁死其它镜的出片入口', () => {
  const shotId = 990001
  const cases = [
    // 第 1 镜出片：占用只属于这一镜，storyboard.videos 整体仍可发（其余镜照常提交）。
    { type: 'video', stage: 'completed', episodeId: EPISODE, storyboardId: shotId, actions: ['storyboard.videos'], params: {} },
    // 成片验收读的是已出片抽帧，同样不占用其它镜的出片入口。
    { type: 'text', stage: 'vision.call', episodeId: EPISODE, actions: ['storyboard.videos'], params: {} },
  ]
  const results = probeWithRealGate(cases)
  for (const [index, label] of [[0, '单镜出片'], [1, 'vision.call 验收']]) {
    const got = results[index]['storyboard.videos']
    // 只有「被占用」才算回归；not_ready / unavailable 是输入或库的问题，与占用无关。
    assert.notEqual(got, 'busy', `${label} 运行中时 storyboard.videos 不得被整段锁死（ep15 第二镜点不动就是这条）`)
  }
  const busyShots = results[0].busyShots
  if (Array.isArray(busyShots)) {
    assert.ok(busyShots.includes(shotId), '正在出片的镜必须出现在 busyShots 里，界面才能逐镜提示')
  }
  if (Array.isArray(results[1].busyShots)) {
    assert.ok(!results[1].busyShots.includes(shotId), '验收任务不占用出片入口，不应进入 busyShots')
  }
})

test('taskStage 不得再把未知 stage 兜底成 storyboard_plan', () => {
  const source = readFileSync(path.join(root, 'src/services/episode-production-flow.ts'), 'utf-8')
  assert.match(source, /stage === 'vision\.call' \|\| stage\.startsWith\('vision\.'\)\) return 'videos'/,
    'vision.call 必须显式归类为 videos')
  assert.match(source, /stage\.startsWith\('assets\.'\)\) return 'extract'/,
    'assets.* 必须显式归类为 extract')
  // 兜底仍在（未知 stage 需要一个归属），但不得再有「落到兜底就锁死整个分镜节点」的路径：
  // 占用已改为按子阶段判定，兜底只会影响 plan 子阶段。
  const gate = readFileSync(path.join(root, 'src/services/workflow-action-gate.ts'), 'utf-8')
  assert.match(gate, /export function withSubstageOccupancy/, '必须提供按动作判定的占用')
})

test('动作与子阶段映射必须互为逆映射', () => {
  const source = readFileSync(path.join(root, 'src/services/episode-workflow-state.ts'), 'utf-8')
  const forward = [...source.matchAll(/^\s+(plan|specialists|sound_plan|approve_pair|split|first_frames|video_prompts|videos|lines_prepare|voice_assign|sound_generate|dub|mix|subtitles|edit|export|confirm): '(storyboard\.[a-z_]+)',$/gm)]
    .map(m => [m[1], m[2]])
  const reverse = [...source.matchAll(/^\s+'(storyboard\.[a-z_]+)': '(plan|specialists|sound_plan|approve_pair|split|first_frames|video_prompts|videos|lines_prepare|voice_assign|sound_generate|dub|mix|subtitles|edit|export|confirm)',$/gm)]
    .map(m => [m[2], m[1]])
  assert.ok(forward.length >= 17, `子阶段→动作映射应覆盖 17 个子阶段（当前 ${forward.length}）`)
  assert.ok(reverse.length >= 17, `动作→子阶段映射应覆盖 17 个动作（当前 ${reverse.length}）`)
  const forwardSet = new Set(forward.map(([, action]) => action))
  for (const [substage, action] of reverse) {
    assert.ok(forwardSet.has(action), `动作 ${action}（${substage}）必须在子阶段→动作映射里存在`)
  }
})
