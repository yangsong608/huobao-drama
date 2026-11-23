/**
 * 验收音频听审：每条台词 cue 的可见状态、来源分类与四维匹配。
 * 纯计算，不触库；“非静音≠内容正确”的人工结论落在这里。
 */

export type AudioReviewStatus = 'pending' | 'accepted' | 'rejected' | 'retry'
export type AudioMatchStatus = 'pending' | 'ok' | 'mismatch'
export type AudioCueSource = 'tts_take' | 'line_audio' | 'planned' | 'narrator'

export interface AcceptanceAudioCue {
  cueKey: string
  lineId: number | null
  speaker: string
  text: string
  startMs: number
  endMs: number
  source: AudioCueSource
  status: AudioReviewStatus
  speakerStatus: AudioMatchStatus
  contentStatus: AudioMatchStatus
  timingStatus: AudioMatchStatus
  overlapStatus: AudioMatchStatus
  note: string
  reviewedBy: string | null
  reviewedAt: string | null
}

export interface AcceptanceAudioReview {
  summary: {
    meanVolumeDb: number | null
    maxVolumeDb: number | null
  }
  cues: AcceptanceAudioCue[]
}

export interface AcceptanceAudioLine {
  id: number
  text: string
  speakerType: string | null
  speakerName: string | null
  plannedStartMs: number | null
  plannedEndMs: number | null
  startMs: number | null
  endMs: number | null
  activeTakeId: number | null
  audioUrl: string | null
}

export interface AcceptanceAudioAnalysis {
  meanVolumeDb: number | null
  maxVolumeDb: number | null
}

export interface AcceptanceAudioReviewPatch {
  status?: string
  speakerStatus?: string
  contentStatus?: string
  timingStatus?: string
  overlapStatus?: string
  note?: string
  reviewedBy?: string
}

const REVIEW_STATUSES = new Set<AudioReviewStatus>(['pending', 'accepted', 'rejected', 'retry'])
const MATCH_STATUSES = new Set<AudioMatchStatus>(['pending', 'ok', 'mismatch'])

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function finiteNumber(value: unknown): number | null {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function sourceOf(line: AcceptanceAudioLine): AudioCueSource {
  if (line.speakerType === 'narration' || line.speakerType === 'inner') return 'narrator'
  if (Number(line.activeTakeId) > 0) return 'tts_take'
  if (text(line.audioUrl)) return 'line_audio'
  return 'planned'
}

export function buildAcceptanceAudioReview(
  lines: AcceptanceAudioLine[],
  analysis: AcceptanceAudioAnalysis,
): AcceptanceAudioReview {
  const cues: AcceptanceAudioCue[] = []
  for (const line of lines) {
    const startMs = finiteNumber(line.plannedStartMs) ?? finiteNumber(line.startMs)
    const endMs = finiteNumber(line.plannedEndMs) ?? finiteNumber(line.endMs)
    if (startMs == null || endMs == null || endMs <= startMs || !text(line.text)) continue
    const cueKey = Number(line.id) > 0 ? `line:${line.id}` : `cue:${cues.length + 1}`
    const speaker = `${text(line.speakerName) || '角色'}${line.speakerType === 'narration' || line.speakerType === 'inner' ? '（旁白）' : ''}`
    cues.push({
      cueKey,
      lineId: Number(line.id) > 0 ? Number(line.id) : null,
      speaker,
      text: text(line.text),
      startMs,
      endMs,
      source: sourceOf(line),
      status: 'pending',
      speakerStatus: 'pending',
      contentStatus: 'pending',
      timingStatus: 'pending',
      overlapStatus: 'pending',
      note: '',
      reviewedBy: null,
      reviewedAt: null,
    })
  }
  return {
    summary: {
      meanVolumeDb: finiteNumber(analysis.meanVolumeDb),
      maxVolumeDb: finiteNumber(analysis.maxVolumeDb),
    },
    cues,
  }
}

function matchStatus(value: string | undefined, field: string): AudioMatchStatus | undefined {
  if (value == null || value === '') return undefined
  if (!MATCH_STATUSES.has(value as AudioMatchStatus)) throw new Error(`${field} 必须是 pending/ok/mismatch`)
  return value as AudioMatchStatus
}

export function applyAcceptanceAudioReview(
  review: AcceptanceAudioReview | null | undefined,
  cueKey: string,
  patch: AcceptanceAudioReviewPatch,
  reviewedAt = new Date().toISOString(),
): { review: AcceptanceAudioReview; cue: AcceptanceAudioCue } {
  const current = review || { summary: { meanVolumeDb: null, maxVolumeDb: null }, cues: [] }
  const index = current.cues.findIndex(cue => cue.cueKey === cueKey)
  if (index < 0) throw new Error('音频 cue 不存在')
  const cue = { ...current.cues[index] }
  if (patch.status != null && patch.status !== '') {
    if (!REVIEW_STATUSES.has(patch.status as AudioReviewStatus)) throw new Error('status 必须是 pending/accepted/rejected/retry')
    cue.status = patch.status as AudioReviewStatus
    if (cue.status === 'accepted') {
      cue.speakerStatus = 'ok'
      cue.contentStatus = 'ok'
      cue.timingStatus = 'ok'
      cue.overlapStatus = 'ok'
    }
  }
  const speakerStatus = matchStatus(patch.speakerStatus, 'speakerStatus')
  const contentStatus = matchStatus(patch.contentStatus, 'contentStatus')
  const timingStatus = matchStatus(patch.timingStatus, 'timingStatus')
  const overlapStatus = matchStatus(patch.overlapStatus, 'overlapStatus')
  if (speakerStatus) cue.speakerStatus = speakerStatus
  if (contentStatus) cue.contentStatus = contentStatus
  if (timingStatus) cue.timingStatus = timingStatus
  if (overlapStatus) cue.overlapStatus = overlapStatus
  if (patch.note != null) cue.note = String(patch.note).trim()
  cue.reviewedBy = text(patch.reviewedBy) || 'local-operator'
  cue.reviewedAt = reviewedAt
  const cues = [...current.cues]
  cues[index] = cue
  return { review: { ...current, cues }, cue }
}