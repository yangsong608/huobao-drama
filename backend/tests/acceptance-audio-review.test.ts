import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-audio-review-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const {
  buildAcceptanceAudioReview,
  applyAcceptanceAudioReview,
} = await import('../src/services/acceptance-audio-review.ts')
const { reviewAcceptanceAudio, getLatestAcceptance } = await import('../src/services/storyboard-acceptance.ts')

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

const lines = [
  {
    id: 1,
    text: '阿青：你吃吧。',
    speakerType: 'dialogue',
    speakerName: '阿青',
    plannedStartMs: 1000,
    plannedEndMs: 2200,
    startMs: null,
    endMs: null,
    activeTakeId: 9,
    audioUrl: 'static/tts/line-1.mp3',
  },
  {
    id: 2,
    text: '旁白：面馆打烊了。',
    speakerType: 'narration',
    speakerName: '旁白',
    plannedStartMs: 2500,
    plannedEndMs: 3600,
    startMs: null,
    endMs: null,
    activeTakeId: null,
    audioUrl: 'static/tts/line-2.mp3',
  },
]

const analysis = { meanVolumeDb: -18.5, maxVolumeDb: -4.2 }

test('验收音频听审快照包含来源分类、时间窗口和四维待审状态', () => {
  const audio = buildAcceptanceAudioReview(lines as any, analysis)
  assert.equal(audio.summary.meanVolumeDb, -18.5)
  assert.equal(audio.cues.length, 2)
  assert.equal(audio.cues[0].cueKey, 'line:1')
  assert.equal(audio.cues[0].source, 'tts_take')
  assert.equal(audio.cues[1].source, 'narrator')
  assert.equal(audio.cues[0].status, 'pending')
  assert.equal(audio.cues[0].speakerStatus, 'pending')
  assert.equal(audio.cues[0].startMs, 1000)
  assert.equal(audio.cues[1].speaker, '旁白（旁白）')
})

test('确认听审会把四维匹配置为通过，内容不符保留为 mismatch', () => {
  const audio = buildAcceptanceAudioReview(lines as any, analysis)
  const accepted = applyAcceptanceAudioReview(audio, 'line:1', { status: 'accepted', reviewedBy: 'reviewer' })
  assert.equal(accepted.cue.status, 'accepted')
  assert.equal(accepted.cue.speakerStatus, 'ok')
  assert.equal(accepted.cue.contentStatus, 'ok')
  assert.equal(accepted.cue.reviewedBy, 'reviewer')
  assert.ok(accepted.cue.reviewedAt)

  const mismatch = applyAcceptanceAudioReview(audio, 'line:1', {
    status: 'rejected',
    contentStatus: 'mismatch',
    note: '台词被截断',
  })
  assert.equal(mismatch.cue.status, 'rejected')
  assert.equal(mismatch.cue.contentStatus, 'mismatch')
  assert.equal(mismatch.cue.speakerStatus, 'pending')
  assert.equal(mismatch.cue.note, '台词被截断')
  assert.throws(() => applyAcceptanceAudioReview(audio, 'line:999', { status: 'accepted' }), /cue 不存在/)
  assert.throws(() => applyAcceptanceAudioReview(audio, 'line:1', { status: 'bogus' }), /status/)
})

function insertReport(audio: any) {
  return db.insert(schema.acceptanceReports).values({
    episodeId: 1,
    storyboardId: 42,
    verdict: 'warn',
    checksJson: '[]',
    issuesJson: '[]',
    evidenceJson: '[]',
    audioJson: JSON.stringify(audio),
    createdAt: '2026-11-23T00:00:00.000Z',
  }).returning().get()
}

test('听审更新落库并按报告读取，未知报告报错', async () => {
  const audio = buildAcceptanceAudioReview(lines as any, analysis)
  const report = insertReport(audio)
  const updated = await reviewAcceptanceAudio(42, {
    reportId: report.id,
    cueKey: 'line:2',
    patch: { status: 'rejected', speakerStatus: 'mismatch', note: '旁白音色不对' },
  })
  assert.equal(updated.cue.speakerStatus, 'mismatch')
  assert.equal(updated.cue.note, '旁白音色不对')

  const latest = await getLatestAcceptance(42)
  assert.equal(latest?.audio?.cues[1].speakerStatus, 'mismatch')
  assert.equal(latest?.audio?.cues[1].status, 'rejected')
  await assert.rejects(() => reviewAcceptanceAudio(999, {
    reportId: report.id,
    cueKey: 'line:2',
    patch: { status: 'accepted' },
  }), /验收报告不存在/)
})