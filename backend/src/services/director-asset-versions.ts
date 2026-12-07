/** 导演计划使用的角色、场景、道具版本指纹。 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { STORAGE_ROOT } from '../utils/paths.js'
import { parseProjectStoragePath, resolveProjectStorageFile } from './project-storage.js'
import { assetCategory } from './asset-resolution.js'

export interface DirectorAssetVersions {
  hash: string
  characters: number
  scenes: number
  props: number
}

export interface EpisodeDirectorAssetVersions extends DirectorAssetVersions {
  scope: 'episode'
  episodeId: number
  structureHash: string
  characters: number
  scenes: number
  props: number
  animals: number
  items: number
  systems: number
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

function structuralIdentity(row: {
  id: number
  identityKey: string | null
  canonicalName: string | null
  displayName: string
  assetState: string | null
  category: string
}) {
  return {
    id: row.id,
    identityKey: row.identityKey || row.canonicalName || row.displayName,
    canonicalName: row.canonicalName || row.displayName,
    assetState: row.assetState || 'default',
    category: row.category,
  }
}

/**
 * 本集已关联资产的内容指纹，用于观察「D1 生成时看到的资产」和「当前资产」是否一致。
 *
 * 它只用于诊断和下游选参考图，不参与任何门禁判定：系统自动补齐资产（同名主体复用、
 * 状态关联）是正常维护，不能让已批准的 D1 失效。D1 是否可用于下游，只由剧本链路
 * （原文、D0、剧本改写）决定。
 */
export function episodeDirectorAssetVersions(episodeId: number): EpisodeDirectorAssetVersions {
  const episode = db.select({ id: schema.episodes.id, dramaId: schema.episodes.dramaId, deletedAt: schema.episodes.deletedAt })
    .from(schema.episodes)
    .where(eq(schema.episodes.id, episodeId))
    .get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')

  const characterLinks = db.select({ assetId: schema.episodeCharacters.characterId })
    .from(schema.episodeCharacters)
    .where(eq(schema.episodeCharacters.episodeId, episodeId))
    .all()
  const sceneLinks = db.select({ assetId: schema.episodeScenes.sceneId })
    .from(schema.episodeScenes)
    .where(eq(schema.episodeScenes.episodeId, episodeId))
    .all()
  const propLinks = db.select({ assetId: schema.episodeProps.propId })
    .from(schema.episodeProps)
    .where(eq(schema.episodeProps.episodeId, episodeId))
    .all()

  const characterIds = [...new Set(characterLinks.map(row => row.assetId))]
  const sceneIds = [...new Set(sceneLinks.map(row => row.assetId))]
  const propIds = [...new Set(propLinks.map(row => row.assetId))]
  const characters = characterIds.length
    ? db.select({
        id: schema.characters.id,
        identityKey: schema.characters.identityKey,
        canonicalName: schema.characters.canonicalName,
        name: schema.characters.name,
        assetState: schema.characters.assetState,
        deletedAt: schema.characters.deletedAt,
      }).from(schema.characters).where(and(
        eq(schema.characters.dramaId, episode.dramaId),
        inArray(schema.characters.id, characterIds),
        isNull(schema.characters.deletedAt),
      )).all()
    : []
  const scenes = sceneIds.length
    ? db.select({
        id: schema.scenes.id,
        identityKey: schema.scenes.identityKey,
        canonicalName: schema.scenes.canonicalName,
        location: schema.scenes.location,
        time: schema.scenes.time,
        assetState: schema.scenes.assetState,
        deletedAt: schema.scenes.deletedAt,
      }).from(schema.scenes).where(and(
        eq(schema.scenes.dramaId, episode.dramaId),
        inArray(schema.scenes.id, sceneIds),
        isNull(schema.scenes.deletedAt),
      )).all()
    : []
  const props = propIds.length
    ? db.select({
        id: schema.props.id,
        identityKey: schema.props.identityKey,
        canonicalName: schema.props.canonicalName,
        name: schema.props.name,
        type: schema.props.type,
        assetState: schema.props.assetState,
        deletedAt: schema.props.deletedAt,
      }).from(schema.props).where(and(
        eq(schema.props.dramaId, episode.dramaId),
        inArray(schema.props.id, propIds),
        isNull(schema.props.deletedAt),
      )).all()
    : []

  const rows = [
    ...characters.map(row => structuralIdentity({
      id: row.id,
      identityKey: row.identityKey,
      canonicalName: row.canonicalName,
      displayName: row.name,
      assetState: row.assetState,
      category: 'characters',
    })),
    ...scenes.map(row => structuralIdentity({
      id: row.id,
      identityKey: row.identityKey,
      canonicalName: row.canonicalName,
      displayName: row.location,
      assetState: [row.assetState, row.time].filter(Boolean).join('|') || null,
      category: 'scenes',
    })),
    ...props.map(row => structuralIdentity({
      id: row.id,
      identityKey: row.identityKey,
      canonicalName: row.canonicalName,
      displayName: row.name,
      assetState: row.assetState,
      category: assetCategory(row.type || ''),
    })),
  ].sort((left, right) => `${left.category}:${left.id}`.localeCompare(`${right.category}:${right.id}`))
  const links = [
    ...characterLinks.map(row => ['characters', row.assetId]),
    ...sceneLinks.map(row => ['scenes', row.assetId]),
    ...propLinks.map(row => ['props', row.assetId]),
  ].sort((left, right) => `${left[0]}:${left[1]}`.localeCompare(`${right[0]}:${right[1]}`))
  const hash = sha256(JSON.stringify({ episodeId, rows, links, categories: {
    characters: characters.length,
    scenes: scenes.length,
    props: props.filter(row => assetCategory(row.type || '') === 'props').length,
    animals: props.filter(row => assetCategory(row.type || '') === 'animals').length,
    items: props.filter(row => assetCategory(row.type || '') === 'items').length,
    systems: props.filter(row => assetCategory(row.type || '') === 'systems').length,
  } }))
  return {
    scope: 'episode',
    episodeId,
    hash,
    structureHash: hash,
    characters: characters.length,
    scenes: scenes.length,
    props: props.length,
    animals: props.filter(row => assetCategory(row.type || '') === 'animals').length,
    items: props.filter(row => assetCategory(row.type || '') === 'items').length,
    systems: props.filter(row => assetCategory(row.type || '') === 'systems').length,
  }
}

export function episodeAssetHasCurrentStructure(
  episodeId: number,
  captured: unknown,
): boolean {
  if (!captured || typeof captured !== 'object' || Array.isArray(captured)) return false
  const value = captured as Record<string, unknown>
  if (value.scope !== 'episode' || Number(value.episodeId) !== Number(episodeId)) return false
  const capturedHash = String(value.structureHash || value.hash || '')
  if (!/^[a-f0-9]{64}$/i.test(capturedHash)) return false
  return capturedHash === episodeDirectorAssetVersions(episodeId).structureHash
}
