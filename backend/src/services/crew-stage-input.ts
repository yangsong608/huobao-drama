import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { assetCategory } from './asset-resolution.js'
import { parseScriptSegments } from './script-segments.js'
import { currentExtractionDeliveries, currentExtractionDelivery } from './crew-stage-state.js'
import { healSoundPlanForRead } from './sound-plan-crowd.js'
import type { buildAgentRequestContext } from '../agents/context.js'

export function crewStageContract(stage: string, producer: string) {
  const shared = '只审核本阶段实际交付及其源文依据。后续阶段尚未生成的产物不算当前缺件。文本审核不签媒体听看；未提供媒体不影响当前文本合同判断。问题交给有对应写权限的责任执行器，审核岗位不能代修。'
  const contract = producer === 'producer' ? '交付目标岗位任务书：输入、依赖、保存位置、验收标准。'
    : producer === 'extractor' ? '提取当前类别全部需固定外观的资产及本集关联；允许不存在该类别并保存空数组，不按数量截断。'
    : producer === 'voice_designer' ? '交付当前有台词角色的音色方案和说话人关联；TTS音频、Take与混音是后续工作。'
    : producer === 'sound_designer' ? '审核当前已有声音设计、台词/Take及混音配置的结构与引用；缺实际音频列待听审，不能要求改写原文对白。'
    : producer === 'prompt_generator' ? stage === 'asset_images' ? '交付本集关联资产的设定参考提示词；角色设定、无人场景背景和独立道具图不等于分镜成片。' : '交付已有镜头的最终视频提示词，核对画内外、动作、引用和逐字对白；不要求未来视频。'
    : producer === 'script_rewriter' ? '按原文与当前D0完成格式化剧本，保留事实和源文逐字对白，补齐遗漏并纠正明确的说话人。'
    : producer === 'director_planner' ? '完成当前D0/D1叙事或镜头计划，核对当前来源、稳定ID与引用，不要求未来媒体。'
    : '交付当前岗位已有阶段产物，核对实际来源和职责范围。'
  return { stage, producer, contract: `${contract}${shared}` }
}

function linkedCrewAssets(input: ReturnType<typeof crewStageInput>) {
  const episodeId = input.episode.id
  const characters = new Set(db.select().from(schema.episodeCharacters).where(eq(schema.episodeCharacters.episodeId, episodeId)).all().map(row => row.characterId))
  const scenes = new Set(db.select().from(schema.episodeScenes).where(eq(schema.episodeScenes.episodeId, episodeId)).all().map(row => row.sceneId))
  const props = new Set(db.select().from(schema.episodeProps).where(eq(schema.episodeProps.episodeId, episodeId)).all().map(row => row.propId))
  return {
    characters: input.characters.filter(row => characters.has(row.id)),
    scenes: input.scenes.filter(row => scenes.has(row.id)),
    props: input.props.filter(row => props.has(row.id)),
  }
}

