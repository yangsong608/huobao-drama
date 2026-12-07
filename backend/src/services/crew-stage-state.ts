import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

export const crewDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function writeCrewState(key: string, value: unknown) {
  const updatedAt = new Date().toISOString()
  db.insert(schema.appSettings).values({ key, value: JSON.stringify(value), updatedAt })
    .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: JSON.stringify(value), updatedAt } }).run()
}

export function readCrewState<T = any>(key: string): T | null {
  try { return JSON.parse(db.select().from(schema.appSettings).where(eq(schema.appSettings.key, key)).get()?.value || 'null') }
  catch { return null }
}

export function crewSourceHash(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  return crewDigest([episode.content, episode.scriptContent])
}

export function recordExtractionDelivery(episodeId: number, target: string, segmentKey: string, sourceHash: string, result: unknown) {
  if (sourceHash !== crewSourceHash(episodeId)) throw new Error('提取期间原文或剧本已变化，未登记旧交付')
  writeCrewState(`crew.assets.delivery.${episodeId}.${target}.${segmentKey || 'all'}`,
    { episodeId, target, segmentKey, sourceHash, result, at: new Date().toISOString() })
}

export function currentExtractionDelivery(episodeId: number, target: string, segmentKey = '') {
  const receipt = readCrewState(`crew.assets.delivery.${episodeId}.${target}.${segmentKey || 'all'}`)
  return receipt?.sourceHash === crewSourceHash(episodeId) ? receipt : null
}

function explicitlyCoversAllSegments(receipt: any, requiredSegmentKeys: string[]) {
  const candidates = [
    receipt?.coveredSegmentKeys,
    receipt?.segmentKeys,
    receipt?.result?.coveredSegmentKeys,
    receipt?.result?.segmentKeys,
    receipt?.result?.evidence?.coveredSegmentKeys,
    receipt?.result?.evidence?.segmentKeys,
  ]
  const raw = candidates.find((value): value is unknown[] => Array.isArray(value) && value.length > 0)
  if (!raw) return false
  const covered = new Set(raw.map((value: unknown) => String(value || '').trim()).filter(Boolean))
  return requiredSegmentKeys.every(segmentKey => covered.has(segmentKey))
}

export function currentExtractionDeliveryState(
  episodeId: number,
  target: string,
  segmentKeys: string[],
) {
  const requiredSegmentKeys = [...new Set(segmentKeys.map(key => String(key || '').trim()).filter(Boolean))]
  if (!requiredSegmentKeys.length) requiredSegmentKeys.push('all')
  const legacyAll = requiredSegmentKeys.length === 1 && requiredSegmentKeys[0] === 'all'
    ? null
    : currentExtractionDelivery(episodeId, target, '')
  const receipts = requiredSegmentKeys.map(segmentKey => {
    const receipt = currentExtractionDelivery(episodeId, target, segmentKey)
    if (receipt || !legacyAll || !explicitlyCoversAllSegments(legacyAll, requiredSegmentKeys)) {
      return { segmentKey, receipt, coveredBy: null as string | null }
    }
    return { segmentKey, receipt: legacyAll, coveredBy: 'all' }
  })
  const missing = receipts.filter(row => !row.receipt).map(row => row.segmentKey)
  return {
    target,
    requiredSegmentKeys,
    receipts,
    missing,
    complete: missing.length === 0,
    legacyAllReceipt: legacyAll,
  }
}

export function currentExtractionDeliveries(
  episodeId: number,
  targets: string[],
  segmentKeys: string[],
) {
  return targets.map(target => currentExtractionDeliveryState(episodeId, target, segmentKeys))
}
