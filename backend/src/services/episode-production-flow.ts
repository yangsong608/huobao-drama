import { and, desc, eq, inArray, isNull, like, or } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import { crewDirectory } from '../agents/crew-directory.js'
import { db, schema } from '../db/index.js'
import { assetCategory } from './asset-resolution.js'
import { crewStageDelivery } from './crew-stage-delivery.js'
import { readCrewState } from './crew-stage-state.js'
import { getLatestDirectorPlan } from './director-plan.js'
import { extractScriptDialogueSegments } from './dialogue-integrity.js'
import { approvedPair, evaluatePlanReviewGate, latestApprovedVideoPromptOrNull } from './production-contracts.js'
import { latestSoundPlanForStoryboardPlan } from './sound-plan-contract.js'
import { getLatestPlanDocument } from './storyboard-plan-document.js'
import {
  PRODUCTION_FLOW_STAGES,
  PRODUCTION_FLOW_SUBSTAGES,
  PRODUCTION_FLOW_STAGE_GATES,
  type ProductionFlowGateId,
  type ProductionFlowStageId,
  type ProductionFlowSubstageId,
} from './production-flow-definition.js'

export { PRODUCTION_FLOW_STAGES }
export type ProductionFlowState = 'pending' | 'active' | 'attention' | 'done'

interface FlowEvidence {
  kind: 'input' | 'prompt' | 'output' | 'result' | 'error' | 'content'
    | 'requirement' | 'review' | 'artifact' | 'events' | 'metadata'
  label: string
  content: string
}

interface FlowRecord {
  id: string
  stage: ProductionFlowStageId
  substage: ProductionFlowSubstageId | null
  role: string
  source: 'agent_task' | 'media_task' | 'specialist' | 'review' | 'prompt' | 'delivery' | 'crew_work'
  title: string
  status: string
  model: string | null
  provider: string | null
  startedAt: string | null
  finishedAt: string | null
  summary: string | null
  /** Hashes proven to describe the inputs that produced this record. */
  inputHashes: string[]
  evidence: FlowEvidence[]
}

interface FlowGate {
  key: ProductionFlowGateId
  version: number | null
  state: 'approved' | 'pending' | 'stale'
}

const agentRole: Record<string, string> = {
  producer: 'producer',
  script_rewriter: 'writer',
  director_planner: 'director',
  storyboard_director: 'storyboard',
  storyboard_breaker: 'storyboard',
  photography: 'photography',
  extractor: 'stage_management',
  script_supervisor: 'script_supervisor',
  prompt_generator: 'art',
  action_director: 'action',
  effects_director: 'effects',
  voice_designer: 'voice',
  sound_designer: 'sound',
  editor: 'editing',
  storyboard_auditor: 'quality_control',
}

const producerRole: Record<string, string> = {
  writer: 'writer',
  producer: 'producer',
  stage_management: 'stage_management',
  sound: 'sound',
  voice: 'voice',
  photography: 'photography',
  storyboard: 'storyboard',
  director: 'director',
  quality_control: 'quality_control',
  script_supervisor: 'script_supervisor',
}

const FLOW_SUBSTAGES = new Set<string>(PRODUCTION_FLOW_SUBSTAGES)
const ACTION_SUBSTAGE: Record<string, ProductionFlowSubstageId> = {
  'storyboard.plan': 'plan',
  'storyboard.plan.repair': 'plan',
  'storyboard.specialists': 'specialists',
  'storyboard.sound_plan': 'sound_plan',
  'storyboard.approve_pair': 'approve_pair',
  'storyboard.split': 'split',
  'storyboard.first_frames': 'first_frames',
  'storyboard.video_prompts': 'video_prompts',
  'storyboard.videos': 'videos',
  'storyboard.lines_prepare': 'lines_prepare',
  'storyboard.voice_assign': 'voice_assign',
  'storyboard.sound_generate': 'sound_generate',
  'storyboard.dub': 'dub',
  'storyboard.mix': 'mix',
  'storyboard.subtitles': 'subtitles',
  'storyboard.edit': 'edit',
  'storyboard.export': 'export',
  'storyboard.confirm': 'confirm',
}

const INPUT_HASH_KEYS = new Set([
  'inputhash',
  'crewinputhash',
  'scriptinputfingerprint',
  'planinputhash',
  'soundinputhash',
  'approvedprompthash',
  'prompthash',
  'sourcehash',
  'sourcescripthash',
  'scripthash',
  'assetstructurehash',
  'd0hash',
  'd1hash',
  'inputfingerprint',
])

function stableHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function collectInputHashes(value: unknown, output = new Set<string>(), depth = 0): Set<string> {
  if (depth > 8 || value === null || value === undefined) return output
  if (Array.isArray(value)) {
    for (const item of value) collectInputHashes(item, output, depth + 1)
    return output
  }
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (INPUT_HASH_KEYS.has(key.replace(/_/g, '').toLowerCase()) && typeof child === 'string' && child.trim()) {
        output.add(child.trim())
      }
      collectInputHashes(child, output, depth + 1)
    }
    return output
  }
  return output
}

