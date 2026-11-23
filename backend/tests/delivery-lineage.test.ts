import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-delivery-lineage-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { buildDeliveryLineage } = await import('../src/services/delivery-lineage.ts')
const { sourceVideoHashOf } = await import('../src/services/export-service.ts')

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

const ts = '2026-11-23T00:00:00.000Z'

async function seed() {
  const drama = db.insert(schema.dramas).values({
    title: '交付血缘测试',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id,
    episodeNumber: 1,
    title: '第一集',
    content: '## S01\n阿青把碗推到小满面前。',
    scriptContent: '## S01\n阿青把碗推到小满面前。',
    videoAudioMode: 'native',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const shots = db.insert(schema.storyboards).values([
    {
      episodeId: episode.id,
      storyboardNumber: 1,
      videoUrl: 'static/videos/shot-1-v1.mp4',
      duration: 3,
      transition: 'cut',
      createdAt: ts,
      updatedAt: ts,
    },
    {
      episodeId: episode.id,
      storyboardNumber: 2,
      videoUrl: 'static/videos/shot-2-v1.mp4',
      duration: 4,
      transition: 'cut',
      createdAt: ts,
      updatedAt: ts,
    },
  ]).returning().all()
  const line = db.insert(schema.storyboardLines).values({
    storyboardId: shots[0].id,
    episodeId: episode.id,
    dramaId: drama.id,
    lineNo: 1,
    speakerName: '阿青',
    text: '你吃吧。',
    audioHash: 'audio-hash-1',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const film = db.insert(schema.videoMerges).values({
    episodeId: episode.id,
    dramaId: drama.id,
    title: '第一集成片',
    provider: 'ffmpeg',
    model: 'ffmpeg-concat-h264-aac',
    kind: 'concat',
    origin: 'concat',
    status: 'completed',
    mergedUrl: 'static/videos/film-v1.mp4',
    scenes: JSON.stringify(['static/videos/shot-1-v1.mp4', 'static/videos/shot-2-v1.mp4']),
    mixOptions: JSON.stringify({ audioMode: 'native' }),
    duration: 7,
    createdAt: ts,
    completedAt: ts,
  }).returning().get()
  db.update(schema.episodes)
    .set({ currentFilmId: film.id, mixSourceMergeId: film.id })
    .where(eq(schema.episodes.id, episode.id))
    .run()
  const episodeRow = db.select().from(schema.episodes).where(eq(schema.episodes.id, episode.id)).get()!
  const sourceHash = sourceVideoHashOf(episode.id, episodeRow)
  const exported = db.insert(schema.episodeExports).values({
    episodeId: episode.id,
    kind: 'video',
    status: 'completed',
    sourceVideoHash: sourceHash,
    filmId: film.id,
    sourceMergeId: film.id,
    outputUrl: 'static/videos/export-v1.mp4',
    isCurrent: true,
    createdAt: ts,
    finishedAt: ts,
  }).returning().get()
  return { drama, episode, shots, line, film, exported, sourceHash }
}

test('交付血缘列出镜头/台词来源，并追踪当前成片与导出', async () => {
  const { episode, film, exported } = await seed()
  const lineage = await buildDeliveryLineage(episode.id)
  assert.equal(lineage.sources.shots.length, 2)
  assert.equal(lineage.sources.lines.length, 1)
  assert.equal(lineage.sources.lines[0].audio_hash, 'audio-hash-1')
  assert.equal(lineage.current_film?.id, film.id)
  assert.equal(lineage.exports.length, 1)
  assert.equal(lineage.exports[0].id, exported.id)
  assert.equal(lineage.exports[0].film_id, film.id)
  const filmFinding = lineage.findings.find(item => item.target === 'film')
  assert.ok(filmFinding)
  assert.equal(filmFinding!.stale, false)
  const exportFinding = lineage.findings.find(item => item.target === 'export' && item.id === exported.id)
  assert.ok(exportFinding)
  assert.equal(exportFinding!.stale, false)
})

test('镜头视频变化后当前成片与旧导出标记 stale 并给出恢复动作', async () => {
  const { episode, shots, exported } = await seed()
  db.update(schema.storyboards)
    .set({ videoUrl: 'static/videos/shot-1-v2.mp4', updatedAt: '2026-11-23T01:00:00.000Z' })
    .where(eq(schema.storyboards.id, shots[0].id))
    .run()
  const lineage = await buildDeliveryLineage(episode.id)
  const filmFinding = lineage.findings.find(item => item.target === 'film')!
  assert.equal(filmFinding.stale, true)
  assert.ok(filmFinding.reasons.includes('shots_changed'))
  const exportFinding = lineage.findings.find(item => item.target === 'export' && item.id === exported.id)!
  assert.equal(exportFinding.stale, true)
  assert.ok(exportFinding.reasons.includes('source_video_changed'))
  assert.match(filmFinding.action, /重新/)
  assert.match(exportFinding.action, /重新导出/)
  assert.ok(lineage.summary.stale >= 2)
})

test('未知集返回明确错误', async () => {
  await assert.rejects(() => buildDeliveryLineage(99999), /剧集不存在/)
})