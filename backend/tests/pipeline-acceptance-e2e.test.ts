/**
 * P2-2 镜头验收 E2E：本地假视觉模型 + 真实抽帧/音频分析/验收落库/音频听审。
 * 不调用外部模型或生产数据。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { eq } from 'drizzle-orm'

const require = createRequire(import.meta.url)
const ffmpegBin: string = process.env.FFMPEG_BIN || require('ffmpeg-static') || 'ffmpeg'
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-acceptance-e2e-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const videoDir = path.join(root, 'static', 'projects', '1', 'videos')
await fs.mkdir(videoDir, { recursive: true })
const videoAbs = path.join(videoDir, 'shot.mp4')
const silentAbs = path.join(videoDir, 'silent.mp4')
execFileSync(ffmpegBin, [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'color=c=#223344:s=320x240:d=2:r=25',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
  '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', videoAbs,
])
execFileSync(ffmpegBin, [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'color=c=#223344:s=320x240:d=2:r=25',
  '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
  '-t', '2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', silentAbs,
])
const videoUrl = 'static/projects/1/videos/shot.mp4'
const silentUrl = 'static/projects/1/videos/silent.mp4'

const { db, schema } = await import('../src/db/index.ts')
const { runAcceptance, getLatestAcceptance, reviewAcceptanceAudio } = await import('../src/services/storyboard-acceptance.ts')

let visionCalls = 0
const server = http.createServer((req, res) => {
  visionCalls += 1
  if (req.url?.startsWith('/unavailable')) {
    res.writeHead(503, { 'Content-Type': 'text/plain' })
    res.end('vision unavailable')
    return
  }
  const mismatch = Boolean(req.url?.startsWith('/mismatch'))
  const checks = mismatch
    ? [
        { key: 'identity', verdict: 'fail', detail: '人物身份与参考不一致' },
        { key: 'set', verdict: 'fail', detail: '场景空间与合同不一致' },
        { key: 'axis', verdict: 'fail', detail: '越轴且没有建立新轴' },
        { key: 'action', verdict: 'fail', detail: '动作与合同方向相反' },
        { key: 'lip', verdict: 'warn', detail: '口型需人工复核' },
        { key: 'audio', verdict: 'warn', detail: '台词内容未核' },
        { key: 'subtitle', verdict: 'pass', detail: '无字幕烧入' },
      ]
    : [
        { key: 'identity', verdict: 'pass', detail: '人物与参考一致' },
        { key: 'set', verdict: 'pass', detail: '场景一致' },
        { key: 'axis', verdict: 'pass', detail: '轴线一致' },
        { key: 'action', verdict: 'pass', detail: '动作连续' },
        { key: 'lip', verdict: 'warn', detail: '口型需人工复核' },
        { key: 'audio', verdict: 'warn', detail: '台词内容未核' },
        { key: 'subtitle', verdict: 'pass', detail: '无字幕烧入' },
      ]
  const issues = mismatch
    ? [
        { code: 'accept_identity', severity: 'error', message: '人物身份与参考不一致', suggestion: '检查角色参考图与生成结果', evidence: 'frame-1' },
        { code: 'accept_set', severity: 'error', message: '场景空间与合同不一致', suggestion: '检查场景参考图与空间合同', evidence: 'frame-1' },
        { code: 'accept_axis', severity: 'error', message: '越轴且没有建立新轴', suggestion: '补建立镜或有据越轴', evidence: 'frame-2' },
        { code: 'accept_action', severity: 'error', message: '动作与合同方向相反', suggestion: '核对动作起点与方向', evidence: 'frame-2' },
      ]
    : [{
        code: 'accept_manual_lip',
        severity: 'warning',
        message: '口型需人工复核',
        suggestion: '逐条听审台词并核对口型',
        evidence: 'frame-2',
      }]
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          verdict: mismatch ? 'fail' : 'warn',
          summary: mismatch ? '身份、轴线与动作不匹配' : '结构通过，口型与台词内容需人工复核',
          checks,
          issues,
        }),
      },
    }],
  }))
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${(server.address() as any).port}`

after(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
  await fs.rm(root, { recursive: true, force: true })
})

const ts = '2026-11-23T00:00:00.000Z'
const drama = db.insert(schema.dramas).values({ title: '验收 E2E', aspectRatio: '9:16', createdAt: ts, updatedAt: ts }).returning().get()
const scene = db.insert(schema.scenes).values({ dramaId: drama.id, location: '面馆', time: '夜', prompt: '面馆', createdAt: ts, updatedAt: ts }).returning().get()
db.insert(schema.characters).values({ dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts }).run()
const episode = db.insert(schema.episodes).values({
  dramaId: drama.id,
  episodeNumber: 1,
  title: '第一集',
  videoAudioMode: 'native',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const shot = db.insert(schema.storyboards).values({
  episodeId: episode.id,
  sceneId: scene.id,
  storyboardNumber: 1,
  duration: 2,
  videoUrl,
  contractVersion: 1,
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const line = db.insert(schema.storyboardLines).values({
  storyboardId: shot.id,
  episodeId: episode.id,
  dramaId: drama.id,
  lineNo: 1,
  speakerName: '阿青',
  text: '你吃吧。',
  plannedStartMs: 200,
  plannedEndMs: 1200,
  audioHash: 'accept-audio',
  status: 'ready',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const config = db.insert(schema.aiServiceConfigs).values({
  serviceType: 'text',
  provider: 'openai',
  name: 'fake vision',
  baseUrl: base,
  apiKey: 'mock-key',
  model: JSON.stringify(['gpt-4o']),
  isActive: true,
  isDefault: true,
  priority: 100,
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const mismatchConfig = db.insert(schema.aiServiceConfigs).values({
  serviceType: 'text',
  provider: 'openai',
  name: 'fake vision mismatch',
  baseUrl: `${base}/mismatch`,
  apiKey: 'mock-key',
  model: JSON.stringify(['gpt-4o']),
  isActive: true,
  isDefault: false,
  priority: 90,
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const unavailableConfig = db.insert(schema.aiServiceConfigs).values({
  serviceType: 'text',
  provider: 'openai',
  name: 'fake vision unavailable',
  baseUrl: `${base}/unavailable`,
  apiKey: 'mock-key',
  model: JSON.stringify(['gpt-4o']),
  isActive: true,
  isDefault: false,
  priority: 80,
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const silentShot = db.insert(schema.storyboards).values({
  episodeId: episode.id,
  sceneId: scene.id,
  storyboardNumber: 2,
  duration: 2,
  videoUrl: silentUrl,
  contractVersion: 1,
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
db.insert(schema.storyboardLines).values({
  storyboardId: silentShot.id,
  episodeId: episode.id,
  dramaId: drama.id,
  lineNo: 2,
  speakerName: '阿青',
  text: '你听见了吗？',
  plannedStartMs: 200,
  plannedEndMs: 1200,
  audioHash: 'accept-silent',
  status: 'ready',
  createdAt: ts,
  updatedAt: ts,
}).run()
const mismatchShot = db.insert(schema.storyboards).values({
  episodeId: episode.id,
  sceneId: scene.id,
  storyboardNumber: 3,
  duration: 2,
  videoUrl,
  contractVersion: 1,
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
db.insert(schema.storyboardLines).values({
  storyboardId: mismatchShot.id,
  episodeId: episode.id,
  dramaId: drama.id,
  lineNo: 3,
  speakerName: '阿青',
  text: '别走。',
  plannedStartMs: 200,
  plannedEndMs: 1200,
  audioHash: 'accept-mismatch',
  status: 'ready',
  createdAt: ts,
  updatedAt: ts,
}).run()

test('假视觉模型完成真实抽帧/音频验收，并写入逐 cue 听审状态', async () => {
  const report = await runAcceptance(shot.id, { configId: config.id, model: 'gpt-4o' })
  assert.ok(report.id)
  assert.equal(report.storyboard_id, shot.id)
  assert.equal(report.verdict, 'warn')
  assert.ok(report.checks.some(check => check.key === 'identity' && check.verdict === 'pass'), JSON.stringify({ checks: report.checks, issues: report.issues, verdict: report.verdict, visionCalls }))
  assert.ok(report.issues.some(issue => issue.code === 'accept_manual_lip'))
  assert.ok(report.issues.some(issue => issue.code === 'accept_audio_content_unverified'))
  assert.ok(report.evidence.length >= 1)
  assert.ok(visionCalls >= 1)
  assert.ok(report.audio?.cues.length)
  const cue = report.audio!.cues[0]
  assert.equal(cue.lineId, line.id)
  assert.equal(cue.status, 'pending')

  const reviewed = await reviewAcceptanceAudio(shot.id, {
    reportId: report.id,
    cueKey: cue.cueKey,
    patch: { status: 'accepted', reviewedBy: 'e2e' },
  })
  assert.equal(reviewed.cue.status, 'accepted')
  assert.equal(reviewed.cue.speakerStatus, 'ok')
  assert.equal(reviewed.cue.contentStatus, 'ok')
  const latest = await getLatestAcceptance(shot.id)
  assert.equal(latest?.audio?.cues[0].status, 'accepted')

  const [stored] = await db.select().from(schema.acceptanceReports).where(eq(schema.acceptanceReports.id, report.id))
  assert.ok(stored.audioJson)
  assert.equal(JSON.parse(stored.audioJson!).cues[0].status, 'accepted')
})

test('视觉服务不可用时验收降级为警告并保留音轨检查，不伪装成通过', async () => {
  const report = await runAcceptance(mismatchShot.id, { configId: unavailableConfig.id, model: 'gpt-4o' })
  assert.equal(report.verdict, 'warn')
  assert.ok(report.issues.some(issue => issue.code === 'accept_vision_failed' && issue.severity === 'warning'), JSON.stringify(report.issues))
  assert.ok(report.issues.find(issue => issue.code === 'accept_vision_failed')?.suggestion)
  assert.ok(report.checks.some(check => check.key === 'audio' && check.verdict !== 'skipped'), JSON.stringify(report.checks))
  assert.ok(report.audio?.cues.length)
  const latest = await getLatestAcceptance(mismatchShot.id)
  assert.equal(latest?.id, report.id)
})

test('身份/空间/轴线/动作不匹配时验收判失败并保留具体问题', async () => {
  const report = await runAcceptance(mismatchShot.id, { configId: mismatchConfig.id, model: 'gpt-4o' })
  assert.equal(report.verdict, 'fail')
  for (const key of ['identity', 'set', 'axis', 'action']) {
    assert.equal(report.checks.find(check => check.key === key)?.verdict, 'fail', JSON.stringify(report.checks))
  }
  assert.ok(report.issues.some(issue => issue.code === 'accept_identity' && issue.severity === 'error'))
  assert.ok(report.issues.some(issue => issue.code === 'accept_set' && issue.severity === 'error'))
  assert.ok(report.issues.some(issue => issue.code === 'accept_axis' && issue.severity === 'error'))
  assert.ok(report.issues.some(issue => issue.code === 'accept_action' && issue.severity === 'error'))
  assert.ok(report.issues.every(issue => issue.suggestion))
})

test('台词窗口全静音时验收判失败，不把有音轨当台词正确', async () => {
  const report = await runAcceptance(silentShot.id, { configId: config.id, model: 'gpt-4o' })
  assert.equal(report.verdict, 'fail')
  assert.ok(report.issues.some(issue => issue.code === 'accept_audio_silent' && issue.severity === 'error'), JSON.stringify(report.issues))
  assert.equal(report.audio?.cues[0]?.status, 'pending')
})