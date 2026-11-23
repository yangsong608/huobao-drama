/**
 * P2-2 mock 单镜生成 E2E：本地假服务商 + 真实下载/落库；不调用任何真实模型。
 * 覆盖成功生成、生成前 V3 lineage 阻断。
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
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-mock-gen-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
await fs.mkdir(path.join(root, 'static'), { recursive: true })
const mediaPath = path.join(root, 'mock.mp4')
execFileSync(ffmpegBin, [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'color=c=#223344:s=320x240:d=2:r=25',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mediaPath,
])
const videoBuffer = await fs.readFile(mediaPath)

const { db, schema } = await import('../src/db/index.ts')
const { ffmpeg } = await import('../src/utils/ffmpeg.ts')
const tasksRoute = (await import('../src/routes/tasks.ts')).default
const { generateVideo, recoverVideoTask } = await import('../src/services/generation.ts')

let submissions = 0
let downloads = 0
let contentSeq = 0
const server = http.createServer((req, res) => {
  if (req.method === 'POST') {
    submissions += 1
    const seq = ++contentSeq
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({
      task: { id: `mock-upstream-${seq}`, status: 'succeeded', duration: 12, content: { url: `${base}/content/${seq}` } },
    }))
    return
  }
  if (req.url?.startsWith('/content/')) {
    downloads += 1
    res.end(videoBuffer)
    return
  }
  res.statusCode = 404
  res.end('not found')
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${(server.address() as any).port}`

after(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
  await fs.rm(root, { recursive: true, force: true })
})

const ts = '2026-11-23T00:00:00.000Z'
const config = db.insert(schema.aiServiceConfigs).values({
  serviceType: 'video',
  provider: 'minimax',
  name: 'mock video',
  baseUrl: base,
  apiKey: 'mock-secret',
  model: JSON.stringify(['MiniMax-H3']),
  isActive: true,
  isDefault: true,
  priority: 100,
  createdAt: ts,
  updatedAt: ts,
}).returning().get()

function waitTask(id: number, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  return new Promise<typeof schema.sysTask.$inferSelect>((resolve, reject) => {
    const tick = () => {
      const row = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, id)).get()
      if (!row) return reject(new Error(`task ${id} missing`))
      if (['completed', 'failed', 'cancelled'].includes(String(row.status || ''))) return resolve(row)
      if (Date.now() > deadline) return reject(new Error(`task ${id} timeout: ${row.status} ${row.stage}`))
      setTimeout(tick, 20)
    }
    tick()
  })
}

test('mock 单镜生成完成下载与落库，生成本地视频并保留计划时长', async () => {
  db.insert(schema.dramas).values({ title: 'mock gen', createdAt: ts, updatedAt: ts }).run()
  const episode = db.insert(schema.episodes).values({ dramaId: 1, episodeNumber: 1, title: '第一集', createdAt: ts, updatedAt: ts }).returning().get()
  const shot = db.insert(schema.storyboards).values({
    episodeId: episode.id,
    storyboardNumber: 1,
    duration: 6,
    videoPrompt: '单人建立镜',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const taskId = await generateVideo({
    storyboardId: shot.id,
    prompt: '单人建立镜',
    configId: config.id,
    duration: 6,
  })
  const done = await waitTask(taskId)
  assert.equal(done.status, 'completed', done.errorMsg || '')
  assert.equal(submissions, 1)
  assert.equal(downloads, 1)
  assert.ok(done.localPath)
  const storyboard = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, shot.id)).get()!
  assert.equal(storyboard.videoUrl, done.localPath)
  assert.equal(storyboard.duration, 6)
})

test('mock 两段切片链：续段提交、末帧衔接与最终合片落库', async () => {
  const episode = db.insert(schema.episodes).values({
    dramaId: 1,
    episodeNumber: 3,
    title: '切片集',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const slices = [
    { sliceId: 's1', shotId: 'shot-3', index: 1, count: 2, generationSeconds: 2, timelineStart: 0, timelineEnd: 1, timelineSeconds: 1, trimSeconds: 1, seam: 'none' },
    { sliceId: 's2', shotId: 'shot-3', index: 2, count: 2, generationSeconds: 2, timelineStart: 1, timelineEnd: 2, timelineSeconds: 1, trimSeconds: 1, seam: 'seamless' },
  ]
  const shot = db.insert(schema.storyboards).values({
    episodeId: episode.id,
    storyboardNumber: 1,
    duration: 2,
    videoPrompt: '0-1s：阿青看向小满。\n1-2s：小满转身。',
    generationSlicesJson: JSON.stringify(slices),
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const before = submissions
  const taskId = await generateVideo({
    storyboardId: shot.id,
    prompt: '0-1s：阿青看向小满。\n1-2s：小满转身。',
    configId: config.id,
    duration: 2,
  })
  const done = await waitTask(taskId, 30_000)
  assert.equal(done.status, 'completed', done.errorMsg || '')
  assert.equal(submissions - before, 2, '两段切片应各提交一次')
  const storyboard = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, shot.id)).get()!
  assert.ok(storyboard.videoUrl?.includes('slices-task'), storyboard.videoUrl || '')
  const stat = await fs.stat(path.join(root, storyboard.videoUrl!))
  assert.ok(stat.size > 0)
})

test('V3 lineage 缺失的镜头在提交服务商前阻断，不产生外部提交', async () => {
  const episode = db.insert(schema.episodes).values({ dramaId: 1, episodeNumber: 2, title: '第二集', createdAt: ts, updatedAt: ts }).returning().get()
  const staleShot = db.insert(schema.storyboards).values({
    episodeId: episode.id,
    storyboardNumber: 1,
    duration: 6,
    planKind: 'v3',
    planId: null,
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const before = submissions
  const taskId = await generateVideo({
    storyboardId: staleShot.id,
    prompt: 'stale 镜头',
    configId: config.id,
    duration: 6,
  })
  const done = await waitTask(taskId)
  assert.equal(done.status, 'failed')
  assert.equal(done.errorCode, 'plan_stale')
  assert.equal(submissions, before)
  const storyboard = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, staleShot.id)).get()!
  assert.equal(storyboard.videoUrl, null)
})

test('全部切片已入库恢复时滤镜失败可降级交付，刷新API保留实际接缝且不再提交', async t => {
  const originalFilter = ffmpeg.prototype.complexFilter
  t.mock.method(ffmpeg.prototype, 'complexFilter', function (...args: any[]) {
    if (JSON.stringify(args).includes('xfade=')) throw new Error('injected transition filter failure')
    return originalFilter.apply(this, args)
  })
  const drama = db.insert(schema.dramas).values({ title: '旧切片恢复', createdAt: ts, updatedAt: ts }).returning().get()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id,
    episodeNumber: 10,
    title: '旧切片集',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const shot = db.insert(schema.storyboards).values({
    episodeId: episode.id,
    storyboardNumber: 1,
    duration: 2,
    videoPrompt: '0-1s：阿青看向小满。\n1-2s：小满转身。',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const sliceDir = path.join(root, 'static', 'projects', String(drama.id), 'videos')
  await fs.mkdir(sliceDir, { recursive: true })
  const slice1 = path.join(sliceDir, 'slice-1.mp4')
  const slice2 = path.join(sliceDir, 'slice-2.mp4')
  for (const file of [slice1, slice2]) {
    execFileSync(ffmpegBin, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=#334455:s=320x240:d=1:r=25',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file,
    ])
  }
  const slice1Url = `static/projects/${drama.id}/videos/slice-1.mp4`
  const slice2Url = `static/projects/${drama.id}/videos/slice-2.mp4`
  const slices = [
    { sliceId: 'r1', shotId: 'shot-r', index: 1, count: 2, generationSeconds: 2, timelineStart: 0, timelineEnd: 1, timelineSeconds: 1, trimSeconds: 1, seam: 'none' },
    { sliceId: 'r2', shotId: 'shot-r', index: 2, count: 2, generationSeconds: 2, timelineStart: 1, timelineEnd: 2, timelineSeconds: 1, trimSeconds: 1, seam: 'seamless' },
  ]
  const consumedUrl = `${base}/content/recovered-2`
  const task = db.insert(schema.sysTask).values({
    type: 'video',
    storyboardId: shot.id,
    episodeId: episode.id,
    dramaId: drama.id,
    provider: 'minimax',
    configId: config.id,
    configBaseUrl: base,
    resultUrl: consumedUrl,
    status: 'failed',
    errorCode: 'delivery_failed',
    params: JSON.stringify({
      v3Slices: slices,
      v3SliceState: {
        completed: [
          { index: 1, localPath: slice1Url, resultUrl: `${base}/content/recovered-1`, durationSeconds: 1 },
          { index: 2, localPath: slice2Url, resultUrl: consumedUrl, durationSeconds: 1 },
        ],
      },
      v3BasePrompt: '阿青看向小满，小满转身。',
      v3SliceChainHash: 'recovered-chain',
      sliceConsumedUrl: consumedUrl,
      resultDuration: 1,
      audioMode: 'native',
    }),
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const before = submissions
  const originalRun = ffmpeg.prototype.run
  const failedConcat = t.mock.method(ffmpeg.prototype, 'run', function (...args: any[]) {
    if ((this as any)._inputs.some((input: any) => String(input.source).includes('.comfy-'))) throw new Error('injected concat failure')
    return originalRun.apply(this, args)
  })
  await recoverVideoTask(task.id)
  const failed = await waitTask(task.id, 30_000)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.errorCode, 'delivery_failed')
  assert.ok(await fs.stat(slice1))
  assert.ok(await fs.stat(slice2))
  assert.equal(JSON.parse(failed.params!).v3SliceMerge, undefined, '未交付不可保存成功结果')
  failedConcat.mock.restore()
  await recoverVideoTask(task.id)
  const done = await waitTask(task.id, 30_000)
  assert.equal(done.status, 'completed', done.errorMsg || '')
  assert.equal(submissions, before)
  const storyboard = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, shot.id)).get()!
  assert.ok(storyboard.videoUrl?.includes('slices-task'), storyboard.videoUrl || '')
  const stat = await fs.stat(path.join(root, storyboard.videoUrl!))
  assert.ok(stat.size > 0)
  const persisted = JSON.parse(done.params!).v3SliceMerge
  assert.deepEqual(persisted, { requested: 'seamless', actual: 'cut', fallback: true, reason: 'transition_failed' })
  for (let refresh = 0; refresh < 2; refresh++) {
    const single = await (await tasksRoute.request(`/${task.id}`)).json() as any
    const list = await (await tasksRoute.request(`/?type=video&storyboard_id=${shot.id}`)).json() as any
    assert.deepEqual(JSON.parse(single.data.params).v3SliceMerge, persisted)
    assert.deepEqual(JSON.parse(list.data.find((row: any) => row.id === task.id).params).v3SliceMerge, persisted)
  }

})
