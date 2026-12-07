/**
 * 配音对白（文本交付）。
 *
 * 配音不一定要真实合成语音：文本模式下，本集交付的是可核对的「配音对白表」——
 * 每句台词的原剧本文字、配音用文本（speakText）、说话人、音色、情绪、语速与预估时长。
 * 本模块只读数据库，不调用任何 TTS 供应商，也不写音频文件。
 */
import { and, asc, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import {
  dialogueSheetReady,
  episodeDubMode,
  estimateSpeechMs,
  type DialogueSheetModel,
  type DialogueSheetRowModel,
  type DubMode,
} from './dialogue-sheet-model.js'

export type { DialogueSheetModel as DialogueSheet, DialogueSheetRowModel as DialogueSheetRow, DubMode }
export { dialogueSheetReady, episodeDubMode, estimateSpeechMs }

export function buildDialogueSheet(episodeId: number): DialogueSheetModel {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode) throw new Error('剧集不存在')
  const mode = episodeDubMode(episode)
  const lines = db.select().from(schema.storyboardLines).where(and(
    eq(schema.storyboardLines.episodeId, episodeId),
    isNull(schema.storyboardLines.deletedAt),
  )).orderBy(asc(schema.storyboardLines.lineNo), asc(schema.storyboardLines.id)).all()
  const shots = db.select().from(schema.storyboards).where(and(
    eq(schema.storyboards.episodeId, episodeId),
    isNull(schema.storyboards.deletedAt),
  )).all()
  const shotById = new Map(shots.map(shot => [shot.id, shot]))
  const voices = db.select().from(schema.characterVoices).where(and(
    eq(schema.characterVoices.dramaId, episode.dramaId),
    eq(schema.characterVoices.isActive, true),
    isNull(schema.characterVoices.deletedAt),
  )).all()
  const voiceById = new Map(voices.map(voice => [voice.id, voice]))

  const rows: DialogueSheetRowModel[] = lines.map(line => {
    const shot = line.storyboardId ? shotById.get(line.storyboardId) : null
    const characterVoices = line.characterId
      ? voices.filter(voice => voice.scope === 'character' && voice.characterId === line.characterId)
      : []
    const directVoice = line.voiceId ? voiceById.get(line.voiceId) : null
    const voice = directVoice || characterVoices[0] || null
    const text = String(line.text || '').trim()
    const speakText = String(line.speakText || '').trim()
    const voiceLabel = voice
      ? [voice.name, voice.externalVoiceId ? `#${voice.externalVoiceId}` : ''].filter(Boolean).join(' ')
      : null
    const needsReview = Boolean(line.needsReview)
      || !String(line.speakerName || '').trim()
      || !voice
      || Number(line.overflowMs || 0) > 0
    return {
      lineId: line.id,
      lineNo: line.lineNo,
      speaker: String(line.speakerName || '未绑定').trim() || '未绑定',
      speakerType: String(line.speakerType || 'dialogue'),
      characterId: line.characterId ?? null,
      voiceId: voice?.id ?? line.voiceId ?? null,
      voiceName: voice?.name ?? null,
      voiceLabel,
      text,
      speakText: speakText && speakText !== text ? speakText : '',
      subtitleText: String(line.subtitleText || '').trim(),
      emotion: line.emotion || null,
      direction: line.direction || null,
      speed: Number(line.speed || 1) || 1,
      estimatedMs: estimateSpeechMs(speakText || text, Number(line.speed || 1) || 1),
      shotKey: shot ? String(shot.planUnitId || `#${shot.storyboardNumber}`) : null,
      storyboardId: shot?.id ?? line.storyboardId ?? null,
      storyboardNumber: shot?.storyboardNumber ?? null,
      anchorType: String(line.anchorType || 'shot'),
      status: String(line.status || 'pending'),
      hasAudio: Boolean(String(line.audioUrl || '').trim()),
      audioStale: Boolean(line.audioStale),
      needsReview,
      overflowMs: Number(line.overflowMs || 0) || 0,
      note: line.error || null,
    }
  })

  const speakers = [...new Set(rows.map(row => row.speaker).filter(Boolean))]
  const voicedSpeakers = new Set(rows.filter(row => row.voiceId).map(row => row.speaker))
  const unvoicedSpeakers = speakers.filter(name => !voicedSpeakers.has(name))
  const dialogueRows = rows.filter(row => row.speakerType === 'dialogue')

  return {
    episodeId,
    dramaId: episode.dramaId,
    mode,
    rows,
    summary: {
      lineCount: rows.length,
      dialogueLineCount: dialogueRows.length,
      speakerCount: speakers.length,
      voicedSpeakerCount: voicedSpeakers.size,
      unvoicedSpeakers,
      estimatedMs: rows.reduce((sum, row) => sum + row.estimatedMs, 0),
      audioReadyCount: rows.filter(row => row.hasAudio && !row.audioStale).length,
      audioStaleCount: rows.filter(row => row.audioStale).length,
      needsReviewCount: rows.filter(row => row.needsReview).length,
      overflowCount: rows.filter(row => row.overflowMs > 0).length,
    },
  }
}
