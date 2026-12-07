/**
 * 短剧工作台 UI 实审 fixture：临时 DB + 占位视频/音频。
 * 用法：HUOBAO_FIXTURE_ROOT=/tmp/huobao-ui-fixture npm run ...（在 backend 下用 tsx 执行）。
 * 不读写生产 data/，不调用任何外部模型。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { eq } from 'drizzle-orm'

const root = process.env.HUOBAO_FIXTURE_ROOT || path.join(os.tmpdir(), `huobao-ui-fixture-${Date.now()}`)
fs.mkdirSync(path.join(root, 'static', 'videos'), { recursive: true })
fs.mkdirSync(path.join(root, 'static', 'tts'), { recursive: true })
process.env.HUOBAO_DATA_DIR = root
process.env.SQLITE_PATH = path.join(root, 'huobao.sqlite3')
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const require = createRequire(import.meta.url)
const ffmpeg = process.env.FFMPEG_BIN || require('ffmpeg-static')
const filmAbs = path.join(root, 'static', 'videos', 'fixture-film.mp4')
const voiceAbs = path.join(root, 'static', 'tts', 'fixture-line.mp3')
if (!fs.existsSync(filmAbs)) {
  execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=#3a4a5a:s=640x360:d=4:r=25',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
    '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', filmAbs,
  ])
}
if (!fs.existsSync(voiceAbs)) {
  execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1',
    '-c:a', 'libmp3lame', voiceAbs,
  ])
}

const { db, schema } = await import('../src/db/index.ts')
const { createDirectorPlan, approveDirectorPlan } = await import('../src/services/director-plan.ts')
const { currentDirectorAssetVersions } = await import('../src/services/director-asset-versions.ts')

const ts = '2026-11-23T00:00:00.000Z'
const content = '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。\n\n小满抬手挡开。'
const sourceRefs = [{ text: '阿青把碗推到小满面前。' }]

const drama = db.insert(schema.dramas).values({
  title: '短剧工作台隔离样例',
  aspectRatio: '9:16',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()

const characters = db.insert(schema.characters).values([
  { dramaId: drama.id, name: '阿青', appearance: '深色外套，短发', createdAt: ts, updatedAt: ts },
  { dramaId: drama.id, name: '小满', appearance: '浅色毛衣，马尾', createdAt: ts, updatedAt: ts },
]).returning().all()
const scene = db.insert(schema.scenes).values({
  dramaId: drama.id,
  location: '面馆',
  time: '夜',
  prompt: '深夜面馆内景，暖黄灯，吧台在后景',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const prop = db.insert(schema.props).values({
  dramaId: drama.id,
  name: '碗',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()

const episode = db.insert(schema.episodes).values({
  dramaId: drama.id,
  episodeNumber: 1,
  title: '第一集',
  content,
  scriptContent: content,
  editEnabled: true,
  videoAudioMode: 'native',
  createdAt: ts,
  updatedAt: ts,
}).returning().get()

const filmUrl = 'static/videos/fixture-film.mp4'
const shots = db.insert(schema.storyboards).values([1, 2, 3].map(number => ({
  episodeId: episode.id,
  sceneId: scene.id,
  storyboardNumber: number,
  title: `S01-${number}`,
  location: '面馆',
  time: '夜',
  shotType: number === 1 ? '全景' : number === 2 ? '中景' : '特写',
  angle: '平视',
  movement: '固定',
  duration: 4,
  transition: 'cut',
  videoPrompt: number === 1
    ? '0-2s：阿青把碗推到小满面前。\n2-4s：小满看向碗。\n声音：碗底轻响'
    : number === 2
      ? '0-2s：小满抬手挡开。\n2-4s：两人对视。'
      : '0-4s：小满抬眼看向阿青。',
  videoUrl: filmUrl,
  status: 'completed',
  contractVersion: 1,
  createdAt: ts,
  updatedAt: ts,
}))).returning().all()

db.insert(schema.storyboardSkeletons).values(shots.map((shot, index) => ({
  jobId: 1,
  episodeId: episode.id,
  dramaId: drama.id,
  storyboardNumber: shot.storyboardNumber,
  storyboardId: shot.id,
  title: shot.title,
  location: '面馆',
  time: '夜',
  actionSummary: index === 1 ? '小满抬手挡开' : '阿青把碗推到小满面前',
  sourceExcerpt: index === 1 ? '小满抬手挡开。' : '阿青把碗推到小满面前。',
  status: 'validated',
  createdAt: ts,
  updatedAt: ts,
}))).run()

const take = db.insert(schema.lineTakes).values({
  lineId: 0,
  episodeId: episode.id,
  dramaId: drama.id,
  takeNo: 1,
  text: '你吃吧。',
  audioUrl: 'static/tts/fixture-line.mp3',
  durationMs: 1000,
  hash: 'fixture-take-hash',
  status: 'ready',
  isActive: true,
  createdAt: ts,
}).returning().get()
const lines = db.insert(schema.storyboardLines).values([
  {
    storyboardId: shots[0].id,
    episodeId: episode.id,
    dramaId: drama.id,
    lineNo: 1,
    characterId: characters[0].id,
    speakerName: '阿青',
    text: '你吃吧。',
    plannedStartMs: 500,
    plannedEndMs: 1500,
    audioUrl: 'static/tts/fixture-line.mp3',
    audioDurationMs: 1000,
    audioHash: 'fixture-audio-hash',
    activeTakeId: take.id,
    status: 'ready',
    createdAt: ts,
    updatedAt: ts,
  },
  {
    storyboardId: shots[1].id,
    episodeId: episode.id,
    dramaId: drama.id,
    lineNo: 2,
    characterId: characters[1].id,
    speakerName: '小满',
    text: '我不饿。',
    plannedStartMs: 500,
    plannedEndMs: 1700,
    audioUrl: 'static/tts/fixture-line.mp3',
    audioDurationMs: 1000,
    audioHash: 'fixture-audio-hash-2',
    status: 'ready',
    createdAt: ts,
    updatedAt: ts,
  },
]).returning().all()
db.update(schema.lineTakes).set({ lineId: lines[0].id }).where(eq(schema.lineTakes.id, take.id)).run()

const film = db.insert(schema.videoMerges).values({
  episodeId: episode.id,
  dramaId: drama.id,
  title: '第一集成片',
  provider: 'ffmpeg',
  model: 'ffmpeg-concat-h264-aac',
  kind: 'concat',
  origin: 'concat',
  status: 'completed',
  mergedUrl: filmUrl,
  scenes: JSON.stringify([filmUrl, filmUrl, filmUrl]),
  mixOptions: JSON.stringify({ audioMode: 'native' }),
  duration: 12,
  createdAt: ts,
  completedAt: ts,
}).returning().get()
db.update(schema.episodes)
  .set({ currentFilmId: film.id, mixSourceMergeId: film.id })
  .where(eq(schema.episodes.id, episode.id))
  .run()

const context = {
  skills: { ids: ['director-planner'], hash: 'fixture' },
  knowledge: { ids: ['director-treatment'], version: 'fixture' },
  assets: currentDirectorAssetVersions(drama.id),
}
const d0Plan = {
  episodeIntent: '一碗面引出两人的信任危机。',
  episodeStructure: '开场钩子：面馆打烊前；转折：小满拒绝；集尾：阿青留下钱离开。',
  scenes: [{
    sceneKey: 'S01',
    location: '面馆',
    time: '夜',
    cast: ['阿青', '小满'],
    goal: '阿青希望小满吃面',
    obstacle: '小满不肯吃',
    turn: '小满说出真实原因',
    result: '两人关系出现裂痕',
    sourceRefs,
  }],
  keyBeats: [{ beatId: 'B1', text: '小满挡开碗', sourceRefs }],
  keyShots: [
    { directorShotId: 'D0-SH01', sceneKey: 'S01', beatIds: ['B1'], purpose: '建立空间', sourceRefs },
    { directorShotId: 'D0-SH02', sceneKey: 'S01', beatIds: ['B1'], purpose: '关系对峙', sourceRefs },
    { directorShotId: 'D0-SH03', sceneKey: 'S01', beatIds: ['B1'], purpose: '情绪反应', sourceRefs },
  ],
  derivations: [{
    sourceRefs,
    result: '小满抬手挡开碗',
    reason: '把原文动作压缩为可拍动作，保留拒绝含义',
    target: { beatId: 'B1' },
  }],
}
const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan, sourceKind: 'raw_content', context })
approveDirectorPlan(d0.id, { approvedBy: 'fixture', note: 'fixture D0' })

const d1Plan = {
  coverageLadder: { establishing: 1, master: 1, ots: 2, reaction: 1 },
  scenes: [{ sceneKey: 'S01', cast: ['阿青', '小满'], beatIds: ['B1'], sourceRefs }],
  keyShots: ['D0-SH01', 'D0-SH02', 'D0-SH03'].map((sourceD0ShotId, index) => ({
    directorShotId: `D1-SH${String(index + 1).padStart(2, '0')}`,
    sourceD0ShotId,
    sceneKey: 'S01',
    beatIds: ['B1'],
    purpose: index === 0 ? '建立空间' : index === 1 ? '关系对峙' : '情绪反应',
    sourceRefs,
  })),
  continuityStates: [
    {
      shotRef: 'D1-SH01',
      sceneKey: 'S01',
      entry: { pose: '站立', screenPosition: '画面左', gaze: '看碗', orientation: '面向右', wardrobe: '深色外套', heldProp: '碗', propHand: '右手', propState: '完好', lighting: '暖黄', weather: '室内', timeOfDay: '夜', doors: '左侧门关闭', landmarks: '吧台在后景', extras: '无', vfx: '无', speed: '常速', injuries: '无' },
      exit: { pose: '站立', screenPosition: '画面左', gaze: '看小满', orientation: '面向右', wardrobe: '深色外套', heldProp: '碗', propHand: '右手', propState: '完好', lighting: '暖黄', weather: '室内', timeOfDay: '夜', doors: '左侧门关闭', landmarks: '吧台在后景', extras: '无', vfx: '无', speed: '常速', injuries: '无' },
      changes: [],
    },
    {
      shotRef: 'D1-SH02',
      sceneKey: 'S01',
      entry: { pose: '站立', screenPosition: '画面左', gaze: '看小满', orientation: '面向右', wardrobe: '深色外套', heldProp: '碗', propHand: '右手', propState: '完好', lighting: '暖黄', weather: '室内', timeOfDay: '夜', doors: '左侧门关闭', landmarks: '吧台在后景', extras: '无', vfx: '无', speed: '常速', injuries: '无' },
      exit: { pose: '站立', screenPosition: '画面左', gaze: '看小满', orientation: '面向右', wardrobe: '深色外套', heldProp: '碗', propHand: '右手', propState: '完好', lighting: '暖黄', weather: '室内', timeOfDay: '夜', doors: '左侧门关闭', landmarks: '吧台在后景', extras: '无', vfx: '无', speed: '常速', injuries: '无' },
      changes: [],
    },
  ],
  actionChains: [{
    actionId: 'A1',
    kind: 'fight',
    sceneKey: 'S01',
    participants: ['阿青', '小满'],
    events: [
      { phase: 'setup', description: '阿青把碗推近', participants: ['阿青'], positions: '面馆中央', direction: '向右', speed: '常速', landmark: '吧台', props: ['碗'], stateBefore: '对峙', stateAfter: '逼近', cuttableAt: '推近后', sourceRefs },
      { phase: 'contact', description: '小满抬手挡开', participants: ['阿青', '小满'], positions: '面馆中央', direction: '由左向右', speed: '快', landmark: '吧台', props: ['碗'], stateBefore: '逼近', stateAfter: '格挡', cuttableAt: '接触后 0.4s', sourceRefs },
      { phase: 'result', description: '两人对视', participants: ['阿青', '小满'], positions: '面馆中央', direction: '相对', speed: '慢', landmark: '吧台', props: ['碗'], stateBefore: '格挡', stateAfter: '僵持', cuttableAt: '对视后', sourceRefs },
    ],
    coverage: [
      { type: 'main', shotRef: 'D1-SH02', participant: '小满', purpose: '挡开主动作' },
      { type: 'geography', shotRef: 'D1-SH01', participant: '阿青', purpose: '建立空间' },
      { type: 'reaction', shotRef: 'D1-SH01', participant: '阿青', purpose: '阿青反应' },
      { type: 'reaction', shotRef: 'D1-SH02', participant: '小满', purpose: '小满反应' },
      { type: 'insert', shotRef: 'D1-SH02', participant: '碗', purpose: '碗沿细节' },
    ],
    score: '',
    round: '',
    equipment: ['碗'],
    boundary: '面馆内',
    sfx: ['碗底轻响'],
    vfx: ['无'],
    safety: '不击打面部',
  }],
}
const d1 = await createDirectorPlan({ episodeId: episode.id, stage: 'production', plan: d1Plan, sourcePlanId: d0.id, sourceKind: 'formatted_script', context })
approveDirectorPlan(d1.id, { approvedBy: 'fixture', note: 'fixture D1' })

console.log(JSON.stringify({
  root,
  drama_id: drama.id,
  episode_id: episode.id,
  film_id: film.id,
  url: `http://127.0.0.1:5791/drama/${drama.id}/episode/1`,
}, null, 2))