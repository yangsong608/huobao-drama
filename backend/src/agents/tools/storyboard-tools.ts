/**
 * Read-only storyboard context tools.
 *
 * The former storyboard, video-prompt and sound-plan writers are deliberately
 * absent. Production writes go through the V3 plan/specialist/prompt commands.
 */
import { createTool } from '@mastra/core/tools'
import type { ToolExecutionContext } from '@mastra/core/tools'
import { z } from 'zod'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../../db/index.js'
import { logTaskSuccess } from '../../utils/task-logger.js'
import { resolveAgentEpisodeScope } from '../episode-scope.js'
import { getDramaBackground } from '../../services/drama-background.js'
import { buildStoryboardContinuitySnapshot } from '../../services/director-continuity-snapshot.js'
import { inspectDialogueIntegrity } from '../../services/dialogue-integrity.js'
import { getLatestPlanDocument } from '../../services/storyboard-plan-document.js'
import { approvedPair, listPlanShotSpecialistRequirements } from '../../services/production-contracts.js'
import { latestSoundPlanForStoryboardPlan } from '../../services/sound-plan-contract.js'

type ToolContext = ToolExecutionContext | undefined

function requireIds(context: ToolContext): { episodeId: number; dramaId: number } | { error: string } {
  return resolveAgentEpisodeScope(context?.requestContext)
}

