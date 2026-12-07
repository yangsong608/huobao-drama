import crypto from 'node:crypto'
import fs from 'node:fs'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getAbsolutePath } from '../utils/storage.js'
import { EditWorkspaceError } from './edit-errors.js'
import { computeLayout, type EditPlanV1 } from './edit-plan.js'
import { readDeliveryManifest, type DialogueDeliveryCue } from './delivery-manifest.js'
import { episodeDubMode } from './dialogue-sheet-model.js'

export type { DialogueDeliveryCue } from './delivery-manifest.js'

export function editDeliveryFingerprint(episodeId: number, plan: EditPlanV1): string {
  const lines = db.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.episodeId, episodeId)).all()
  const files = [...new Set(plan.clips.map(clip => clip.source.url))].sort().map(url => {
    try { return [url, crypto.createHash('sha256').update(fs.readFileSync(getAbsolutePath(url))).digest('hex')] }
    catch { throw new EditWorkspaceError(409, 'EDIT_DELIVERY_SOURCE_MISSING', '剪辑源文件不可读，请修复素材后重试') }
  })
  return crypto.createHash('sha256').update(JSON.stringify({ plan, files, lines })).digest('hex')
}

/** Edit audio comes from clip files, never from an unrelated current TTS track. */
export function evaluateEditDelivery(episodeId: number, plan: EditPlanV1): DialogueDeliveryCue[] {
  // 文本配音模式没有对白音轨，成片以字幕交付台词；不能再按“音频对白清单”判缺失。
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (episodeDubMode(episode) === 'text') return []
  const excluded = new Set(db.select().from(schema.episodeMixLineExclusions)
    .where(eq(schema.episodeMixLineExclusions.episodeId, episodeId)).all().map(row => row.lineId))
  const required = db.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.episodeId, episodeId)).all()
    .filter(line => !line.deletedAt && !excluded.has(line.id) && String(line.speakText || line.text || '').trim())
  const delivered: DialogueDeliveryCue[] = []
  const layout = computeLayout(plan)
  for (const clip of plan.clips) {
    const placement = layout.clips.find(item => item.clipId === clip.id)!
    const start = placement.timelineStartMs
    const speed = clip.speed || 1
    if (clip.kind !== 'video' || clip.volume <= 0 || !clip.source.hasAudio) continue
    const source = db.select().from(schema.videoMerges).where(eq(schema.videoMerges.episodeId, episodeId)).all()
      .find(film => !film.deletedAt && film.status === 'completed' && film.mergedUrl === clip.source.url && film.exportId)
    if (!source?.exportId) continue
    for (const cue of readDeliveryManifest(episodeId, source.id)) {
      if (!Number.isFinite(cue.startMs) || !Number.isFinite(cue.endMs) || cue.endMs <= cue.startMs) continue
      if (cue.startMs < clip.sourceInMs || cue.endMs > clip.sourceOutMs) continue
      const mapped = { ...cue, startMs: start + (cue.startMs - clip.sourceInMs) / speed,
        endMs: start + (cue.endMs - clip.sourceInMs) / speed }
      const overlapsTransition = layout.transitions.some(transition => {
        const next = layout.clips.find(item => item.clipId === transition.toClipId)!
        return mapped.startMs < next.timelineStartMs + transition.overlapMs && mapped.endMs > next.timelineStartMs
      })
      if (!overlapsTransition) delivered.push(mapped)
    }
  }
  const missing = required.filter(line => line.stale || line.audioStale || !delivered.some(cue => cue.lineId === line.id && cue.text === line.text))
  if (missing.length) throw new EditWorkspaceError(409, 'EDIT_REQUIRED_DIALOGUE_MISSING',
    `剪辑正式导出缺少必需对白：第 ${missing.map(line => line.lineNo).join('、')} 句；请选用已验对白的正式成片并保留对应片段`)
  return delivered.filter(cue => required.some(line => line.id === cue.lineId))
}
