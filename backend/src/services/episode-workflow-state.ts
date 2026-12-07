import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import { db, schema } from '../db/index.js'
import { assetCategory } from './asset-resolution.js'
import { currentExtractionDeliveries } from './crew-stage-state.js'
import { episodeDirectorAssetVersions } from './director-asset-versions.js'
import { getApprovedDirectorPlan, getLatestDirectorPlan } from './director-plan.js'
import { buildBeatSheet } from './beat-shot-plan.js'
import { captureCanonicalSceneGroups } from './scene-canonical.js'
import { captureSceneContractMap } from './scene-contract.js'
import { episodeWorkflowLineage, planLineageIssues } from './episode-workflow-lineage.js'
import { buildDeliveryLineage } from './delivery-lineage.js'
import type { ShotPlanShot } from './beat-shot-plan.js'
import { extractScriptDialogueSegments } from './dialogue-integrity.js'
import { episodeDubMode } from './dialogue-sheet-model.js'
import { takeIsCurrentForLine } from './line-takes.js'
import { episodeProductionFlow } from './episode-production-flow.js'
import {
  approvedPair,
  deliveryConfirmationState,
  evaluatePlanReviewGate,
  healSelfGeneratedPlanGates,
  latestApprovedVideoPromptOrNull,
} from './production-contracts.js'
import {
  PRODUCTION_FLOW_SUBSTAGES,
  type ProductionFlowSubstageId,
} from './production-flow-definition.js'
import { getLatestScriptAdaptation } from './script-adaptation.js'
import { parseScriptSegments } from './script-segments.js'
import { latestSoundPlanForStoryboardPlan } from './sound-plan-contract.js'
import { getLatestPlanDocument } from './storyboard-plan-document.js'
import { planShotNeedsContinuityFirstFrame } from './shot-continuity.js'
import { withOccupancy, withSubstageOccupancy } from './workflow-action-gate.js'

export const WORKFLOW_NODE_ORDER = ['source', 'd0', 'script', 'assets', 'd1', 'storyboard'] as const
export const WORKFLOW_STATE_ORDER = [
  'missing',
  'draft',
  'ready',
  'current',
  'running',
  'stale',
  'blocked',
  'complete',
  'recovering',
] as const
export const WORKFLOW_EXECUTION_ORDER = [
  'rewrite',
  'extract',
  'voices',
  'asset_images',
  'storyboard_plan',
  'sound_plan',
  'plan_pair',
  'storyboards',
  'video_prompts',
  'videos',
  'dub',
] as const
export const WORKFLOW_SUBSTAGE_ORDER = PRODUCTION_FLOW_SUBSTAGES

export type WorkflowNodeId = typeof WORKFLOW_NODE_ORDER[number]
export type WorkflowExecutionStageId = typeof WORKFLOW_EXECUTION_ORDER[number]
export type WorkflowSubstageId = ProductionFlowSubstageId
export type WorkflowNodeState = typeof WORKFLOW_STATE_ORDER[number]

const PAGE_STATE_OPTIONS: Record<WorkflowNodeId, WorkflowNodeState[]> = {
  source: ['missing', 'current', 'stale'],
  d0: ['missing', 'ready', 'current', 'running', 'stale', 'blocked', 'recovering'],
  script: ['missing', 'draft', 'ready', 'current', 'running', 'stale', 'blocked', 'recovering'],
  assets: ['missing', 'ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  d1: ['missing', 'ready', 'current', 'running', 'stale', 'blocked', 'recovering'],
  storyboard: ['missing', 'draft', 'ready', 'current', 'running', 'stale', 'blocked', 'complete', 'recovering'],
}

const EXECUTION_STATE_OPTIONS: Record<WorkflowExecutionStageId, WorkflowNodeState[]> = {
  rewrite: ['missing', 'ready', 'current', 'running', 'stale', 'blocked', 'recovering'],
  extract: ['missing', 'current', 'running', 'stale', 'blocked', 'recovering'],
  voices: ['missing', 'current', 'running', 'stale', 'blocked', 'recovering'],
  asset_images: ['ready', 'complete', 'running', 'stale', 'blocked', 'recovering'],
  storyboard_plan: ['missing', 'ready', 'current', 'running', 'stale', 'blocked', 'recovering'],
  sound_plan: ['missing', 'ready', 'current', 'running', 'stale', 'blocked', 'recovering'],
  plan_pair: ['ready', 'current', 'running', 'stale', 'blocked', 'recovering'],
  storyboards: ['missing', 'ready', 'complete', 'running', 'stale', 'blocked', 'recovering'],
  video_prompts: ['ready', 'complete', 'running', 'stale', 'blocked', 'recovering'],
  videos: ['ready', 'complete', 'running', 'stale', 'blocked', 'recovering'],
  dub: ['ready', 'complete', 'running', 'stale', 'blocked', 'recovering'],
}

const SUBSTAGE_STATE_OPTIONS: Record<WorkflowSubstageId, WorkflowNodeState[]> = {
  plan: ['missing', 'ready', 'running', 'stale', 'blocked', 'recovering'],
  specialists: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  sound_plan: ['missing', 'ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  approve_pair: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  split: ['missing', 'ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  first_frames: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  video_prompts: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  videos: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  lines_prepare: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  voice_assign: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  sound_generate: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  dub: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  mix: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  subtitles: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  edit: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  export: ['ready', 'running', 'stale', 'blocked', 'complete', 'recovering'],
  confirm: ['ready', 'stale', 'blocked', 'complete'],
}

export interface WorkflowAction {
  id: string
  /**
   * 输入合同是否满足：上游依据（计划/审定稿/混音依据等）齐备，产出可以成立。
   * 与该步骤此刻是否正在执行无关——正在执行的步骤必须能继续创建自己的子任务，
   * 否则动作会把自己锁死（例如视频动作运行中去建视频任务被自己的门禁拒绝）。
   */
  ready: boolean
  /** 此刻能否被用户或自动化发起：ready 且该节点未被占用。 */
  enabled: boolean
  /** 仅因当前节点正在执行而暂时不能发起（不是输入缺项）。 */
  busy: boolean
  reason: string | null
  /**
   * 输入缺项时，真正该去处理的上游步骤（d0/d1/script/assets）。
   * 前端据此给出可点击入口，避免只显示一句「请先批准」却没有任何按钮。
   */
  blockedBy: string | null
  /**
   * 按镜占用的动作（视频出片）专用：正在出片/验收的镜 id。
   * 视频是逐镜推进的，占用必须按镜判定——第 1 镜在跑不代表第 2 镜不能出片。
   * 只要该字段存在（含空数组），就表示这个动作的占用由调用方逐镜判断，不按子阶段锁。
   */
  busyShots?: number[]
  invalidates: string[]
  inputFingerprint: string | null
}

export class WorkflowActionBlockedError extends Error {
  readonly status = 409
  readonly code = 'WORKFLOW_ACTION_BLOCKED'

  constructor(message: string) {
    super(message)
    this.name = 'WorkflowActionBlockedError'
  }
}

export function isWorkflowActionBlockedError(error: unknown): error is WorkflowActionBlockedError {
  return error instanceof WorkflowActionBlockedError
}

export interface WorkflowWorkResult {
  role: string | null
  status: string | null
  summary: string | null
  at: string | null
  taskId: number | null
}

export interface WorkflowRecovery {
  status: 'not_needed' | 'ready' | 'running' | 'blocked'
  mode:
    | 'none'
    | 'automatic_rebuild'
    | 'reconcile_submission'
    | 'waiting_upstream'
    | 'needs_user_input'
    | 'manual_takeover'
    | 'exhausted'
    | 'auto_released'
  action: string | null
  reason: string | null
  attempts: number
  limit: number | null
  remaining: number | null
  automatic: boolean
  /** 系统自修一次仍失败后显式放行的一等记录；界面据此显示「已放行」而非红色阻断。 */
  autoRelease?: WorkflowAutoRelease | null
}

export interface WorkflowRecoveryRun {
  id: string
  episodeId: number
  actionId: string
  inputFingerprint: string | null
  status: 'running' | 'succeeded' | 'failed'
  processId: number | null
  startedAt: string
  finishedAt: string | null
  error: string | null
}

export interface WorkflowExecutionStage {
  id: WorkflowExecutionStageId
  state: WorkflowNodeState
  possibleStates: WorkflowNodeState[]
  producerRoles: string[]
  currentRole: string | null
  result: WorkflowWorkResult
  blockedReason: string | null
  recovery: WorkflowRecovery
  summary: Record<string, string | number | boolean | null>
}

export interface WorkflowSubstage {
  id: WorkflowSubstageId
  nodeId: 'storyboard'
  state: WorkflowNodeState
  possibleStates: WorkflowNodeState[]
  version: string | number | null
  currentId: number | null
  currentHash: string | null
  producerRoles: string[]
  currentRole: string | null
  dependencies: string[]
  invalidation: string[]
  result: WorkflowWorkResult
  actions: WorkflowAction[]
  recovery: WorkflowRecovery
  summary: Record<string, string | number | boolean | null>
}

export interface WorkflowNode {
  id: WorkflowNodeId
  state: WorkflowNodeState
  possibleStates: WorkflowNodeState[]
  version: string | number | null
  currentId: number | null
  currentHash: string | null
  producerRoles: string[]
  currentRole: string | null
  dependencies: WorkflowNodeId[]
  invalidation: string[]
  result: WorkflowWorkResult
  actions: WorkflowAction[]
  recovery: WorkflowRecovery
  summary: Record<string, string | number | boolean | null>
  substages: WorkflowSubstage[]
}

const STORYBOARD_DOWNSTREAM = [
  'storyboard',
  ...WORKFLOW_SUBSTAGE_ORDER,
] as string[]

const PAGE_DOWNSTREAM: Record<WorkflowNodeId, string[]> = {
  source: ['d0', 'script', 'assets', 'd1', ...STORYBOARD_DOWNSTREAM],
  d0: ['script', 'assets', 'd1', ...STORYBOARD_DOWNSTREAM],
  script: ['assets', 'd1', ...STORYBOARD_DOWNSTREAM],
  assets: ['d1', ...STORYBOARD_DOWNSTREAM],
  d1: [...STORYBOARD_DOWNSTREAM],
  storyboard: [...STORYBOARD_DOWNSTREAM],
}

const SUBSTAGE_INVALIDATION: Record<WorkflowSubstageId, string[]> = {
  plan: STORYBOARD_DOWNSTREAM,
  specialists: [
    'storyboard', 'specialists', 'sound_plan', 'approve_pair', 'split', 'first_frames',
    'video_prompts', 'videos', 'lines_prepare', 'voice_assign', 'sound_generate', 'dub',
    'mix', 'subtitles', 'edit', 'export', 'confirm',
  ],
  sound_plan: [
    'storyboard', 'sound_plan', 'approve_pair', 'split', 'first_frames', 'video_prompts',
    'videos', 'lines_prepare', 'voice_assign', 'sound_generate', 'dub', 'mix', 'subtitles',
    'edit', 'export', 'confirm',
  ],
  approve_pair: [
    'storyboard', 'approve_pair', 'split', 'first_frames', 'video_prompts', 'videos',
    'lines_prepare', 'voice_assign', 'sound_generate', 'dub', 'mix', 'subtitles', 'edit',
    'export', 'confirm',
  ],
  split: [
    'storyboard', 'split', 'first_frames', 'video_prompts', 'videos', 'lines_prepare',
    'voice_assign', 'sound_generate', 'dub', 'mix', 'subtitles', 'edit', 'export', 'confirm',
  ],
  first_frames: ['first_frames', 'video_prompts', 'videos', 'mix', 'subtitles', 'edit', 'export', 'confirm'],
  video_prompts: ['video_prompts', 'videos', 'mix', 'subtitles', 'edit', 'export', 'confirm'],
  videos: ['videos', 'mix', 'subtitles', 'edit', 'export', 'confirm'],
  lines_prepare: ['lines_prepare', 'voice_assign', 'sound_generate', 'dub', 'mix', 'subtitles', 'edit', 'export', 'confirm'],
  voice_assign: ['voice_assign', 'sound_generate', 'dub', 'mix', 'subtitles', 'edit', 'export', 'confirm'],
  // Generating a candidate does not replace the already adopted recording.
  // Only adopting a different Take invalidates dub and its media descendants.
  sound_generate: ['sound_generate'],
  dub: ['dub', 'mix', 'subtitles', 'edit', 'export', 'confirm'],
  mix: ['mix', 'subtitles', 'edit', 'export', 'confirm'],
  subtitles: ['subtitles', 'edit', 'export', 'confirm'],
  edit: ['edit', 'export', 'confirm'],
  export: ['export', 'confirm'],
  confirm: ['confirm'],
}

const ACTION_INVALIDATION: Record<string, string[]> = {
  'source.save': PAGE_DOWNSTREAM.source,
  'source.restart': PAGE_DOWNSTREAM.source,
  'automation.start': [],
  'd0.generate': PAGE_DOWNSTREAM.d0,
  'd0.repair': PAGE_DOWNSTREAM.d0,
  'd0.save': PAGE_DOWNSTREAM.d0,
  'd0.approve': PAGE_DOWNSTREAM.d0,
  'script.rewrite': PAGE_DOWNSTREAM.script,
  'script.save': PAGE_DOWNSTREAM.script,
  'script.review': PAGE_DOWNSTREAM.script,
  'script.approve': PAGE_DOWNSTREAM.script,
  'assets.extract': PAGE_DOWNSTREAM.assets,
  'assets.edit': PAGE_DOWNSTREAM.assets,
  'assets.voice': [
    'voice_assign',
    'sound_generate',
    'dub',
    'mix',
    'subtitles',
    'edit',
    'export',
    'confirm',
  ],
  'assets.resolve_identity': PAGE_DOWNSTREAM.assets,
  'assets.generate_images': [...SUBSTAGE_INVALIDATION.first_frames],
  'd1.generate': PAGE_DOWNSTREAM.d1,
  'd1.repair': PAGE_DOWNSTREAM.d1,
  'd1.save': PAGE_DOWNSTREAM.d1,
  'd1.approve': PAGE_DOWNSTREAM.d1,
  'storyboard.plan': [...SUBSTAGE_INVALIDATION.plan],
  'storyboard.specialists': [...SUBSTAGE_INVALIDATION.specialists],
  'storyboard.sound_plan': [...SUBSTAGE_INVALIDATION.sound_plan],
  'storyboard.approve_pair': [...SUBSTAGE_INVALIDATION.approve_pair],
  'storyboard.split': [...SUBSTAGE_INVALIDATION.split],
  'storyboard.video_prompts': [...SUBSTAGE_INVALIDATION.video_prompts],
  'storyboard.videos': [...SUBSTAGE_INVALIDATION.videos],
  'storyboard.first_frames': [...SUBSTAGE_INVALIDATION.first_frames],
  'storyboard.lines_prepare': [...SUBSTAGE_INVALIDATION.lines_prepare],
  'storyboard.voice_assign': [...SUBSTAGE_INVALIDATION.voice_assign],
  'storyboard.sound_generate': [...SUBSTAGE_INVALIDATION.sound_generate],
  'storyboard.dub': [...SUBSTAGE_INVALIDATION.dub],
  'storyboard.mix': [...SUBSTAGE_INVALIDATION.mix],
  'storyboard.subtitles': [...SUBSTAGE_INVALIDATION.subtitles],
  'storyboard.edit': [...SUBSTAGE_INVALIDATION.edit],
  'storyboard.export': [...SUBSTAGE_INVALIDATION.export],
  'storyboard.confirm': [],
}

const DEPENDENCIES: Record<WorkflowNodeId, WorkflowNodeId[]> = {
  source: [],
  d0: ['source'],
  script: ['source', 'd0'],
  assets: ['script'],
  d1: ['script', 'd0', 'assets'],
  storyboard: ['d1', 'assets'],
}

const PRODUCER_ROLES: Record<WorkflowNodeId, string[]> = {
  source: [],
  d0: ['director', 'photography', 'art'],
  script: ['writer', 'director', 'script_supervisor'],
  assets: ['producer', 'stage_management', 'art', 'voice'],
  d1: ['director', 'storyboard', 'action', 'effects'],
  storyboard: ['storyboard', 'action', 'effects', 'director', 'sound', 'photography', 'voice', 'editing', 'quality_control'],
}

const EXECUTION_ROLES: Record<WorkflowExecutionStageId, string[]> = {
  rewrite: ['writer', 'director', 'script_supervisor'],
  extract: ['producer', 'stage_management'],
  voices: ['voice', 'sound'],
  asset_images: ['art', 'producer', 'stage_management'],
  storyboard_plan: ['storyboard', 'action', 'effects', 'director'],
  sound_plan: ['sound', 'director'],
  plan_pair: ['director', 'storyboard', 'sound'],
  storyboards: ['storyboard'],
  video_prompts: ['photography', 'storyboard'],
  videos: ['photography'],
  dub: ['voice', 'sound'],
}

const SUBSTAGE_ROLES: Record<WorkflowSubstageId, string[]> = {
  plan: ['storyboard', 'director'],
  specialists: ['storyboard', 'action', 'effects', 'director'],
  sound_plan: ['sound', 'director'],
  approve_pair: ['director', 'storyboard', 'sound'],
  split: ['storyboard'],
  first_frames: ['photography', 'art', 'script_supervisor'],
  video_prompts: ['photography', 'storyboard'],
  videos: ['photography', 'quality_control', 'script_supervisor'],
  lines_prepare: ['voice', 'sound'],
  voice_assign: ['voice', 'sound'],
  sound_generate: ['voice', 'sound'],
  dub: ['voice', 'sound'],
  mix: ['sound', 'editing'],
  subtitles: ['editing', 'sound'],
  edit: ['editing', 'director'],
  export: ['editing', 'producer'],
  confirm: [],
}

const SUBSTAGE_DEPENDENCIES: Record<WorkflowSubstageId, string[]> = {
  plan: ['d1', 'assets', 'script'],
  specialists: ['plan'],
  sound_plan: ['plan'],
  approve_pair: ['plan', 'specialists', 'sound_plan'],
  split: ['approve_pair'],
  first_frames: ['split', 'assets'],
  video_prompts: ['split', 'specialists', 'first_frames'],
  videos: ['video_prompts'],
  lines_prepare: ['split', 'script'],
  voice_assign: ['lines_prepare', 'assets'],
  sound_generate: ['voice_assign', 'sound_plan'],
  dub: ['sound_generate'],
  mix: ['videos', 'dub'],
  subtitles: ['dub'],
  edit: ['mix', 'subtitles'],
  export: ['edit'],
  confirm: ['export'],
}

/**
 * 动作 → 子阶段。占用按子阶段判定时用它反查「这个动作自己是否正在执行」。
 * 必须与 substageActionIds（子阶段 → 动作）互为逆映射。
 */
const ACTION_SUBSTAGE_OF: Record<string, WorkflowSubstageId> = {
  'storyboard.plan': 'plan',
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

const ACTIVE_TASK_STATUSES = new Set(['pending', 'queued', 'running', 'processing'])
const SUCCESS_TASK_STATUSES = new Set(['done', 'completed', 'complete', 'approved', 'delivered', 'passed', 'confirmed'])
const FAILED_TASK_STATUSES = new Set(['failed', 'error', 'interrupted', 'cancelled', 'blocked', 'rejected', 'stale'])

export const WORKFLOW_ACTION_RETRY_LIMITS: Record<string, number | null> = {
  'source.save': null,
  'source.restart': 1,
  'automation.start': null,
  'd0.generate': 3,
  'd0.repair': 2,
  'd0.save': null,
  'd0.approve': 3,
  'script.rewrite': 3,
  'script.save': null,
  'script.review': 3,
  'script.approve': 3,
  'assets.extract': 3,
  'assets.edit': null,
  'assets.voice': 3,
  'assets.generate_images': 3,
  'assets.resolve_identity': null,
  'd1.generate': 3,
  'd1.repair': 2,
  'd1.save': null,
  'd1.approve': 3,
  'storyboard.plan': 3,
  'storyboard.specialists': 2,
  'storyboard.sound_plan': 2,
  'storyboard.approve_pair': 3,
  'storyboard.split': 2,
  'storyboard.first_frames': 3,
  'storyboard.video_prompts': 3,
  'storyboard.videos': 3,
  'storyboard.lines_prepare': 3,
  'storyboard.voice_assign': 3,
  'storyboard.sound_generate': 3,
  'storyboard.dub': 3,
  'storyboard.mix': 3,
  'storyboard.subtitles': 3,
  'storyboard.edit': 3,
  'storyboard.export': 2,
  'storyboard.confirm': null,
}

const RECONCILIATION_ACTIONS = new Set([
  'assets.generate_images',
  'storyboard.first_frames',
  'storyboard.videos',
  'storyboard.sound_generate',
  'storyboard.dub',
])

const VERDICT_LABELS: Record<string, string> = {
  approve: '通过',
  approved: '通过',
  pass: '通过',
  repair: '需要返修',
  revise: '需要返修',
  reject: '未通过',
  rejected: '未通过',
  blocked: '被阻断',
}

/** 回执可能已被上游截断成不完整 JSON：用正则捞出结论与首条问题，仍给出一句人话。 */
function salvageJsonSummary(raw: string): string {
  const verdict = /"verdict"\s*:\s*"([^"]+)"/.exec(raw)?.[1]
    || /"status"\s*:\s*"([^"]+)"/.exec(raw)?.[1]
    || ''
  const messages = Array.from(raw.matchAll(/"message"\s*:\s*"([^"]+)"/g)).map(match => match[1])
  const head = verdict ? `复核结论：${VERDICT_LABELS[verdict.toLowerCase()] || verdict}` : '已生成结果'
  const tail = messages.length ? ` · 问题：${messages[0]}` : ''
  return head + tail
}

