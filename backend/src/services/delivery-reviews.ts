import crypto from 'node:crypto'
import fs from 'node:fs'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { getAbsolutePath } from '../utils/storage.js'
import { resolveVoiceForLine } from './voice-profile.js'
import { voiceFingerprint } from './line-takes.js'
import { ensureEpisodeBuses } from './mix-buses.js'
import { latestApprovedVideoPromptOrNull } from './production-contracts.js'

/**
 * 交付证据输入快照。
 *
 * 这是文件、台词、声音和已审定提示的证据指纹，不是 AI 审核结论。
 * 质检提示与用户确认分别保存在 production-contracts 的独立记录中。
 */
export function deliveryEvidenceInput(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  ensureEpisodeBuses(episodeId)
  const shots = db.select().from(schema.storyboards).where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt))).all()
  const lines = db.select().from(schema.storyboardLines).where(and(eq(schema.storyboardLines.episodeId, episodeId), isNull(schema.storyboardLines.deletedAt))).all()
  const tracks = db.select().from(schema.episodeAudioTracks).where(eq(schema.episodeAudioTracks.episodeId, episodeId)).all()
  const clips = db.select().from(schema.episodeAudioClips).where(eq(schema.episodeAudioClips.episodeId, episodeId)).all()
  const buses = db.select().from(schema.audioBuses).where(eq(schema.audioBuses.episodeId, episodeId)).all()
  const exclusions = db.select().from(schema.episodeMixLineExclusions).where(eq(schema.episodeMixLineExclusions.episodeId, episodeId)).all()
  const files = [...shots.flatMap(row => [row.videoUrl, row.composedVideoUrl]), ...lines.map(row => row.audioUrl), ...clips.flatMap(row => [row.sourceUrl, row.audioUrl]), episode.bgmUrl].filter((value): value is string => !!value)
    .sort().map(value => { try { return [value, crypto.createHash('sha256').update(fs.readFileSync(getAbsolutePath(value))).digest('hex')] } catch { return [value, 'missing'] } })
  const promptByStoryboard = new Map(shots.map(row => {
    const prompt = latestApprovedVideoPromptOrNull(row.id)
    return [row.id, prompt ? {
      revision: prompt.revision,
      hash: prompt.promptHash,
      planId: prompt.planId,
      planVersion: prompt.planVersion,
      planShotId: prompt.planShotId,
    } : null]
  }))
  const inputHash = crypto.createHash('sha256').update(JSON.stringify({ script: episode.scriptContent, audioMode: episode.videoAudioMode,
    shots: shots.map(row => ({ id: row.id, planId: row.planId, planVersion: row.planVersion, video: row.videoUrl, composed: row.composedVideoUrl, contract: row.contractVersion, prompt: promptByStoryboard.get(row.id) })),
    lines: lines.map(row => ({ id: row.id, text: row.text, speakText: row.speakText, subtitleText: row.subtitleText, speaker: row.speakerName, character: row.characterId, voice: row.voiceId, take: row.activeTakeId, audio: row.audioUrl, stale: row.audioStale, start: row.startMs, end: row.endMs, plannedStart: row.plannedStartMs, plannedEnd: row.plannedEndMs, voiceStart: row.voiceStartMs, voiceDuration: row.voiceDurationMs, order: row.sortOrder })),
    voices: lines.map(line => { const voice = resolveVoiceForLine({ voiceId: line.voiceId, characterId: line.characterId, dramaId: line.dramaId }); return [line.id, voice ? voiceFingerprint(voice) : null] }),
    tracks, clips, buses, exclusions, virtualTracks: episode.mixVirtualTracks, bgm: episode.bgmUrl, files })).digest('hex')
  return {
    episodeId,
    inputHash,
    shots: shots.map(row => ({ id: row.id, number: row.storyboardNumber, videoUrl: row.composedVideoUrl || row.videoUrl })),
    lines: lines.map(row => ({ id: row.id, speaker: row.speakerName, text: row.text, audioUrl: row.audioUrl })) }
}
