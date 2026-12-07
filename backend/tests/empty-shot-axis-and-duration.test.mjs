/**
 * 空镜合同净化 + 时长口径统一 + 门禁不静默失败 回归。
 *
 * 三个真实故障（ep14「庙会」）：
 *
 * 1. **空镜的轴线把画外角色写进画面**（第一镜）。
 *    `axisSide` 是从 D1 段级方案原样继承的自由文本，段级空间里写着
 *    「以吕小鱼—吕树—糖葫芦车连线为关系轴线…兄妹屏幕左右不换」。
 *    空镜（castOnScreen=[]）里两人不在画面内，这句等于要求模型把他们画出来。
 *    上一轮只净化了纵深（staging_json），没碰轴线，于是定稿 47 纵深干净了、
 *    轴线那句还在，成片照样出现两人前景（任务 1094/1096 依然失败）。
 *
 * 2. **时长三个数字打架**（全部 29 镜）。
 *    落镜取剪辑层 `durationSeconds`，提示词却优先用计划镜 `durationIntent`。
 *    剪辑层会在意图之上加尾帧保持与最小时长：S01-01 intent 2 → 剪辑层 4，
 *    其余镜 intent 3.5 → 3.8。于是提示词写「时长 2 秒」、时间帧只有 0–2 秒，
 *    分镜却是 4 秒、实际生成 6 秒。
 *
 * 3. **门禁静默失败**（第二镜点「AI 生成」无反应）。
 *    `requireWorkflowAction` 读页面缓存的工作流状态；视频任务跑完后后端已放行，
 *    但页面不自动刷新，用户点按钮时读到的还是「节点 running」，只弹 toast 就 return，
 *    请求根本没发出去（后端直接调用 7 秒就生成成功）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

function moduleUrl(relative) {
  return pathToFileURL(path.join(root, relative)).href
}

const promptsModule = moduleUrl('src/services/video-prompts.ts')
const dbModule = moduleUrl('src/db/index.ts')

test('空镜的轴线与纵深都不得出现画外具名角色', () => {
  // 必须写成 .ts 文件执行：db/index.ts 用了 top-level await，tsx -e 走 CJS 会失败。
  // 用 ep14 的真实分镜（520 空镜 / 521 有画内人物）验证，不造假数据。
  const file = path.join(root, 'tmp', 'empty-shot-axis.ts')
  writeFileSync(file, `
import { ensureCameraContractLine } from ${JSON.stringify(promptsModule)}
import { db, schema } from ${JSON.stringify(dbModule)}
import { eq } from 'drizzle-orm'

const rows = db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, 14)).all()
const empty = rows.find(row => row.id === 520)
const withCast = rows.find(row => row.id === 521)
if (!empty || !withCast) {
  console.log(JSON.stringify({ skipped: true }))
} else {
  console.log(JSON.stringify({
    skipped: false,
    emptyLine: ensureCameraContractLine('【画面调度】固定机位', empty),
    castLine: ensureCameraContractLine('【画面调度】固定机位', withCast),
  }))
}
`)
  const out = execFileSync(process.execPath, [tsxCli, file], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] })
  unlinkSync(file)
  const lines = out.trim().split('\n')
  const result = JSON.parse(lines[lines.length - 1])
  if (result.skipped) {
    console.log('skip: ep14 分镜不在当前库（本测试需指向打包应用的库）')
    return
  }
  const { emptyLine, castLine } = result

  // 空镜：纵深与轴线都不得出现画外角色。
  assert.ok(!emptyLine.includes('吕小鱼'), `空镜合同不得出现画外角色吕小鱼：${emptyLine}`)
  assert.ok(!emptyLine.includes('吕树'), `空镜合同不得出现画外角色吕树：${emptyLine}`)
  assert.ok(!emptyLine.includes('兄妹屏幕左右不换'), '空镜不得写画外角色的左右关系')
  assert.ok(emptyLine.includes('空镜无人物关系轴线'), '空镜必须改写成不含角色名的轴线说明')
  assert.ok(emptyLine.includes('糖葫芦车'), '空镜必须保留道具主体的纵深')
  assert.ok(emptyLine.includes('路人年轻人'), '空镜必须保留远景群众')

  // 有画内人物的镜不能被误伤：纵深与轴线原样保留。
  assert.ok(castLine.includes('吕小鱼'), `有画内人物的镜必须保留纵深：${castLine}`)
  assert.ok(castLine.includes('吕树'), '有画内人物的镜必须保留纵深')
  assert.ok(castLine.includes('兄妹屏幕左右不换'), '有画内人物的镜必须保留原轴线描述')
})

test('提示词时长口径必须与落镜一致（剪辑层优先）', () => {
  const source = readFileSync(path.join(root, 'src/services/video-prompts.ts'), 'utf-8')
  const start = source.indexOf('function planShotSeconds')
  assert.ok(start > 0, '必须能找到 planShotSeconds')
  const body = source.slice(start, source.indexOf('\nfunction ', start + 10))
  const editorialAt = body.indexOf('editorialShot as { durationSeconds?: number }')
  const intentAt = body.indexOf('durationIntent')
  assert.ok(editorialAt > 0, '必须读剪辑层 durationSeconds')
  assert.ok(intentAt > editorialAt, '剪辑层必须优先于计划意图（落镜也取剪辑层）')
  // 调用点必须真的把剪辑层传进去。
  assert.match(source, /planShotSeconds\(storyboard, planShot, editorialShot\)/,
    '调用点必须传入剪辑层镜')
  assert.match(source, /editorialPlan\?\.shots/, '必须从计划的剪辑层取镜')
})

test('空镜必须追加硬性人物禁令（只进请求稿，不改审定稿哈希）', () => {
  const generation = readFileSync(path.join(root, 'src/services/generation.ts'), 'utf-8')
  assert.match(generation, /【空镜约束】/, '请求稿必须追加空镜约束')
  assert.match(generation, /不得出现任何近景或中景人物/, '必须禁止近景人物')
  assert.match(generation, /人物高度不超过画高 1\/8/, '必须给群众划定量级上限')
  assert.match(generation, /不得出现\$\{offNames\.join\('、'\)\}/, '必须点名禁止画外具名角色')
  // 约束只能进 requestNotes，不能改 approvedPromptSnapshot。
  const notesAt = generation.indexOf('【空镜约束】')
  const snapshotAt = generation.indexOf('const approvedPromptSnapshot = final.prompt')
  assert.ok(snapshotAt > 0 && notesAt > snapshotAt,
    '空镜约束必须写在请求稿阶段，不得改写审定稿')
})

test('门禁不得因缓存状态过期而静默失败', () => {
  const episode = readFileSync(path.join(root, '..', 'frontend', 'app', 'views', 'drama', 'episode.vue'), 'utf-8')
  assert.match(episode, /async function requireWorkflowActionFresh/, '必须提供「先重拉再判定」的版本')
  assert.match(episode, /await loadWorkflowState\(true\)/, '被拦住时必须重拉工作流状态')
  assert.match(episode, /requireWorkflowActionFresh, workflowActionEnabled/, '必须传给视频生成 composable')

  const video = readFileSync(path.join(root, '..', 'frontend', 'app', 'composables', 'useVideoGeneration.js'), 'utf-8')
  assert.match(video, /requireWorkflowActionFresh = requireWorkflowAction/, '必须接受注入的 fresh 版本')
  // 提示词与视频入口必须用 fresh 版，否则缓存里的过期 running 会让用户一直点不动。
  const freshCalls = video.match(/await requireWorkflowActionFresh\(/g) || []
  assert.ok(freshCalls.length >= 5, `提示词与视频入口必须用 fresh 判定（当前 ${freshCalls.length} 处）`)
  assert.doesNotMatch(video, /if \(!requireWorkflowAction\('storyboard', 'storyboard\.video_prompts'\)\) return/,
    '提示词入口不得再用同步判定')
  // batchVideos 改成 async 后，await 才合法。
  assert.match(video, /async function batchVideos\(\)/, 'batchVideos 必须是 async')
})
