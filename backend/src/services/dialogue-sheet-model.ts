/**
 * 配音对白模型（无数据库依赖，可直接回归）。
 *
 * 文本模式的判定只依赖文字与音色绑定，不依赖任何音频生成结果：
 * 历史 TTS 失败（status=failed）不能把已写好的对白判成未交付。
 *
 * 注意：本文件刻意不 import 任何模块（保持裸 node 可直接加载做回归）。
 * 语速口径与 dialogue-timing.ts 的 DIALOGUE_CHARS_PER_SECOND 必须一致（中文 4 字/秒），
 * 由 tests/dialogue-speed-unified.test.mjs 守住一致性。
 */
const CJK_CHARS_PER_SECOND = 4
const LATIN_WORDS_PER_SECOND = 2.6

export type DubMode = 'audio' | 'text'

export interface DialogueSheetRowModel {
  lineId: number
  lineNo: number
  speaker: string
  speakerType: string
  characterId: number | null
  voiceId: number | null
  voiceName: string | null
  voiceLabel: string | null
  text: string
  speakText: string
  subtitleText: string
  emotion: string | null
  direction: string | null
  speed: number
  estimatedMs: number
  shotKey: string | null
  storyboardId: number | null
  storyboardNumber: number | null
  anchorType: string
  status: string
  hasAudio: boolean
  audioStale: boolean
  needsReview: boolean
  overflowMs: number
  note: string | null
}

export interface DialogueSheetModel {
  episodeId: number
  dramaId: number
  mode: DubMode
  rows: DialogueSheetRowModel[]
  summary: {
    lineCount: number
    dialogueLineCount: number
    speakerCount: number
    voicedSpeakerCount: number
    unvoicedSpeakers: string[]
    estimatedMs: number
    audioReadyCount: number
    audioStaleCount: number
    needsReviewCount: number
    overflowCount: number
  }
}

/** 中文按字、拉丁按词估算口播时长；只用于对白表校对，不参与真实音频时长。 */
export function estimateSpeechMs(text: string, speed = 1): number {
  const raw = String(text || '').trim()
  if (!raw) return 0
  const spoken = raw.replace(/[，。！？、；：""''（）《》〈〉…—·,.!?;:'"()[\]{}<>\s]/g, '')
  const cjk = (spoken.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length
  const latinWords = spoken
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length
  const rate = cjk / CJK_CHARS_PER_SECOND + latinWords / LATIN_WORDS_PER_SECOND
  const seconds = rate / Math.max(0.5, Number(speed) || 1)
  return Math.max(0, Math.round(seconds * 1000))
}

export function episodeDubMode(episode: { dubMode?: string | null } | null | undefined): DubMode {
  return String(episode?.dubMode || '').toLowerCase() === 'text' ? 'text' : 'audio'
}

/** 文本模式下 dub 阶段是否已交付：每句都有说话人、文本与音色。 */
export function dialogueSheetReady(sheet: Pick<DialogueSheetModel, 'rows'>): boolean {
  if (!sheet.rows.length) return true
  return sheet.rows.every(row => (
    Boolean(String(row.speaker || '').trim() && row.speaker !== '未绑定')
    && Boolean(String(row.text || '').trim())
    && Boolean(row.voiceId)
  ))
}