function recordInputHashes(...values: unknown[]): string[] {
  const hashes = new Set<string>()
  for (const value of values) collectInputHashes(value, hashes)
  return [...hashes]
}

function parseJson(value: string | null | undefined): any {
  try {
    return JSON.parse(value || '{}')
  } catch {
    return {}
  }
}

function compact(value: unknown, max = 420): string | null {
  const text = String(value || '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  return text.length > max ? `${text.slice(0, max)}...` : text
}

function readable(value: unknown): string {
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function evidence(kind: FlowEvidence['kind'], label: string, value: unknown): FlowEvidence | null {
  const content = readable(value).trim()
  return content ? { kind, label, content } : null
}

function compactEvidence(items: Array<FlowEvidence | null>): FlowEvidence[] {
  return items.filter((item): item is FlowEvidence => Boolean(item))
}

function canonicalRole(role: unknown): string {
  const value = String(role || '')
  return agentRole[value] || producerRole[value] || value
}

function explicitSubstage(params: Record<string, any>): ProductionFlowSubstageId | null {
  for (const value of [params.workflowSubstage, params.substage, params.workflowAction, params.actionId]) {
    const key = String(value || '').trim()
    if (FLOW_SUBSTAGES.has(key)) return key as ProductionFlowSubstageId
    if (ACTION_SUBSTAGE[key]) return ACTION_SUBSTAGE[key]
  }
  return null
}

function taskStage(task: typeof schema.sysTask.$inferSelect): ProductionFlowStageId {
  const stage = String(task.stage || '').toLowerCase()
  const params = parseJson(task.params)
  const agentType = String(params.agentType || '')
  const explicit = explicitSubstage(params)
  if (explicit === 'first_frames') return 'storyboards'
  if (explicit === 'video_prompts') return 'video_prompts'
  if (stage.startsWith('crew_photography')
    || stage.startsWith('crew_composition_review')
    || stage.startsWith('crew_visual_review')
    || stage.startsWith('crew_script_supervisor')) return 'storyboards'
  if (stage.startsWith('crew_')) return 'video_prompts'
  // 成片验收的视觉调用属于 videos：它读的是已出片的成片抽帧，与「生成提示词」互不依赖。
  // 落到下面的兜底会被归成 storyboard_plan，进而占用整个 storyboard 节点——
  // 出片验收期间提示词按钮被锁死（ep14：vision.call 运行中时点「AI 生成」无反应）。
  if (stage === 'vision.call' || stage.startsWith('vision.')) return 'videos'
  if (stage === 'automation.rewrite' || stage.includes('script.rewrite') || stage === 'director.preproduction'
    || ['script_rewriter', 'director_planner'].includes(agentType) && stage !== 'director.production') return 'rewrite'
  // 资产身份核对与返修（assets.identity.review / assets.*.review / assets.*.repair）属于 extract。
  // 不含 'extract' 字样，同样会掉进兜底并锁死整个 storyboard 节点。
  if (stage.startsWith('assets.')) return 'extract'
  if (stage.includes('extract')) return 'extract'
  if (stage.includes('voice.design') || agentType === 'voice_designer' && !stage.includes('dub')) return 'voices'
  if (stage.includes('prompt.asset') || agentType === 'prompt_generator') return 'asset_images'
  if (stage.includes('sound.plan') || stage.includes('sound_plan') || agentType === 'sound_designer' && !stage.includes('mix')) return 'sound_plan'
  if (stage.includes('plan.pair') || stage.includes('plan_pair') || stage.includes('pair.review')) return 'plan_pair'
  if (stage.includes('video.prompt') || stage.includes('video_prompt') || stage.includes('prompt.video')
    || agentType === 'photography' && stage.includes('prompt')) return 'video_prompts'
  if (stage.includes('storyboard') || stage.includes('plan.') || stage.includes('professional')
    || ['storyboard_director', 'storyboard_breaker', 'action_director', 'effects_director'].includes(agentType)) return 'storyboard_plan'
  if (task.type === 'audio' || stage.includes('tts') || stage.includes('dub')) return 'dub'
  if (task.type === 'video' || stage.includes('video')) return 'videos'
  if (task.type === 'image') return task.storyboardId ? 'storyboards' : 'asset_images'
  return 'storyboard_plan'
}

function taskSubstage(
  task: typeof schema.sysTask.$inferSelect,
  stage: ProductionFlowStageId,
): ProductionFlowSubstageId | null {
  const params = parseJson(task.params)
  const explicit = explicitSubstage(params)
  if (explicit) return explicit

  const stageValue = String(task.stage || '').toLowerCase()
  const agentType = String(params.agentType || '').toLowerCase()
  const frameType = String(params.frameType || params.frame_type || '').toLowerCase()

  if (['composed', 'first_frame'].includes(frameType) || task.type === 'image' && task.storyboardId) {
    return 'first_frames'
  }
  if (stageValue.startsWith('crew_photography')
    || stageValue.startsWith('crew_composition_review')
    || stageValue.startsWith('crew_visual_review')
    || stageValue.startsWith('crew_script_supervisor')) return 'first_frames'
  if (['action_director', 'effects_director'].includes(agentType)) return 'specialists'
  if (/specialist/.test(stageValue)) return 'specialists'
  if (/storyboard\.plan|editorial\.plan|director\.production/.test(stageValue)) return 'plan'
  if (/pair\.review|plan_pair/.test(stageValue)) return 'approve_pair'
  if (/first[._-]?frame/.test(stageValue)) return 'first_frames'
  if (/video[._-]?prompt|prompt[._-]?video/.test(stageValue)) return 'video_prompts'
  if (/sound[._-]?plan/.test(stageValue)) return 'sound_plan'
  if (/take[._-]?batch|tts|synthesize|sound[._-]?generat|voice[._-]?sample/.test(stageValue)) return 'sound_generate'
  if (/subtitle|caption/.test(stageValue)) return 'subtitles'
  if (/mix/.test(stageValue)) return 'mix'
  if (/export/.test(stageValue)) return 'export'
  if (/edit|editing/.test(stageValue)) return 'edit'
  if (/dub/.test(stageValue)) return 'dub'
  if (task.type === 'video' || /video/.test(stageValue)) return 'videos'
  if (task.type === 'audio') return 'sound_generate'

  if (stage === 'storyboard_plan') return 'plan'
  if (stage === 'sound_plan') return 'sound_plan'
  if (stage === 'plan_pair') return 'approve_pair'
  if (stage === 'storyboards') return 'split'
  if (stage === 'video_prompts') return 'video_prompts'
  if (stage === 'videos') return 'videos'
  if (stage === 'dub') return 'dub'
  return null
}

function taskRole(task: typeof schema.sysTask.$inferSelect, stage: ProductionFlowStageId): string {
  const params = parseJson(task.params)
  const taskStageValue = String(task.stage || '').toLowerCase()
  if (taskStageValue.startsWith('crew_photography')) return 'photography'
  if (taskStageValue.startsWith('crew_composition_review') || taskStageValue.startsWith('crew_visual_review')) {
    return 'script_supervisor'
  }
  if (task.type === 'image' && task.storyboardId) return 'photography'
  const mapped = agentRole[String(params.agentType || '')]
  if (mapped) {
    if (mapped === 'stage_management' && /characters|animals/.test(String(params.extractionTarget || task.stage || ''))) {
      return 'producer'
    }
    return mapped
  }
  if (stage === 'rewrite') return 'writer'
  if (stage === 'extract') return /characters|animals/.test(String(task.stage || '')) ? 'producer' : 'stage_management'
  if (stage === 'asset_images') return 'art'
  if (stage === 'video_prompts' || stage === 'videos') return 'photography'
  if (stage === 'dub' || stage === 'voices') return 'voice'
  if (stage === 'plan_pair') return 'director'
  if (stage === 'storyboard_plan') return 'storyboard'
  if (stage === 'sound_plan') return 'sound'
  return 'producer'
}

/** 回执要给人看：内部资产类别代号先翻成中文，避免把 systems 之类甩到界面上。 */
const EXTRACT_TARGET_LABELS: Record<string, string> = {
  characters: '角色',
  scenes: '场景',
  props: '道具',
  animals: '动物',
  items: '物品',
  systems: '系统',
}

function taskRecord(task: typeof schema.sysTask.$inferSelect): FlowRecord {
  const stage = taskStage(task)
  const params = parseJson(task.params)
  const agentType = String(params.agentType || '')
  const role = taskRole(task, stage)
  const paramsWithoutEvidence = { ...params }
  delete paramsWithoutEvidence.inputEvidence
  delete paramsWithoutEvidence.outputEvidence
  const promptEvidence = task.prompt || params.inputEvidence
  const outputEvidence = params.outputEvidence
  return {
    id: `task:${task.id}`,
    stage,
    substage: taskSubstage(task, stage),
    role,
    source: agentType ? 'agent_task' : 'media_task',
    title: agentType || task.stage || `${task.type} task`,
    status: String(task.status || 'pending'),
    model: task.model || null,
    provider: task.provider || null,
    startedAt: task.createdAt || null,
    finishedAt: task.completedAt || null,
    summary: compact(task.errorMsg || outputEvidence || (params.completionMeaning === 'agent_execution_only'
      ? '岗位 AI 执行记录；是否形成有效交付仍以阶段门禁为准'
      : params.target ? `提取类别：${EXTRACT_TARGET_LABELS[String(params.target)] || params.target}` : null)),
    inputHashes: recordInputHashes(params),
    evidence: compactEvidence([
      evidence(task.prompt ? 'prompt' : 'input', task.prompt ? 'prompt' : 'input', promptEvidence),
      evidence('output', 'output', outputEvidence),
      evidence('result', 'result', task.resultUrl || task.localPath),
      evidence('error', 'error', task.errorMsg),
      evidence('metadata', 'params', Object.keys(paramsWithoutEvidence).length ? paramsWithoutEvidence : null),
    ]),
  }
}

function stateFor(automationStage: string, completed: boolean, hasArtifacts: boolean): ProductionFlowState {
  if (completed) return 'done'
  if (automationStage) return 'active'
  return hasArtifacts ? 'attention' : 'pending'
}

function gateState(row: { status?: string | null; stale?: boolean | null; approvedAt?: string | null } | null): FlowGate['state'] {
  if (!row) return 'pending'
  if (row.stale) return 'stale'
  if (row.approvedAt || ['approved', 'confirmed', 'passed', 'done'].includes(String(row.status || '').toLowerCase())) {
    return 'approved'
  }
  return 'pending'
}

export function episodeProductionFlow(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const dramaId = episode.dramaId
  const characterLinks = db.select().from(schema.episodeCharacters).where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
  const sceneLinks = db.select().from(schema.episodeScenes).where(eq(schema.episodeScenes.episodeId, episodeId)).all()
  const propLinks = db.select().from(schema.episodeProps).where(eq(schema.episodeProps.episodeId, episodeId)).all()
  const characterIds = characterLinks.map(row => row.characterId)
  const sceneIds = sceneLinks.map(row => row.sceneId)
  const propIds = propLinks.map(row => row.propId)
  const characters = characterIds.length
    ? db.select().from(schema.characters).where(and(eq(schema.characters.dramaId, dramaId), inArray(schema.characters.id, characterIds))).all()
    : []
  const scenes = sceneIds.length
    ? db.select().from(schema.scenes).where(and(eq(schema.scenes.dramaId, dramaId), inArray(schema.scenes.id, sceneIds))).all()
    : []
  const props = propIds.length
    ? db.select().from(schema.props).where(and(eq(schema.props.dramaId, dramaId), inArray(schema.props.id, propIds))).all()
    : []
  const shots = db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
    .orderBy(schema.storyboards.storyboardNumber).all()
  const shotIds = shots.map(shot => shot.id)
  const voiceCharacters = new Set(characterIds)
  const voices = db.select().from(schema.characterVoices)
    .where(and(eq(schema.characterVoices.dramaId, dramaId), eq(schema.characterVoices.isActive, true), isNull(schema.characterVoices.deletedAt)))
    .all()
  const activeCharacterVoices = voices.filter(row => row.scope === 'character' && row.characterId && voiceCharacters.has(row.characterId))
  const narratorVoice = voices.find(row => row.scope === 'narrator')
  const plan = getLatestPlanDocument(episodeId)
  const d0 = getLatestDirectorPlan(episodeId, 'preproduction')
  const d1 = getLatestDirectorPlan(episodeId, 'production')
  const soundPlan = plan ? latestSoundPlanForStoryboardPlan(plan.id, plan.version) : null
  const pair = plan ? approvedPair(plan.id, plan.version) : null
  const approvedPromptIds = new Set(shotIds.filter(id => latestApprovedVideoPromptOrNull(id)).map(id => id))
  const automation = {
    status: episode.automationStatus || 'idle',
    stage: episode.automationStage || '',
    progress: Number(episode.automationProgress || 0),
    note: episode.automationNote || null,
    error: episode.automationError || null,
  }
  const scriptDelivery = crewStageDelivery(episodeId, 'rewrite')
  const extractDelivery = crewStageDelivery(episodeId, 'extract')
  const voiceDelivery = crewStageDelivery(episodeId, 'voices')
  const imageDelivery = crewStageDelivery(episodeId, 'asset_images')
  const storyboardDelivery = crewStageDelivery(episodeId, 'storyboards')
  const promptDelivery = crewStageDelivery(episodeId, 'video_prompts')
  const videoDelivery = crewStageDelivery(episodeId, 'videos')
  const dubDelivery = crewStageDelivery(episodeId, 'dub')
  // 与合审动作共用同一判定：系统自产问题重算后干净即视为已复核。
  const planReviewed = Boolean(plan && evaluatePlanReviewGate({
    planId: plan.id,
    episodeId: Number(plan.document.source.episodeId || episodeId),
    version: plan.version,
    document: plan.document,
    fingerprint: String(plan.document.source.inputFingerprint || ''),
    stageKey: 'plan_review',
    actionId: null,
    record: false,
  }).ready)
  const specialistRows = plan
    ? db.select().from(schema.planShotSpecialistSubmissions).where(and(
        eq(schema.planShotSpecialistSubmissions.planId, plan.id),
        eq(schema.planShotSpecialistSubmissions.planVersion, plan.version),
      )).all()
    : []
  const requirementRows = plan
    ? db.select().from(schema.planShotSpecialistRequirements).where(and(
        eq(schema.planShotSpecialistRequirements.planId, plan.id),
        eq(schema.planShotSpecialistRequirements.planVersion, plan.version),
      )).all()
    : []
  const promptRows = shotIds.length
    ? db.select().from(schema.videoPromptRevisions).where(inArray(schema.videoPromptRevisions.storyboardId, shotIds)).all()
    : []
  const soundPromptRows = soundPlan
    ? db.select().from(schema.soundPromptRevisions).where(eq(schema.soundPromptRevisions.soundPlanId, soundPlan.id)).all()
    : []
  const pairRows = db.select().from(schema.planPairReviews).where(eq(schema.planPairReviews.episodeId, episodeId))
    .orderBy(desc(schema.planPairReviews.id)).all()
  const lineRows = db.select().from(schema.storyboardLines)
    .where(and(eq(schema.storyboardLines.episodeId, episodeId), isNull(schema.storyboardLines.deletedAt))).all()
  const takeRows = db.select().from(schema.lineTakes)
    .where(and(eq(schema.lineTakes.episodeId, episodeId), isNull(schema.lineTakes.deletedAt))).all()
  const crewWorkRows = db.select().from(schema.crewWorks)
    .where(eq(schema.crewWorks.episodeId, episodeId))
    .orderBy(desc(schema.crewWorks.id)).all()
  const crewWorkIds = crewWorkRows.map(row => row.id)
  const crewEventRows = crewWorkIds.length
    ? db.select().from(schema.crewWorkEvents).where(inArray(schema.crewWorkEvents.workId, crewWorkIds))
        .orderBy(schema.crewWorkEvents.id).all()
    : []
  const crewEventsByWork = new Map<number, typeof crewEventRows>()
  for (const row of crewEventRows) {
    const rows = crewEventsByWork.get(row.workId) || []
    rows.push(row)
    crewEventsByWork.set(row.workId, rows)
  }
  const requirementsByKey = new Map(requirementRows.map(row => [
    `${row.planShotId}:${canonicalRole(row.role)}`,
    row,
  ]))

  const records: FlowRecord[] = []
  const taskWhere = shotIds.length
    ? or(eq(schema.sysTask.episodeId, episodeId), inArray(schema.sysTask.storyboardId, shotIds))
    : eq(schema.sysTask.episodeId, episodeId)
  for (const task of db.select().from(schema.sysTask).where(taskWhere).orderBy(desc(schema.sysTask.id)).all()) {
    records.push(taskRecord(task))
  }
  for (const row of specialistRows) {
    const role = canonicalRole(row.role)
    const requirement = requirementsByKey.get(`${row.planShotId}:${role}`)
    const inputHash = stableHash({
      planId: row.planId,
      planVersion: row.planVersion,
      planShotId: row.planShotId,
      role,
      requirement: requirement?.requirement || null,
      sourceCandidateId: requirement?.sourceCandidateId || null,
      sourceCandidateVersion: requirement?.sourceCandidateVersion || null,
    })
    records.push({
      id: `specialist:${row.id}`,
      stage: 'storyboard_plan',
      substage: 'specialists',
      role,
      source: 'specialist',
      title: `${row.role}:${row.planShotId}`,
      status: row.status,
      model: null,
      provider: null,
      startedAt: row.createdAt,
      finishedAt: row.updatedAt,
      summary: compact(row.reviewNote || row.content),
      inputHashes: [
        ...new Set([
          inputHash,
          plan?.document.source.inputFingerprint || '',
          requirement?.sourceScriptHash || '',
        ].filter(Boolean)),
      ],
      evidence: compactEvidence([
        evidence('requirement', 'requirement', requirement ? {
          applicable: Boolean(requirement.applicable),
          requirement: requirement.requirement,
          decidedBy: requirement.decidedBy,
          sourceCandidateId: requirement.sourceCandidateId,
          sourceCandidateVersion: requirement.sourceCandidateVersion,
        } : null),
        evidence('content', 'content', row.content),
        evidence('review', 'review', {
          status: row.status,
          producer: row.producer,
          reviewer: row.reviewer,
          reviewNote: row.reviewNote,
          revision: row.revision,
          contentHash: row.contentHash,
        }),
      ]),
    })
  }
  for (const row of promptRows) {
    const role = producerRole[row.producer.replace(/^ai:/, '')] || 'photography'
    const inputHash = stableHash({
      planId: row.planId,
      planVersion: row.planVersion,
      planShotId: row.planShotId,
      producer: row.producer,
    })
    records.push({
      id: `video-prompt:${row.id}`,
      stage: 'video_prompts',
      substage: 'video_prompts',
      role,
      source: 'prompt',
      title: `${row.planShotId}:v${row.revision}`,
      status: row.status,
      model: null,
      provider: null,
      startedAt: row.createdAt,
      finishedAt: row.approvedAt,
      summary: compact(row.reviewNote),
      inputHashes: [
        ...new Set([inputHash, plan?.document.source.inputFingerprint || ''].filter(Boolean)),
      ],
      evidence: compactEvidence([
        evidence('content', 'content', row.prompt),
        evidence('review', 'review', {
          status: row.status,
          producer: row.producer,
          reviewer: row.reviewer,
          reviewNote: row.reviewNote,
          revision: row.revision,
          promptHash: row.promptHash,
        }),
      ]),
    })
  }
  for (const row of soundPromptRows) {
    const role = producerRole[row.producer.replace(/^ai:/, '')] || 'sound'
    const inputHash = stableHash({
      soundPlanId: row.soundPlanId,
      soundPlanVersion: row.soundPlanVersion,
      cueId: row.cueId,
      planShotId: row.planShotId,
      producer: row.producer,
    })
    records.push({
      id: `sound-prompt:${row.id}`,
      stage: 'sound_plan',
      substage: 'sound_plan',
      role,
      source: 'prompt',
      title: row.planShotId || `cue:${row.cueId || '-'}`,
      status: row.status,
      model: null,
      provider: null,
      startedAt: row.createdAt,
      finishedAt: row.approvedAt,
      summary: compact(row.reviewNote),
      inputHashes: [
        ...new Set([inputHash, plan?.document.source.inputFingerprint || ''].filter(Boolean)),
      ],
      evidence: compactEvidence([
        evidence('content', 'content', row.content),
        evidence('review', 'review', {
          status: row.status,
          producer: row.producer,
          reviewer: row.reviewer,
          reviewNote: row.reviewNote,
          revision: row.revision,
          contentHash: row.contentHash,
        }),
      ]),
    })
  }
  for (const row of pairRows) {
    records.push({
      id: `pair-review:${row.id}`,
      stage: 'plan_pair',
      substage: 'approve_pair',
      role: 'director',
      source: 'review',
      title: `plan:${row.planId}:v${row.planVersion}`,
      status: row.status,
      model: null,
      provider: null,
      startedAt: row.createdAt,
      finishedAt: row.approvedAt,
      summary: compact(row.reviewNote || parseJson(row.reviewResultJson).summary),
      inputHashes: recordInputHashes({
        planInputHash: row.planInputHash,
        soundInputHash: row.soundInputHash,
      }),
      evidence: compactEvidence([
        evidence('review', 'review', row.reviewNote),
        evidence('metadata', 'evidence', {
          status: row.status,
          reviewer: row.reviewer,
          planHash: row.planHash,
          soundPlanHash: row.soundPlanHash,
          planInputHash: row.planInputHash,
          soundInputHash: row.soundInputHash,
          storyboardProfileVersionId: row.storyboardProfileVersionId,
          soundProfileVersionId: row.soundProfileVersionId,
          reviewTaskId: row.reviewTaskId,
        }),
        evidence('review', 'result', parseJson(row.reviewResultJson)),
        evidence('metadata', 'evidence', parseJson(row.evidenceJson)),
      ]),
    })
  }
  for (const row of crewWorkRows) {
    const events = crewEventsByWork.get(row.id) || []
    records.push({
      id: `crew-work:${row.id}`,
      stage: 'video_prompts',
      substage: 'video_prompts',
      role: 'photography',
      source: 'crew_work',
      title: `工单 #${row.id} · 镜头 #${row.storyboardId}`,
      status: row.status,
      model: null,
      provider: null,
      startedAt: row.createdAt,
      finishedAt: row.updatedAt,
      summary: compact(parseJson(row.reviewJson).note || parseJson(row.artifactJson).summary
        || `摄影工单第 ${row.revision} 版，尝试 ${row.reservedAttempts}/${row.maxAttempts}`),
      inputHashes: [row.inputHash],
      evidence: compactEvidence([
        evidence('input', 'input', parseJson(row.inputJson)),
        evidence('output', 'artifact', parseJson(row.artifactJson)),
        evidence('review', 'review', parseJson(row.reviewJson)),
        evidence('events', 'events', events.map(event => ({
          id: event.id,
          kind: event.kind,
          taskId: event.taskId,
          createdAt: event.createdAt,
          payload: parseJson(event.payloadJson),
        }))),
        evidence('metadata', 'params', {
          inputHash: row.inputHash,
          idempotencyKey: row.idempotencyKey,
          revision: row.revision,
          profileVersionId: row.profileVersionId,
          reviewerProfileVersionId: row.reviewerProfileVersionId,
          activeTaskId: row.activeTaskId,
        }),
      ]),
    })
  }
  const deliveryKeys = db.select().from(schema.appSettings)
    .where(like(schema.appSettings.key, `crew.delivery.${episodeId}.%`)).all()
  for (const row of deliveryKeys) {
    const value = parseJson(row.value)
    const stage = String(row.key.split('.').at(-1) || '')
    if (!PRODUCTION_FLOW_STAGES.includes(stage as ProductionFlowStageId)) continue
    records.push({
      id: `delivery:${row.key}`,
      stage: stage as ProductionFlowStageId,
      substage: stage === 'storyboard_plan'
        ? 'plan'
        : stage === 'sound_plan'
          ? 'sound_plan'
          : stage === 'plan_pair'
            ? 'approve_pair'
            : stage === 'storyboards'
              ? 'split'
              : stage === 'video_prompts'
                ? 'video_prompts'
                : stage === 'videos'
                  ? 'videos'
                  : stage === 'dub'
                    ? 'dub'
                    : null,
      role: producerRole[String(value.producer || '')] || String(value.producer || 'producer'),
      source: 'delivery',
      title: `${stage}:delivery`,
      status: value.completed ? 'completed' : 'attention',
      model: null,
      provider: null,
      startedAt: value.at || null,
      finishedAt: value.at || null,
      summary: compact(value.executionError || (value.missing || []).join('；') || '阶段产物已保存'),
      inputHashes: recordInputHashes(value),
      evidence: compactEvidence([
        evidence('metadata', 'metadata', value),
        evidence('error', 'error', value.executionError),
        evidence('review', 'missing', value.missing),
      ]),
    })
  }
  records.sort((left, right) => String(right.finishedAt || right.startedAt || '').localeCompare(String(left.finishedAt || left.startedAt || '')))
  const stageRecords = Object.fromEntries(PRODUCTION_FLOW_STAGES.map(stage => [
    stage,
    records.filter(record => record.stage === stage),
  ])) as Record<ProductionFlowStageId, FlowRecord[]>

  const characterReady = characters.filter(row => row.imageUrl).length
  const sceneReady = scenes.filter(row => row.imageUrl).length
  const propReady = props.filter(row => row.imageUrl).length
  const categoryCounts = {
    characters: characters.length,
    scenes: scenes.length,
    props: props.filter(row => assetCategory(row.type || '') === 'props').length,
    animals: props.filter(row => assetCategory(row.type || '') === 'animals').length,
    items: props.filter(row => assetCategory(row.type || '') === 'items').length,
    systems: props.filter(row => assetCategory(row.type || '') === 'systems').length,
  }
  const speakers = new Set(extractScriptDialogueSegments(episode.scriptContent || '').map(row => row.speaker))
  const requiredVoices = characters.filter(row => speakers.has(row.name)).length
  const stages: Record<ProductionFlowStageId, {
    state: ProductionFlowState
    completed: boolean
    automationActive: boolean
    counts: Record<string, number | string | boolean | null>
    blockers: string[]
    blockedBy?: ProductionFlowStageId | null
    gates?: FlowGate[]
    records: FlowRecord[]
  }> = {
    rewrite: {
      state: stateFor(automation.stage === 'rewrite' ? 'rewrite' : '', scriptDelivery.completed, Boolean(episode.scriptContent || episode.content)),
      completed: scriptDelivery.completed,
      automationActive: automation.stage === 'rewrite',
      counts: { rawChars: String(episode.content || '').replace(/\s/g, '').length, scriptChars: String(episode.scriptContent || '').replace(/\s/g, '').length, d0Version: d0?.version || null, d0Status: d0?.status || null },
      blockers: scriptDelivery.missing,
      records: stageRecords.rewrite,
    },
    extract: {
      state: stateFor(automation.stage === 'extract' ? 'extract' : '', extractDelivery.completed, Object.values(categoryCounts).some(Boolean)),
      completed: extractDelivery.completed,
      automationActive: automation.stage === 'extract',
      counts: categoryCounts,
      blockers: extractDelivery.missing,
      records: stageRecords.extract,
    },
    voices: {
      state: stateFor(automation.stage === 'voices' ? 'voices' : '', voiceDelivery.completed, activeCharacterVoices.length + Number(Boolean(narratorVoice)) > 0),
      completed: voiceDelivery.completed,
      automationActive: automation.stage === 'voices',
      counts: { required: requiredVoices, activeCharacters: activeCharacterVoices.length, narrator: Boolean(narratorVoice) },
      blockers: voiceDelivery.missing,
      records: stageRecords.voices,
    },
    asset_images: {
      state: stateFor(automation.stage === 'asset_images' ? 'asset_images' : '', imageDelivery.completed, characterReady + sceneReady + propReady > 0),
      completed: imageDelivery.completed,
      automationActive: automation.stage === 'asset_images',
      counts: { total: characters.length + scenes.length + props.length, ready: characterReady + sceneReady + propReady, charactersReady: characterReady, scenesReady: sceneReady, propsReady: propReady },
      blockers: imageDelivery.missing,
      records: stageRecords.asset_images,
    },
    storyboard_plan: {
      state: stateFor(automation.stage === 'storyboard_plan' ? 'storyboard_plan' : '', Boolean(plan && planReviewed && !plan.stale),
        Boolean(plan)),
      completed: Boolean(plan && planReviewed && !plan.stale),
      automationActive: automation.stage === 'storyboard_plan',
      counts: { planId: plan?.id || null, planVersion: plan?.version || null, planStatus: plan?.status || null, stale: plan?.stale ?? null,
        shots: plan?.document?.layers?.shotPlan?.shots?.length || 0, specialists: specialistRows.length, d1Version: d1?.version || null, d1Status: d1?.status || null },
      blockers: !plan ? ['尚未生成分镜计划'] : plan.stale ? ['分镜计划输入已变化'] : !planReviewed ? ['导演尚未批准当前分镜计划'] : [],
      records: stageRecords.storyboard_plan,
    },
    sound_plan: {
      state: stateFor(automation.stage === 'sound_plan' ? 'sound_plan' : '', Boolean(soundPlan && ['approved', 'done'].includes(String(soundPlan.status))), Boolean(soundPlan)),
      completed: Boolean(soundPlan && ['approved', 'done'].includes(String(soundPlan.status))),
      automationActive: automation.stage === 'sound_plan',
      counts: { planId: soundPlan?.id || null, planVersion: soundPlan?.version || null, status: soundPlan?.status || null },
      blockers: !plan ? ['缺少同版分镜计划'] : !soundPlan ? ['尚未生成同版声音计划'] : [],
      records: stageRecords.sound_plan,
    },
    plan_pair: {
      state: stateFor(automation.stage === 'plan_pair' ? 'plan_pair' : '', Boolean(pair), pairRows.length > 0),
      completed: Boolean(pair),
      automationActive: automation.stage === 'plan_pair',
      counts: { reviewId: pair?.id || null, status: pair?.status || pairRows[0]?.status || null, revisions: pairRows.length },
      blockers: !plan ? ['缺少分镜计划'] : !soundPlan ? ['缺少声音计划'] : !pair ? ['同版计划对尚未通过导演合审'] : [],
      records: stageRecords.plan_pair,
    },
    storyboards: {
      state: stateFor(automation.stage === 'storyboards' ? 'storyboards' : '', storyboardDelivery.completed, shots.length > 0),
      completed: storyboardDelivery.completed,
      automationActive: automation.stage === 'storyboards',
      counts: { storyboards: shots.length, mapped: shots.filter(shot => Number(shot.planId) === Number(plan?.id) && Number(shot.planVersion) === Number(plan?.version)).length },
      blockers: storyboardDelivery.missing,
      records: stageRecords.storyboards,
    },
    video_prompts: {
      state: stateFor(automation.stage === 'video_prompts' ? 'video_prompts' : '', promptDelivery.completed, approvedPromptIds.size > 0),
      completed: promptDelivery.completed,
      automationActive: automation.stage === 'video_prompts',
      counts: { total: shots.length, approved: approvedPromptIds.size },
      blockers: promptDelivery.missing,
      records: stageRecords.video_prompts,
    },
    videos: {
      state: stateFor(automation.stage === 'videos' ? 'videos' : '', videoDelivery.completed, shots.some(shot => shot.videoUrl)),
      completed: videoDelivery.completed,
      automationActive: automation.stage === 'videos',
      counts: { total: shots.length, ready: shots.filter(shot => shot.videoUrl).length },
      blockers: videoDelivery.missing,
      records: stageRecords.videos,
    },
    dub: {
      state: stateFor(automation.stage === 'dub' ? 'dub' : '', dubDelivery.completed, lineRows.length > 0 || takeRows.length > 0),
      completed: dubDelivery.completed,
      automationActive: automation.stage === 'dub',
      counts: { enabled: Boolean(episode.autoDub), lines: lineRows.length, readyTakes: takeRows.filter(row => row.isActive && row.status === 'ready').length },
      blockers: dubDelivery.missing,
      records: stageRecords.dub,
    },
  }
  const gates = {
    d0: {
      key: 'd0' as const,
      version: d0?.version || null,
      state: gateState(d0),
    },
    d1: {
      key: 'd1' as const,
      version: d1?.version || null,
      state: gateState(d1),
    },
    planPair: {
      key: 'planPair' as const,
      version: pair?.planVersion || pair?.soundPlanVersion || null,
      state: pair ? 'approved' as const : 'pending' as const,
    },
  }
  for (const stage of PRODUCTION_FLOW_STAGES) {
    const gateKey = PRODUCTION_FLOW_STAGE_GATES[stage]
    stages[stage].gates = gateKey ? [gates[gateKey]] : []
  }
  for (let index = 1; index < PRODUCTION_FLOW_STAGES.length; index += 1) {
    const previousId = PRODUCTION_FLOW_STAGES[index - 1]
    const currentId = PRODUCTION_FLOW_STAGES[index]
    const previous = stages[previousId]
    const current = stages[currentId]
    if (previous.completed || !current.completed) continue
    current.completed = false
    current.state = 'attention'
    current.blockedBy = previousId
  }
  const roles = crewDirectory.map(role => {
    const roleRecords = records.filter(record => record.role === role.id)
    return {
      id: role.id,
      name: role.name,
      required: role.required,
      reviewer: role.reviewer,
      writes: role.writes,
      lastAt: roleRecords[0]?.finishedAt || roleRecords[0]?.startedAt || null,
      records: roleRecords,
    }
  })
  return {
    episode_id: episodeId,
    drama_id: dramaId,
    generated_at: new Date().toISOString(),
    automation,
    stageOrder: [...PRODUCTION_FLOW_STAGES],
    stageDefinitions: PRODUCTION_FLOW_STAGES.map(id => ({
      id,
      gate: PRODUCTION_FLOW_STAGE_GATES[id],
    })),
    summary: {
      total: PRODUCTION_FLOW_STAGES.length,
      done: Object.values(stages).filter(stage => stage.completed).length,
      attention: Object.values(stages).filter(stage => stage.state === 'attention').length,
      active: Object.values(stages).filter(stage => stage.state === 'active').length,
    },
    stages,
    roles,
    records,
    gates: {
      d0: d0 ? { id: d0.id, version: d0.version, status: d0.status, stale: d0.stale, approvedAt: d0.approved_at } : null,
      d1: d1 ? { id: d1.id, version: d1.version, status: d1.status, stale: d1.stale, approvedAt: d1.approved_at } : null,
      planPair: pair ? { id: pair.id, planId: pair.planId, planVersion: pair.planVersion, soundPlanId: pair.soundPlanId, soundPlanVersion: pair.soundPlanVersion, approvedAt: pair.approvedAt } : null,
    },
  }
}
