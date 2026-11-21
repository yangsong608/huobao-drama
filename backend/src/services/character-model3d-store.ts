import fs from 'node:fs'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { getAbsolutePath } from '../utils/storage.js'
import {
  buildCharacterModel3d,
  characterModel3dRelativePath,
  pickCharacterPalette,
  type CharacterModelSource,
} from './character-model3d.js'

type CharacterRow = typeof schema.characters.$inferSelect

export interface CharacterModel3dResult {
  url: string
  path: string
  status: 'ready'
  meta: Record<string, any>
}

function writeJsonAtomic(relativePath: string, data: string) {
  const absolute = getAbsolutePath(relativePath)
  fs.mkdirSync(path.dirname(absolute), { recursive: true })
  const temp = `${absolute}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(temp, data)
  fs.renameSync(temp, absolute)
}

export async function writeCharacterModel3d(character: CharacterRow, options: { force?: boolean } = {}): Promise<CharacterModel3dResult> {
  if (character.model3dUrl && character.model3dStatus === 'ready' && !options.force) {
    return {
      url: character.model3dUrl,
      path: character.model3dPath || character.model3dUrl,
      status: 'ready',
      meta: parseMeta(character.model3dMeta),
    }
  }
  const palette = pickCharacterPalette(character as CharacterModelSource)
  const relative = characterModel3dRelativePath(character.dramaId, character.id)
  try {
    const gltf = buildCharacterModel3d(character as CharacterModelSource)
    const meta = {
      ...(gltf.extras || {}),
      version: 1,
      generatedAt: now(),
      palette,
    }
    writeJsonAtomic(relative, JSON.stringify(gltf))
    await db.update(schema.characters).set({
      model3dUrl: relative,
      model3dPath: relative,
      model3dStatus: 'ready',
      model3dMeta: JSON.stringify(meta),
      updatedAt: now(),
    }).where(eq(schema.characters.id, character.id))
    return { url: relative, path: relative, status: 'ready', meta }
  } catch (error) {
    await db.update(schema.characters).set({
      model3dStatus: 'failed',
      updatedAt: now(),
    }).where(eq(schema.characters.id, character.id))
    throw error
  }
}

export async function ensureCharacterModel3d(characterId: number, options: { force?: boolean } = {}): Promise<CharacterModel3dResult> {
  const [character] = await db.select().from(schema.characters).where(eq(schema.characters.id, characterId))
  if (!character || character.deletedAt) throw new Error('角色不存在')
  return writeCharacterModel3d(character, options)
}

function parseMeta(raw: string | null | undefined): Record<string, any> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}