/** 岗位回执常是结构化 JSON：状态条直接展示会变成一串花括号，先提炼成一句人话。 */
function humanizeSummary(raw: string): string {
  if (!(raw.startsWith('{') || raw.startsWith('['))) return raw
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return `共 ${parsed.length} 项`
    if (!parsed || typeof parsed !== 'object') return raw
    const verdict = String((parsed as any).verdict || (parsed as any).status || '').trim()
    const issues = Array.isArray((parsed as any).issues) ? (parsed as any).issues : []
    const first = issues[0]?.message ? String(issues[0].message).replace(/\s+/g, ' ').trim() : ''
    const head = verdict ? `复核结论：${VERDICT_LABELS[verdict.toLowerCase()] || verdict}` : '已生成结果'
    const tail = issues.length ? ` · ${issues.length} 条问题${first ? `：${first}` : ''}` : ''
    return head + tail
  } catch {
    return salvageJsonSummary(raw)
  }
}

export function compact(value: unknown, max = 320): string | null {
  const raw = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (!raw) return null
  const text = humanizeSummary(raw)
  return text.length > max ? `${text.slice(0, max)}...` : text
}

function objectValue(value: unknown): Record<string, any> {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, any> : {}
  } catch {
    return {}
  }
}

function dialogueTextKey(value: unknown) {
  return String(value || '').replace(/\s+/g, '').trim()
}

function pairReviewsExist(planId?: number | null, planVersion?: number | null) {
  if (!planId || !planVersion) return false
  return Boolean(db.select({ id: schema.planPairReviews.id }).from(schema.planPairReviews).where(and(
    eq(schema.planPairReviews.planId, planId),
    eq(schema.planPairReviews.planVersion, planVersion),
  )).get())
}

function action(
  id: string,
  ready: boolean,
  reason: string | null,
  invalidates = ACTION_INVALIDATION[id] || [],
  blockedBy: string | null = null,
  busyShots?: number[],
): WorkflowAction {
  return {
    id,
    ready,
    enabled: ready,
    busy: false,
    reason: ready ? null : reason,
    blockedBy: ready ? null : blockedBy,
    ...(busyShots ? { busyShots: [...busyShots] } : {}),
    invalidates: [...invalidates],
    inputFingerprint: null,
  }
}

/**
 * 占用只收敛“能否再次发起”，不改写输入就绪状态。
 * ready 保留给内部子操作（建任务、写混音、导出等）作为放行依据。
 * 实现见 workflow-action-gate.ts（无数据库依赖，可直接回归）。
 */
export { withOccupancy }

const WORKFLOW_RECOVERY_STATE_PREFIX = 'workflow.recovery.state.'

/**
 * 自动放行台账。
 *
 * 规则（对应 A+B 融合）：任何阶段出错后，系统先原地自修一次；同一输入指纹再次失败时，
 * 由系统显式放行并记录（阶段、原因、责任岗、时间），流程继续往下走。放行是一等可追溯
 * 状态，不伪装成 approved/done，也不把球踢回给用户。输入指纹变化（内容真的改了）时旧
 * 放行自动失效，重新自修——遵守「版本变化只重开受影响依赖」。
 */
const WORKFLOW_AUTO_RELEASE_PREFIX = 'workflow.autorelease.'

export interface WorkflowAutoRelease {
  stageKey: string
  actionId: string | null
  fingerprint: string | null
  reason: string
  responsibility: string
  at: string
}

function persistAutoReleases(episodeId: number, releases: WorkflowAutoRelease[], updatedAt: string) {
  db.insert(schema.appSettings).values({
    key: `${WORKFLOW_AUTO_RELEASE_PREFIX}${episodeId}`,
    value: JSON.stringify(releases),
    updatedAt,
  }).onConflictDoUpdate({
    target: schema.appSettings.key,
    set: { value: JSON.stringify(releases), updatedAt },
  }).run()
}

export function listWorkflowAutoReleases(episodeId: number): WorkflowAutoRelease[] {
  const row = db.select().from(schema.appSettings)
    .where(eq(schema.appSettings.key, `${WORKFLOW_AUTO_RELEASE_PREFIX}${episodeId}`)).get()
  if (!row?.value) return []
  try {
    const parsed = JSON.parse(row.value)
    return Array.isArray(parsed)
      ? parsed.filter((item): item is WorkflowAutoRelease => Boolean(
          item && typeof item.stageKey === 'string' && typeof item.at === 'string'))
      : []
  } catch {
    return []
  }
}

export function findWorkflowAutoRelease(
  episodeId: number,
  stageKey: string,
  fingerprint: string | null,
): WorkflowAutoRelease | null {
  return listWorkflowAutoReleases(episodeId).find(release =>
    release.stageKey === stageKey && release.fingerprint === fingerprint) || null
}

/** 自修失败后登记放行。同一 stageKey+指纹幂等，不重复追加。 */
export function recordWorkflowAutoRelease(episodeId: number, input: {
  stageKey: string
  actionId: string | null
  fingerprint: string | null
  reason: string
  responsibility: string
}): WorkflowAutoRelease {
  const at = new Date().toISOString()
  const all = listWorkflowAutoReleases(episodeId)
    .filter(release => !(release.stageKey === input.stageKey && release.fingerprint === input.fingerprint))
  const release: WorkflowAutoRelease = {
    stageKey: input.stageKey,
    actionId: input.actionId,
    fingerprint: input.fingerprint,
    reason: input.reason,
    responsibility: input.responsibility,
    at,
  }
  persistAutoReleases(episodeId, [...all, release].slice(-80), at)
  return release
}

/** 某阶段（子步骤）当前输入是否已获显式放行。指纹为空时按 stageKey 精确匹配。 */
export function actionIsAutoReleased(
  releases: WorkflowAutoRelease[],
  stageKey: string,
  fingerprint: string | null,
): WorkflowAutoRelease | null {
  return releases.find(release =>
    release.stageKey === stageKey && release.fingerprint === fingerprint) || null
}

function persistWorkflowRecoveryHistory(episodeId: number, history: WorkflowRecoveryRun[], updatedAt: string) {
  db.insert(schema.appSettings).values({
    key: `${WORKFLOW_RECOVERY_STATE_PREFIX}${episodeId}`,
    value: JSON.stringify(history),
    updatedAt,
  }).onConflictDoUpdate({
    target: schema.appSettings.key,
    set: { value: JSON.stringify(history), updatedAt },
  }).run()
}

export function workflowRecoveryRunHistory(episodeId: number): WorkflowRecoveryRun[] {
  const row = db.select().from(schema.appSettings)
    .where(eq(schema.appSettings.key, `${WORKFLOW_RECOVERY_STATE_PREFIX}${episodeId}`))
    .get()
  if (!row?.value) return []
  try {
    const parsed = JSON.parse(row.value)
    const history = Array.isArray(parsed)
      ? parsed.filter((item): item is WorkflowRecoveryRun => Boolean(
          item
          && typeof item.id === 'string'
          && Number(item.episodeId) === episodeId
          && typeof item.actionId === 'string'
          && ['running', 'succeeded', 'failed'].includes(item.status),
        ))
      : []
    const recoveredAt = new Date().toISOString()
    let changed = false
    const normalized = history.map(run => {
      const rawProcessId = Number(run.processId)
      const processId = Number.isSafeInteger(rawProcessId) && rawProcessId > 0 ? rawProcessId : null
      if (run.status !== 'running' || processId === process.pid) {
        return processId === run.processId ? run : { ...run, processId }
      }
      changed = true
      return {
        ...run,
        processId,
        status: 'failed' as const,
        finishedAt: recoveredAt,
        error: '服务重启导致自动恢复中断；当前输入版本已重新投影，可原地重试',
      }
    })
    if (changed) persistWorkflowRecoveryHistory(episodeId, normalized, recoveredAt)
    return normalized
  } catch {
    return []
  }
}

