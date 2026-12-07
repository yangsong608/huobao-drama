/**
 * 提示词生成 Agent 工具
 * 模块级单例 — dramaId 通过 RequestContext 按请求注入
 *
 * Agent 负责创作最终提示词：
 * 1. 角色 → 三视图（character turnaround：正面/侧面/背面）
 * 2. 场景 → 固定视角 + 前景/中景/后景分层构图
 * 3. 道具 → 白底单品静物（single product shot on pure white background）
 * 工具负责读取资产信息与保存 Agent 产出的最终提示词（保存时注入项目视觉风格）
 */
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { db, schema } from '../../db/index.js'
import { eq, and, isNull } from 'drizzle-orm'
import { now } from '../../utils/response.js'
import { getDramaStylePrompt } from '../../services/style-preset.js'
import { getDramaBackground } from '../../services/drama-background.js'
import { getDramaId } from '../context.js'
import { ensureCharacterSheetGuard } from '../../services/character-sheet-prompt.js'

function activeProject(dramaId: number | null): dramaId is number {
  if (!dramaId || !Number.isSafeInteger(dramaId) || dramaId <= 0) return false
  const drama = db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId)).get()
  return Boolean(drama && !drama.deletedAt)
}

// ─── 角色提示词 ───────────────────────────────────────

const readCharacters = createTool({
  id: 'read_characters',
  description: '读取当前剧集中的所有角色信息，用于生成角色三视图最终提示词。',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const dramaId = getDramaId(context?.requestContext)
    if (!activeProject(dramaId)) return { error: '项目不存在或请求上下文非法' }
    const chars = (await db.select().from(schema.characters)
      .where(eq(schema.characters.dramaId, dramaId)))
      .filter(c => !c.deletedAt)
    return {
      // 项目背景（世界观/时代/地域）：让资产描述与项目设定对齐；生成时系统还会再前置注入一次
      project_background: await getDramaBackground(dramaId),
      characters: chars.map(c => ({
        id: c.id,
        name: c.name,
        role: c.role || '',
        description: c.description || '',
        appearance: c.appearance || '',
        styling: c.styling || '',
        canonicalName: c.canonicalName || c.name, identityKey: c.identityKey, assetState: c.assetState,
        final_prompt: c.finalPrompt || '',
      })),
    }
  },
})

const saveCharacterFinalPrompt = createTool({
  id: 'save_character_final_prompt',
  description: '保存为角色创作的三视图最终提示词。项目视觉风格会由工具自动拼接，prompt 参数中不要包含风格词。',
  inputSchema: z.object({
    character_id: z.number(),
    prompt: z.string().describe('角色三视图最终提示词（使用会话语言指令指定的目标语言，不含风格词）'),
  }),
  execute: async ({ character_id, prompt }, context) => {
    const dramaId = getDramaId(context?.requestContext)
    if (!activeProject(dramaId)) return { error: '项目不存在或请求上下文非法' }
    const [c] = await db.select().from(schema.characters)
      .where(eq(schema.characters.id, character_id))
    if (!c || c.deletedAt || c.dramaId !== dramaId) return { error: '角色不存在或不属于当前项目' }

    const stylePrompt = await getDramaStylePrompt(dramaId)
    const guardedPrompt = ensureCharacterSheetGuard(prompt)
    const finalPrompt = stylePrompt ? `${stylePrompt}, ${guardedPrompt}` : guardedPrompt
    const saved = await db.update(schema.characters)
      .set({ finalPrompt, updatedAt: now() })
      .where(and(eq(schema.characters.id, character_id), eq(schema.characters.dramaId, dramaId), isNull(schema.characters.deletedAt)))
      .returning().get()
    if (!saved) return { error: '角色状态已变化，未保存提示词' }

    return {
      character_id: c.id,
      character_name: c.name,
      saved: true,
      final_prompt: finalPrompt,
    }
  },
})

// ─── 场景提示词 ───────────────────────────────────────

const readScenes = createTool({
  id: 'read_scenes',
  description: '读取当前剧集中的所有场景信息，用于生成场景固定视角最终提示词。',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const dramaId = getDramaId(context?.requestContext)
    if (!activeProject(dramaId)) return { error: '项目不存在或请求上下文非法' }
    const scenes = (await db.select().from(schema.scenes)
      .where(eq(schema.scenes.dramaId, dramaId)))
      .filter(s => !s.deletedAt)
    return {
      project_background: await getDramaBackground(dramaId),
      scenes: scenes.map(s => ({
        id: s.id,
        location: s.location,
        time: s.time || '',
        prompt: s.prompt || '',
        lighting: s.lighting || '',
        canonicalName: s.canonicalName || s.location, identityKey: s.identityKey, assetState: s.assetState,
        final_prompt: s.finalPrompt || '',
      })),
    }
  },
})

