import crypto from 'node:crypto'
import fs from 'node:fs'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getAbsolutePath } from '../utils/storage.js'

export interface DialogueDeliveryCue { lineId: number; text: string; startMs: number; endMs: number }

export function readDeliveryManifest(episodeId: number, filmId: number): DialogueDeliveryCue[] {
  const film = db.select().from(schema.videoMerges).where(eq(schema.videoMerges.id, filmId)).get()
  if (!film || film.episodeId !== episodeId || film.deletedAt || film.status !== 'completed' || !film.mergedUrl) return []
  if (!film.exportId) return []
  const record = db.select().from(schema.episodeExports).where(eq(schema.episodeExports.id, film.exportId)).get()
  if (!record || record.episodeId !== episodeId || record.deletedAt || record.status !== 'completed'
    || record.outputUrl !== film.mergedUrl) return []
  try {
    const params = JSON.parse(record.paramsJson || '{}')
    if (!params.outputFingerprint || !Array.isArray(params.dialogueManifest)) return []
    const hash = crypto.createHash('sha256').update(fs.readFileSync(getAbsolutePath(film.mergedUrl))).digest('hex')
    if (hash !== params.outputFingerprint) return []
    return params.dialogueManifest.filter((cue: DialogueDeliveryCue) => Number.isSafeInteger(cue.lineId)
      && typeof cue.text === 'string' && Number.isFinite(cue.startMs) && cue.startMs >= 0
      && Number.isFinite(cue.endMs) && cue.endMs > cue.startMs
      && (record.durationMs == null || cue.endMs <= record.durationMs))
  } catch { return [] }
}
