/**
 * 短剧单集状态流转 E2E（mock 媒体，不调用模型）：
 * 剧本 → D0/D1 → V3 草案 → 混音版本 → 剪辑工程/版本 → 混音导出 → 交付血缘。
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
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-pipeline-state-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
await fs.mkdir(path.join(root, 'static', 'projects'), { recursive: true })

const { db, schema } = await import('../src/db/index.ts')
const { createDirectorPlan, approveDirectorPlan } = await import('../src/services/director-plan.ts')
const { currentDirectorAssetVersions } = await import('../src/services/director-asset-versions.ts')
const { createPlanDocumentForEpisode, getPlanDocument } = await import('../src/services/storyboard-plan-document.ts')
const { createMixRevision, listMixRevisions } = await import('../src/services/mix-plan.ts')
const { setEditWorkspaceMode } = await import('../src/services/app-settings.ts')
const { setCurrentFilm } = await import('../src/services/film-hub.ts')
const { openProjectForFilm } = await import('../src/services/edit-project-service.ts')
const { getEpisodeEditState } = await import('../src/services/edit-service.ts')
const { currentRevisionFor } = await import('../src/services/edit-draft-service.ts')
const { startEpisodeExport, getExport, resetExportRuntime } = await import('../src/services/export-service.ts')
const { buildDeliveryLineage } = await import('../src/services/delivery-lineage.ts')

after(async () => {
  resetExportRuntime()
  await fs.rm(root, { recursive: true, force: true })
})

const ts = '2026-11-23T00:00:00.000Z'
const script = '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。\n\n小满抬手挡开。'
const sourceRefs = [{ text: '阿青把碗推到小满面前。' }]
const dramaDir = path.join(root, 'static', 'projects', '1')
await fs.mkdir(path.join(dramaDir, 'videos'), { recursive: true })
await fs.mkdir(path.join(dramaDir, 'audio'), { recursive: true })
const filmAbs = path.join(dramaDir, 'videos', 'film.mp4')
const toneAbs = path.join(dramaDir, 'audio', 'tone.wav')
execFileSync(ffmpegBin, [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'color=c=#334455:s=320x240:d=2:r=25',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
  '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', filmAbs,
])
execFileSync(ffmpegBin, [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1',
  '-c:a', 'pcm_s24le', '-ar', '48000', '-ac', '2', toneAbs,
])
const filmUrl = 'static/projects/1/videos/film.mp4'
const toneUrl = 'static/projects/1/audio/tone.wav'

const drama = db.insert(schema.dramas).values({
  title: '状态流转 E2E',
  aspectRatio: '9:16',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
db.insert(schema.characters).values([
  { dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts },
  { dramaId: drama.id, name: '小满', createdAt: ts, updatedAt: ts },
]).run()
const scene = db.insert(schema.scenes).values({
  dramaId: drama.id,
  location: '面馆',
  time: '夜',
  prompt: '面馆夜景',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const episode = db.insert(schema.episodes).values({
  dramaId: drama.id,
  episodeNumber: 1,
  title: '第一集',
  content: script,
  scriptContent: script,
  videoAudioMode: 'native',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const shots = db.insert(schema.storyboards).values([
  { episodeId: episode.id, sceneId: scene.id, storyboardNumber: 1, videoUrl: filmUrl, duration: 2, transition: 'cut', createdAt: ts, updatedAt: ts },
  { episodeId: episode.id, sceneId: scene.id, storyboardNumber: 2, videoUrl: filmUrl, duration: 2, transition: 'cut', createdAt: ts, updatedAt: ts },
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
  audioHash: 'e2e-audio-hash',
  status: 'ready',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
db.insert(schema.lineTakes).values({
  lineId: line.id,
  episodeId: episode.id,
  dramaId: drama.id,
  takeNo: 1,
  text: line.text,
  audioUrl: toneUrl,
  durationMs: 1000,
  hash: 'e2e-take-hash',
  status: 'ready',
  isActive: true,
  createdAt: ts,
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
db.update(schema.episodes).set({ mixSourceMergeId: film.id }).where(eq(schema.episodes.id, episode.id)).run()

const context = {
  skills: { ids: ['director-planner'], hash: 'e2e-skill' },
  knowledge: { ids: ['director-treatment'], version: 'e2e-knowledge' },
  assets: currentDirectorAssetVersions(drama.id),
}
const d0Plan = {
  episodeIntent: '一碗面引出信任危机。',
  episodeStructure: '起：推碗；转：挡开；合：裂痕。',
  scenes: [{ sceneKey: 'S01', location: '面馆', time: '夜', cast: ['阿青', '小满'], goal: '试探', obstacle: '拒绝', turn: '挡开', result: '裂痕', sourceRefs }],
  keyBeats: [{ beatId: 'B1', text: '小满挡开碗', sourceRefs }],
  keyShots: [
    { directorShotId: 'D0-SH01', sceneKey: 'S01', beatIds: ['B1'], purpose: '建立', sourceRefs },
    { directorShotId: 'D0-SH02', sceneKey: 'S01', beatIds: ['B1'], purpose: '对峙', sourceRefs },
    { directorShotId: 'D0-SH03', sceneKey: 'S01', beatIds: ['B1'], purpose: '反应', sourceRefs },
  ],
}
const d1Plan = {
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
}

test('剧本→D0/D1→V3 草案→混音→剪辑→导出→成片血缘保持可追溯', async () => {
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan, sourceKind: 'raw_content', context })
  approveDirectorPlan(d0.id, { approvedBy: 'e2e', note: 'D0' })
  const d1 = await createDirectorPlan({ episodeId: episode.id, stage: 'production', plan: d1Plan, sourcePlanId: d0.id, context })
  const approvedD1 = approveDirectorPlan(d1.id, { approvedBy: 'e2e', note: 'D1' })
  assert.equal(approvedD1.status, 'approved')
  assert.equal(approvedD1.stale, false)

  const v3 = await createPlanDocumentForEpisode({ episodeId: episode.id })
  assert.equal(v3.plan_kind, 'v3')
  assert.equal(v3.status, 'draft')
  assert.equal(v3.stale, false)
  assert.ok(getPlanDocument(v3.id))

  const mixRevision = await createMixRevision(episode.id, 'E2E 混音')
  assert.ok(mixRevision.planHash)
  assert.equal(mixRevision.sourceFilmId, film.id)
  assert.equal(listMixRevisions(episode.id)[0].id, mixRevision.id)

  setEditWorkspaceMode('on')
  const opened = openProjectForFilm(episode.id, film.id)
  const state = await getEpisodeEditState(episode.id, opened.project.id)
  assert.equal(state.mode, 'on')
  assert.equal(state.project?.id, opened.project.id)
  const revision = currentRevisionFor(opened.project.id)
  assert.ok(revision, '剪辑工程应建立当前版本')
  assert.ok(revision.planHash)
  assert.ok(revision.editSyncHash)

  const { record } = await startEpisodeExport(episode.id, { kind: 'mix', sourceFilmId: film.id })
  const deadline = Date.now() + 20_000
  let done = getExport(record.id)!
  while (!['completed', 'failed', 'cancelled'].includes(done.status || '') && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 120))
    done = getExport(record.id)!
  }
  assert.equal(done.status, 'completed', JSON.stringify({ status: done.status, progress: done.progress, error: done.error }))
  assert.ok(done.outputUrl)
  assert.ok(done.planHash)
  assert.equal(done.planHash, mixRevision.planHash)

  const lineage = await buildDeliveryLineage(episode.id)
  assert.equal(lineage.sources.current_film_id, film.id)
  assert.equal(lineage.sources.mix_revision_id, mixRevision.id)
  assert.ok(lineage.sources.shots.length >= 2)
  assert.ok(lineage.sources.lines.length >= 1)
  const exported = lineage.exports.find(item => item.id === done.id)
  assert.ok(exported)
  assert.ok(exported!.film_id === film.id || exported!.source_merge_id === film.id, JSON.stringify(exported))
  const exportFinding = lineage.findings.find(item => item.target === 'export' && item.id === done.id)
  assert.ok(exportFinding)
  assert.equal(exportFinding!.stale, false, JSON.stringify(exportFinding))
  const filmFinding = lineage.findings.find(item => item.target === 'film')
  assert.ok(filmFinding)
  assert.equal(filmFinding!.stale, false, JSON.stringify(filmFinding))
  const mixFinding = lineage.findings.find(item => item.target === 'mix')
  assert.ok(mixFinding)
  assert.equal(mixFinding!.stale, false, JSON.stringify(mixFinding))

  const videoStarted = await startEpisodeExport(episode.id, {
    kind: 'video',
    preset: 'vertical-hd',
    subtitleMode: 'soft',
    setCurrent: true,
    sourceFilmId: film.id,
  })
  let videoDone = getExport(videoStarted.record.id)!
  const videoDeadline = Date.now() + 60_000
  while (!['completed', 'failed', 'cancelled'].includes(videoDone.status || '') && Date.now() < videoDeadline) {
    await new Promise(resolve => setTimeout(resolve, 120))
    videoDone = getExport(videoStarted.record.id)!
  }
  assert.equal(videoDone.status, 'completed', videoDone.error || '')
  assert.ok(videoDone.outputUrl)
  assert.ok(videoDone.filmId, '视频导出应投影成片')
  const current = db.select().from(schema.episodes).where(eq(schema.episodes.id, episode.id)).get()!
  assert.equal(current.currentFilmId, videoDone.filmId)
  const afterVideo = await buildDeliveryLineage(episode.id)
  assert.equal(afterVideo.current_film?.id, videoDone.filmId)
  const videoExportFinding = afterVideo.findings.find(item => item.target === 'export' && item.id === videoDone.id)
  assert.ok(videoExportFinding)
  assert.equal(videoExportFinding!.stale, false, JSON.stringify(videoExportFinding))
})