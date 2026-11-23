/**
 * P1-7 交付血缘失效矩阵 E2E：台词 Take、字幕、BGM/环境声、剪辑字幕来源变化
 * 分别使混音/成片/导出/剪辑标记 stale；全部使用临时 DB/媒体与本地 FFmpeg。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { eq } from 'drizzle-orm'

const require = createRequire(import.meta.url)
const ffmpegBin: string = process.env.FFMPEG_BIN || require('ffmpeg-static') || 'ffmpeg'
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-lineage-matrix-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const mediaDir = path.join(root, 'static', 'fixtures', 'videos')
const audioDir = path.join(root, 'static', 'fixtures', 'audio')
await fs.mkdir(mediaDir, { recursive: true })
await fs.mkdir(audioDir, { recursive: true })
const filmAbs = path.join(mediaDir, 'film.mp4')
const tone1Abs = path.join(audioDir, 'tone-1.wav')
const tone2Abs = path.join(audioDir, 'tone-2.wav')
execFileSync(ffmpegBin, [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'color=c=#445566:s=320x240:d=2:r=25',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
  '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', filmAbs,
])
execFileSync(ffmpegBin, [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'sine=frequency=550:duration=2',
  '-c:a', 'pcm_s24le', '-ar', '48000', '-ac', '2', tone1Abs,
])
execFileSync(ffmpegBin, [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'lavfi', '-i', 'sine=frequency=770:duration=2',
  '-c:a', 'pcm_s24le', '-ar', '48000', '-ac', '2', tone2Abs,
])
const filmUrl = 'static/fixtures/videos/film.mp4'
const tone1Url = 'static/fixtures/audio/tone-1.wav'
const tone2Url = 'static/fixtures/audio/tone-2.wav'

const { db, schema } = await import('../src/db/index.ts')
const { setCurrentFilm } = await import('../src/services/film-hub.ts')
const { startEpisodeExport, getExport, getExportChecks, resetExportRuntime } = await import('../src/services/export-service.ts')
const { createMixRevision } = await import('../src/services/mix-plan.ts')
const { buildDeliveryLineage } = await import('../src/services/delivery-lineage.ts')
const { createSingleClipPlan, projectSettingsForAspect } = await import('../src/services/edit-plan.ts')
const { createEditRevision } = await import('../src/services/edit-revision-service.ts')
const { setEditWorkspaceMode } = await import('../src/services/app-settings.ts')

setEditWorkspaceMode('on')

after(async () => {
  resetExportRuntime()
  await fs.rm(root, { recursive: true, force: true })
})

const ts = '2026-11-23T00:00:00.000Z'
let seq = 0

function seedEpisode(options: { bgmUrl?: string | null } = {}) {
  const n = ++seq
  const drama = db.insert(schema.dramas).values({
    title: `血缘矩阵${n}`,
    aspectRatio: '9:16',
    bgmUrl: options.bgmUrl ?? null,
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id,
    episodeNumber: n,
    title: '第一集',
    content: '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。',
    scriptContent: '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。',
    videoAudioMode: 'native',
    bgmUrl: options.bgmUrl ?? null,
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const shot = db.insert(schema.storyboards).values({
    episodeId: episode.id,
    storyboardNumber: 1,
    videoUrl: filmUrl,
    duration: 2,
    transition: 'cut',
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
    speakerType: 'character',
    text: '你吃吧。',
    plannedStartMs: 200,
    plannedEndMs: 1200,
    audioUrl: tone1Url,
    audioDurationMs: 1000,
    audioHash: 'line-audio-1',
    status: 'ready',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const take = db.insert(schema.lineTakes).values({
    lineId: line.id,
    episodeId: episode.id,
    dramaId: drama.id,
    takeNo: 1,
    text: line.text,
    speakText: line.text,
    audioUrl: tone1Url,
    durationMs: 1000,
    hash: 'take-hash-1',
    status: 'ready',
    isActive: true,
    createdAt: ts,
  }).returning().get()
  db.update(schema.storyboardLines).set({ activeTakeId: take.id }).where(eq(schema.storyboardLines.id, line.id)).run()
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
    scenes: JSON.stringify([filmUrl]),
    mixOptions: JSON.stringify({ audioMode: 'native' }),
    duration: 2,
    createdAt: ts,
    completedAt: ts,
  }).returning().get()
  setCurrentFilm(episode.id, film.id)
  db.update(schema.episodes).set({ mixSourceMergeId: film.id }).where(eq(schema.episodes.id, episode.id)).run()
  return { drama, episode, shot, line, take, film }
}

async function waitExport(id: number, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const record = getExport(id)
    assert.ok(record)
    if (['completed', 'failed', 'cancelled'].includes(String(record.status || ''))) return record
    if (Date.now() > deadline) throw new Error(`导出超时：${record.status} ${record.progress}`)
    await new Promise(resolve => setTimeout(resolve, 120))
  }
}

function findingOf(lineage: Awaited<ReturnType<typeof buildDeliveryLineage>>, target: string, id?: number | null) {
  return lineage.findings.find(item => item.target === target && (id === undefined || item.id === id))
}

test('切换激活 Take 后混音、关联成片与旧导出 stale，预览检查与导出版本不再同源', async () => {
  const { episode, film, take } = seedEpisode()
  const revision = await createMixRevision(episode.id, '基线')
  db.update(schema.videoMerges).set({ mixRevisionId: revision.id }).where(eq(schema.videoMerges.id, film.id)).run()
  const started = await startEpisodeExport(episode.id, { kind: 'mix', sourceFilmId: film.id })
  const done = await waitExport(started.record.id)
  assert.equal(done.status, 'completed', done.error || '')

  const baseline = await buildDeliveryLineage(episode.id)
  assert.equal(findingOf(baseline, 'mix')?.stale, false, JSON.stringify(findingOf(baseline, 'mix')))
  assert.equal(findingOf(baseline, 'film')?.stale, false, JSON.stringify(findingOf(baseline, 'film')))
  assert.equal(findingOf(baseline, 'export', done.id)?.stale, false, JSON.stringify(findingOf(baseline, 'export', done.id)))
  const checksBefore = await getExportChecks(episode.id)
  assert.equal(checksBefore.mix.planHash, revision.planHash)
  assert.equal(done.planHash, revision.planHash)
  assert.equal(baseline.sources.lines[0]?.take_hash, 'take-hash-1')

  db.update(schema.lineTakes).set({ audioUrl: tone2Url, hash: 'take-hash-2' })
    .where(eq(schema.lineTakes.id, take.id)).run()
  db.update(schema.storyboardLines).set({
    audioUrl: tone2Url,
    audioHash: 'line-audio-2',
    updatedAt: '2026-12-01T00:00:00.000Z',
  }).where(eq(schema.storyboardLines.id, take.lineId)).run()

  const afterLine = await buildDeliveryLineage(episode.id)
  const mixFinding = findingOf(afterLine, 'mix')
  assert.equal(mixFinding?.stale, true)
  assert.ok(mixFinding?.reasons.includes('mix_plan_changed'), JSON.stringify(mixFinding))
  const filmFinding = findingOf(afterLine, 'film')
  assert.equal(filmFinding?.stale, true)
  assert.ok(filmFinding?.reasons.includes('source_mix_changed'), JSON.stringify(filmFinding))
  const exportFinding = findingOf(afterLine, 'export', done.id)
  assert.equal(exportFinding?.stale, true)
  assert.ok(exportFinding?.reasons.includes('mix_plan_changed'), JSON.stringify(exportFinding))
  assert.equal(afterLine.sources.lines[0]?.take_hash, 'take-hash-2')
  const checksAfter = await getExportChecks(episode.id)
  assert.notEqual(checksAfter.mix.planHash, done.planHash)
  assert.notEqual(checksAfter.mix.planHash, revision.planHash)
})

test('修改字幕文本后视频导出的字幕来源 stale，音频混音计划保持不变', async () => {
  const { episode, film, line } = seedEpisode()
  const revision = await createMixRevision(episode.id, '字幕基线')
  const started = await startEpisodeExport(episode.id, {
    kind: 'video',
    preset: 'vertical-hd',
    subtitleMode: 'soft',
    sourceFilmId: film.id,
  })
  const done = await waitExport(started.record.id, 60_000)
  assert.equal(done.status, 'completed', done.error || '')
  assert.ok(done.subtitleHash, '视频导出应记录字幕 hash')

  const baseline = await buildDeliveryLineage(episode.id)
  assert.equal(findingOf(baseline, 'export', done.id)?.stale, false, JSON.stringify(findingOf(baseline, 'export', done.id)))
  assert.equal(findingOf(baseline, 'mix')?.stale, false)
  const baselineSubtitleHash = baseline.sources.current_subtitle_hash
  assert.ok(baselineSubtitleHash)

  db.update(schema.storyboardLines).set({
    subtitleText: '你吃吧，别客气。',
    updatedAt: '2026-12-01T00:00:00.000Z',
  }).where(eq(schema.storyboardLines.id, line.id)).run()

  const afterSubtitle = await buildDeliveryLineage(episode.id)
  const exportFinding = findingOf(afterSubtitle, 'export', done.id)
  assert.equal(exportFinding?.stale, true)
  assert.ok(exportFinding?.reasons.includes('subtitle_changed'), JSON.stringify(exportFinding))
  assert.notEqual(afterSubtitle.sources.current_subtitle_hash, baselineSubtitleHash)
  assert.equal(findingOf(afterSubtitle, 'mix')?.stale, false, JSON.stringify(findingOf(afterSubtitle, 'mix')))
  assert.equal(afterSubtitle.sources.current_mix_plan_hash, revision.planHash)
})

test('BGM 与环境声素材变化分别使混音版本与导出 stale', async () => {
  const { episode, film } = seedEpisode({ bgmUrl: tone1Url })
  const revision = await createMixRevision(episode.id, 'BGM 基线')
  const started = await startEpisodeExport(episode.id, { kind: 'mix', sourceFilmId: film.id })
  const done = await waitExport(started.record.id)
  assert.equal(done.status, 'completed', done.error || '')
  assert.equal(findingOf(await buildDeliveryLineage(episode.id), 'mix')?.stale, false)

  db.update(schema.episodes).set({ bgmUrl: tone2Url, updatedAt: '2026-12-01T00:00:00.000Z' })
    .where(eq(schema.episodes.id, episode.id)).run()
  const afterBgm = await buildDeliveryLineage(episode.id)
  const bgmMix = findingOf(afterBgm, 'mix')
  assert.equal(bgmMix?.stale, true)
  assert.ok(bgmMix?.reasons.includes('mix_plan_changed'), JSON.stringify(bgmMix))
  const bgmExport = findingOf(afterBgm, 'export', done.id)
  assert.equal(bgmExport?.stale, true)
  assert.ok(bgmExport?.reasons.includes('mix_plan_changed'), JSON.stringify(bgmExport))
  assert.equal(afterBgm.sources.bgm_url, tone2Url)

  const track = db.insert(schema.episodeAudioTracks).values({
    episodeId: episode.id,
    dramaId: episode.dramaId,
    kind: 'ambience',
    role: 'ambience',
    name: '环境声',
    volume: 1,
    pan: 0,
    muted: false,
    solo: false,
    ducking: false,
    loop: false,
    locked: false,
    hidden: false,
    height: 72,
    sortOrder: 0,
    origin: 'sound-plan',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const clip = db.insert(schema.episodeAudioClips).values({
    trackId: track.id,
    episodeId: episode.id,
    startMs: 0,
    endMs: 2000,
    sourceStartMs: 0,
    gainDb: 0,
    pan: 0,
    fadeInMs: 0,
    fadeOutMs: 0,
    fadeCurve: 'linear',
    locked: false,
    muted: false,
    name: '环境声',
    sourceUrl: tone1Url,
    audioUrl: tone1Url,
    followTake: false,
    loop: false,
    status: 'ready',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const revision2 = await createMixRevision(episode.id, '环境声基线')
  const started2 = await startEpisodeExport(episode.id, { kind: 'mix', sourceFilmId: film.id })
  const done2 = await waitExport(started2.record.id)
  assert.equal(done2.status, 'completed', done2.error || '')
  assert.equal(findingOf(await buildDeliveryLineage(episode.id), 'mix')?.stale, false)

  db.update(schema.episodeAudioClips).set({ audioUrl: tone2Url, sourceUrl: tone2Url, updatedAt: '2026-12-02T00:00:00.000Z' })
    .where(eq(schema.episodeAudioClips.id, clip.id)).run()
  const afterRoomTone = await buildDeliveryLineage(episode.id)
  const roomMix = findingOf(afterRoomTone, 'mix')
  assert.equal(roomMix?.stale, true)
  assert.ok(roomMix?.reasons.includes('mix_plan_changed'), JSON.stringify(roomMix))
  const roomExport = findingOf(afterRoomTone, 'export', done2.id)
  assert.equal(roomExport?.stale, true)
  assert.ok(roomExport?.reasons.includes('mix_plan_changed'), JSON.stringify(roomExport))
  assert.equal(afterRoomTone.sources.current_mix_plan_hash === revision2.planHash, false)
})

test('剪辑引用 Take 的音频变化后标记来源 stale', async () => {
  const { drama, episode, film, take } = seedEpisode()
  const project = db.insert(schema.editProjects).values({
    episodeId: episode.id,
    dramaId: drama.id,
    sourceMergeId: film.id,
    sourceUrl: filmUrl,
    title: 'Take 剪辑工程',
    status: 'active',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const plan = createSingleClipPlan(episode.id, {
    kind: 'take',
    id: take.id,
    url: tone1Url,
    durationMs: 1000,
    width: 320,
    height: 240,
    fps: 25,
    hasAudio: true,
    fingerprint: 'lineage-take',
  }, projectSettingsForAspect('9:16', 25))
  plan.subtitles = []
  const created = createEditRevision(project, { plan, note: 'Take 基线', update_draft: false, force: true })
  db.update(schema.episodes).set({
    editProjectId: project.id,
    editRevisionId: created.revision.id,
    editPlanHash: created.revision.plan_hash,
    editSyncHash: created.revision.edit_sync_hash,
  }).where(eq(schema.episodes.id, episode.id)).run()
  assert.equal(findingOf(await buildDeliveryLineage(episode.id), 'edit')?.stale, false)

  db.update(schema.lineTakes).set({ audioUrl: tone2Url, hash: 'take-hash-2' })
    .where(eq(schema.lineTakes.id, take.id)).run()
  const afterTake = await buildDeliveryLineage(episode.id)
  const editFinding = findingOf(afterTake, 'edit')
  assert.equal(editFinding?.stale, true)
  assert.ok(editFinding?.reasons.includes('edit_take_source_changed'), JSON.stringify(editFinding))
})

test('台词修改后剪辑跟随字幕与编辑导出标记来源 stale，不再显示已同步', async () => {
  const { drama, episode, line, film } = seedEpisode()
  const project = db.insert(schema.editProjects).values({
    episodeId: episode.id,
    dramaId: drama.id,
    sourceMergeId: film.id,
    sourceUrl: filmUrl,
    title: '剪辑工程',
    status: 'active',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const plan = createSingleClipPlan(episode.id, {
    kind: 'episode-video',
    id: film.id,
    url: filmUrl,
    durationMs: 2000,
    width: 320,
    height: 240,
    fps: 25,
    hasAudio: true,
    fingerprint: 'lineage-film',
  }, projectSettingsForAspect('9:16', 25))
  plan.subtitles = [{
    id: `cue_line_${line.id}`,
    text: line.text,
    startMs: 200,
    endMs: 1200,
    style: 'default',
    role: line.speakerName,
    source: 'line',
    follow: true,
    anchor: { clipId: plan.clips[0].id, offsetMs: 200 },
    lineId: line.id,
    warnings: [],
  }]
  const created = createEditRevision(project, { plan, note: '血缘基线', update_draft: false, force: true })
  db.update(schema.episodes).set({
    editProjectId: project.id,
    editRevisionId: created.revision.id,
    editPlanHash: created.revision.plan_hash,
    editSyncHash: created.revision.edit_sync_hash,
  }).where(eq(schema.episodes.id, episode.id)).run()
  const editExport = db.insert(schema.episodeExports).values({
    episodeId: episode.id,
    kind: 'edit',
    preset: 'vertical-hd',
    status: 'completed',
    progress: 100,
    projectId: project.id,
    sourceMergeId: film.id,
    editRevisionId: created.revision.id,
    editPlanHash: created.revision.plan_hash,
    editSyncHash: created.revision.edit_sync_hash,
    createdAt: ts,
    finishedAt: ts,
  }).returning().get()

  const baseline = await buildDeliveryLineage(episode.id)
  assert.equal(findingOf(baseline, 'edit')?.stale, false, JSON.stringify(findingOf(baseline, 'edit')))
  assert.equal(findingOf(baseline, 'export', editExport.id)?.stale, false)
  assert.deepEqual(baseline.sources.edit_source_issues, [])

  db.update(schema.storyboardLines).set({
    text: '你吃吧，别客气。',
    subtitleText: '你吃吧，别客气。',
    updatedAt: '2026-12-03T00:00:00.000Z',
  }).where(eq(schema.storyboardLines.id, line.id)).run()

  const afterLine = await buildDeliveryLineage(episode.id)
  const editFinding = findingOf(afterLine, 'edit')
  assert.equal(editFinding?.stale, true)
  assert.ok(editFinding?.reasons.includes('edit_subtitle_source_changed'), JSON.stringify(editFinding))
  assert.ok(!editFinding?.reasons.includes('edit_plan_changed'))
  const exportFinding = findingOf(afterLine, 'export', editExport.id)
  assert.equal(exportFinding?.stale, true, JSON.stringify({
    exportFinding,
    exports: afterLine.exports,
    issues: afterLine.sources.edit_source_issues,
  }))
  assert.ok(exportFinding?.reasons.includes('edit_subtitle_source_changed'), JSON.stringify(exportFinding))
  assert.deepEqual(afterLine.sources.edit_source_issues, ['edit_subtitle_source_changed'])
})