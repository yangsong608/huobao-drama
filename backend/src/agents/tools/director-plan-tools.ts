/** 导演预演 Agent 工具：读取源材料/资产，保存 D0/D1 草案；不能批准。 */
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../../db/index.js'
import { getContentLanguageFromRC, getDramaId, getEpisodeId } from '../context.js'
import { getSceneContractMap } from '../../services/scene-contract.js'
import { getCanonicalSceneGroups } from '../../services/scene-canonical.js'
import { buildBeatSheet } from '../../services/beat-shot-plan.js'
import { getApprovedDirectorPlan, createDirectorPlan, getDirectorPlan } from '../../services/director-plan.js'
import { captureDirectorPlanContext } from '../../services/director-plan-context.js'

function idsOf(context: any): { episodeId: number; dramaId: number } | { error: string } {
  const episodeId = getEpisodeId(context?.requestContext)
  const dramaId = getDramaId(context?.requestContext)
  if (!episodeId || !dramaId) return { error: '缺少 episodeId/dramaId 请求上下文' }
  return { episodeId, dramaId }
}

const readDirectorSource = createTool({
  id: 'read_director_source',
  description: 'Read source content, project assets, scene contracts, BeatSheet and the approved D0 for director previsualization.',
  inputSchema: z.object({
    stage: z.enum(['preproduction', 'production']).default('preproduction'),
  }),
  execute: async ({ stage }, context) => {
    const ids = idsOf(context)
    if ('error' in ids) return ids
    const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, ids.episodeId)).get()
    if (!episode || episode.deletedAt) return { error: '剧集不存在' }
    const drama = db.select().from(schema.dramas).where(eq(schema.dramas.id, episode.dramaId)).get()
    if (!drama || drama.deletedAt) return { error: '项目不存在' }
    const characters = db.select().from(schema.characters)
      .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt)))
      .all()
    const scenes = db.select().from(schema.scenes)
      .where(and(eq(schema.scenes.dramaId, episode.dramaId), isNull(schema.scenes.deletedAt)))
      .all()
    const props = db.select().from(schema.props)
      .where(and(eq(schema.props.dramaId, episode.dramaId), isNull(schema.props.deletedAt)))
      .all()
    const sceneGroups = await getCanonicalSceneGroups(episode.dramaId)
    const contracts = await getSceneContractMap(episode.dramaId)
    const d0 = stage === 'production' ? getApprovedDirectorPlan(ids.episodeId, 'preproduction') : null
    const beatSheet = stage === 'production' && String(episode.scriptContent || '').trim()
      ? buildBeatSheet({
          script: String(episode.scriptContent || ''),
          characters: characters.map(item => ({ id: item.id, name: item.name })),
          props: props.map(item => ({ id: item.id, name: item.name })),
          sceneGroups,
          sceneContracts: contracts,
        })
      : null
    return {
      episode: {
        id: episode.id,
        number: episode.episodeNumber,
        title: episode.title,
        content: episode.content || '',
        script_content: episode.scriptContent || '',
      },
      drama: {
        id: drama.id,
        title: drama.title,
        genre: drama.genre || '',
        style: drama.style || '',
        background: drama.background || '',
        visual_background: drama.visualBackground || '',
        aspect_ratio: drama.aspectRatio || '',
        narration_form: drama.narrationForm || 'dialogue',
        story_bible: drama.storyBible || '',
      },
      characters: characters.map(item => ({
        id: item.id,
        name: item.name,
        appearance: item.appearance || '',
        styling: item.styling || '',
      })),
      scenes: scenes.map(item => ({
        id: item.id,
        location: item.location,
        time: item.time,
        prompt: item.prompt || '',
        lighting: item.lighting || '',
      })),
      props: props.map(item => ({ id: item.id, name: item.name, description: item.description || '' })),
      scene_groups: sceneGroups,
      scene_contracts: [...contracts.values()],
      beat_sheet: beatSheet,
      approved_d0: d0 ? {
        id: d0.id,
        version: d0.version,
        plan_hash: d0.plan_hash,
        plan: d0.document.plan,
      } : null,
    }
  },
})

const saveDirectorPlan = createTool({
  id: 'save_director_plan',
  description: 'Save a D0 (preproduction) or D1 (production) director plan draft. This tool never approves the plan.',
  inputSchema: z.object({
    stage: z.enum(['preproduction', 'production']),
    plan: z.record(z.string(), z.any()),
    source_kind: z.enum(['raw_content', 'formatted_script']).optional(),
    source_plan_id: z.number().int().positive().optional(),
    note: z.string().optional(),
  }),
  execute: async ({ stage, plan, source_kind, source_plan_id, note }, context) => {
    const ids = idsOf(context)
    if ('error' in ids) return ids
    try {
      const lang = getContentLanguageFromRC(context?.requestContext) || 'zh'
      const planContext = await captureDirectorPlanContext(ids.dramaId, lang)
      const saved = await createDirectorPlan({
        episodeId: ids.episodeId,
        stage,
        plan,
        sourceKind: source_kind,
        sourcePlanId: source_plan_id,
        createdBy: 'director_planner',
        context: planContext,
      })
      return {
        message: `导演计划 ${stage} 草案已保存，等待人工预览/批准`,
        plan_id: saved.id,
        stage: saved.stage,
        version: saved.version,
        status: saved.status,
        plan_hash: saved.plan_hash,
        gate: saved.gate,
        issues: saved.issues,
        note: note || null,
      }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  },
})

export const directorPlanTools = { readDirectorSource, saveDirectorPlan }