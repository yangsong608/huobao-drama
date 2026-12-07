import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { prepareOpeningFrame } from './storyboard-opening-frame.js'
import { getAbsolutePath } from '../utils/storage.js'
import { db } from '../db/index.js'
import { sql } from 'drizzle-orm'
import { CrewConflict } from './crew-profiles.js'

export class CrewInputReadConflict extends CrewConflict {}

export function crewDatabaseRevision() {
  return JSON.stringify({ local: db.get(sql`SELECT total_changes() AS changes`), external: db.get(sql`PRAGMA data_version`) })
}

function mediaFingerprint(url: string, dramaId: number) {
  // Remote media must first enter managed storage; mutable URLs are not a snapshot.
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')) throw new Error('工单参考图需先保存到本地受管媒体库')
  const normalized = url.replace(/^\//, '')
  if (!normalized.startsWith('static/') || normalized.includes('\\') || normalized.split('/').includes('..')) throw new Error('工单参考图路径非法')
  const project = /^static\/projects\/(\d+)\//.exec(normalized)
  if (project && Number(project[1]) !== dramaId) throw new Error('工单参考图不属于当前项目；共享媒体需先明确导入归属')
  const file = getAbsolutePath(normalized)
  const root = fs.realpathSync(path.dirname(file))
  const resolved = fs.realpathSync(file)
  if (path.dirname(resolved) !== root || !fs.statSync(resolved).isFile()) throw new Error('工单参考图必须为受管文件')
  const bytes = fs.readFileSync(resolved)
  return { url, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
}

export async function prepareCrewInput(storyboardId: number) {
  const databaseRevision = crewDatabaseRevision()
  const compiled = await prepareOpeningFrame(storyboardId)
  const snapshot = { ...compiled, media: compiled.reference_images.map(url => mediaFingerprint(url, compiled.drama_id)) }
  const identity = { schemaVersion: 2, storyboardId: compiled.storyboard_id, episodeId: compiled.episode_id,
    dramaId: compiled.drama_id, prompt: compiled.prompt,
    references: compiled.references.map((ref, index) => ({ kind: ref.kind, id: ref.id, name: ref.name,
      bytes: snapshot.media[index]!.bytes, sha256: snapshot.media[index]!.sha256 })) }
  if (crewDatabaseRevision() !== databaseRevision) throw new CrewInputReadConflict('编译期间数据库已变化，请重试')
  return { ...snapshot, databaseRevision, fingerprintVersion: 2, input_fingerprint: createHash('sha256').update(JSON.stringify(identity)).digest('hex') }
}

export async function crewInputIsFresh(storyboardId: number, inputHash: string, prepare = prepareCrewInput) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { return (await prepare(storyboardId)).input_fingerprint === inputHash }
    catch (error) {
      if (!(error instanceof CrewInputReadConflict)) return false
      if (attempt === 2) throw error
    }
  }
  return false
}
