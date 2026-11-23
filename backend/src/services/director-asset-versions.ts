/** 导演计划使用的角色、场景、道具版本指纹。 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { STORAGE_ROOT } from '../utils/paths.js'
import { parseProjectStoragePath, resolveProjectStorageFile } from './project-storage.js'

export interface DirectorAssetVersions {
  hash: string
  characters: number
  scenes: number
  props: number
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function localReferencePath(value: string, dramaId: number): string | null {
  const normalized = value.trim().replace(/\\/g, '/').replace(/^\//, '')
  if (!normalized.startsWith('static/') || normalized.split('/').includes('..')) return null
  const projectPath = parseProjectStoragePath(normalized)
  if (projectPath) return projectPath.dramaId === dramaId
    ? resolveProjectStorageFile(projectPath.dramaId, projectPath.rest)
    : null
  const root = path.resolve(STORAGE_ROOT, '..')
  const target = path.resolve(root, normalized)
  return target.startsWith(`${root}${path.sep}`) ? target : null
}

function contentHashForReference(value: unknown, dramaId: number): string {
  if (typeof value !== 'string') return ''
  const localPath = localReferencePath(value, dramaId)
  if (!localPath) return ''
  try {
    return createHash('sha256').update(fs.readFileSync(localPath)).digest('hex')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing'
    throw new Error('无法读取导演计划引用的本地参考图，不能确认资产版本')
  }
}

function referenceValues(raw: string | null | undefined): unknown[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [raw]
    return parsed.map(item => item && typeof item === 'object'
      ? item.path || item.localPath || item.url || item.imageUrl || ''
      : item)
  } catch {
    return [raw]
  }
}

function assetRowFingerprint(row: {
  id: number
  updatedAt: string | null
  imageUrl: string | null
  localPath: string | null
  referenceImages: string | null
}, dramaId: number): string {
  const refs = [row.imageUrl, row.localPath, ...referenceValues(row.referenceImages)]
  const refsWithContent = refs.map(ref => `${String(ref || '')}:${contentHashForReference(ref, dramaId)}`).join(',')
  return [row.id, row.updatedAt || '', refsWithContent].join(':')
}

export function currentDirectorAssetVersions(dramaId: number): DirectorAssetVersions {
  const characters = db.select({
    id: schema.characters.id,
    updatedAt: schema.characters.updatedAt,
    imageUrl: schema.characters.imageUrl,
    localPath: schema.characters.localPath,
    referenceImages: schema.characters.referenceImages,
  })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const scenes = db.select({
    id: schema.scenes.id,
    updatedAt: schema.scenes.updatedAt,
    imageUrl: schema.scenes.imageUrl,
    localPath: schema.scenes.localPath,
    referenceImages: schema.scenes.referenceImages,
  })
    .from(schema.scenes)
    .where(and(eq(schema.scenes.dramaId, dramaId), isNull(schema.scenes.deletedAt)))
    .all()
  const props = db.select({
    id: schema.props.id,
    updatedAt: schema.props.updatedAt,
    imageUrl: schema.props.imageUrl,
    localPath: schema.props.localPath,
    referenceImages: schema.props.referenceImages,
  })
    .from(schema.props)
    .where(and(eq(schema.props.dramaId, dramaId), isNull(schema.props.deletedAt)))
    .all()
  const rows = [...characters, ...scenes, ...props]
  return {
    hash: sha256(rows.map(row => assetRowFingerprint(row, dramaId)).sort().join('|')),
    characters: characters.length,
    scenes: scenes.length,
    props: props.length,
  }
}