export function crewStageArtifact(
  episodeId: number,
  stage: string,
  producer: string,
  context?: ReturnType<typeof buildAgentRequestContext>,
  assetTarget?: { kind: string; id: number },
) {
  const input = crewStageInput(episodeId)
  if (producer === 'extractor') {
    const target = String(context?.get('extractionTarget') || stage.replace(/^assets\./, ''))
    const segmentKeys = parseScriptSegments(input.episode.scriptContent || input.episode.content || '').map(segment => segment.key)
    if (!['characters', 'scenes', 'props', 'animals', 'items', 'systems'].includes(target)) {
      return {
        taskScope: crewStageContract(stage, producer),
        source: input.episode.scriptContent || input.episode.content,
        ...linkedCrewAssets(input),
        deliveries: currentExtractionDeliveries(
          episodeId,
          ['characters', 'scenes', 'props', 'animals', 'items', 'systems'],
          segmentKeys,
        ),
      }
    }
    const segmentKey = String(context?.get('scriptSegmentKey') || '')
    const script = input.episode.scriptContent || input.episode.content || ''
    const source = segmentKey ? parseScriptSegments(script).find(segment => segment.key === segmentKey)?.text || '' : script
    const assets = target === 'characters' ? input.characters : target === 'scenes' ? input.scenes
      : input.props.filter(prop => !['props', 'animals', 'items', 'systems'].includes(target) || assetCategory(prop.type || '') === target)
    const table = target === 'characters' ? schema.episodeCharacters : target === 'scenes' ? schema.episodeScenes : schema.episodeProps
    const links = db.select().from(table).where(eq(table.episodeId, episodeId)).all()
    return {
      taskScope: {
        stage,
        producer,
        target,
        segmentKey,
        episodeId,
        dramaId: input.episode.dramaId,
        contract: '仅审核本次类别的资产提取：源文依据、实体身份、描述、分类及本集关联。场景通过episodeScenes关联；场景参考图是无人背景板。已有资产可直接复用，不以创建时间判断本集遗漏。分镜、台词行、声音、提示词与图片生成均属后续岗位，不是本阶段缺件；本阶段不要求或认证媒体听看。',
      },
      source,
      assets: assets.filter(asset => links.some(link => ('characterId' in link ? link.characterId : 'sceneId' in link ? link.sceneId : link.propId) === asset.id)),
      episodeLinks: links,
      delivery: currentExtractionDelivery(episodeId, target, segmentKey),
    }
  }
  if (producer === 'prompt_generator' && stage === 'prompt.asset' && assetTarget) {
    const assets = assetTarget.kind === 'character' ? input.characters : assetTarget.kind === 'scene' ? input.scenes : input.props
    const asset = assets.find(row => row.id === assetTarget.id)
    return {
      taskScope: {
        stage,
        producer,
        ...assetTarget,
        episodeId,
        dramaId: input.episode.dramaId,
        contract: '只审核指定资产实际finalPrompt：身份、外观与资产参考图用途。角色为设定参考图；场景为无人背景板；道具为独立参考图。不要要求分镜、配音、混音或生成后的图像，这些不是当前提示词交付。',
      },
      source: input.episode.scriptContent || input.episode.content,
      asset,
      finalPrompt: asset?.finalPrompt,
    }
  }
  const source = input.episode.scriptContent || input.episode.content
  const assets = linkedCrewAssets(input)
  const taskScope = crewStageContract(stage, producer)
  if (producer === 'voice_designer') return { taskScope, source, characters: assets.characters, voices: input.voices }
  if (producer === 'prompt_generator') return stage === 'asset_images' ? { taskScope, source, ...assets }
    : { taskScope, source, shots: input.shots, ...assets }
  if (producer === 'sound_designer') {
    // 审核岗位只看自愈后的声音计划：历史残留的无依据 crowd 与越权对白声明
    // 不作为待办，避免把系统自产问题甩给用户。
    const keptCueKeys = new Set<string>()
    const healedPlans = input.soundPlans.map((plan) => {
      const parsed = (() => { try { return JSON.parse(plan.planJson || '{}') } catch { return {} } })()
      const healed = healSoundPlanForRead({
        planId: Number(parsed.planId) || null,
        summary: String(parsed.summary || ''),
        cues: input.soundCues.filter(cue => cue.planId === plan.id),
      })
      const keptRows = healed.cues
      for (const cue of keptRows) {
        keptCueKeys.add(`${cue.planId}:${cue.kind}:${cue.planShotId || ''}:${cue.toPlanShotId || ''}`)
      }
      return {
        ...plan,
        planJson: JSON.stringify({
          ...parsed,
          summary: healed.summary,
          cues: keptRows.map(cue => ({
            unit_key: cue.unitKey,
            unit_label: cue.unitLabel,
            kind: cue.kind,
            from_plan_shot_id: cue.planShotId,
            to_plan_shot_id: cue.toPlanShotId,
            description: cue.description,
            intensity: cue.intensity,
            entry: cue.entry,
            exit: cue.exit,
            delivery: cue.delivery,
          })),
        }),
        healNotes: healed.notes,
      }
    })
    return {
      taskScope,
      source,
      shots: input.shots.map(({ id, description, duration }) => ({ id, description, duration })),
      soundPlans: healedPlans,
      soundCues: input.soundCues.filter(cue =>
        keptCueKeys.has(`${cue.planId}:${cue.kind}:${cue.planShotId || ''}:${cue.toPlanShotId || ''}`)),
      lines: input.lines,
      takes: input.takes,
      voices: input.voices,
      mixRevisions: input.mixRevisions,
      audioTracks: input.audioTracks,
      audioClips: input.audioClips,
      audioBuses: input.audioBuses,
    }
  }
  return { taskScope, source, shots: input.shots, ...assets }
}

export function crewStageInput(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const soundPlans = db.select().from(schema.soundPlans).where(eq(schema.soundPlans.episodeId, episodeId)).all()
  return {
    episode,
    shots: db.select().from(schema.storyboards).where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt))).all(),
    characters: db.select().from(schema.characters).where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt))).all(),
    scenes: db.select().from(schema.scenes).where(and(eq(schema.scenes.dramaId, episode.dramaId), isNull(schema.scenes.deletedAt))).all(),
    props: db.select().from(schema.props).where(and(eq(schema.props.dramaId, episode.dramaId), isNull(schema.props.deletedAt))).all(),
    soundPlans,
    soundCues: soundPlans.length
      ? db.select().from(schema.soundCues).where(inArray(schema.soundCues.planId, soundPlans.map(plan => plan.id))).all()
      : [],
    voices: db.select().from(schema.characterVoices).where(and(eq(schema.characterVoices.dramaId, episode.dramaId), isNull(schema.characterVoices.deletedAt))).all(),
    takes: db.select().from(schema.lineTakes).where(and(eq(schema.lineTakes.episodeId, episodeId), isNull(schema.lineTakes.deletedAt))).all(),
    mixRevisions: db.select().from(schema.mixRevisions).where(eq(schema.mixRevisions.episodeId, episodeId)).all(),
    audioTracks: db.select().from(schema.episodeAudioTracks).where(eq(schema.episodeAudioTracks.episodeId, episodeId)).all(),
    audioClips: db.select().from(schema.episodeAudioClips).where(eq(schema.episodeAudioClips.episodeId, episodeId)).all(),
    audioBuses: db.select().from(schema.audioBuses).where(eq(schema.audioBuses.episodeId, episodeId)).all(),
    lines: db.select().from(schema.storyboardLines).where(and(eq(schema.storyboardLines.episodeId, episodeId), isNull(schema.storyboardLines.deletedAt))).all(),
    mediaEvidence: '数据库中的声音cue、音色、台词Take和混音记录可用于结构核对；仅有路径，未提供可听音频和可见视频，不能据此签听看通过',
  }
}