const saveSceneFinalPrompt = createTool({
  id: 'save_scene_final_prompt',
  description: '保存为场景创作的固定视角（前景/中景/后景）最终提示词。项目视觉风格会由工具自动拼接，prompt 参数中不要包含风格词。',
  inputSchema: z.object({
    scene_id: z.number(),
    prompt: z.string().describe('场景固定视角最终提示词（使用会话语言指令指定的目标语言，不含风格词）'),
  }),
  execute: async ({ scene_id, prompt }, context) => {
    const dramaId = getDramaId(context?.requestContext)
    if (!activeProject(dramaId)) return { error: '项目不存在或请求上下文非法' }
    const [s] = await db.select().from(schema.scenes)
      .where(eq(schema.scenes.id, scene_id))
    if (!s || s.deletedAt || s.dramaId !== dramaId) return { error: '场景不存在或不属于当前项目' }

    const stylePrompt = await getDramaStylePrompt(dramaId)
    const finalPrompt = stylePrompt ? `${stylePrompt}, ${prompt}` : prompt
    const saved = await db.update(schema.scenes)
      .set({ finalPrompt, updatedAt: now() })
      .where(and(eq(schema.scenes.id, scene_id), eq(schema.scenes.dramaId, dramaId), isNull(schema.scenes.deletedAt)))
      .returning().get()
    if (!saved) return { error: '场景状态已变化，未保存提示词' }

    return {
      scene_id: s.id,
      location: s.location,
      saved: true,
      final_prompt: finalPrompt,
    }
  },
})

// ─── 道具提示词 ───────────────────────────────────────

const readProps = createTool({
  id: 'read_props',
  description: '读取项目道具、动物、物品、系统资产及类别，用于生成独立资产参考图提示词。动物保留完整生物形态，载具保留尺度结构，系统按设定绘制化身或界面。',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const dramaId = getDramaId(context?.requestContext)
    if (!activeProject(dramaId)) return { error: '项目不存在或请求上下文非法' }
    const props = (await db.select().from(schema.props)
      .where(eq(schema.props.dramaId, dramaId)))
      .filter(p => !p.deletedAt)
    return {
      project_background: await getDramaBackground(dramaId),
      props: props.map(p => ({
        id: p.id,
        name: p.name,
        type: p.type || '',
        description: p.description || '',
        canonicalName: p.canonicalName || p.name, identityKey: p.identityKey, assetState: p.assetState,
        final_prompt: p.finalPrompt || '',
      })),
    }
  },
})

const savePropFinalPrompt = createTool({
  id: 'save_prop_final_prompt',
  description: '保存道具、动物、物品或系统的独立参考图最终提示词，按资产 type 保留形态，不把生物、载具或系统当成小型日常静物。项目视觉风格自动拼接，prompt 不含风格词。',
  inputSchema: z.object({
    prop_id: z.number(),
    prompt: z.string().describe('资产独立参考图提示词，按类别呈现完整生物、载具/器械或系统化身/界面（使用目标语言，不含风格词）'),
  }),
  execute: async ({ prop_id, prompt }, context) => {
    const dramaId = getDramaId(context?.requestContext)
    if (!activeProject(dramaId)) return { error: '项目不存在或请求上下文非法' }
    const [p] = await db.select().from(schema.props)
      .where(eq(schema.props.id, prop_id))
    if (!p || p.deletedAt || p.dramaId !== dramaId) return { error: '道具不存在或不属于当前项目' }

    const stylePrompt = await getDramaStylePrompt(dramaId)
    const finalPrompt = stylePrompt ? `${stylePrompt}, ${prompt}` : prompt
    const saved = await db.update(schema.props)
      .set({ finalPrompt, updatedAt: now() })
      .where(and(eq(schema.props.id, prop_id), eq(schema.props.dramaId, dramaId), isNull(schema.props.deletedAt)))
      .returning().get()
    if (!saved) return { error: '道具状态已变化，未保存提示词' }

    return {
      prop_id: p.id,
      prop_name: p.name,
      saved: true,
      final_prompt: finalPrompt,
    }
  },
})

export const imagePromptTools = {
  readCharacters,
  saveCharacterFinalPrompt,
  readScenes,
  saveSceneFinalPrompt,
  readProps,
  savePropFinalPrompt,
}