const readStoryboardContext = createTool({
  id: 'read_storyboard_context',
  description: 'Read the screenplay, project assets and persisted storyboard evidence. This tool is read-only.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const ids = requireIds(context)
    if ('error' in ids) return ids
    const { episodeId, dramaId } = ids
    const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
    if (!episode) return { error: 'Episode not found' }
    const script = episode.scriptContent || episode.content
    if (!script) return { error: 'Episode has no script' }

    const charLinks = db.select().from(schema.episodeCharacters).where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
    const sceneLinks = db.select().from(schema.episodeScenes).where(eq(schema.episodeScenes.episodeId, episodeId)).all()
    const propLinks = db.select().from(schema.episodeProps).where(eq(schema.episodeProps.episodeId, episodeId)).all()
    const linkedCharacterIds = new Set(charLinks.map(link => link.characterId))
    const linkedSceneIds = new Set(sceneLinks.map(link => link.sceneId))
    const linkedPropIds = new Set(propLinks.map(link => link.propId))

    const characters = db.select().from(schema.characters).where(eq(schema.characters.dramaId, dramaId)).all()
    const scenes = db.select().from(schema.scenes).where(eq(schema.scenes.dramaId, dramaId)).all()
    const props = db.select().from(schema.props).where(eq(schema.props.dramaId, dramaId)).all()
    const existingStoryboards = db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, episodeId)).all()
    const liveExistingStoryboards = existingStoryboards.filter(row => !row.deletedAt)
    const visibleExistingStoryboards = liveExistingStoryboards

    const characterPayload = characters.filter(row => !row.deletedAt).map(row => ({
      id: row.id,
      name: row.name,
      role: row.role || '',
      description: row.description || '',
      appearance: row.appearance || '',
      styling: row.styling || '',
      image_url: row.imageUrl || '',
      reference_images: row.referenceImages || '',
      linked_to_episode: linkedCharacterIds.has(row.id),
      has_voice: Boolean(row.voiceAudioUrl?.trim()),
      voice_reference: row.voiceAudioUrl?.trim() ? `#${row.name}` : null,
    }))
    const scenePayload = scenes.filter(row => !row.deletedAt).map(row => ({
      id: row.id,
      location: row.location,
      time: row.time,
      prompt: row.prompt || '',
      lighting: row.lighting || '',
      image_url: row.imageUrl || '',
      linked_to_episode: linkedSceneIds.has(row.id),
      storyboard_count: row.storyboardCount || 0,
    }))
    const propPayload = props.filter(row => !row.deletedAt).map(row => ({
      id: row.id,
      name: row.name,
      type: row.type || '',
      description: row.description || '',
      image_url: row.imageUrl || '',
      linked_to_episode: linkedPropIds.has(row.id),
    }))
    const existingStoryboardPayload = await Promise.all(visibleExistingStoryboards.map(async row => {
      const characterLinks = db.select().from(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, row.id)).all()
      const propRelations = db.select().from(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, row.id)).all()
      const continuitySnapshot = await buildStoryboardContinuitySnapshot(row.id)
      const linkedIds = new Set(characterLinks.map(link => link.characterId))
      const availableVoiceReferences = characterPayload
        .filter(character => linkedIds.has(character.id) && character.has_voice)
        .map(character => ({
          character_id: character.id,
          name: character.name,
          voice_reference: character.voice_reference,
        }))
      return {
        id: row.id,
        shot_number: row.storyboardNumber,
        title: row.title || '',
        scene_id: row.sceneId,
        character_ids: characterLinks.map(link => link.characterId),
        available_voice_references: availableVoiceReferences,
        prop_ids: propRelations.map(link => link.propId),
        shot_type: row.shotType || '',
        duration: row.duration || 0,
        screen_left: row.screenLeft || null,
        screen_right: row.screenRight || null,
        axis_side: row.axisSide || null,
        foreground_shoulder: row.foregroundShoulder || null,
        coverage_type: row.coverageType || '',
        background_landmarks: row.backgroundLandmarks || null,
        director_shot_ids: row.directorShotIdsJson || null,
        continuity_snapshot: continuitySnapshot,
        plan_id: row.planId || null,
        plan_version: row.planVersion || null,
        plan_shot_id: row.planUnitId || null,
        sound_cue: row.soundCue || null,
        description: row.description || '',
        atmosphere: row.atmosphere || '',
        transition: row.transition || 'cut',
        continuity: row.continuity || '',
      }
    }))
    const payload = {
      project: { background: await getDramaBackground(dramaId) },
      episode: {
        id: episode.id,
        title: episode.title,
        episode_number: episode.episodeNumber,
        description: episode.description || '',
      },
      script,
      characters: characterPayload,
      scenes: scenePayload,
      props: propPayload,
      existing_storyboards: existingStoryboardPayload,
    }
    logTaskSuccess('StoryboardTool', 'read-context', {
      episodeId,
      dramaId,
      characters: characterPayload.length,
      scenes: scenePayload.length,
      props: propPayload.length,
      existingStoryboards: existingStoryboardPayload.length,
      scriptLength: script.length,
    })
    return payload
  },
})

