import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
const require = createRequire(new URL('../../../../../backend/package.json', import.meta.url))
const { eq } = require('drizzle-orm')
await import('../20261128-P07g/sound-scope-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { attachSoundCue } = await import('../../../../../backend/src/services/sound-plan-generation.js')
const shot = db.select().from(schema.storyboards).all().find(row => row.episodeId === 1 && !row.deletedAt)!
assert.ok(shot)
const videoPath = path.join(process.env.STORAGE_PATH!, 'atomic-attach-controlled.mp4')
execFileSync(require('ffmpeg-static'), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
  'color=c=black:s=320x240:d=1', '-c:v', 'mpeg4', '-pix_fmt', 'yuv420p', videoPath])
db.update(schema.storyboards).set({ videoUrl: videoPath }).where(eq(schema.storyboards.id, shot.id)).run()
const cue = db.select().from(schema.soundCues).all().at(-1)!
const ts = new Date().toISOString()
const audioPath = path.join(process.env.STORAGE_PATH!, 'atomic-attach-controlled.wav')
execFileSync(require('ffmpeg-static'), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
  'sine=frequency=440:duration=1', '-ar', '48000', '-ac', '2', audioPath])
const asset = db.insert(schema.episodeAudioAssets).values({ episodeId: 1, dramaId: 1, kind: 'soundscape',
  url: audioPath, durationMs: 1000, status: 'ready', createdAt: ts }).returning().get()
db.update(schema.soundCues).set({ fromShotId: shot.id, toShotId: shot.id, fromShotNumber: 999, toShotNumber: 999,
  assetId: asset.id, generationStatus: 'ready' }).where(eq(schema.soundCues.id, cue.id)).run()
const attached = await attachSoundCue(1, cue.id)
const clip = db.select().from(schema.episodeAudioClips).where(eq(schema.episodeAudioClips.id, attached.clipId)).get()!
assert.match(clip.name!, new RegExp(`#${shot.storyboardNumber}–#${shot.storyboardNumber}`))
const snapshot = () => [schema.episodeAudioClips, schema.episodeAudioTracks, schema.audioBuses].map(table => db.select().from(table).all())
const before = snapshot()
const sql = (db as any).$client
sql.exec("CREATE TRIGGER reject_sound_clip BEFORE INSERT ON episode_audio_clips BEGIN SELECT RAISE(ABORT, 'controlled clip insert failure'); END")
try {
  await assert.rejects(() => attachSoundCue(1, cue.id, { replaceExisting: true }), /controlled clip insert failure/)
  assert.deepEqual(snapshot(), before)
} finally {
  sql.exec('DROP TRIGGER reject_sound_clip')
}
console.log(JSON.stringify({ mode: 'atomic-attach-failure-preserved', cueId: cue.id, attached, clipName: clip.name, counts: before.map(rows => rows.length) }))
