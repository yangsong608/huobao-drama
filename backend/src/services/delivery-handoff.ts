import { and, eq, isNull } from 'drizzle-orm'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { db, schema } from '../db/index.js'
import { getAbsolutePath } from '../utils/storage.js'
import { deliveryEvidenceInput } from './delivery-reviews.js'
import { deliveryConfirmationState, qualityHintState } from './production-contracts.js'
import { deliveryStateFingerprint } from './delivery-state.js'

/** Describes persisted evidence; never generates a quality verdict from file existence. */
export function episodeDeliveryHandoff(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(and(eq(schema.episodes.id, episodeId), isNull(schema.episodes.deletedAt))).get()
  if (!episode) throw new Error('Episode does not exist')
  const evidence = deliveryEvidenceInput(episodeId)
  const film = episode.currentFilmId ? db.select().from(schema.videoMerges).where(eq(schema.videoMerges.id, episode.currentFilmId)).get() : null
  let outputHash: string | null = null
  try { if (film?.mergedUrl && film.episodeId === episodeId && !film.deletedAt) outputHash = crypto.createHash('sha256').update(fs.readFileSync(getAbsolutePath(film.mergedUrl))).digest('hex') } catch {}
  const record = film?.exportId ? db.select().from(schema.episodeExports).where(eq(schema.episodeExports.id, film.exportId)).get() : null
  let params: Record<string, any> = {}
  try { params = JSON.parse(record?.paramsJson || '{}') } catch {}
  const blockers: string[] = []
  if (!outputHash) blockers.push('Current film is missing or unreadable')
  if (!record || record.episodeId !== episodeId || record.deletedAt || record.status !== 'completed'
    || params.outputFingerprint !== outputHash || params.deliveryStateFingerprint !== deliveryStateFingerprint(episodeId, record.kind === 'edit' ? record.projectId : null)) blockers.push('Current film has no valid frozen delivery record')
  const quality = film ? qualityHintState(episodeId, { filmId: film.id, exportId: film.exportId ?? null }) : null
  const confirmation = film ? deliveryConfirmationState(episodeId, film.id) : null
  return { format: 'huobao-delivery-handoff', version: 1, createdAt: new Date().toISOString(), episode: { id: episode.id, dramaId: episode.dramaId, number: episode.episodeNumber },
    film: film ? { id: film.id, kind: film.kind, exportId: film.exportId, duration: film.duration, sha256: outputHash } : null,
    inputHash: evidence.inputHash,
    qualityHints: quality?.latest ? quality : null,
    userConfirmation: confirmation,
    dialogueManifest: params.dialogueManifest || [],
    blockers, evidenceStatus: { persistedDelivery: blockers.length ? 'incomplete' : 'recorded', realProviderAcceptance: 'not-certified-by-this-manifest', installation: 'not-certified-by-this-manifest' } }
}
