/**
 * P2-2 配音 E2E：本地假 OpenAI 兼容语音服务 + 真实 TTS 落盘/时长探测/Take 激活。
 * 覆盖成功、缓存复用与单句失败不影响其他台词；不调用外部语音服务。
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
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-tts-e2e-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const ttsFile = path.join(root, 'mock-tts.wav')
execFileSync(ffmpegBin, [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
  '-c:a', 'pcm_s16le', '-ar', '24000', '-ac', '1', ttsFile,
])
const ttsBuffer = await fs.readFile(ttsFile)

const { db, schema } = await import('../src/db/index.ts')
const { generateTake, takeStatus } = await import('../src/services/line-takes.ts')

let speechCalls = 0
let failCalls = 0
const server = http.createServer(async (req, res) => {
  if (req.method !== 'POST' || !req.url?.includes('/audio/speech')) {
    res.statusCode = 404
    res.end('not found')
    return
  }
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  const input = String(body.input || '')
  if (input.includes('失败')) {
    failCalls += 1
    res.statusCode = 500
    res.end('synthetic tts failure')
    return
  }
  speechCalls += 1
  res.setHeader('Content-Type', 'audio/wav')
  res.end(ttsBuffer)
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${(server.address() as any).port}`

after(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
  await fs.rm(root, { recursive: true, force: true })
})

const ts = '2026-11-23T00:00:00.000Z'
const config = db.insert(schema.aiServiceConfigs).values({
  serviceType: 'audio',
  provider: 'openai-compatible',
  name: 'mock tts',
  baseUrl: base,
  apiKey: 'mock-key',
  model: JSON.stringify(['tts-1']),
  settings: JSON.stringify({
    defaultVoiceId: 'mock-voice',
    format: 'wav',
    cacheDir: path.join(root, 'tts-cache'),
    retryDelaysMs: [0, 0],
    concurrency: 1,
  }),
  isActive: true,
  isDefault: true,
  priority: 100,
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const drama = db.insert(schema.dramas).values({
  title: '配音 E2E',
  aspectRatio: '9:16',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
db.insert(schema.characterVoices).values({
  dramaId: drama.id,
  scope: 'narrator',
  name: '旁白',
  source: 'design',
  provider: 'openai-compatible',
  model: 'tts-1',
  externalVoiceId: 'mock-voice',
  language: 'Chinese',
  status: 'ready',
  isActive: true,
  createdAt: ts,
  updatedAt: ts,
}).run()
const episode = db.insert(schema.episodes).values({
  dramaId: drama.id,
  episodeNumber: 1,
  title: '第一集',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const shot = db.insert(schema.storyboards).values({
  episodeId: episode.id,
  storyboardNumber: 1,
  duration: 2,
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const lineOk = db.insert(schema.storyboardLines).values({
  storyboardId: shot.id,
  episodeId: episode.id,
  dramaId: drama.id,
  lineNo: 1,
  speakerName: '旁白',
  text: '你吃吧。',
  plannedStartMs: 200,
  plannedEndMs: 1200,
  status: 'pending',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const lineFail = db.insert(schema.storyboardLines).values({
  storyboardId: shot.id,
  episodeId: episode.id,
  dramaId: drama.id,
  lineNo: 2,
  speakerName: '旁白',
  text: '这句子会失败。',
  plannedStartMs: 1200,
  plannedEndMs: 2200,
  status: 'pending',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()

const performance = {
  emotion: null,
  speed: 1,
  instruct: null,
  pause_hints: [],
  pronunciation: {},
  notes: null,
}

test('本地假语音服务完成真实合成、落盘、时长探测与激活 Take；复用不重复请求', async () => {
  const first = await generateTake({ lineId: lineOk.id, performance })
  assert.equal(first.take.status, 'ready')
  assert.equal(first.cached, false)
  assert.ok(first.take.audioUrl)
  assert.ok(first.take.durationMs && first.take.durationMs >= 900, String(first.take.durationMs))
  assert.ok(first.take.hash)
  assert.equal(first.line.activeTakeId, first.take.id)
  assert.equal(first.line.audioUrl, first.take.audioUrl)
  assert.equal(first.line.status, 'ready')
  const callsAfterFirst = speechCalls
  assert.equal(callsAfterFirst, 1)

  const reused = await generateTake({ lineId: lineOk.id, performance, reuse: true })
  assert.equal(reused.cached, true)
  assert.equal(reused.take.id, first.take.id)
  assert.equal(speechCalls, callsAfterFirst)

  const takeRow = db.select().from(schema.lineTakes).where(eq(schema.lineTakes.id, first.take.id)).get()!
  assert.equal(takeRow.status, 'ready')
  assert.ok(takeRow.audioUrl)
})

test('单句语音失败只标该句失败，不污染已成功台词，并保留可重试错误', async () => {
  await assert.rejects(() => generateTake({ lineId: lineFail.id, performance }), /synthetic tts failure|语音/)
  assert.ok(failCalls >= 1, `failCalls=${failCalls}`)
  const failedLine = db.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.id, lineFail.id)).get()!
  assert.equal(failedLine.status, 'failed')
  assert.match(failedLine.error || '', /synthetic tts failure|语音/)
  assert.equal(failedLine.activeTakeId, null)
  const failedTake = db.select().from(schema.lineTakes).where(eq(schema.lineTakes.lineId, lineFail.id)).get()!
  assert.equal(failedTake.status, 'failed')
  assert.ok(failedTake.error)

  const okLine = db.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.id, lineOk.id)).get()!
  assert.equal(okLine.status, 'ready')
  assert.ok(okLine.activeTakeId)
  const status = takeStatus(episode.id)
  assert.equal(status.total, 2)
  assert.equal(status.ready, 1)
  assert.equal(status.failed, 1)
  assert.equal(status.stale, 0)
})