export function workflowRecoveryRun(episodeId: number, actionId: string, inputFingerprint: string | null) {
  const history = workflowRecoveryRunHistory(episodeId)
  if (history.some(run => run.status === 'running')) {
    throw new WorkflowActionBlockedError('当前已有自动恢复任务正在执行，请等待完成')
  }
  const startedAt = new Date().toISOString()
  const run: WorkflowRecoveryRun = {
    id: `recovery:${episodeId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    episodeId,
    actionId,
    inputFingerprint,
    status: 'running',
    processId: process.pid,
    startedAt,
    finishedAt: null,
    error: null,
  }
  const next = [...history, run].slice(-40)
  persistWorkflowRecoveryHistory(episodeId, next, startedAt)
  return run
}

export function finishWorkflowRecoveryRun(
  episodeId: number,
  runId: string,
  status: Exclude<WorkflowRecoveryRun['status'], 'running'>,
  error: string | null = null,
) {
  const finishedAt = new Date().toISOString()
  const history = workflowRecoveryRunHistory(episodeId)
  const next = history.map(run => run.id === runId
    ? { ...run, status, error, finishedAt }
    : run)
  persistWorkflowRecoveryHistory(episodeId, next, finishedAt)
}

function inputFingerprint(tokens: Set<string> | undefined) {
  if (!tokens?.size) return null
  return createHash('sha256')
    .update([...tokens].sort().join('\u0000'))
    .digest('hex')
}

function withInputFingerprints(
  actions: WorkflowAction[],
  hashes: Map<string, Set<string>>,
) {
  return actions.map(item => ({
    ...item,
    inputFingerprint: inputFingerprint(hashes.get(item.id)),
  }))
}

function recoveryRunFailures(
  runs: WorkflowRecoveryRun[],
  actionId: string,
  inputFingerprint: string | null,
) {
  return runs.filter(run => run.status === 'failed'
    && run.actionId === actionId
    && run.inputFingerprint === inputFingerprint).length
}

function actionTarget(actionId: string): {
  nodeId: WorkflowNodeId | null
  executionStageId: WorkflowExecutionStageId | null
  substageId: WorkflowSubstageId | null
} {
  const fixed: Record<string, {
    nodeId: WorkflowNodeId | null
    executionStageId: WorkflowExecutionStageId | null
  }> = {
    'source.save': { nodeId: 'source', executionStageId: null },
    'source.restart': { nodeId: 'source', executionStageId: null },
    'automation.start': { nodeId: 'source', executionStageId: null },
    'd0.generate': { nodeId: 'd0', executionStageId: 'rewrite' },
    'd0.repair': { nodeId: 'd0', executionStageId: 'rewrite' },
    'd0.save': { nodeId: 'd0', executionStageId: 'rewrite' },
    'd0.approve': { nodeId: 'd0', executionStageId: 'rewrite' },
    'script.rewrite': { nodeId: 'script', executionStageId: 'rewrite' },
    'script.save': { nodeId: 'script', executionStageId: 'rewrite' },
    'script.review': { nodeId: 'script', executionStageId: 'rewrite' },
    'script.approve': { nodeId: 'script', executionStageId: 'rewrite' },
    'assets.extract': { nodeId: 'assets', executionStageId: 'extract' },
    'assets.edit': { nodeId: 'assets', executionStageId: null },
    'assets.voice': { nodeId: 'assets', executionStageId: 'voices' },
    'assets.resolve_identity': { nodeId: 'assets', executionStageId: null },
    'assets.generate_images': { nodeId: 'assets', executionStageId: 'asset_images' },
    'd1.generate': { nodeId: 'd1', executionStageId: 'storyboard_plan' },
    'd1.repair': { nodeId: 'd1', executionStageId: 'storyboard_plan' },
    'd1.save': { nodeId: 'd1', executionStageId: 'storyboard_plan' },
    'd1.approve': { nodeId: 'd1', executionStageId: 'storyboard_plan' },
  }
  if (fixed[actionId]) return { ...fixed[actionId], substageId: null }
  const substage = WORKFLOW_SUBSTAGE_ORDER.find(id => `storyboard.${id}` === actionId)
  if (!substage) return { nodeId: null, executionStageId: null, substageId: null }
  const execution: Record<WorkflowSubstageId, WorkflowExecutionStageId> = {
    plan: 'storyboard_plan',
    specialists: 'storyboard_plan',
    sound_plan: 'sound_plan',
    approve_pair: 'plan_pair',
    split: 'storyboards',
    first_frames: 'storyboards',
    video_prompts: 'video_prompts',
    videos: 'videos',
    lines_prepare: 'dub',
    voice_assign: 'voices',
    sound_generate: 'dub',
    dub: 'dub',
    mix: 'dub',
    subtitles: 'dub',
    edit: 'dub',
    export: 'dub',
    confirm: 'dub',
  }
  return {
    nodeId: 'storyboard',
    executionStageId: execution[substage],
    substageId: substage,
  }
}

function inputHashTokens(...values: unknown[]): Set<string> {
  const tokens = new Set<string>()
  const visit = (value: unknown, depth = 0) => {
    if (depth > 6 || value === null || value === undefined) return
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1)
      return
    }
    if (typeof value === 'object') {
      for (const child of Object.values(value as Record<string, unknown>)) visit(child, depth + 1)
      return
    }
    const text = String(value).trim()
    if (text) tokens.add(text)
  }
  for (const value of values) visit(value)
  return tokens
}

function failedAttemptsForCurrentInput(
  records: WorkflowRecord[],
  actionId: string,
  currentHashes: Map<string, Set<string>>,
  recoveryRuns: WorkflowRecoveryRun[] = [],
  fingerprint: string | null = null,
) {
  const hashes = currentHashes.get(actionId)
  if (!hashes?.size) return 0
  const flowFailures = records.filter(record =>
    FAILED_TASK_STATUSES.has(String(record.status || '').toLowerCase())
    && record.inputHashes.some(hash => hashes.has(hash)),
  ).length
  return flowFailures + recoveryRunFailures(recoveryRuns, actionId, fingerprint)
}

function recordsForAction(records: WorkflowRecord[], actionId: string) {
  const target = actionTarget(actionId)
  return records.filter(record => {
    if (target.substageId && record.substage === target.substageId) return true
    if (target.nodeId && recordNode(record) === target.nodeId) return true
    return Boolean(target.executionStageId && record.stage === target.executionStageId)
  })
}

function emptyResult(role: string | null = null): WorkflowWorkResult {
  return { role, status: null, summary: null, at: null, taskId: null }
}

export function workflowRecovery(
  needed: boolean,
  actionId: string | null,
  reason: string | null,
  attempts = 0,
  running = false,
  automatic = Boolean(actionId),
  explicitMode?: WorkflowRecovery['mode'],
  enabled = Boolean(actionId),
): WorkflowRecovery {
  if (!needed) {
    return {
      status: 'not_needed',
      mode: 'none',
      action: null,
      reason: null,
      attempts,
      limit: null,
      remaining: null,
      automatic: false,
    }
  }
  const limit = actionId ? WORKFLOW_ACTION_RETRY_LIMITS[actionId] ?? null : null
  const remaining = limit == null ? null : Math.max(0, limit - attempts)
  const retryExhausted = remaining === 0
  const allowsAutomatic = automatic && explicitMode !== 'needs_user_input'
  const mode = explicitMode
    || (running
      ? 'automatic_rebuild'
      : enabled
        ? retryExhausted
          ? allowsAutomatic
            ? 'manual_takeover'
            : 'exhausted'
          : allowsAutomatic
            ? Boolean(actionId && RECONCILIATION_ACTIONS.has(actionId)) && attempts > 0
              ? 'reconcile_submission'
              : 'automatic_rebuild'
            : 'manual_takeover'
        : retryExhausted
          ? 'exhausted'
          : 'waiting_upstream')
  return {
    status: running ? 'running' : enabled ? 'ready' : 'blocked',
    mode,
    action: actionId,
    reason,
    attempts,
    limit,
    remaining,
    automatic: enabled && allowsAutomatic && !retryExhausted,
  }
}

/**
 * 把显式放行叠加到恢复视图上：一旦当前输入的放行记录存在，就不再要求自修/等待，
 * 流程按「已放行」继续。放行只由系统登记，用户无法伪造；输入指纹变化会自动失效。
 */
function withAutoRelease(recovery: WorkflowRecovery, release: WorkflowAutoRelease | null): WorkflowRecovery {
  if (!release) return recovery
  return {
    ...recovery,
    status: 'not_needed',
    mode: 'auto_released',
    automatic: false,
    reason: `系统已自修一次仍未解决，显式放行继续（责任岗：${release.responsibility}）。${release.reason}`,
    autoRelease: release,
  }
}

type WorkflowRecord = ReturnType<typeof episodeProductionFlow>['records'][number]

function recordNode(record: WorkflowRecord): WorkflowNodeId | null {
  if (record.stage === 'rewrite') return record.role === 'director' ? 'd0' : 'script'
  if (['extract', 'voices', 'asset_images'].includes(record.stage)) return 'assets'
  if (record.stage === 'storyboard_plan' && record.role === 'director') return 'd1'
  if (['storyboard_plan', 'sound_plan', 'plan_pair', 'storyboards', 'video_prompts', 'videos', 'dub'].includes(record.stage)) {
    return 'storyboard'
  }
  return null
}

function sortedRecords(
  records: WorkflowRecord[],
  stage?: WorkflowExecutionStageId,
  node?: WorkflowNodeId,
  substage?: WorkflowSubstageId,
) {
  return records
    .filter(record => substage
      ? record.substage === substage
      : stage
        ? record.stage === stage
        : node
          ? recordNode(record) === node
          : true)
    .sort((left, right) => {
      const timeDelta = String(right.finishedAt || right.startedAt || '').localeCompare(
        String(left.finishedAt || left.startedAt || ''),
      )
      if (timeDelta) return timeDelta
      return right.id.localeCompare(left.id, undefined, { numeric: true })
    })
}

function workFromRecords(
  records: WorkflowRecord[],
  state: WorkflowNodeState,
  fallbackRole: string | null,
  stage?: WorkflowExecutionStageId,
  node?: WorkflowNodeId,
  substage?: WorkflowSubstageId,
): WorkflowWorkResult {
  const rows = sortedRecords(records, stage, node, substage)
  const active = rows.find(row => ACTIVE_TASK_STATUSES.has(String(row.status || '').toLowerCase()))
  const latestSuccess = rows.find(row => SUCCESS_TASK_STATUSES.has(String(row.status || '').toLowerCase()))
  const latestFailure = rows.find(row => FAILED_TASK_STATUSES.has(String(row.status || '').toLowerCase()))
  const record = active
    || (['current', 'complete'].includes(state) ? latestSuccess || rows[0] : latestFailure || rows[0])
  if (!record) return emptyResult(fallbackRole)
  const taskId = /^task:(\d+)$/.exec(record.id)?.[1]
  return {
    role: record.role || fallbackRole,
    status: record.status || null,
    summary: compact(record.summary || record.title),
    at: record.finishedAt || record.startedAt || null,
    taskId: taskId ? Number(taskId) : null,
  }
}

function dependencyAccepted(id: WorkflowNodeId, state: WorkflowNodeState) {
  return ['current', 'complete'].includes(state)
}

type StoryboardPlanRecord = NonNullable<ReturnType<typeof getLatestPlanDocument>>

/**
 * Computes the one authoritative plan-shot to real-storyboard mapping.
 * A non-empty set is not completion: every planned shot must map once, to one
 * unique active storyboard belonging to the same plan version.
 */
export function storyboardPlanMappingState(episodeId: number, plan: StoryboardPlanRecord | null) {
  const planShotIds = (plan?.document?.layers?.shotPlan?.shots || [])
    .map(shot => String(shot.shotId || ''))
    .filter(Boolean)
  const planShotCount = planShotIds.length
  const activeShots = db.select().from(schema.storyboards).where(and(
    eq(schema.storyboards.episodeId, episodeId),
    isNull(schema.storyboards.deletedAt),
  )).all()
  const activeShotById = new Map(activeShots.map(shot => [shot.id, shot]))
  const mappingRows = plan
    ? db.select().from(schema.planStoryboardMappings).where(and(
        eq(schema.planStoryboardMappings.planId, plan.id),
        eq(schema.planStoryboardMappings.planVersion, plan.version),
        eq(schema.planStoryboardMappings.status, 'active'),
      )).all()
    : []
  const validMappings = mappingRows.filter(mapping => {
    const shot = activeShotById.get(mapping.storyboardId)
    return Boolean(
      shot
      && Number(shot.planId) === Number(plan?.id)
      && Number(shot.planVersion) === Number(plan?.version)
      && String(shot.planUnitId || '') === String(mapping.planShotId || ''),
    )
  })
  const mappedPlanShotIds = new Set(validMappings.map(mapping => String(mapping.planShotId || '')).filter(Boolean))
  const mappedShots = validMappings
    .map(mapping => activeShotById.get(mapping.storyboardId))
    .filter((shot): shot is (typeof activeShots)[number] => Boolean(shot))
  const complete = Boolean(
    plan
    && planShotCount > 0
    && validMappings.length === planShotCount
    && mappedShots.length === planShotCount
    && new Set(validMappings.map(mapping => mapping.storyboardId)).size === planShotCount
    && mappedPlanShotIds.size === planShotCount
    && planShotIds.length === planShotCount
    && planShotIds.every(shotId => mappedPlanShotIds.has(shotId)),
  )
  return {
    planShotCount,
    planShotIds,
    activeShots,
    activeShotById,
    mappingRows,
    validMappings,
    mappedPlanShotIds,
    mappedShots,
    complete,
  }
}

// 延续镜判定抽到 shot-continuity.ts：纯函数、带理由，前端与服务端共用同一套口径。
export { explainShotFirstFrameDecision, planShotNeedsContinuityFirstFrame } from './shot-continuity.js'

function pageActions(
  node: WorkflowNodeId,
  state: WorkflowNodeState,
  dependenciesReady: boolean,
  context: {
    hasD0Draft: boolean
    hasD0: boolean
    d0Current: boolean
    hasScript: boolean
    hasScriptDraft: boolean
    scriptCurrent: boolean
    hasAssets: boolean
    /**
     * 六类资产提取是否已全部完成。
     *
     * 这是 D1 的真实输入：拍摄方案只读剧本与资产清单，不读设定图、不读音色。
     * 之前把 assets 节点整体 complete 当作依赖，导致提完六类仍被"音色 0/3、
     * 设定图 6/11"锁死，用户看到的按钮永远是灰的。
     */
    assetsExtracted: boolean
    hasD1Draft: boolean
    d1Current: boolean
    hasPlan: boolean
    planCurrent: boolean
    specialistsComplete: boolean
    hasSoundPlan: boolean
    pairCurrent: boolean
    mappedComplete: boolean
    firstFramesComplete: boolean
    promptsComplete: boolean
    videosComplete: boolean
    linesComplete: boolean
    voicesAssigned: boolean
    soundGenerated: boolean
    dubComplete: boolean
    dubTextOnly: boolean
    mixComplete: boolean
    subtitlesComplete: boolean
    editWritable: boolean
    editComplete: boolean
    exportComplete: boolean
    deliveryConfirmed: boolean
  },
): WorkflowAction[] {
  const idle = !['running', 'recovering'].includes(state)
  if (node === 'source') {
    return withOccupancy([
      action('source.save', true, '上游任务运行中'),
      action('source.restart', state !== 'missing', '请先保存原文'),
      action('automation.start', state !== 'missing', '请先保存原文'),
    ], idle)
  }
  if (node === 'd0') {
    return withOccupancy([
      action('d0.generate', dependenciesReady, '请先保存原文'),
      action('d0.repair', dependenciesReady && context.hasD0Draft, '请先保存原文，并确保当前有可返修的导演剧本方案'),
      action('d0.save', dependenciesReady && context.hasD0Draft, '请先保存原文，并确保当前有可编辑的导演剧本方案'),
      action('d0.approve', dependenciesReady && context.hasD0Draft && !context.d0Current, '当前没有需要批准的新导演剧本方案'),
    ], idle)
  }
  if (node === 'script') {
    return withOccupancy([
      action('script.rewrite', dependenciesReady, '请先批准当前导演剧本方案'),
      action('script.save', dependenciesReady, '请先批准当前导演剧本方案'),
      action('script.review', dependenciesReady && context.hasScriptDraft && !context.scriptCurrent, '当前没有需要审核的新剧本'),
      action('script.approve', dependenciesReady && context.hasScriptDraft && !context.scriptCurrent, '当前没有需要发布的新剧本'),
    ], idle)
  }
  if (node === 'assets') {
    return withOccupancy([
      action('assets.extract', dependenciesReady, '请先发布当前剧本'),
      action('assets.edit', dependenciesReady, '请先发布当前剧本'),
      action('assets.voice', dependenciesReady && context.hasAssets, '请先发布当前剧本并完成六类资产提取'),
      action('assets.generate_images', dependenciesReady && context.hasAssets, '请先完成当前剧本全部场次的六类资产提取'),
      action('assets.resolve_identity', dependenciesReady && context.hasAssets, '请先完成当前剧本全部场次的六类资产提取'),
    ], idle)
  }
  if (node === 'd1') {
    // 拍摄方案的输入是「已发布剧本 + 已批准 D0 + 六类资产清单」。
    // 音色与设定图属于资产制作与配音阶段，缺它们不应阻断镜头设计。
    const d1Ready = dependenciesReady
      || (context.scriptCurrent && context.d0Current && context.assetsExtracted)
    return withOccupancy([
      action('d1.generate', d1Ready, '需先发布当前剧本、批准最新导演剧本方案，并完成六类资产提取'),
      action('d1.repair', d1Ready && context.hasD1Draft, '请先恢复当前剧本、导演剧本方案和资产依赖，并确保有可返修的导演拍摄方案'),
      action('d1.save', d1Ready && context.hasD1Draft, '请先恢复当前剧本、导演剧本方案和资产依赖，并确保有可编辑的导演拍摄方案'),
      action('d1.approve', d1Ready && context.hasD1Draft && !context.d1Current, '当前没有需要批准的新导演拍摄方案'),
    ], idle)
  }
  // Storyboard actions belong to the 17 substages. Keeping copies on the
  // parent node makes the same action appear twice and lets callers resolve
  // different enabled/reason values depending on traversal order.
  return []
}

function storyboardSubstageActions(
  state: WorkflowNodeState,
  dependenciesReady: boolean,
  context: {
    d0Current: boolean
    scriptCurrent: boolean
    d1Current: boolean
    d1Blocker: 'missing' | 'unapproved' | 'stale' | null
    assetsExtracted: boolean
    hasPlan: boolean
    planCurrent: boolean
    specialistsComplete: boolean
    /** AI 自产的逐镜专业稿未齐、但分镜计划已通过导演复核时，由系统显式自动放行。 */
    specialistsAutoReleased: boolean
    hasSoundPlan: boolean
    pairCurrent: boolean
    mappedComplete: boolean
    firstFramesComplete: boolean
    promptsComplete: boolean
    /** 至少一镜已有审定提示词：视频可以逐镜先出，不必等全部分镜写完。 */
    anyPromptApproved: boolean
    videosComplete: boolean
    linesComplete: boolean
    voicesAssigned: boolean
    soundGenerated: boolean
    dubComplete: boolean
    dubTextOnly: boolean
    mixComplete: boolean
    subtitlesComplete: boolean
    editWritable: boolean
    editComplete: boolean
    exportComplete: boolean
    deliveryConfirmed: boolean
    /**
     * 正在执行的子阶段（由调用方按 flow.records 的 substage 精确算出）。
     * 占用按子阶段判定：videos 出片/验收运行中时不得锁死 video_prompts——
     * 出片用的是已定稿提示词，生成提示词是给还没定稿的镜用的，两者无共享状态。
     */
    busySubstages: Set<WorkflowSubstageId>
    /** 正在出片的镜（视频按镜推进，占用也必须按镜判定）。 */
    busyVideoShots: number[]
  },
): WorkflowAction[] {
  // 整节点处于恢复流程时仍按节点级锁死：恢复是跨子阶段的全局动作。
  const nodeRecovering = state === 'recovering'
  const idle = !['running', 'recovering'].includes(state)
  const nextReason = !context.planCurrent
    ? '请先基于当前剧本、资产和最新导演拍摄方案 生成可消费的分镜计划'
    : !context.hasPlan
      ? '当前还没有分镜计划'
      : !context.specialistsComplete && !context.specialistsAutoReleased
        ? '逐镜武指与特效专业稿尚未齐备（责任岗：分镜导演）'
        : !context.hasSoundPlan
          ? '请先生成与当前分镜计划同版的声音计划'
          : !context.pairCurrent
            ? '请先完成同版分镜计划与声音计划的导演合审'
            : !context.mappedComplete
              ? '请按获批计划对完成全部计划镜落镜'
              : !context.firstFramesComplete
                ? '请先为同场景同位置的延续镜确认采用首帧（转场、首镜和镜头切换不需要）'
                : !context.promptsComplete
                  ? '请先为全部真实分镜生成并审定视频提示词'
                  : !context.videosComplete
                    ? '请先完成全部真实分镜的视频生成'
                    : !context.linesComplete
                      ? '请先准备剧本全部对白并完成说话人绑定'
                      : !context.voicesAssigned
                        ? '请先为全部说话人分配可用音色'
                        : !context.soundGenerated
                          ? context.dubTextOnly
                            ? '请先生成本集配音对白（对白文本、音色与时长预估）'
                            : '请先生成全部对白录音候选'
                          : !context.dubComplete
                            ? context.dubTextOnly
                              ? '请先确认本集配音对白（文本交付，无需合成语音）'
                              : '请完成全部对白的采用录音'
                            : !context.mixComplete
                              ? '请完成整集混音'
                              : !context.subtitlesComplete
                                ? '请完成字幕并核对时间码'
                                : !context.editComplete
                                  ? '请完成剪辑单和采用镜序'
                                  : !context.exportComplete
                                    ? '请导出带文件哈希的成片版本'
                                    : !context.deliveryConfirmed
                                      ? '请由用户在可信交互中确认当前导出文件'
                                      : '当前分镜与下游媒体均已完成'
  const editReason = !context.mixComplete && !context.editWritable
    ? '请先恢复整集混音与字幕的当前依据'
    : !context.subtitlesComplete && !context.editWritable
      ? '请先完成字幕并核对时间码'
      : !context.editWritable
        ? '剪辑入口需要当前正式成片和可追溯的混音依据'
        : nextReason
  const mapped = context.pairCurrent && context.mappedComplete
  // 分镜计划同样只读「已批准 D1 + 六类资产清单」；设定图与音色在后续步骤才用得上，
  // 不能在这里把整条分镜线卡死。
  const planReady = dependenciesReady
    || (context.d1Current && context.scriptCurrent && context.assetsExtracted)
  // 失败原因要能直接指向该去处理的上游步骤。只说「请先批准」会让页面出现
  // 一句无法执行的话：导演方案是系统自动采用的，用户根本没有可点的批准按钮。
  const planBlockedBy = planReady
    ? null
    : !context.d0Current
      ? 'd0'
      : !context.scriptCurrent
        ? 'script'
        : !context.assetsExtracted
          ? 'assets'
          : 'd1'
  const planReason = planReady
    ? null
    : planBlockedBy === 'd0'
      ? '导演剧本方案缺失或已过期，请先重新生成并采用'
      : planBlockedBy === 'script'
        ? '当前剧本还没有形成批准版本，请先完成改写并发布'
        : planBlockedBy === 'assets'
          ? '请先完成当前剧本的六类资产提取'
          : context.d1Blocker === 'missing'
            ? '还没有导演拍摄方案，请先生成'
            : context.d1Blocker === 'unapproved'
              ? '导演拍摄方案尚未采用，请先完成采用'
              : context.d1Blocker === 'stale'
                ? '剧本或导演剧本方案有变化，导演拍摄方案需要重新生成'
                : '请先生成当前剧本对应的导演拍摄方案'
  return withSubstageOccupancy([
    action('storyboard.plan', planReady, planReason, [], planBlockedBy),
    action('storyboard.specialists', context.planCurrent, '当前没有可调度的有效分镜计划'),
    action('storyboard.sound_plan', context.planCurrent, '必须先有有效的分镜计划'),
    action('storyboard.approve_pair', context.planCurrent && (context.specialistsComplete || context.specialistsAutoReleased) && context.hasSoundPlan && !context.pairCurrent,
      context.pairCurrent
        ? '同版计划对已合审通过，无需重复合审；如需重审，请先重新生成分镜计划或声音计划'
        : !context.specialistsComplete && !context.specialistsAutoReleased
          ? '逐镜武指与特效专业稿尚未齐备，请在分镜流程「逐镜专业稿」步骤重新生成后再合审（责任岗：分镜导演）'
          : nextReason),
    action('storyboard.split', context.pairCurrent, nextReason),
    action('storyboard.first_frames', mapped, nextReason),
    // 首帧是视频生成阶段的画面参考，不是摄影岗写提示词的输入；
    // 把它放进提示词门禁会让「所有分镜已落地」的集仍然无法生成任何提示词。
    action('storyboard.video_prompts', mapped, nextReason),
    // 视频按镜头出：只要有一镜拿到了审定提示词就能先出片；要求全部提示词齐备
    // 会把先做完的镜头一起锁死（用户点完一镜看不到任何可点的视频按钮）。
    // 占用同样按镜：busyShots 告诉界面哪几镜正在出片，其余镜照常可发。
    action('storyboard.videos', context.anyPromptApproved, '还没有任何镜头完成最终提示词，请先生成提示词', [], 'video_prompts', context.busyVideoShots),
    action('storyboard.lines_prepare', mapped, nextReason),
    action('storyboard.voice_assign', mapped && context.linesComplete, nextReason),
    action('storyboard.sound_generate', mapped && context.linesComplete && context.voicesAssigned, nextReason),
    action('storyboard.dub', mapped && context.soundGenerated, nextReason),
    action('storyboard.mix', context.videosComplete && context.dubComplete, nextReason),
    action('storyboard.subtitles', context.mixComplete && context.dubComplete, nextReason),
    action('storyboard.edit', context.editWritable, editReason),
    action('storyboard.export', context.editComplete, nextReason),
    action('storyboard.confirm', context.exportComplete && !context.deliveryConfirmed, nextReason),
  ], nodeRecovering
    ? () => !idle
    : action => {
      // 恢复流程锁整节点；否则只锁「自己这个子阶段正在执行」的动作。
      // 视频出片不按子阶段锁：占用已由 busyShots 逐镜表达（见 action 的 busyShots）。
      if (action.id === 'storyboard.videos') return false
      const substage = ACTION_SUBSTAGE_OF[action.id]
      return Boolean(substage && context.busySubstages.has(substage))
    })
}

export async function episodeWorkflowState(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const recoveryRuns = workflowRecoveryRunHistory(episodeId)
  const autoReleases = listWorkflowAutoReleases(episodeId)
  const activeRecovery = [...recoveryRuns].reverse().find(run => run.status === 'running') || null
  const activeRecoveryTarget = activeRecovery ? actionTarget(activeRecovery.actionId) : null

  const d0 = getLatestDirectorPlan(episodeId, 'preproduction')
  const approvedD0 = getApprovedDirectorPlan(episodeId, 'preproduction')
  const d1 = getLatestDirectorPlan(episodeId, 'production')
  const approvedD1 = getApprovedDirectorPlan(episodeId, 'production')
  const scriptAdaptation = getLatestScriptAdaptation(episodeId)
  const script = String(episode.scriptContent || '').trim()
  const source = String(episode.content || '')
  const lineage = episodeWorkflowLineage(episodeId)
  const sourceHash = lineage.source_hash
  const scriptHash = script ? lineage.script_hash : null
  const d0Current = lineage.d0_current
  const scriptCurrent = lineage.script_current
  const d1Current = lineage.d1_current

  const characterLinks = db.select().from(schema.episodeCharacters)
    .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
  const sceneLinks = db.select().from(schema.episodeScenes)
    .where(eq(schema.episodeScenes.episodeId, episodeId)).all()
  const propLinks = db.select().from(schema.episodeProps)
    .where(eq(schema.episodeProps.episodeId, episodeId)).all()
  const characterIds = [...new Set(characterLinks.map(row => row.characterId))]
  const sceneIds = [...new Set(sceneLinks.map(row => row.sceneId))]
  const propIds = [...new Set(propLinks.map(row => row.propId))]
  const characters = characterIds.length
    ? db.select().from(schema.characters).where(and(
        eq(schema.characters.dramaId, episode.dramaId),
        inArray(schema.characters.id, characterIds),
        isNull(schema.characters.deletedAt),
      )).all()
    : []
  const scenes = sceneIds.length
    ? db.select().from(schema.scenes).where(and(
        eq(schema.scenes.dramaId, episode.dramaId),
        inArray(schema.scenes.id, sceneIds),
        isNull(schema.scenes.deletedAt),
      )).all()
    : []
  const props = propIds.length
    ? db.select().from(schema.props).where(and(
        eq(schema.props.dramaId, episode.dramaId),
        inArray(schema.props.id, propIds),
        isNull(schema.props.deletedAt),
      )).all()
    : []
  const extractionTargets = ['characters', 'scenes', 'props', 'animals', 'items', 'systems'] as const
  const segmentKeys = parseScriptSegments(script || source).map(segment => segment.key)
  const extractionStates = currentExtractionDeliveries(episodeId, [...extractionTargets], segmentKeys)
  const extractionComplete = lineage.extraction_complete
  const assetsExtracted = lineage.assets_extracted
  const assetRows = [...characters, ...scenes, ...props]
  const visualAssets = assetRows.filter(row => {
    if (!('type' in row)) return true
    return !(assetCategory(row.type || '') === 'systems' && /纯声音|无实体/.test(row.description || ''))
  })
  const assetReady = visualAssets.filter(row => Boolean(row.imageUrl)).length
  const assetImagesComplete = assetsExtracted && assetReady >= visualAssets.length
  const assetStructure = episodeDirectorAssetVersions(episodeId)
  const assetStructureCurrent = lineage.asset_structure_current
  const assetCategories = {
    characters: characters.length,
    scenes: scenes.length,
    props: props.filter(row => assetCategory(row.type || '') === 'props').length,
    animals: props.filter(row => assetCategory(row.type || '') === 'animals').length,
    items: props.filter(row => assetCategory(row.type || '') === 'items').length,
    systems: props.filter(row => assetCategory(row.type || '') === 'systems').length,
  }

  const plan = getLatestPlanDocument(episodeId)
  const mappingState = storyboardPlanMappingState(episodeId, plan)
  const {
    planShotCount,
    planShotIds,
    activeShots,
    validMappings,
    mappedPlanShotIds,
    mappedShots,
  } = mappingState
  const planCurrent = Boolean(
    d1Current
    && plan
    && !plan.stale
    && planLineageIssues(episodeId, plan.document.source).length === 0,
  )
  const soundPlan = plan ? latestSoundPlanForStoryboardPlan(plan.id, plan.version) : null
  const soundPlanCurrent = Boolean(
    planCurrent
    && soundPlan
    && ['approved', 'done'].includes(String(soundPlan.status || '').toLowerCase()),
  )
  const pair = plan ? approvedPair(plan.id, plan.version) : null
  const pairCurrent = Boolean(pair && planCurrent)

  const requirements = plan
    ? db.select().from(schema.planShotSpecialistRequirements).where(and(
        eq(schema.planShotSpecialistRequirements.planId, plan.id),
        eq(schema.planShotSpecialistRequirements.planVersion, plan.version),
      )).all()
    : []
  const submissions = plan
    ? db.select().from(schema.planShotSpecialistSubmissions).where(and(
        eq(schema.planShotSpecialistSubmissions.planId, plan.id),
        eq(schema.planShotSpecialistSubmissions.planVersion, plan.version),
      )).all()
    : []
  const expectedSpecialistKeys = planShotIds.flatMap(shotId => [`${shotId}:action`, `${shotId}:effects`])
  const requirementByKey = new Map(requirements.map(row => [`${row.planShotId}:${row.role}`, row]))
  const submissionByKey = new Map(submissions.map(row => [`${row.planShotId}:${row.role}`, row]))
  const specialistsComplete = Boolean(planCurrent && expectedSpecialistKeys.length > 0
    && expectedSpecialistKeys.every(key => {
      const requirement = requirementByKey.get(key)
      if (!requirement) return false
      if (requirement.applicable !== 1) return !submissionByKey.has(key)
      return submissionByKey.get(key)?.status === 'approved'
    }))
  // A+B 融合：逐镜专业稿由 huobao 自己派 AI 岗位生产，用户无从手工补齐。
  // 当计划已通过导演复核、但专业稿未齐时，由系统显式自动放行，不让 AI 自产
  // 的中间态把整条链路锁死。放行是可追溯的一等状态：界面显示责任岗与说明。
  // 注意：若计划尚未复核通过，绝不放行——这守住了文档「未解决不得采用」的底线。
  // 与动作门禁共用同一判定：显式 approved 或系统自产问题重算后干净即视为已复核。
  const planReviewGate = plan ? evaluatePlanReviewGate({
    planId: plan.id,
    episodeId: Number(plan.document.source.episodeId || 0),
    version: plan.version,
    document: plan.document,
    fingerprint: String(plan.document.source.inputFingerprint || ''),
    stageKey: 'plan_review',
    actionId: null,
    record: false,
  }) : null
  const planReviewed = Boolean(planReviewGate?.ready)
  const specialistsAutoReleased = Boolean(
    planCurrent && planReviewed && requirements.length > 0 && !specialistsComplete,
  )

  const mappedComplete = Boolean(pairCurrent && mappingState.complete)
  const planShots = (plan?.document?.layers?.shotPlan?.shots || []) as ShotPlanShot[]
  const firstFrameRequiredShots = mappedShots.filter(shot =>
    planShotNeedsContinuityFirstFrame(planShots, String(shot.planUnitId || '')))
  const firstFrameReadyShots = firstFrameRequiredShots.filter(shot => Boolean(shot.firstFrameImage))
  // 只有延续镜需要首帧；场景首镜、转场和镜头切换不参与这道门禁。
  const firstFramesComplete = Boolean(
    mappedComplete
    && mappedShots.length === planShotCount
    && firstFrameReadyShots.length === firstFrameRequiredShots.length,
  )
  const approvedPromptByShotId = new Map<number, ReturnType<typeof latestApprovedVideoPromptOrNull>>()
  for (const shot of mappedShots) {
    const prompt = latestApprovedVideoPromptOrNull(shot.id)
    if (prompt
      && prompt.planId === plan?.id
      && prompt.planVersion === plan?.version
      && prompt.planShotId === shot.planUnitId) {
      approvedPromptByShotId.set(shot.id, prompt)
    }
  }
  const approvedPromptPlanShotIds = new Set(
    [...approvedPromptByShotId.values()]
      .map(prompt => String(prompt?.planShotId || ''))
      .filter(Boolean),
  )
  const approvedPromptShots = mappedShots.filter(shot => approvedPromptByShotId.has(shot.id))
  const promptsComplete = Boolean(
    mappedComplete
    && planShotCount > 0
    && planShotIds.every(shotId => approvedPromptPlanShotIds.has(shotId)),
  )
  const videoTasks = db.select().from(schema.sysTask).where(and(
    eq(schema.sysTask.episodeId, episodeId),
    eq(schema.sysTask.type, 'video'),
  )).orderBy(desc(schema.sysTask.id)).all()
  const currentVideoShotIds = new Set<number>()
  for (const shot of mappedShots) {
    const prompt = approvedPromptByShotId.get(shot.id)
    if (!prompt || !shot.videoUrl) continue
    const matchingTask = videoTasks.find(task => {
      if (task.storyboardId !== shot.id || !SUCCESS_TASK_STATUSES.has(String(task.status || '').toLowerCase())) return false
      const params = objectValue(task.params)
      const evidence = objectValue(params.videoRequestEvidence)
      return Number(params.promptRevision) === Number(prompt.revision)
        && String(params.promptHash || '') === String(prompt.promptHash || '')
        && Number(evidence.promptRevision) === Number(prompt.revision)
        && String(evidence.promptHash || '') === String(prompt.promptHash || '')
    })
    if (matchingTask) currentVideoShotIds.add(shot.id)
  }
  const videoShots = mappedShots.filter(shot => currentVideoShotIds.has(shot.id))
  const videosComplete = Boolean(
    promptsComplete
    && planShotCount > 0
    && mappedShots.every(shot => currentVideoShotIds.has(shot.id)),
  )
  // 配音文本模式：交付物是「配音对白表」（对白文本 + 音色），不生成、也不采用真实录音。
  // 必须在台词就绪判定之前确定：历史 TTS 失败（status=failed）只影响音频，不影响文本交付。
  const dubTextOnly = episodeDubMode(episode) === 'text'
  const lineRows = db.select().from(schema.storyboardLines).where(and(
    eq(schema.storyboardLines.episodeId, episodeId),
    isNull(schema.storyboardLines.deletedAt),
  )).all()
  const takes = db.select().from(schema.lineTakes).where(and(
    eq(schema.lineTakes.episodeId, episodeId),
    isNull(schema.lineTakes.deletedAt),
  )).all()
  const expectedDialogues = extractScriptDialogueSegments(script)
  const dialogueCount = expectedDialogues.length
  const readyTakes = takes.filter(take => take.status === 'ready' && take.audioUrl)
  const candidateTakesByLineId = new Map<number, typeof readyTakes>()
  for (const take of readyTakes) {
    const rows = candidateTakesByLineId.get(take.lineId) || []
    rows.push(take)
    candidateTakesByLineId.set(take.lineId, rows)
  }
  const takeById = new Map(takes.map(take => [take.id, take]))
  const currentStoryboardIds = new Set(mappedShots.map(shot => shot.id))
  const candidateDialogueLines = lineRows.filter(line => {
    if (line.stale || !dialogueTextKey(line.speakText || line.text)) return false
    if (line.storyboardId && !currentStoryboardIds.has(line.storyboardId)) return false
    return (candidateTakesByLineId.get(line.id) || []).some(take => takeIsCurrentForLine(take, line))
  })
  const validDialogueLines = lineRows.filter(line => {
    if (line.stale || line.audioStale || line.status !== 'ready' || !line.activeTakeId || !line.audioUrl) return false
    if (line.storyboardId && !currentStoryboardIds.has(line.storyboardId)) return false
    const take = takeById.get(line.activeTakeId)
    return Boolean(take?.isActive && takeIsCurrentForLine(take, line))
  })
  const validDialogueCounts = new Map<string, number>()
  for (const line of validDialogueLines) {
    const key = `${String(line.speakerName || '').trim()}|${dialogueTextKey(line.speakText || line.text)}`
    validDialogueCounts.set(key, (validDialogueCounts.get(key) || 0) + 1)
  }
  const expectedDialogueCounts = new Map<string, number>()
  for (const row of expectedDialogues) {
    const key = `${String(row.speaker || '').trim()}|${dialogueTextKey(row.text)}`
    expectedDialogueCounts.set(key, (expectedDialogueCounts.get(key) || 0) + 1)
  }
  const coverageFor = (counts: Map<string, number>) =>
    [...expectedDialogueCounts.values()].reduce((sum, expected) => sum + expected, 0)
    - [...expectedDialogueCounts.entries()].reduce((missing, [key, expected]) =>
        missing + Math.max(0, expected - (counts.get(key) || 0)), 0)
  const candidateDialogueCounts = new Map<string, number>()
  for (const line of candidateDialogueLines) {
    const key = `${String(line.speakerName || '').trim()}|${dialogueTextKey(line.speakText || line.text)}`
    candidateDialogueCounts.set(key, (candidateDialogueCounts.get(key) || 0) + 1)
  }
  const coveredDialogueCount = coverageFor(candidateDialogueCounts)
  const adoptedDialogueCount = coverageFor(validDialogueCounts)
  const preparedLines = lineRows.filter(line => (
    !line.stale
    && (dubTextOnly || line.status !== 'failed')
    && Boolean(String(line.speakerName || '').trim())
    && Boolean(dialogueTextKey(line.speakText || line.text))
  ))
  const preparedDialogueCounts = new Map<string, number>()
  for (const line of preparedLines) {
    const key = `${String(line.speakerName || '').trim()}|${dialogueTextKey(line.speakText || line.text)}`
    preparedDialogueCounts.set(key, (preparedDialogueCounts.get(key) || 0) + 1)
  }
  const linesComplete = Boolean(dialogueCount === 0
    || [...expectedDialogueCounts.entries()].every(([key, expected]) =>
      (preparedDialogueCounts.get(key) || 0) >= expected))
  const voices = db.select().from(schema.characterVoices).where(and(
    eq(schema.characterVoices.dramaId, episode.dramaId),
    eq(schema.characterVoices.isActive, true),
    isNull(schema.characterVoices.deletedAt),
  )).all()
  const speakers = new Set(extractScriptDialogueSegments(script).map(row => row.speaker))
  const requiredVoiceCharacters = characters.filter(row => speakers.has(row.name))
  const voicesComplete = Boolean(assetsExtracted && requiredVoiceCharacters.every(character =>
    voices.some(voice => voice.scope === 'character' && voice.characterId === character.id && Boolean(voice.voicePrompt))))
  // 配音文本模式：声音候选与采用环节都不需要音频，完成依据是对白文本与音色。
  const soundGenerated = dubTextOnly
    ? linesComplete && voicesComplete
    : dialogueCount === 0 || coveredDialogueCount === dialogueCount
  const dubComplete = dubTextOnly
    ? linesComplete && voicesComplete
    : dialogueCount === 0 || adoptedDialogueCount === dialogueCount
  const delivery = await buildDeliveryLineage(episodeId)
  const deliveryFinding = (target: 'film' | 'mix' | 'edit' | 'export', id: number | null | undefined) =>
    id ? delivery.findings.find(item => item.target === target && item.id === id) || null : null
  const mixRevision = delivery.mix_revision
  const mixRevisionId = Number(mixRevision?.id || 0) || null
  const mixFinding = deliveryFinding('mix', mixRevisionId)
  const mixComplete = Boolean(
    episode.mixRevisionId
    && mixRevision
    && mixRevisionId === Number(episode.mixRevisionId)
    && mixRevision.is_current
    && !mixFinding?.stale,
  )
  // 字幕阶段以当前混音计划能派生出的字幕时间轴为准；无对白集可以合法为空。
  const subtitlesComplete = Boolean(
    mixComplete
    && (dialogueCount === 0 || Boolean(delivery.sources.current_subtitle_hash)),
  )
  const editRevision = delivery.edit_revision
  const editRevisionId = Number(editRevision?.id || 0) || null
  const editFinding = deliveryFinding('edit', editRevisionId)
  const editComplete = Boolean(
    episode.editProjectId
    && delivery.sources.edit_project_id
    && Number(delivery.sources.edit_project_id) === Number(episode.editProjectId)
    && editRevision
    && editRevision.is_current
    && !editFinding?.stale,
  )
  const currentFilm = delivery.current_film
  const currentFilmId = Number(currentFilm?.id || 0) || null
  const currentFilmFinding = deliveryFinding('film', currentFilmId)
  const currentExportId = Number(currentFilm?.export_id || 0) || null
  const currentExport = currentExportId
    ? delivery.exports.find(row => Number(row.id) === currentExportId) || null
    : null
  const exportComplete = Boolean(
    episode.currentFilmId
    && currentFilmId
    && Number(episode.currentFilmId) === currentFilmId
    && !currentFilmFinding?.stale
    && currentExportId
    && currentExport?.is_current
    && String(currentExport.status || '').toLowerCase() === 'completed'
    && currentExport.output_url
    && !currentExport.stale,
  )
  const confirmation = currentFilmId
    ? deliveryConfirmationState(episodeId, currentFilmId)
    : { confirmed: false, fileHash: null as string | null, event: null }
  const deliveryConfirmed = Boolean(exportComplete && confirmation.confirmed && confirmation.fileHash)
  // 剪辑的入口依据是「已完成的当前拼接成片」，不是「已导出的成片」。
  // 导出是剪辑之后的动作；若这里要求 exportId，会形成“先导出才能剪辑、先剪辑才能导出”的死锁。
  const formalCurrentFilm = Boolean(
    episode.currentFilmId
    && currentFilmId
    && Number(episode.currentFilmId) === currentFilmId
    && Boolean(String(currentFilm?.merged_url || '').trim()),
  )
  const mixStaleOnlyFromEdit = Boolean(
    mixFinding?.stale
    && mixFinding.reasons.length > 0
    && mixFinding.reasons.every(reason => reason === 'edit_timing_changed'),
  )
  const editWritable = Boolean(
    formalCurrentFilm
    && mixRevision
    && (mixComplete || mixStaleOnlyFromEdit)
    && (dialogueCount === 0 || delivery.sources.current_subtitle_hash),
  )

  // A retry budget belongs to the current input version, not to the episode
  // forever. Only failures carrying a hash of the still-current upstream
  // version count; historical failures remain visible as records but cannot
  // exhaust a newly regenerated D0, script, D1, plan, or media revision.
  const actionInputHashes = new Map<string, Set<string>>()
  const assignInputHashes = (actionIds: string[], ...values: unknown[]) => {
    const hashes = inputHashTokens(...values)
    for (const actionId of actionIds) actionInputHashes.set(actionId, hashes)
  }
  const d0Hashes = [d0?.plan_hash, approvedD0?.plan_hash]
  const d1Hashes = [d1?.plan_hash, approvedD1?.plan_hash]
  const planHashes = [
    plan?.document.source.inputFingerprint,
    plan?.document.source.scriptHash,
    plan?.document.source.directorPlanHash,
  ]
  const soundPlanHashes = [soundPlan?.fingerprint]
  const pairHashes = [pair?.planInputHash, pair?.soundInputHash, pair?.planHash, pair?.soundPlanHash]
  const approvedPromptHashes = [...approvedPromptByShotId.values()].flatMap(prompt => [
    prompt?.promptHash,
    prompt?.revision,
  ])
  const videoHashes = mappedShots.flatMap(shot => [shot.videoUrl, shot.videoUrl ? shot.id : null])
  const lineHashes = lineRows.flatMap(line => [
    line.id,
    line.textRevision,
    line.audioHash,
    dialogueTextKey(line.speakText || line.text),
  ])
  const voiceHashes = voices.flatMap(voice => [
    voice.id,
    voice.characterId,
    voice.updatedAt,
    voice.voicePrompt,
  ])
  const deliveryHashes = [
    currentFilm?.file_hash,
    currentExport?.output_url,
    mixRevision?.content_hash,
    editRevision?.content_hash,
    delivery.sources.current_subtitle_hash,
  ]

  assignInputHashes(['source.save', 'source.restart', 'automation.start', 'd0.generate', 'd0.repair'], sourceHash)
  assignInputHashes(['d0.save', 'd0.approve'], sourceHash, d0Hashes)
  assignInputHashes(['script.rewrite'], sourceHash, d0Hashes)
  assignInputHashes(['script.save', 'script.review', 'script.approve'], sourceHash, d0Hashes, scriptHash)
  assignInputHashes(['assets.extract'], scriptHash)
  assignInputHashes(['assets.edit', 'assets.resolve_identity'], scriptHash, assetStructure.structureHash)
  assignInputHashes(['assets.voice'], scriptHash, assetStructure.structureHash, voiceHashes)
  assignInputHashes(['assets.generate_images'], scriptHash, assetStructure.structureHash)
  assignInputHashes(['d1.generate', 'd1.repair'], scriptHash, d0Hashes, assetStructure.structureHash)
  assignInputHashes(['d1.save', 'd1.approve'], scriptHash, d0Hashes, assetStructure.structureHash, d1Hashes)
  assignInputHashes(['storyboard.plan'], scriptHash, d1Hashes, assetStructure.structureHash, planHashes)
  assignInputHashes(['storyboard.specialists'], planHashes, plan?.document.source.inputFingerprint)
  assignInputHashes(['storyboard.sound_plan'], planHashes, soundPlanHashes)
  assignInputHashes(['storyboard.approve_pair'], planHashes, soundPlanHashes, pairHashes)
  assignInputHashes(['storyboard.split'], planHashes, pairHashes)
  assignInputHashes(['storyboard.first_frames'], planHashes, assetStructure.structureHash)
  assignInputHashes(['storyboard.video_prompts'], planHashes, approvedPromptHashes)
  assignInputHashes(['storyboard.videos'], approvedPromptHashes, videoHashes)
  assignInputHashes(['storyboard.lines_prepare'], scriptHash)
  assignInputHashes(['storyboard.voice_assign'], scriptHash, voiceHashes, lineHashes)
  assignInputHashes(['storyboard.sound_generate'], scriptHash, voiceHashes, lineHashes)
  assignInputHashes(['storyboard.dub'], lineHashes, voiceHashes)
  assignInputHashes(['storyboard.mix'], videoHashes, lineHashes)
  assignInputHashes(['storyboard.subtitles'], lineHashes, deliveryHashes)
  assignInputHashes(['storyboard.edit'], videoHashes, deliveryHashes)
  assignInputHashes(['storyboard.export'], deliveryHashes)
  assignInputHashes(['storyboard.confirm'], deliveryHashes, confirmation.fileHash)

  const storyboardsCurrent = Boolean(pairCurrent && mappedComplete)
  const flow = episodeProductionFlow(episodeId)
  const activeStages = new Set(
    flow.records
      .filter(record => ACTIVE_TASK_STATUSES.has(String(record.status || '').toLowerCase()))
      .map(record => record.stage),
  )
  const activeNodes = new Set(flow.records
    .filter(record => ACTIVE_TASK_STATUSES.has(String(record.status || '').toLowerCase()))
    .map(recordNode)
    .filter((node): node is WorkflowNodeId => Boolean(node)))
  const running = (stage: WorkflowExecutionStageId, fallback: WorkflowNodeState): WorkflowNodeState =>
    activeRecoveryTarget?.executionStageId === stage
      ? 'recovering'
      : activeStages.has(stage) ? 'running' : fallback
  const nodeRunning = (node: WorkflowNodeId, fallback: WorkflowNodeState): WorkflowNodeState =>
    activeRecoveryTarget?.nodeId === node
      ? 'recovering'
      : activeNodes.has(node) ? 'running' : fallback

  const scriptArtifactStale = Boolean(scriptAdaptation && (
    scriptAdaptation.script_hash !== scriptHash
    || scriptAdaptation.d0_plan_id !== approvedD0?.id
    || scriptAdaptation.d0_hash !== approvedD0?.plan_hash
  ))
  const d0LatestCurrent = Boolean(
    d0Current
    && approvedD0
    && d0
    && d0.id === approvedD0.id
    && !d0.stale,
  )
  // 下游节点消费的是 approved baseline；最新草稿是否批准只影响 D0 节点自身的审批动作。
  const d0ApprovedCurrent = Boolean(d0Current && approvedD0 && !approvedD0.stale)
  const d1LatestCurrent = Boolean(
    d1Current
    && approvedD1
    && d1
    && d1.id === approvedD1.id
    && !d1.stale,
  )
  // 分镜页的 plan 行需要知道 D1 到底缺什么，才能给出可执行入口：
  // 没方案 / 方案没采用 / 剧本或 D0 变了。
  // 不存在「资产变了所以要去重生成」这种情况：资产是下游取参考图的依据，
  // 系统自动补齐资产是正常维护，不能让方案失效，也不该出现在阻断原因里。
  const d1Blocker: 'missing' | 'unapproved' | 'stale' | null = d1LatestCurrent
    ? null
    : !d1
      ? 'missing'
      : d1.status !== 'approved'
        ? 'unapproved'
        : 'stale'
  const executionStageStates: Record<WorkflowExecutionStageId, WorkflowNodeState> = {
    rewrite: running('rewrite', !source.trim()
      ? 'missing'
      : !d0Current
        ? d0 ? 'ready' : 'blocked'
        : scriptCurrent
          ? 'current'
          : script ? (scriptArtifactStale ? 'stale' : 'ready') : 'missing'),
    extract: running('extract', !scriptCurrent
      ? 'blocked'
      : extractionComplete ? 'current' : 'missing'),
    voices: running('voices', !assetsExtracted
      ? 'blocked'
      : voicesComplete ? 'current' : 'missing'),
    asset_images: running('asset_images', !assetsExtracted
      ? 'blocked'
      : assetImagesComplete ? 'complete' : 'ready'),
    storyboard_plan: running('storyboard_plan', !d1Current
      ? d1 ? 'stale' : 'blocked'
      : planCurrent && plan?.status === 'confirmed' ? 'current' : planCurrent ? 'ready' : 'missing'),
    sound_plan: running('sound_plan', !planCurrent
      ? soundPlan ? 'stale' : 'blocked'
      : soundPlanCurrent ? 'current' : soundPlan ? 'ready' : 'missing'),
    plan_pair: running('plan_pair', !soundPlanCurrent && !pairCurrent
      ? 'blocked'
      : pairCurrent ? 'current' : 'ready'),
    storyboards: running('storyboards', !pairCurrent
      ? 'blocked'
      : mappedComplete ? 'complete' : mappedShots.length ? 'ready' : 'missing'),
    video_prompts: running('video_prompts', !mappedComplete
      ? approvedPromptShots.length ? 'stale' : 'blocked'
      : promptsComplete ? 'complete' : 'ready'),
    videos: running('videos', !promptsComplete
      ? videoShots.length ? 'stale' : 'blocked'
      : videosComplete ? 'complete' : 'ready'),
    dub: running('dub', !soundPlanCurrent
      ? lineRows.length || takes.length ? 'stale' : 'blocked'
      : dubComplete ? 'complete' : 'ready'),
  }

  const nodeStates: Record<WorkflowNodeId, WorkflowNodeState> = {
    // sourceStale is a downstream-rebuild hint, not evidence that the stored
    // source itself is unavailable. A hash-matched approved D0 is current even
    // when a manual/source save left that flag set until automation finishes.
    source: !source.trim() ? 'missing' : 'current',
    d0: nodeRunning('d0', !source.trim()
      ? 'missing'
      : d0ApprovedCurrent
        ? 'current'
        : d0?.stale || episode.sourceStale
          ? 'stale'
          : d0
            ? d0.gate.errorCount > 0 ? 'blocked' : 'ready'
            : 'missing'),
    script: nodeRunning('script', !script
      ? d0Current ? 'missing' : 'blocked'
      : !d0Current
        ? 'stale'
        : scriptCurrent
          ? 'current'
          : scriptArtifactStale
            ? 'stale'
            : scriptAdaptation?.issues.some(issue => issue.severity === 'error')
              ? 'blocked'
              : scriptAdaptation ? 'ready' : 'draft'),
    assets: nodeRunning('assets', !scriptCurrent
      ? extractionComplete ? 'stale' : 'blocked'
      : !extractionComplete
        ? 'missing'
        : assetImagesComplete && voicesComplete ? 'complete' : 'ready'),
    d1: nodeRunning('d1', !scriptCurrent || !assetsExtracted
      ? approvedD1 || d1 ? 'stale' : 'blocked'
      : d1LatestCurrent
        ? 'current'
        : d1?.stale || (approvedD1 && !d1Current)
          ? 'stale'
          : d1
            ? d1.gate.errorCount > 0 ? 'blocked' : 'ready'
            : 'missing'),
    storyboard: nodeRunning('storyboard', !d1Current || !assetsExtracted
      ? plan ? 'stale' : 'blocked'
      : !plan
        ? 'missing'
        : plan.stale || !planCurrent
          ? 'stale'
          : pairCurrent
            ? storyboardsCurrent
              && firstFramesComplete
              && promptsComplete
              && videosComplete
              && linesComplete
              && voicesComplete
              && soundGenerated
              && mixComplete
              && subtitlesComplete
              && editComplete
              && exportComplete
              && deliveryConfirmed
              ? 'complete'
              : 'current'
            : plan.status === 'confirmed' && soundPlanCurrent ? 'ready' : 'draft'),
  }

  const recoveryActionForStoryboard = !planCurrent
    ? 'storyboard.plan'
    : !specialistsComplete && !specialistsAutoReleased
      ? 'storyboard.specialists'
      : !soundPlanCurrent
        ? 'storyboard.sound_plan'
        : !pairCurrent
          ? 'storyboard.approve_pair'
          : !mappedComplete
            ? 'storyboard.split'
        : !firstFramesComplete
          ? 'storyboard.first_frames'
            : !promptsComplete
              ? 'storyboard.video_prompts'
              : !videosComplete
                ? 'storyboard.videos'
            : !linesComplete
              ? 'storyboard.lines_prepare'
              : !voicesComplete
                ? 'storyboard.voice_assign'
                : !soundGenerated
                  ? 'storyboard.sound_generate'
                  : !dubComplete
                    ? 'storyboard.dub'
                    : !mixComplete
                      ? 'storyboard.mix'
                      : !subtitlesComplete
                        ? 'storyboard.subtitles'
                        : !editComplete
                          ? 'storyboard.edit'
                          : !exportComplete
                            ? 'storyboard.export'
                            : !deliveryConfirmed
                              ? 'storyboard.confirm'
                              : null
  const scriptHasErrors = Boolean(scriptAdaptation?.issues.some(issue => issue.severity === 'error'))
  const d0RecoveryAction = d0LatestCurrent
    ? null
    : !d0 || d0.stale || episode.sourceStale
      ? 'd0.generate'
      : d0.gate.errorCount > 0
        ? 'd0.repair'
        : 'd0.approve'
  const scriptRecoveryAction = scriptCurrent
    ? null
    : !script
      ? 'script.rewrite'
      : scriptArtifactStale
        ? 'script.rewrite'
        : scriptHasErrors
          ? 'script.review'
          : 'script.approve'
  const assetsRecoveryAction = !scriptCurrent
    ? null
    : !extractionComplete
      ? 'assets.extract'
      : !voicesComplete
        ? 'assets.voice'
        : !assetImagesComplete
          ? 'assets.generate_images'
          : null
  const d1RecoveryAction = d1LatestCurrent
    ? null
    : !d1 || d1.stale || !scriptCurrent || !assetsExtracted
      ? 'd1.generate'
      : d1.gate.errorCount > 0
        ? 'd1.repair'
        : 'd1.approve'
  const rewriteStageRecoveryAction = d0RecoveryAction || scriptRecoveryAction

  const storyboardContext = {
    hasD0Draft: Boolean(d0),
    hasD0: Boolean(approvedD0),
    d0Current: d0ApprovedCurrent,
    hasScript: Boolean(script),
    hasScriptDraft: Boolean(scriptAdaptation),
    scriptCurrent,
    hasAssets: assetRows.length > 0 || extractionComplete,
    assetsExtracted: Boolean(extractionComplete),
    hasD1Draft: Boolean(d1),
    d1Current: d1LatestCurrent,
    d1Blocker,
    hasPlan: Boolean(plan),
    planCurrent,
    specialistsComplete,
    specialistsAutoReleased,
    hasSoundPlan: soundPlanCurrent,
    pairCurrent,
    mappedComplete,
    firstFramesComplete,
    promptsComplete,
    anyPromptApproved: approvedPromptShots.length > 0,
    videosComplete,
    linesComplete,
    voicesAssigned: voicesComplete,
    soundGenerated,
    dubComplete,
    dubTextOnly,
    mixComplete,
    subtitlesComplete,
    editWritable,
    editComplete,
    exportComplete,
    deliveryConfirmed,
  }
  // 正在执行的子阶段：只认 flow.records 上真实标了 substage 的活跃任务。
  // 不用节点级 activeNodes —— 那会把 videos 出片/验收当成整个 storyboard 节点在跑，
  // 把互不依赖的 video_prompts 一起锁死（ep14 第三镜点「AI 生成」无反应）。
  const busySubstages = new Set<WorkflowSubstageId>(
    flow.records
      .filter(record => record.substage && ACTIVE_TASK_STATUSES.has(String(record.status || '').toLowerCase()))
      .map(record => record.substage as WorkflowSubstageId),
  )
  // 视频占用按镜算：出片是逐镜推进的，第 1 镜在跑不代表第 2 镜不能发。
  // 只认真正在出片的 video 任务；验收（vision.call）读的是已出片成片，不占用出片入口。
  const busyVideoShots = db.select({ storyboardId: schema.sysTask.storyboardId })
    .from(schema.sysTask)
    .where(and(
      eq(schema.sysTask.episodeId, episodeId),
      eq(schema.sysTask.type, 'video'),
      inArray(schema.sysTask.status, [...ACTIVE_TASK_STATUSES]),
    ))
    .all()
    .map(row => Number(row.storyboardId))
    .filter(id => Number.isInteger(id) && id > 0)
  const storyboardDependenciesReady = DEPENDENCIES.storyboard
    .every(dependency => dependencyAccepted(dependency, nodeStates[dependency]))
  const substageActions = withInputFingerprints(storyboardSubstageActions(
    nodeStates.storyboard,
    storyboardDependenciesReady,
    { ...storyboardContext, busySubstages, busyVideoShots },
  ), actionInputHashes)
  const substageState = (
    complete: boolean,
    available: boolean,
    hasArtifact = false,
    running = false,
  ): WorkflowNodeState => complete
    ? 'complete'
    : running
      ? 'running'
      : available
        ? 'ready'
        : hasArtifact
          ? 'stale'
          : 'blocked'
  const substageStates: Record<WorkflowSubstageId, WorkflowNodeState> = {
    plan: substageState(planCurrent, Boolean(d1Current), Boolean(plan)),
    specialists: substageState(specialistsComplete, planCurrent, requirements.length > 0),
    sound_plan: substageState(soundPlanCurrent, planCurrent, Boolean(soundPlan)),
    approve_pair: substageState(pairCurrent, soundPlanCurrent, pairReviewsExist(plan?.id, plan?.version)),
    split: substageState(mappedComplete, pairCurrent, validMappings.length > 0 || activeShots.length > 0),
    first_frames: substageState(firstFramesComplete, mappedComplete, activeShots.some(shot => Boolean(shot.firstFrameImage))),
    video_prompts: substageState(promptsComplete, mappedComplete && firstFramesComplete, approvedPromptShots.length > 0),
    videos: substageState(videosComplete, promptsComplete, videoShots.length > 0 || videoTasks.length > 0),
    lines_prepare: substageState(linesComplete, mappedComplete, lineRows.length > 0),
    voice_assign: substageState(voicesComplete, linesComplete, voices.length > 0),
    sound_generate: substageState(soundGenerated, linesComplete && voicesComplete, readyTakes.length > 0),
    dub: substageState(dubComplete, soundGenerated, validDialogueLines.length > 0),
    mix: substageState(mixComplete, videosComplete && dubComplete, Boolean(mixRevision)),
    subtitles: substageState(subtitlesComplete, mixComplete, Boolean(delivery.sources.current_subtitle_hash)),
    edit: substageState(editComplete, mixComplete && subtitlesComplete, Boolean(editRevision)),
    export: substageState(exportComplete, editComplete, Boolean(currentExport)),
    confirm: substageState(deliveryConfirmed, exportComplete && Boolean(confirmation.fileHash), Boolean(confirmation.event)),
  }
  const substageActionIds: Record<WorkflowSubstageId, string> = {
    plan: 'storyboard.plan',
    specialists: 'storyboard.specialists',
    sound_plan: 'storyboard.sound_plan',
    approve_pair: 'storyboard.approve_pair',
    split: 'storyboard.split',
    first_frames: 'storyboard.first_frames',
    video_prompts: 'storyboard.video_prompts',
    videos: 'storyboard.videos',
    lines_prepare: 'storyboard.lines_prepare',
    voice_assign: 'storyboard.voice_assign',
    sound_generate: 'storyboard.sound_generate',
    dub: 'storyboard.dub',
    mix: 'storyboard.mix',
    subtitles: 'storyboard.subtitles',
    edit: 'storyboard.edit',
    export: 'storyboard.export',
    confirm: 'storyboard.confirm',
  }
  const substageRecordStages: Record<WorkflowSubstageId, WorkflowExecutionStageId> = {
    plan: 'storyboard_plan',
    specialists: 'storyboard_plan',
    sound_plan: 'sound_plan',
    approve_pair: 'plan_pair',
    split: 'storyboards',
    first_frames: 'storyboards',
    video_prompts: 'video_prompts',
    videos: 'videos',
    lines_prepare: 'dub',
    voice_assign: 'voices',
    sound_generate: 'dub',
    dub: 'dub',
    mix: 'dub',
    subtitles: 'dub',
    edit: 'dub',
    export: 'dub',
    confirm: 'dub',
  }
  const substageSummary: Record<WorkflowSubstageId, Record<string, string | number | boolean | null>> = {
    plan: { shots: planShotCount, planCurrent, pairCurrent },
    specialists: { requirements: requirements.length, submissions: submissions.length, complete: specialistsComplete },
    sound_plan: { id: soundPlan?.id || null, version: soundPlan?.version || null, approved: soundPlanCurrent },
    approve_pair: { id: pair?.id || null, approved: pairCurrent },
    split: { planned: planShotCount, mapped: mappedPlanShotIds.size },
    first_frames: {
      shots: firstFrameRequiredShots.length,
      ready: firstFrameReadyShots.length,
      exempt: mappedShots.length - firstFrameRequiredShots.length,
    },
    video_prompts: { shots: planShotCount, approved: approvedPromptShots.length },
    videos: { shots: planShotCount, ready: videoShots.length, failed: videoTasks.filter(task => task.status === 'failed').length },
    lines_prepare: { expected: dialogueCount, rows: lineRows.length, prepared: preparedLines.length },
    voice_assign: { speakers: speakers.size, voices: voices.length, complete: voicesComplete },
    sound_generate: { expected: dialogueCount, readyTakes: readyTakes.length, covered: coveredDialogueCount },
    dub: { expected: dialogueCount, adopted: adoptedDialogueCount },
    mix: { completed: mixComplete },
    subtitles: { completed: subtitlesComplete },
    edit: { projectId: episode.editProjectId || null, revisionId: editRevisionId, completed: editComplete },
    export: {
      currentExportId,
      completed: exportComplete,
      filmId: currentFilmId,
      staleReasons: JSON.stringify(currentExport?.stale_reasons || []),
    },
    confirm: { filmId: currentFilmId, confirmed: deliveryConfirmed, fileHash: confirmation.fileHash },
  }
  const storyboardSubstages: WorkflowSubstage[] = WORKFLOW_SUBSTAGE_ORDER.map(id => {
    const roles = SUBSTAGE_ROLES[id]
    const actionId = substageActionIds[id]
    const actionRow = substageActions.find(row => row.id === actionId) || null
    // 显式放行：系统自修一次仍失败的 AI 自产步骤，按当前输入指纹放行，流程继续。
    // key 用 actionId，与自动化循环登记时一致（同一动作在多个投影面统一识别）。
    const autoRelease = actionIsAutoReleased(autoReleases, actionId, actionRow?.inputFingerprint || null)
    const rawState = activeRecoveryTarget?.substageId === id ? 'recovering' : substageStates[id]
    const state: WorkflowNodeState = autoRelease
      ? ['current', 'complete'].includes(rawState) ? rawState : 'complete'
      : rawState
    const recoveryNeeded = ['missing', 'stale', 'blocked', 'recovering'].includes(state)
    const stage = substageRecordStages[id]
    const blockedReason = actionRow?.reason || '等待本步骤依赖恢复到当前版本'
    const work = workFromRecords(flow.records, state, roles[0] || null, stage, undefined, id)
    const attempts = failedAttemptsForCurrentInput(
      recordsForAction(flow.records, actionId),
      actionId,
      actionInputHashes,
      recoveryRuns,
      actionRow?.inputFingerprint || null,
    )
    const active = flow.records.some(record => record.substage === id
      && ACTIVE_TASK_STATUSES.has(String(record.status || '').toLowerCase()))
      || activeRecoveryTarget?.substageId === id
    const recoveryReady = Boolean(actionRow?.enabled) && state !== 'running'
    return {
      id,
      nodeId: 'storyboard',
      state,
      possibleStates: [...SUBSTAGE_STATE_OPTIONS[id]],
      version: (substageSummary[id].version as string | number | null | undefined) ?? null,
      currentId: (substageSummary[id].id as number | null | undefined) ?? null,
      currentHash: id === 'confirm' ? String(confirmation.fileHash || '') || null : null,
      producerRoles: roles,
      currentRole: work.role,
      dependencies: SUBSTAGE_DEPENDENCIES[id],
      invalidation: id === 'confirm' ? [] : [...SUBSTAGE_INVALIDATION[id]],
      result: work,
      actions: actionRow ? [actionRow] : [],
      recovery: withAutoRelease(workflowRecovery(
        recoveryNeeded,
        actionId,
        recoveryNeeded
          ? recoveryReady
            ? '上游已就绪，可在本页原地重建；旧版本只保留为历史'
            : blockedReason
          : null,
        attempts,
        active,
        id !== 'confirm',
        id === 'confirm'
          ? 'needs_user_input'
          : undefined,
        recoveryReady,
      ), autoRelease),
      summary: substageSummary[id],
    }
  })

  const nodes = {} as Record<WorkflowNodeId, WorkflowNode>
  for (const id of WORKFLOW_NODE_ORDER) {
    const state = nodeStates[id]
    const dependenciesReady = DEPENDENCIES[id].every(dependency => dependencyAccepted(dependency, nodeStates[dependency]))
    const fallbackRole = PRODUCER_ROLES[id][0] || null
    const work = workFromRecords(flow.records, state, fallbackRole, undefined, id)
    let currentId: number | null = null
    let version: string | number | null = null
    let currentHash: string | null = null
    let summary: Record<string, string | number | boolean | null> = {}
    if (id === 'source') {
      version = source.trim() ? sourceHash.slice(0, 12) : null
      currentHash = source.trim() ? sourceHash : null
      summary = { chars: source.replace(/\s/g, '').length, sourceStale: Boolean(episode.sourceStale) }
    } else if (id === 'd0') {
      const effectiveD0 = d0LatestCurrent ? approvedD0 : d0 || approvedD0
      currentId = effectiveD0?.id || null
      version = effectiveD0?.version || null
      currentHash = effectiveD0?.plan_hash || null
      summary = {
        status: effectiveD0?.status || null,
        gateErrors: effectiveD0?.gate.errorCount ?? null,
        sourcePlanId: effectiveD0?.source_plan_id ?? null,
        latestId: d0?.id || null,
        latestStatus: d0?.status || null,
        latestGateErrors: d0?.gate.errorCount ?? null,
        approvedId: approvedD0?.id || null,
        approvedVersion: approvedD0?.version || null,
      }
    } else if (id === 'script') {
      currentId = scriptAdaptation?.id || null
      version = scriptAdaptation?.version || null
      currentHash = scriptHash
      summary = {
        chars: script.replace(/\s/g, '').length,
        status: scriptAdaptation?.status || null,
        d0PlanId: scriptAdaptation?.d0_plan_id || null,
        d0Version: scriptAdaptation?.d0_plan_version || null,
        gateErrors: scriptAdaptation?.gate.errorCount ?? null,
        speakers: speakers.size,
        segments: segmentKeys.length,
      }
    } else if (id === 'assets') {
      version = extractionStates.filter(row => row.complete).length
      summary = {
        total: assetRows.length,
        ready: assetReady,
        visualTotal: visualAssets.length,
        extractionComplete,
        imagesComplete: assetImagesComplete,
        segmentCount: Math.max(1, segmentKeys.length),
        currentCategories: extractionStates.filter(row => row.complete).length,
        receiptCategories: extractionTargets.length,
        // 缺哪几类直接点名（逗号分隔），前端不再只显示"1/6"让用户自己猜。
        missingCategories: extractionStates.filter(row => !row.complete).map(row => row.target).join(','),
        voiceTotal: requiredVoiceCharacters.length,
        voiceReady: requiredVoiceCharacters.filter(character =>
          voices.some(voice => voice.scope === 'character' && voice.characterId === character.id && Boolean(voice.voicePrompt))).length,
        voicesComplete,
        structureHash: assetStructure.structureHash.slice(0, 12),
        ...assetCategories,
      }
    } else if (id === 'd1') {
      const effectiveD1 = d1LatestCurrent ? approvedD1 : d1 || approvedD1
      currentId = effectiveD1?.id || null
      version = effectiveD1?.version || null
      currentHash = effectiveD1?.plan_hash || null
      summary = {
        status: effectiveD1?.status || null,
        gateErrors: effectiveD1?.gate.errorCount ?? null,
        d0PlanId: effectiveD1?.source_plan_id ?? null,
        d0Version: effectiveD1?.source_plan_version ?? null,
        scriptHash: String(effectiveD1?.source_hash || '').slice(0, 12) || null,
        assetStructureCurrent,
        latestId: d1?.id || null,
        latestStatus: d1?.status || null,
        latestGateErrors: d1?.gate.errorCount ?? null,
        approvedId: approvedD1?.id || null,
        approvedVersion: approvedD1?.version || null,
        // 段级拍摄方案覆盖了哪些剧本段（逗号分隔）：界面据此决定「生成」还是「只补缺的段」，
        // 避免已有方案时再点一次把全部段重跑一遍（每段两次 AI 调用）。
        segmentLabels: (() => {
          const plans = (approvedD1?.document?.plan as Record<string, any> | undefined)?.segmentPlans
          if (!Array.isArray(plans)) return ''
          return [...new Set(plans
            .map(item => String(item?.segmentLabel || '').trim())
            .filter(Boolean))].join(',')
        })(),
        // 本集剧本段总数：与 segmentLabels 比对就知道还缺几段，界面据此决定要不要出按钮。
        segmentTotal: (() => {
          try {
            const script = String(episode.scriptContent || '').trim()
            if (!script) return 0
            const characters = db.select({ id: schema.characters.id, name: schema.characters.name })
              .from(schema.characters)
              .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt)))
              .all()
            const props = db.select({ id: schema.props.id, name: schema.props.name })
              .from(schema.props)
              .where(and(eq(schema.props.dramaId, episode.dramaId), isNull(schema.props.deletedAt)))
              .all()
            return buildBeatSheet({
              script, characters, props,
              sceneGroups: captureCanonicalSceneGroups(episode.dramaId),
              sceneContracts: captureSceneContractMap(episode.dramaId),
            }).scenes.length
          } catch {
            return 0
          }
        })(),
        // 上一次生成失败时把原因带出来：否则按钮转十几分钟后又变回"未生成"，
        // 用户不知道是超时、模型没调工具还是校验没过。
        lastError: (() => {
          const row = db.select().from(schema.appSettings)
            .where(eq(schema.appSettings.key, `crew.director.failure.${episodeId}.production`)).get()
          if (!row?.value) return null
          try { return String(JSON.parse(row.value).message || '').slice(0, 300) || null } catch { return null }
        })(),
        // 段级拍摄方案上一次没补齐的原因：自动链路失败时不能让用户只看到「还没生成」，
        // 要点名是哪一段、是超时还是校验没过。
        segmentError: (() => {
          const row = db.select().from(schema.appSettings)
            .where(eq(schema.appSettings.key, `crew.director.segment.${episodeId}`)).get()
          if (!row?.value) return null
          try { return String(JSON.parse(row.value).message || '').slice(0, 300) || null } catch { return null }
        })(),
        // 兜底交付说明：AI 没交付时服务端会按 D0 生成基础版，界面要说清来源，
        // 否则用户会把结构化基础版当成 AI 的完整导演调度。
        deliveryMode: (() => {
          const row = db.select().from(schema.appSettings)
            .where(eq(schema.appSettings.key, `crew.director.delivery.${episodeId}.production`)).get()
          if (!row?.value) return null
          try { return String(JSON.parse(row.value).mode || '') || null } catch { return null }
        })(),
        deliveryNote: (() => {
          const row = db.select().from(schema.appSettings)
            .where(eq(schema.appSettings.key, `crew.director.delivery.${episodeId}.production`)).get()
          if (!row?.value) return null
          try { return String(JSON.parse(row.value).note || '').slice(0, 400) || null } catch { return null }
        })(),
      }
    } else {
      currentId = plan?.id || null
      version = plan?.version || null
      currentHash = plan?.document.source.inputFingerprint || plan?.document.source.scriptHash || null
      summary = {
        planStatus: plan?.status || null,
        shots: planShotCount,
        mapped: mappedPlanShotIds.size,
        specialistsComplete,
        soundPlanId: soundPlan?.id || pair?.soundPlanId || null,
        soundPlanVersion: soundPlan?.version || pair?.soundPlanVersion || null,
        soundPlanStatus: soundPlan?.status || null,
        pairReviewId: pair?.id || null,
        pairReviewStatus: pair?.status || null,
        pairApproved: pairCurrent,
        approvedPromptCount: approvedPromptShots.length,
        firstFrameCount: activeShots.filter(shot => Boolean(shot.firstFrameImage)).length,
        videoCount: videoShots.length,
        dubLines: lineRows.length,
        currentDubLines: validDialogueLines.length,
        coveredDialogueCount,
        readyTakes: readyTakes.length,
        linesComplete,
        voicesComplete,
        soundGenerated,
        mixComplete,
        subtitlesComplete,
        editComplete,
        exportComplete,
        deliveryConfirmed,
        currentFilmId,
      }
    }
    // missing 是正常起点（还没生产），不是“需要恢复”。只有产出存在但不对版，
    // 或正在重建时才提示恢复，否则新节点会一直挂着“等待上游恢复”的假故障。
    const recoveryNeeded = ['stale', 'blocked', 'recovering'].includes(state)
    // 上游卡点若是“等人做一步”，直接把那一步写清楚，别让用户猜“等待上游恢复”是什么。
    const upstreamHint = id === 'assets' && !scriptCurrent
      ? '当前剧本还没有发布：先发布当前剧本，资产提取会自动解锁'
      : id === 'd1' && (!scriptCurrent || !assetsExtracted)
        ? '需先发布当前剧本并完成六类资产提取，之后即可生成导演拍摄方案'
        : null
    const recoveryAction = id === 'source'
      ? null
      : id === 'd0'
        ? d0RecoveryAction
        : id === 'script'
          ? scriptRecoveryAction
          : id === 'assets'
            ? assetsRecoveryAction
            : id === 'd1'
              ? d1RecoveryAction
              : recoveryActionForStoryboard
    const recoveryAttempts = recoveryAction
      ? failedAttemptsForCurrentInput(
          recordsForAction(flow.records, recoveryAction),
          recoveryAction,
          actionInputHashes,
          recoveryRuns,
          inputFingerprint(actionInputHashes.get(recoveryAction)),
        )
      : 0
    const context = id === 'storyboard'
      ? storyboardContext
      : {
          hasD0Draft: Boolean(d0),
          hasD0: Boolean(approvedD0),
          d0Current: id === 'd0' ? d0LatestCurrent : d0ApprovedCurrent,
          hasScript: Boolean(script),
          hasScriptDraft: Boolean(scriptAdaptation),
          scriptCurrent,
          hasAssets: assetRows.length > 0 || extractionComplete,
          assetsExtracted: Boolean(extractionComplete),
          hasD1Draft: Boolean(d1),
          d1Current: d1LatestCurrent,
          hasPlan: Boolean(plan),
          planCurrent,
          specialistsComplete,
          hasSoundPlan: soundPlanCurrent,
          pairCurrent,
          mappedComplete,
          firstFramesComplete,
          promptsComplete,
          anyPromptApproved: approvedPromptShots.length > 0,
          videosComplete,
          linesComplete,
          voicesAssigned: voicesComplete,
          soundGenerated,
          dubComplete,
          dubTextOnly,
          mixComplete,
          subtitlesComplete,
          editWritable,
          editComplete,
          exportComplete,
          deliveryConfirmed,
        }
    const actions = id === 'storyboard'
      ? []
      : withInputFingerprints(pageActions(id, state, dependenciesReady, context), actionInputHashes)
    const recoveryActionRow = recoveryAction
      ? actions.find(item => item.id === recoveryAction)
        || storyboardSubstages.flatMap(substage => substage.actions).find(item => item.id === recoveryAction)
      : null
    const recoveryReady = Boolean(recoveryAction && (recoveryActionRow?.enabled ?? dependenciesReady))
    nodes[id] = {
      id,
      state,
      possibleStates: [...PAGE_STATE_OPTIONS[id]],
      version,
      currentId,
      currentHash,
      producerRoles: PRODUCER_ROLES[id],
      currentRole: work.role,
      dependencies: DEPENDENCIES[id],
      invalidation: PAGE_DOWNSTREAM[id],
      result: work,
      actions,
      recovery: workflowRecovery(
        recoveryNeeded,
        recoveryAction,
        recoveryNeeded
          ? recoveryReady
            ? '上游已就绪，可直接重建当前对象；旧版本保留但不会再被下游消费'
            : id === 'source'
              ? '原文需要用户提供，无法由岗位 AI 自动补造'
              : upstreamHint || '等待上游恢复到当前版本后自动解锁原地重建'
          : null,
        recoveryAttempts,
        activeRecoveryTarget?.nodeId === id,
        Boolean(recoveryReady),
        id === 'source' && recoveryNeeded ? 'needs_user_input' : upstreamHint ? 'needs_user_input' : undefined,
        recoveryReady,
      ),
      summary,
      substages: id === 'storyboard' ? storyboardSubstages : [],
    }
  }

  const executionStages = WORKFLOW_EXECUTION_ORDER.map(id => {
    const stageActionForRelease = id === 'rewrite'
      ? rewriteStageRecoveryAction
      : id === 'extract'
        ? 'assets.extract'
        : id === 'voices'
          ? assetsExtracted ? 'assets.voice' : 'assets.extract'
          : id === 'asset_images'
            ? assetsExtracted ? 'assets.generate_images' : 'assets.extract'
            : id === 'storyboard_plan'
              ? d1RecoveryAction || 'storyboard.plan'
              : recoveryActionForStoryboard
    const stageReleaseFingerprint = stageActionForRelease
      ? inputFingerprint(actionInputHashes.get(stageActionForRelease))
      : null
    const stageAutoRelease = actionIsAutoReleased(autoReleases, stageActionForRelease || '', stageReleaseFingerprint)
    const rawState = executionStageStates[id]
    const state: WorkflowNodeState = stageAutoRelease
      ? ['current', 'complete'].includes(rawState) ? rawState : 'complete'
      : rawState
    const roles = EXECUTION_ROLES[id]
    const work = workFromRecords(flow.records, state, roles[0] || null, id)
    const blockedReason = rawState === 'blocked'
      ? id === 'rewrite' ? '请先保存原文并完成导演剧本方案'
        : id === 'extract' ? '请先发布当前剧本'
          : id === 'voices' || id === 'asset_images' ? '请先完成当前剧本全部场次的六类资产提取'
            : id === 'storyboard_plan' ? '请先批准当前导演拍摄方案，并完成当前资产与剧本依赖'
              : id === 'sound_plan' ? '请先生成当前有效的分镜计划'
                : id === 'plan_pair' ? '请先完成分镜计划与同版声音计划'
                  : id === 'storyboards' ? '只有获批同版计划对可以落镜'
                    : id === 'video_prompts' ? '请先完成全部计划镜落镜'
                      : id === 'videos' ? '请先审定全部视频提示词'
                        : '请先完成当前声音计划、台词准备、音色分配和录音候选'
      : null
    const stageAction = id === 'rewrite'
      ? rewriteStageRecoveryAction
      : id === 'extract'
        ? 'assets.extract'
        : id === 'voices'
          ? assetsExtracted ? 'assets.voice' : 'assets.extract'
          : id === 'asset_images'
            ? assetsExtracted ? 'assets.generate_images' : 'assets.extract'
            : id === 'storyboard_plan'
              ? d1RecoveryAction || 'storyboard.plan'
              : recoveryActionForStoryboard
    const actionSubstage = WORKFLOW_SUBSTAGE_ORDER.find(substageId => substageActionIds[substageId] === stageAction)
    const actionRecords = stageAction?.startsWith('storyboard.')
      ? flow.records.filter(record => record.substage === actionSubstage)
      : stageAction === 'd0.generate'
        ? flow.records.filter(record => recordNode(record) === 'd0')
        : stageAction === 'script.rewrite'
          ? flow.records.filter(record => recordNode(record) === 'script')
          : stageAction === 'assets.extract'
            ? flow.records.filter(record => record.stage === 'extract')
            : stageAction === 'assets.voice'
              ? flow.records.filter(record => record.stage === 'voices')
              : stageAction === 'assets.generate_images'
                ? flow.records.filter(record => record.stage === 'asset_images')
                : stageAction === 'd1.generate'
                  ? flow.records.filter(record => recordNode(record) === 'd1')
                  : []
    const stageFingerprint = stageAction
      ? inputFingerprint(actionInputHashes.get(stageAction))
      : null
    const attempts = stageAction
      ? failedAttemptsForCurrentInput(
          actionRecords,
          stageAction,
          actionInputHashes,
          recoveryRuns,
          stageFingerprint,
        )
      : 0
    const needsRecovery = ['missing', 'stale', 'blocked', 'recovering'].includes(state)
    const stageRecovering = activeRecoveryTarget?.executionStageId === id
    const stageActionRow = Object.values(nodes)
      .flatMap(node => [
        ...node.actions,
        ...(node.substages || []).flatMap(substage => substage.actions),
      ])
      .find(item => item.id === stageAction)
    const stageRecoveryReady = needsRecovery
      && Boolean(stageActionRow?.enabled)
      && !activeStages.has(id)
      && !stageRecovering
    return {
      id,
      state,
      possibleStates: [...EXECUTION_STATE_OPTIONS[id]],
      producerRoles: roles,
      currentRole: work.role,
      result: work,
      blockedReason,
      recovery: withAutoRelease(workflowRecovery(
        needsRecovery,
        stageAction,
        needsRecovery
          ? stageRecoveryReady
            ? '可在当前阶段原地自动重建，不新建替代流程'
            : stageActionRow?.reason || blockedReason || '等待上游恢复'
          : null,
        attempts,
        stageRecovering,
        true,
        undefined,
        stageRecoveryReady,
      ), stageAutoRelease),
      summary: {
        requiredRole: roles[0] || null,
        active: activeStages.has(id) || stageRecovering,
        ...(stageAutoRelease ? { autoReleased: true, releaseReason: stageAutoRelease.reason } : {}),
      },
    } satisfies WorkflowExecutionStage
  })

  const unfinishedNodeIndex = WORKFLOW_NODE_ORDER.findIndex(id => !['current', 'complete'].includes(nodes[id].state))
  const currentIndex = unfinishedNodeIndex >= 0 ? unfinishedNodeIndex : WORKFLOW_NODE_ORDER.length - 1
  const executionCurrentIndex = executionStages.findIndex(stage => !['current', 'complete'].includes(stage.state))
  return {
    episode_id: episodeId,
    generated_at: new Date().toISOString(),
    nodeOrder: [...WORKFLOW_NODE_ORDER],
    executionOrder: [...WORKFLOW_EXECUTION_ORDER],
    nodes,
    executionStages,
    pageOrder: [...WORKFLOW_NODE_ORDER],
    substageOrder: [...WORKFLOW_SUBSTAGE_ORDER],
    stateOrder: [...WORKFLOW_STATE_ORDER],
    stateMachine: {
      pages: Object.fromEntries(WORKFLOW_NODE_ORDER.map(id => [id, {
        possibleStates: [...PAGE_STATE_OPTIONS[id]],
        actionIds: Object.values(nodes)
          .filter(node => node.id === id)
          .flatMap(node => [
            ...node.actions.map(item => item.id),
            ...(node.substages || []).flatMap(substage => substage.actions.map(item => item.id)),
          ]),
        invalidates: [...PAGE_DOWNSTREAM[id]],
        autoRecovery: id !== 'source',
        recoveryOwner: id === 'source' ? 'user' : 'crew_automation',
      }])),
      executionStages: Object.fromEntries(executionStages.map(stage => [stage.id, {
        possibleStates: [...EXECUTION_STATE_OPTIONS[stage.id]],
        producerRoles: [...stage.producerRoles],
      }])),
      substages: Object.fromEntries(storyboardSubstages.map(stage => [stage.id, {
        possibleStates: [...SUBSTAGE_STATE_OPTIONS[stage.id]],
        actionIds: stage.actions.map(item => item.id),
        dependencies: [...stage.dependencies],
        invalidates: [...stage.invalidation],
        recoveryOwner: stage.id === 'confirm' ? 'user' : 'crew_automation',
      }])),
    },
    current_page: WORKFLOW_NODE_ORDER[currentIndex],
    current_node: WORKFLOW_NODE_ORDER[currentIndex],
    current_stage: WORKFLOW_EXECUTION_ORDER[
      executionCurrentIndex >= 0 ? executionCurrentIndex : WORKFLOW_EXECUTION_ORDER.length - 1
    ],
    current_substage: storyboardSubstages.find(stage => !['current', 'complete'].includes(stage.state))?.id || 'confirm',
    summary: {
      current: WORKFLOW_NODE_ORDER.filter(id => nodes[id].state === 'current').length,
      complete: WORKFLOW_NODE_ORDER.filter(id => nodes[id].state === 'complete').length,
      running: WORKFLOW_NODE_ORDER.filter(id => nodes[id].state === 'running').length,
      recoverable: WORKFLOW_NODE_ORDER.filter(id => nodes[id].recovery.status === 'ready').length,
      blocked: WORKFLOW_NODE_ORDER.filter(id => ['blocked', 'stale'].includes(nodes[id].state)).length,
      executionCurrent: executionStages.filter(stage => stage.state === 'current').length,
      executionComplete: executionStages.filter(stage => stage.state === 'complete').length,
    },
    invalidationMatrix: PAGE_DOWNSTREAM,
  }
}

export async function assertWorkflowActionEnabled(episodeId: number, actionId: string) {
  const state = await episodeWorkflowState(episodeId)
  const actionRow = Object.values(state.nodes)
    .flatMap(node => [
      ...node.actions,
      ...(node.substages || []).flatMap(substage => substage.actions),
    ])
    .find(item => item.id === actionId)
  if (!actionRow) throw new WorkflowActionBlockedError(`当前页面没有可执行动作：${actionId}`)
  if (!actionRow.enabled) throw new WorkflowActionBlockedError(actionRow.reason || `当前状态不允许执行：${actionId}`)
  return state
}

/**
 * 子操作放行：只要求输入合同就绪，不要求节点空闲。
 * 正在执行的步骤必须能持续创建自己的子任务（建任务、写混音、导出），
 * 用 enabled 判定会让动作把自己锁死。并发安全由各操作自己的幂等与任务态保证。
 */
export async function assertWorkflowActionReady(episodeId: number, actionId: string) {
  const state = await episodeWorkflowState(episodeId)
  const actionRow = Object.values(state.nodes)
    .flatMap(node => [
      ...node.actions,
      ...(node.substages || []).flatMap(substage => substage.actions),
    ])
    .find(item => item.id === actionId)
  if (!actionRow) throw new WorkflowActionBlockedError(`当前页面没有可执行动作：${actionId}`)
  if (!actionRow.ready) throw new WorkflowActionBlockedError(actionRow.reason || `当前输入还不满足：${actionId}`)
  return state
}
