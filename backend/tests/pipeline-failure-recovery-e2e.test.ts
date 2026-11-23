/**
 * 短剧失败/恢复 E2E：上游 stale 阻断、导出并发/取消/重启收敛、上游媒体变化使成片与旧导出失效。
 * 全部使用临时 DB/媒体与本地 FFmpeg，不调用外部模型。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { eq } from 'drizzle-orm'

const require = createRequire(import.meta.url)
const ffmpegBin: string = process.env.FFMPEG_BIN || require('ffmpeg-static') || 'ffmpeg'
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-failure-e2e-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const fixtureDir = path.join(root, 'static', 'fixtures')
await fs.mkdir(path.join(fixtureDir, 'videos'), { recursive: true })
await fs.mkdir(path.join(fixtureDir, 'audio'), { recursive: true })
const filmAbs = path.join(fixtureDir, 'videos', 'film.mp4')
const film2Abs = path.join(fixtureDir, 'videos', 'film2.mp4')
const toneAbs = path.join(fixtureDir, 'audio', 'tone.wav')
execFileSync(ffmpegBin, [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'color=c=#334455:s=320x240:d=2:r=25',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
  '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', filmAbs,
])
await fs.copyFile(filmAbs, film2Abs)
execFileSync(ffmpegBin, [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1',
  '-c:a', 'pcm_s24le', '-ar', '48000', '-ac', '2', toneAbs,
])
const filmUrl = 'static/fixtures/videos/film.mp4'
const film2Url = 'static/fixtures/videos/film2.mp4'
const toneUrl = 'static/fixtures/audio/tone.wav'

const { db, schema } = await import('../src/db/index.ts')
const { createDirectorPlan, approveDirectorPlan, getDirectorPlan } = await import('../src/services/director-plan.ts')
const { currentDirectorAssetVersions } = await import('../src/services/director-asset-versions.ts')
const {
  createPlanDocumentForEpisode,
  confirmPlanDocument,
  getStoryboardPlanLineageIssues,
} = await import('../src/services/storyboard-plan-document.ts')
const { evaluateStoryboardGenerationGate } = await import('../src/services/storyboard-generation-gate.ts')
const { setCurrentFilm } = await import('../src/services/film-hub.ts')
const {
  startEpisodeExport,
  getExport,
  cancelExport,
  recoverInterruptedExports,
  resetExportRuntime,
} = await import('../src/services/export-service.ts')
const { buildDeliveryLineage } = await import('../src/services/delivery-lineage.ts')

after(async () => {
  resetExportRuntime()
  await fs.rm(root, { recursive: true, force: true })
})

const ts = '2026-11-23T00:00:00.000Z'
const script = '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。\n\n小满抬手挡开。'
const sourceRefs = [{ text: '阿青把碗推到小满面前。' }]
let seq = 0

async function seedEpisode() {
  const drama = db.insert(schema.dramas).values({ title: `失败恢复${++seq}`, aspectRatio: '9:16', createdAt: ts, updatedAt: ts }).returning().get()
  db.insert(schema.characters).values([
    { dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts },
    { dramaId: drama.id, name: '小满', createdAt: ts, updatedAt: ts },
  ]).run()
  const scene = db.insert(schema.scenes).values({ dramaId: drama.id, location: '面馆', time: '夜', prompt: '面馆夜景', createdAt: ts, updatedAt: ts }).returning().get()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id,
    episodeNumber: seq,
    title: '第一集',
    content: script,
    scriptContent: script,
    videoAudioMode: 'native',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const shots = db.insert(schema.storyboards).values([
    { episodeId: episode.id, sceneId: scene.id, storyboardNumber: 1, videoUrl: filmUrl, duration: 2, transition: 'cut', contractVersion: 1, createdAt: ts, updatedAt: ts },
    { episodeId: episode.id, sceneId: scene.id, storyboardNumber: 2, videoUrl: filmUrl, duration: 2, transition: 'cut', contractVersion: 1, createdAt: ts, updatedAt: ts },
  ]).returning().all()
  const line = db.insert(schema.storyboardLines).values({
    storyboardId: shots[0].id,
    episodeId: episode.id,
    dramaId: drama.id,
    lineNo: 1,
    speakerName: '阿青',
    text: '你吃吧。',
    plannedStartMs: 200,
    plannedEndMs: 1200,
    audioUrl: toneUrl,
    audioDurationMs: 1000,
    audioHash: `hash-${seq}`,
    status: 'ready',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  db.insert(schema.lineTakes).values({
    lineId: line.id, episodeId: episode.id, dramaId: drama.id, takeNo: 1,
    text: line.text, audioUrl: toneUrl, durationMs: 1000, hash: `take-${seq}`,
    status: 'ready', isActive: true, createdAt: ts,
  }).run()
  const film = db.insert(schema.videoMerges).values({
    episodeId: episode.id,
    dramaId: drama.id,
    title: '第一集成片',
    provider: 'ffmpeg',
    model: 'ffmpeg-concat-h264-aac',
    status: 'completed',
    kind: 'concat',
    origin: 'concat',
    mergedUrl: filmUrl,
    scenes: JSON.stringify([filmUrl, filmUrl]),
    mixOptions: JSON.stringify({ audioMode: 'native' }),
    duration: 2,
    createdAt: ts,
    completedAt: ts,
  }).returning().get()
  setCurrentFilm(episode.id, film.id)
  const context = {
    skills: { ids: ['director-planner'], hash: 'e2e' },
    knowledge: { ids: ['director-treatment'], version: 'e2e' },
    assets: currentDirectorAssetVersions(drama.id),
  }
  const d0 = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'preproduction',
    plan: {
      episodeIntent: '信任危机。',
      episodeStructure: '起承转合。',
      scenes: [{ sceneKey: 'S01', cast: ['阿青', '小满'], goal: '试探', result: '裂痕', sourceRefs }],
      keyBeats: [{ beatId: 'B1', text: '小满挡开', sourceRefs }],
      keyShots: [
        { directorShotId: 'D0-SH01', sceneKey: 'S01', beatIds: ['B1'], purpose: '建立', sourceRefs },
        { directorShotId: 'D0-SH02', sceneKey: 'S01', beatIds: ['B1'], purpose: '对峙', sourceRefs },
        { directorShotId: 'D0-SH03', sceneKey: 'S01', beatIds: ['B1'], purpose: '反应', sourceRefs },
      ],
    },
    sourceKind: 'raw_content',
    context,
  })
  approveDirectorPlan(d0.id, { approvedBy: 'e2e', note: 'D0' })
  const d1 = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'production',
    plan: {
      coverageLadder: { establishing: 1, master: 1, ots: 1, reaction: 1 },
      scenes: [{ sceneKey: 'S01', cast: ['阿青', '小满'], beatIds: ['B1'], sourceRefs }],
      keyShots: ['D0-SH01', 'D0-SH02', 'D0-SH03'].map((sourceD0ShotId, index) => ({
        directorShotId: `D1-SH0${index + 1}`,
        sourceD0ShotId,
        sceneKey: 'S01',
        beatIds: ['B1'],
        purpose: index === 0 ? '建立' : index === 1 ? '对峙' : '反应',
        sourceRefs,
      })),
    },
    sourcePlanId: d0.id,
    context,
  })
  const approvedD1 = approveDirectorPlan(d1.id, { approvedBy: 'e2e', note: 'D1' })
  const v3 = await createPlanDocumentForEpisode({ episodeId: episode.id })
  db.update(schema.storyboardV2Plans).set({ status: 'confirmed' }).where(eq(schema.storyboardV2Plans.id, v3.id)).run()
  db.update(schema.storyboards)
    .set({ planId: v3.id, planKind: 'v3', planVersion: 1 })
    .where(eq(schema.storyboards.id, shots[0].id))
    .run()
  return { drama, episode, shots, film, d0, d1: approvedD1, v3 }
}

async function waitExport(id: number, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const record = getExport(id)
    assert.ok(record)
    if (['completed', 'failed', 'cancelled'].includes(record.status || '')) return record
    if (Date.now() > deadline) throw new Error(`导出超时：${record.status} ${record.progress}`)
    await new Promise(resolve => setTimeout(resolve, 120))
  }
}

test('剧本变更使 D1/V3 计划 stale，并阻断确认、生成门禁和导出', async () => {
  const { episode, shots, d1, v3 } = await seedEpisode()
  db.update(schema.episodes).set({ scriptContent: `${script}\n\n阿青沉默。`, updatedAt: '2026-11-23T01:00:00.000Z' })
    .where(eq(schema.episodes.id, episode.id)).run()
  assert.equal(getDirectorPlan(d1.id)?.stale, true)
  assert.equal(getStoryboardPlanLineageIssues(episode.id, [shots[0].id]).some(issue => issue.code === 'plan_stale'), true)
  assert.throws(() => confirmPlanDocument(v3.id), /旧剧本|旧 D1|过期/)
  const gate = await evaluateStoryboardGenerationGate(episode.id, shots[0].id)
  assert.equal(gate.allowed, false)
  assert.ok(gate.blockers.some(issue => issue.code === 'plan_stale'))
  await assert.rejects(() => startEpisodeExport(episode.id, { kind: 'mix' }), /V3 分镜计划已过期|plan_stale/)
})

test('导出并发冲突、取消和重启收敛：不把部分结果标成完成', async () => {
  const { episode } = await seedEpisode()
  const first = await startEpisodeExport(episode.id, { kind: 'mix' })
  await assert.rejects(
    () => startEpisodeExport(episode.id, { kind: 'mix' }),
    (error: any) => error?.status === 409 && /进行中/.test(String(error.message)),
  )
  await cancelExport(first.record.id)
  const cancelled = await waitExport(first.record.id)
  assert.equal(cancelled.status, 'cancelled')
  const entries = await fs.readdir(path.join(root, 'static', 'projects', String(episode.dramaId), 'episodes', String(episode.id), 'exports', String(first.record.id))).catch(() => [] as string[])
  assert.equal(entries.some(name => name.endsWith('.wav')), false, entries.join('|'))

  const fake = db.insert(schema.episodeExports).values({
    episodeId: episode.id,
    kind: 'mix',
    status: 'running',
    progress: 42,
    createdAt: ts,
  }).returning().get()
  recoverInterruptedExports()
  const recovered = getExport(fake.id)!
  assert.equal(recovered.status, 'failed')
  assert.match(recovered.error || '', /服务重启/)
})

test('镜头媒体变化后当前成片与旧导出标记 stale', async () => {
  const { episode, shots, film } = await seedEpisode()
  const exported = await startEpisodeExport(episode.id, { kind: 'mix' })
  const done = await waitExport(exported.record.id)
  assert.equal(done.status, 'completed', done.error || '')
  const before = await buildDeliveryLineage(episode.id)
  assert.equal(before.findings.find(item => item.target === 'film')?.stale, false)
  assert.equal(before.findings.find(item => item.target === 'export' && item.id === done.id)?.stale, false)

  db.update(schema.storyboards).set({ videoUrl: film2Url, updatedAt: '2026-11-23T02:00:00.000Z' })
    .where(eq(schema.storyboards.id, shots[0].id)).run()
  const after = await buildDeliveryLineage(episode.id)
  const filmFinding = after.findings.find(item => item.target === 'film')
  assert.equal(filmFinding?.stale, true)
  assert.ok(filmFinding?.reasons.includes('shots_changed'))
  const exportFinding = after.findings.find(item => item.target === 'export' && item.id === done.id)
  assert.equal(exportFinding?.stale, true)
  assert.ok(exportFinding?.reasons.includes('source_video_changed'))
  assert.equal(after.current_film?.id, film.id)
})