const readStoryboardPipelineContext = createTool({
  id: 'read_storyboard_pipeline_context',
  description: 'Read the latest V3 plan, specialist submissions, approved plan pair and mapped storyboards. This tool is read-only.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const ids = requireIds(context)
    if ('error' in ids) return ids
    const { episodeId, dramaId } = ids
    const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
    if (!episode) return { error: 'Episode not found' }
    const characters = db.select().from(schema.characters).where(eq(schema.characters.dramaId, dramaId)).all()
    const scenes = db.select().from(schema.scenes).where(eq(schema.scenes.dramaId, dramaId)).all()
    const props = db.select().from(schema.props).where(eq(schema.props.dramaId, dramaId)).all()
    const characterPayload = characters.filter(row => !row.deletedAt).map(row => ({
      id: row.id,
      name: row.name,
      role: row.role || '',
      appearance: row.appearance || '',
      styling: row.styling || '',
      has_voice: Boolean(row.voiceAudioUrl?.trim()),
      voice_reference: row.voiceAudioUrl?.trim() ? `#${row.name}` : null,
    }))
    const scenePayload = scenes.filter(row => !row.deletedAt).map(row => ({
      id: row.id,
      location: row.location,
      time: row.time,
      prompt: row.prompt || '',
      lighting: row.lighting || '',
    }))
    const propPayload = props.filter(row => !row.deletedAt).map(row => ({
      id: row.id,
      name: row.name,
      type: row.type || '',
      description: row.description || '',
    }))
    const shots = db.select().from(schema.storyboards)
      .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
      .all()
      .filter(row => String(row.status || '') !== 'staging')
    const links = shots.length
      ? db.select().from(schema.storyboardCharacters)
        .where(inArray(schema.storyboardCharacters.storyboardId, shots.map(row => row.id)))
        .all()
      : []
    const linkMap = new Map<number, number[]>()
    for (const link of links) {
      const list = linkMap.get(link.storyboardId) || []
      list.push(link.characterId)
      linkMap.set(link.storyboardId, list)
    }
    const plan = getLatestPlanDocument(episodeId)
    const requirements = plan ? listPlanShotSpecialistRequirements(plan.id, plan.version) : []
    const submissions = plan
      ? db.select().from(schema.planShotSpecialistSubmissions).where(and(
          eq(schema.planShotSpecialistSubmissions.planId, plan.id),
          eq(schema.planShotSpecialistSubmissions.planVersion, plan.version),
        )).all()
      : []
    const pair = plan ? approvedPair(plan.id, plan.version) : null
    const soundPlan = plan ? latestSoundPlanForStoryboardPlan(plan.id, plan.version) : null
    return {
      project: { background: await getDramaBackground(dramaId) },
      episode: { id: episode.id, title: episode.title, episode_number: episode.episodeNumber },
      script: episode.scriptContent || episode.content || '',
      latest_plan: plan ? {
        plan_id: plan.id,
        plan_version: plan.version,
        status: plan.status,
        stale: plan.stale,
        document: plan.document,
      } : null,
      specialist_requirements: requirements,
      specialist_submissions: submissions,
      approved_plan_pair: pair ? {
        plan_id: plan!.id,
        plan_version: plan!.version,
        sound_plan_id: pair.soundPlanId,
        sound_plan_version: pair.soundPlanVersion,
        approved_at: pair.approvedAt,
      } : null,
      sound_plan: soundPlan ? {
        id: soundPlan.id,
        version: soundPlan.version,
        status: soundPlan.status,
        plan: (() => {
          try { return JSON.parse(soundPlan.planJson || '{}') }
          catch { return null }
        })(),
      } : null,
      shots: shots.map(row => ({
        plan_shot_id: row.planUnitId,
        plan_id: row.planId,
        plan_version: row.planVersion,
        shot_number: row.storyboardNumber,
        storyboard_id: row.id,
        scene_id: row.sceneId,
        location: row.location || '',
        time: row.time || '',
        duration: row.duration || 0,
        transition: row.transition || 'cut',
        transition_kind: row.transitionKind || null,
        description: row.description || '',
        has_dialogue: inspectDialogueIntegrity(row.description, row.videoPrompt) !== null,
        sound_effect: row.soundEffect || '',
        character_ids: linkMap.get(row.id) || [],
      })),
      characters: characterPayload,
      scenes: scenePayload,
      props: propPayload,
    }
  },
})

const retire = createTool({
  id: 'retired_storyboard_writer',
  description: 'Retired storyboard writer. Use the V3 production commands after plan review.',
  inputSchema: z.object({}).passthrough(),
  execute: async () => {
    const error = new Error('旧分镜/视频提示/声音计划直写工具已退役；请使用 V3 正式领域命令') as Error & { code: string }
    error.code = 'GONE'
    throw error
  },
})

export const storyboardTools = {
  readStoryboardContext,
  saveStoryboards: retire,
  updateStoryboard: retire,
  saveSoundPlan: retire,
}

export const storyboardDirectorTools = {
  readStoryboardPipelineContext,
  saveStoryboardSkeletons: retire,
  saveRepairedStoryboard: retire,
  saveSoundPlan: retire,
}
