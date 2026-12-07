/** 导演预演 Agent 工具：读取输入、保存完整计划，并交给独立岗位自动复核与采用。 */
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../../db/index.js'
import { getContentLanguageFromRC } from '../context.js'
import { captureSceneContractMap } from '../../services/scene-contract.js'
import { captureCanonicalSceneGroups } from '../../services/scene-canonical.js'
import { buildBeatSheet } from '../../services/beat-shot-plan.js'
import { getApprovedDirectorPlan, createDirectorPlan, directorSourceFingerprint } from '../../services/director-plan.js'
import { captureDirectorPlanContext } from '../../services/director-plan-context.js'
import { resolveAgentEpisodeScope } from '../episode-scope.js'
import { assetIdentityContract } from '../../services/asset-state.js'
import { renderScriptStyleSkeleton, resolveScriptStyle } from '../../services/script-style-presets.js'

function idsOf(context: any): { episodeId: number; dramaId: number } | { error: string } {
  return resolveAgentEpisodeScope(context?.requestContext)
}
const sourceSnapshots = new WeakMap<object, Map<string, { fingerprint: string; payload: any }>>()

const readDirectorSource = createTool({
  id: 'read_director_source',
  description: 'Read source content, project assets, scene contracts, BeatSheet and the approved D0 for director previsualization.',
  inputSchema: z.object({
    stage: z.enum(['preproduction', 'production']).default('preproduction'),
  }),
  execute: async ({ stage }, context) => {
    const ids = idsOf(context)
    if ('error' in ids) return ids
    const rc = context?.requestContext
    if (!rc) return { error: '缺少请求上下文' }
    const cached = sourceSnapshots.get(rc)?.get(stage)
    if (cached) return cached.payload
    return db.transaction(() => {
    const fingerprint = directorSourceFingerprint(ids.episodeId, stage)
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
    const sceneGroups = captureCanonicalSceneGroups(episode.dramaId)
    const contracts = captureSceneContractMap(episode.dramaId)
    // 风格档位只在 D0（preproduction）注入骨架层；D1 是镜头计划，不再受叙事风格牵引。
    const styleResolved = stage === 'preproduction' ? resolveScriptStyle(drama) : null
    const styleSkeleton = styleResolved?.main ? renderScriptStyleSkeleton(styleResolved) : ''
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
    const payload = {
      task_scope: { stage, contract: stage === 'preproduction' ? 'D0先于剧本改编与资产提取，仅做源文叙事规划；资产表是可复用参考，不是源文人物白名单，不要求用户确认时长、未知身份或后续媒体。' : 'D1按已格式化剧本与D0形成可执行镜头计划。' },
      asset_identity_policy: assetIdentityContract,
      ...(styleSkeleton ? { narrative_style: styleSkeleton } : {}),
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
        canonicalName: item.canonicalName || item.name, identityKey: item.identityKey, assetState: item.assetState,
      })),
      scenes: scenes.map(item => ({
        id: item.id,
        location: item.location,
        time: item.time,
        prompt: item.prompt || '',
        lighting: item.lighting || '',
        canonicalName: item.canonicalName || item.location, identityKey: item.identityKey, assetState: item.assetState,
      })),
      props: props.map(item => ({ id: item.id, name: item.name, type: item.type, description: item.description || '', canonicalName: item.canonicalName || item.name, identityKey: item.identityKey, assetState: item.assetState })),
      scene_groups: sceneGroups,
      scene_contracts: [...contracts.values()],
      beat_sheet: beatSheet,
      approved_d0: d0 ? {
        id: d0.id,
        version: d0.version,
        plan_hash: d0.plan_hash,
        plan: d0.document.plan,
        source_snapshot: d0.document.source.snapshot || '',
      } : null,
      source_reference_policy: stage === 'production' ? '新 sourceRefs 逐字引用 script_content；继承 approved_d0.plan 的 sourceRefs 可以保留，但必须能在 approved_d0.source_snapshot 中逐字验证。不要把原文改写后伪装成原文引用。' : 'sourceRefs 逐字引用本阶段源材料。',
      factual_grounding_policy: '场次目标、Beat、关键镜头和本集意图均不得把推测写成既定事实。原文未说明的性别、生死、人物动机、物品归属、追踪关系和来车目的必须保持未知。导演可设计机位、节奏和情绪，但不得新增事件或因果；例如“踩滑倒下”不能改为“非致命制服/威胁解除”。保存前逐项核对，不以结构校验通过代替事实核对。',
    }
    const snapshots = sourceSnapshots.get(rc) || new Map()
    snapshots.set(stage, { fingerprint, payload }); sourceSnapshots.set(rc, snapshots)
    return payload
    })
  },
})

const saveDirectorPlan = createTool({
  id: 'save_director_plan',
  description: 'Save a D0 (preproduction) or D1 (production) director plan, then independently review and repair using the assigned AI roles before automatic adoption. No human approval is required.',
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
      const snapshot = context?.requestContext && sourceSnapshots.get(context.requestContext)?.get(stage)
      if (!snapshot) return { error: '请先读取本阶段导演源材料，不能保存未绑定输入的生成结果' }
      const planContext = await captureDirectorPlanContext(ids.dramaId, lang, {
        episodeId: ids.episodeId,
        stage,
      })
      let saved = await createDirectorPlan({
        episodeId: ids.episodeId,
        stage,
        plan,
        sourceKind: source_kind,
        sourcePlanId: source_plan_id,
        createdBy: 'director_planner',
        context: planContext,
        expectedInputFingerprint: snapshot.fingerprint,
      })
      const { reviewAndAdoptDirectorPlan } = await import('../../services/director-plan-automation.js')
      saved = await reviewAndAdoptDirectorPlan(saved.id)
      return {
        message: `导演计划 ${stage} 已交独立岗位AI审核并自动采用，审核问题保留在报告中`,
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
