import { and, desc, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { generateImage } from './generation.js'
import { getDramaStylePrompt } from './style-preset.js'
import { getDramaBackground, withDramaBackground } from './drama-background.js'
import { buildCharacterSheetFallbackPrompt, ensureCharacterSheetGuard } from './character-sheet-prompt.js'
import { parseReferenceImages, withAssetReferenceHint } from '../utils/asset-references.js'

const ACTIVE_IMAGE_STATUSES = new Set(['pending', 'queued', 'processing', 'running'])

/** 角色提取后：成图缺失时排队生成；已有成图或已有运行中任务时跳过。 */
export async function enqueueCharacterImageIfMissing(
  character: typeof schema.characters.$inferSelect,
  episodeId: number,
): Promise<{ started: boolean; taskId?: number; reason?: string }> {
  if (character.imageUrl) return { started: false, reason: 'exists' }
  const latest = db.select().from(schema.sysTask)
    .where(and(eq(schema.sysTask.type, 'image'), eq(schema.sysTask.characterId, character.id)))
    .orderBy(desc(schema.sysTask.id))
    .limit(1)
    .get()
  if (latest && ACTIVE_IMAGE_STATUSES.has(String(latest.status))) {
    return { started: false, reason: 'running' }
  }
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  if (!episode) return { started: false, reason: 'episode_missing' }
  const stylePrompt = await getDramaStylePrompt(character.dramaId)
  const background = await getDramaBackground(character.dramaId)
  const referenceImages = parseReferenceImages(character.referenceImages)
  const prompt = withDramaBackground(
    withAssetReferenceHint(
      ensureCharacterSheetGuard(buildCharacterSheetFallbackPrompt(character, stylePrompt)),
      'character',
      referenceImages.length,
    ),
    background,
  )
  const taskId = await generateImage({
    characterId: character.id,
    dramaId: character.dramaId,
    prompt,
    size: '1920x1080',
    referenceImages,
    configId: episode.imageConfigId ?? undefined,
  })
  return { started: true, taskId }
}