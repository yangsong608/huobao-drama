/**
 * D0/D1 导演预演契约、版本和批准。
 *
 * D0 在剧本之前，D1 在分镜之前；两者共用 storyboard_v2_plans 计划信封，
 * 但各占不可变阶段行。AI 只能保存 draft，批准必须走人工 approve。
 */
import { createHash } from 'node:crypto'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import type { DirectorPlanContextVersions } from './director-plan-context.js'
import {
  currentDirectorAssetVersions,
  episodeDirectorAssetVersions,
} from './director-asset-versions.js'
import { parseDirectorShotHints } from './director-shot-hints.js'
import { formatEpisodeIntent, normalizeDirectorPlanIntent } from './director-plan-intent.js'
import { normalizeDirectorPlanSpace } from './director-plan-space.js'
import { normalizeDirectorDerivations, type DirectorPlanDerivation } from './director-plan-derivations.js'
import { normalizeDirectorActionChains } from './director-plan-action-chains.js'
import { normalizeSegmentPlans, validateSegmentPlans } from './director-segment-plan.js'
import { buildBeatSheet } from './beat-shot-plan.js'
import { captureSceneContractMap } from './scene-contract.js'
import { captureCanonicalSceneGroups } from './scene-canonical.js'
import { CONTINUITY_STATE_FIELDS, normalizeDirectorContinuityStates, type DirectorShotContinuity } from './director-plan-continuity.js'
import { autofixDirectorPlan } from './director-plan-autofix.js'
import { alignDirectorSourceReferences, sourceReferenceCorrectionAllowed, sourceReferenceValid } from './director-source-references.js'

export type DirectorPlanStage = 'preproduction' | 'production'
export type DirectorPlanIssueSeverity = 'error' | 'warning'

export const DIRECTOR_PLAN_SCHEMA_VERSION = 1

export interface DirectorPlanIssue {
  ruleId: string
  severity: DirectorPlanIssueSeverity
  message: string
  evidence: string
  action: string
}

export interface DirectorPlanGate {
  passed: boolean
  errorCount: number
  warningCount: number
}

export interface DirectorPlanValidation {
  issues: DirectorPlanIssue[]
  gate: DirectorPlanGate
}

export interface DirectorPlanDocument {
  schemaVersion: number
  kind: 'director'
  stage: DirectorPlanStage
  source: {
    kind: 'raw_content' | 'formatted_script'
    hash: string
    snapshot?: string
    episodeId: number
    dramaId: number
    sourcePlanId?: number
    sourcePlanVersion?: number
    d0Hash?: string
  }
  context: DirectorPlanContextVersions
  plan: Record<string, any>
  gates: DirectorPlanValidation
  createdBy?: string
  lastChange?: { reason?: string; createdBy?: string; at: string }
}

export interface DirectorPlanView {
  id: number
  episode_id: number
  /** 剧集序号，用于把 EPnn-SCnn 限定在本集命名空间内。 */
  episode_number: number | null
  drama_id: number
  plan_kind: 'director'
  stage: DirectorPlanStage
  family_id: number | null
  version: number
  status: string
  stale: boolean
  source_plan_id: number | null
  source_plan_version: number | null
  source_kind: string
  source_hash: string
  plan_hash: string
  d0_hash: string | null
  schema_version: number
  skill_versions: DirectorPlanContextVersions['skills'] | null
  knowledge_versions: DirectorPlanContextVersions['knowledge'] | null
  asset_versions: DirectorPlanContextVersions['assets'] | null
  document: DirectorPlanDocument
  issues: DirectorPlanIssue[]
  gate: DirectorPlanGate
  approved_by: string | null
  approved_at: string | null
  approval_note: string | null
  created_at: string
  updated_at: string
}

export interface CreateDirectorPlanInput {
  expectedInputFingerprint?: string
  episodeId: number
  stage: DirectorPlanStage
  plan: Record<string, any>
  sourceKind?: 'raw_content' | 'formatted_script'
  sourcePlanId?: number
  createdBy?: string
  context?: DirectorPlanContextVersions
}

export interface DirectorPlanValidationOptions {
  sourceLength?: number
  sourceText?: string
  knownCharacters?: string[]
  d0Plan?: Record<string, any> | null
  d0SourceText?: string
  /**
   * 段内应有的剧本节拍（段标签 → BeatSheet 的 beatId 列表）。
   * D1 带 segmentPlans 时用它校验「段内节拍不重不漏」；不给则跳过覆盖核对。
   */
  segmentBeats?: Map<string, string[]>
  /** 节拍 ID → 估算秒数；用于校验 D1 单镜不得超过时长上限。 */
  segmentBeatSeconds?: Map<string, number>
  /** 本集道具资产名；用于校验 propsOnScreen 是否指向真实资产。 */
  segmentProps?: string[]
}

type AnyRecord = Record<string, any>

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function record(value: unknown): AnyRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AnyRecord : null
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    const input = value as AnyRecord
    return Object.keys(input).sort().reduce<AnyRecord>((result, key) => {
      result[key] = canonical(input[key])
      return result
    }, {})
  }
  return value
}

export function directorPlanHash(plan: Record<string, any>): string {
  return sha256(JSON.stringify(canonical(plan)))
}

function sourceRefs(value: unknown): any[] {
  return array(value).filter(item => record(item))
}

function hasSourceEvidence(ref: AnyRecord): boolean {
  const hasText = Boolean(text(ref.text))
  const hasStart = Number.isInteger(ref.start)
  const hasEnd = Number.isInteger(ref.end)
  return hasText || (hasStart && hasEnd)
}

function checkSourceRefs(
  refs: any[],
  sourceLength: number | undefined,
  sourceText: string | undefined,
  add: (ruleId: string, severity: DirectorPlanIssueSeverity, message: string, evidence: string, action: string) => void,
  label: string,
  ruleId = 'D0-SOURCE',
  options?: DirectorPlanValidationOptions,
): void {
  // D1 may retain D0's original evidence after script adaptation changes wording.
  if (options?.d0SourceText && options.d0Plan) {
    const inherited = new Set<string>()
    const collect = (value: any): void => {
      if (!value || typeof value !== 'object') return
      if (Array.isArray(value.sourceRefs)) for (const ref of value.sourceRefs) if (text(ref?.text)) inherited.add(text(ref.text))
      for (const child of Object.values(value)) if (child && typeof child === 'object') collect(child)
    }
    collect(options.d0Plan)
    const permittedSources = [sourceText, options.d0SourceText]
      .filter((source, index, sources): source is string => Boolean(source) && sources.indexOf(source) === index)
    for (const ref of refs) {
      const quote = text(ref?.text)
      const inheritedQuote = quote && inherited.has(quote) && options.d0SourceText.includes(quote)
      const candidates = inheritedQuote ? permittedSources : (sourceText ? [sourceText] : [])
      if (!hasSourceEvidence(ref)) {
        add(ruleId, 'error', `${label}的 sourceRefs 没有可验证的源文证据`, label, 'sourceRefs 至少写 text 或 start/end')
        continue
      }
      if (candidates.some(source => sourceReferenceValid(ref, source))) continue
      const quoteFound = Boolean(quote) && candidates.some(source => source.includes(quote))
      const hasRange = ref?.start != null || ref?.end != null
      if (quote && !quoteFound) {
        add(ruleId, 'error', `${label}引用的文本不在当前源文中`, quote.slice(0, 80), '改用源文中的逐字片段；改写内容应另列衍生依据，不得伪装成原文')
      } else if (hasRange && !candidates.some(source => {
        if (!Number.isInteger(ref.start) || !Number.isInteger(ref.end)) return false
        return ref.start >= 0 && ref.end <= source.length && ref.start <= ref.end
      })) {
        add(ruleId, 'error', `${label}的源文范围越界或起止颠倒`, label, '修正 sourceRefs 的 start/end')
      } else {
        add(ruleId, 'error', `${label}的 sourceRefs 文本与位置范围不一致`, `${ref.start}:${ref.end}`, '令原文引用与起止范围指向同一片段')
      }
    }
    if (refs.length) return
  }
  if (!refs.length) {
    add(ruleId, 'error', `${label}缺少 sourceRefs`, label, '补源文/剧本片段范围或明确例外')
    return
  }
  if (refs.some(ref => !hasSourceEvidence(ref))) {
    add(ruleId, 'error', `${label}的 sourceRefs 没有可验证的源文证据`, label, 'sourceRefs 至少写 text 或 start/end')
  }
  if (sourceText != null) {
    for (const ref of refs) {
      const quote = text(ref.text)
      if (quote && !sourceText.includes(quote)) {
        add(ruleId, 'error', `${label}引用的文本不在当前源文中`, quote.slice(0, 80), '改用源文中的逐字片段；改写内容应另列衍生依据，不得伪装成原文')
      }
      if (Number.isInteger(ref.start) && Number.isInteger(ref.end)
        && ref.start >= 0 && ref.end <= sourceText.length && ref.start <= ref.end
        && quote && sourceText.slice(ref.start, ref.end).trim() !== quote) {
        add(ruleId, 'error', `${label}的 sourceRefs 文本与位置范围不一致`, `${ref.start}:${ref.end}`, '令原文引用与起止范围指向同一片段')
      }
    }
  }
  if (sourceLength != null) {
    const invalid = refs.find(ref => (ref.start != null && !Number.isInteger(ref.start))
      || (ref.end != null && !Number.isInteger(ref.end))
      || (Number.isInteger(ref.start) && (ref.start < 0 || ref.start > sourceLength))
      || (Number.isInteger(ref.end) && (ref.end < 0 || ref.end > sourceLength))
      || ((ref.start == null) !== (ref.end == null))
      || (Number.isInteger(ref.start) && Number.isInteger(ref.end) && ref.start > ref.end))
    if (invalid) add(ruleId, 'error', `${label}的源文范围越界或起止颠倒`, label, '修正 sourceRefs 的 start/end')
  }
}

function checkDerivations(
  stage: 'D0' | 'D1',
  rawDerivations: unknown,
  sceneKeys: Set<string>,
  beatIds: Set<string>,
  shotIds: Set<string>,
  options: DirectorPlanValidationOptions,
  add: (ruleId: string, severity: DirectorPlanIssueSeverity, message: string, evidence: string, action: string) => void,
): DirectorPlanDerivation[] {
  if (rawDerivations == null) return []
  const ruleId = `${stage}-DERIV`
  if (!Array.isArray(rawDerivations)) {
    add(ruleId, 'error', `${stage} derivations 必须是数组`, 'derivations', '改为数组；每条写 sourceRefs/result/reason')
    return []
  }
  const derivations = normalizeDirectorDerivations(rawDerivations)
  for (const [index, item] of derivations.entries()) {
    const label = `${stage} 第 ${index + 1} 条改写依据`
    checkSourceRefs(item.sourceRefs, options.sourceLength, options.sourceText, add, label, ruleId, stage === 'D1' ? options : undefined)
    if (!item.result) add(ruleId, 'error', `${label}缺少 result`, label, '写改写后的情节/台词结果')
    if (!item.reason) add(ruleId, 'error', `${label}缺少 reason`, label, '写改写理由')
    const { sceneKey, beatId, directorShotId } = item.target
    if (!sceneKey && !beatId && !directorShotId) {
      add(ruleId, 'warning', `${label}未绑定场景/Beat/镜头`, label, '补 target，便于逐项审阅')
    }
    if (sceneKey && sceneKeys.size && !sceneKeys.has(sceneKey)) {
      add(ruleId, 'warning', `${label}引用不存在的场次 ${sceneKey}`, sceneKey, '修正 target.sceneKey')
    }
    if (beatId && beatIds.size && !beatIds.has(beatId)) {
      add(ruleId, 'warning', `${label}引用不存在的 Beat ${beatId}`, beatId, '修正 target.beatId')
    }
    if (directorShotId && shotIds.size && !shotIds.has(directorShotId)) {
      add(ruleId, 'warning', `${label}引用不存在的镜头 ${directorShotId}`, directorShotId, '修正 target.directorShotId')
    }
  }
  return derivations
}

function checkContinuityStates(
  raw: unknown,
  keyShots: any[],
  sceneKeys: Set<string>,
  beatIds: Set<string>,
  options: DirectorPlanValidationOptions,
  add: (ruleId: string, severity: DirectorPlanIssueSeverity, message: string, evidence: string, action: string) => void,
): void {
  if (raw == null) return
  const container = record(raw)
  if (!Array.isArray(raw) && !Array.isArray(container?.shots) && !Array.isArray(container?.states)) {
    add('D1-CONT-SCHEMA', 'error', 'continuityStates 必须是数组或 { shots: [] }', 'continuityStates', '改为数组；每镜写 shotRef/entry/exit/changes')
    return
  }
  const shots = keyShots.map(rawShot => {
    const shot = record(rawShot)
    return shot ? { id: text(shot.directorShotId || shot.shotId), sceneKey: text(shot.sceneKey) } : null
  }).filter((shot): shot is { id: string; sceneKey: string } => Boolean(shot?.id))
  const shotById = new Map(shots.map(shot => [shot.id, shot]))
  const entries = normalizeDirectorContinuityStates(raw)
  const entryByShot = new Map<string, DirectorShotContinuity>()
  for (const [index, entry] of entries.entries()) {
    const label = `D1 连续性 ${entry.shotRef || index + 1}`
    if (!entry.shotRef) add('D1-CONT', 'error', `${label}缺少 shotRef`, label, '绑定 D1 关键镜头')
    else if (shotById.size && !shotById.has(entry.shotRef)) add('D1-CONT', 'error', `${label}引用不存在的关键镜头 ${entry.shotRef}`, entry.shotRef, '对到 D1 keyShots')
    if (entry.sceneKey && sceneKeys.size && !sceneKeys.has(entry.sceneKey)) add('D1-CONT', 'error', `${label}引用不存在的场次 ${entry.sceneKey}`, entry.sceneKey, '修正 sceneKey')
    const shot = shotById.get(entry.shotRef)
    if (entry.sceneKey && shot?.sceneKey && entry.sceneKey !== shot.sceneKey) {
      add('D1-CONT', 'warning', `${label}场次与镜头不一致`, `${entry.sceneKey} ≠ ${shot.sceneKey}`, '统一 sceneKey')
    }
    if (entry.shotRef) {
      if (entryByShot.has(entry.shotRef)) add('D1-CONT', 'warning', `${label}重复声明`, entry.shotRef, '每镜只保留一条连续性状态')
      entryByShot.set(entry.shotRef, entry)
    }
    if (!entry.entryProvided || !entry.exitProvided) {
      add('D1-CONT-MISSING', 'warning', `${label}缺少 entry/exit 状态`, label, '补齐入场/出场状态')
    } else {
      const missing = CONTINUITY_STATE_FIELDS.filter(field => !entry.entry[field] || !entry.exit[field])
      if (missing.length) {
        add('D1-CONT-INCOMPLETE', 'warning', `${label}缺少状态字段：${missing.join('、')}`, label, '补齐姿势/屏幕位/视线/朝向/造型/持物/环境/群演/特效/速度/伤痕')
      }
    }
    for (const [changeIndex, change] of entry.changes.entries()) {
      const changeLabel = `${label} 变化 ${changeIndex + 1}`
      if (!change.changedFields.length) add('D1-CONT', 'warning', `${changeLabel}没有 changedFields`, changeLabel, '列出发生变化的字段')
      checkSourceRefs(change.sourceRefs, options.sourceLength, options.sourceText, add, changeLabel, 'D1-CONT-SOURCE', options)
      if (!change.eventRef) add('D1-CONT', 'error', `${changeLabel}没有链接剧本事件`, changeLabel, '补 eventRef（Beat/事件 ID）')
      else if (beatIds.size && !beatIds.has(change.eventRef)) add('D1-CONT', 'warning', `${changeLabel}引用未知 Beat ${change.eventRef}`, change.eventRef, '对到本场 Beat')
      if (!change.reason) add('D1-CONT', 'error', `${changeLabel}缺少 reason`, changeLabel, '写状态变化理由')
      if (!change.resolution) add('D1-CONT', 'warning', `${changeLabel}未分级`, changeLabel, '补 auto/retry/manual，供阻断/重试/人工确认')
      else if (!['auto', 'retry', 'manual'].includes(change.resolution)) add('D1-CONT', 'warning', `${changeLabel}使用未知分级 ${change.resolution}`, change.resolution, '使用 auto/retry/manual')
      if (change.resolution === 'auto' && !change.sourceRefs.length) add('D1-CONT', 'error', `${changeLabel}标记 auto 但缺少源文证据`, changeLabel, '补 sourceRefs 或改为 retry/manual')
    }
  }
  for (const shot of shots) {
    if (!entryByShot.has(shot.id)) add('D1-CONT-MISSING', 'warning', `D1 关键镜头 ${shot.id} 缺少入场/出场状态`, shot.id, '补 continuityStates，或人工确认该镜不适用')
  }
  const sceneShots = new Map<string, DirectorShotContinuity[]>()
  for (const shot of shots) {
    const entry = entryByShot.get(shot.id)
    if (!entry || !entry.entryProvided || !entry.exitProvided) continue
    const list = sceneShots.get(shot.sceneKey) || []
    list.push(entry)
    sceneShots.set(shot.sceneKey, list)
  }
  for (const list of sceneShots.values()) {
    for (let index = 1; index < list.length; index += 1) {
      const previous = list[index - 1]
      const next = list[index]
      for (const field of CONTINUITY_STATE_FIELDS) {
        if (!previous.exit[field] || !next.entry[field]) continue
        if (previous.exit[field] === next.entry[field]) continue
        const snake = field.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)
        const declared = next.changes.some(change => change.changedFields.includes(field) || change.changedFields.includes(snake))
        if (!declared) {
          add('D1-CONT-STATE', 'error', `D1 ${previous.shotRef} → ${next.shotRef} 的 ${field} 变化未链接剧本事件`, `${previous.exit[field]} → ${next.entry[field]}`, '在下一镜 changes 写 changedFields/eventRef/sourceRefs/reason')
        }
      }
    }
  }
}

const KEY_SHOT_SECONDS_KEYS = ['durationSec', 'durationSeconds', 'duration_seconds', 'duration_sec', 'durationIntent', 'duration'] as const
const SLOW_SHOT_RE = /慢镜|慢动作|升格|定格|凝滞|时间凝|slow\s*motion|slowmo/i

function declaredKeyShotSeconds(shot: Record<string, any>): number {
  for (const key of KEY_SHOT_SECONDS_KEYS) {
    const value = Number(shot[key])
    if (Number.isFinite(value) && value > 0) return value
  }
  return 0
}

function checkActionChains(
  rawChains: unknown,
  sceneKeys: Set<string>,
  sceneByKey: Map<string, Record<string, any>>,
  shotIds: Set<string>,
  beatIds: Set<string>,
  keyShotSizes: Map<string, string>,
  keyShotSeconds: Map<string, number>,
  slowKeyShots: Set<string>,
  options: DirectorPlanValidationOptions,
  add: (ruleId: string, severity: DirectorPlanIssueSeverity, message: string, evidence: string, action: string) => void,
): void {
  if (rawChains == null) return
  if (!Array.isArray(rawChains)) {
    add('D1-ACTION-SCHEMA', 'error', 'actionChains 必须是数组', 'actionChains', '改为数组；每条动作链写事件、覆盖、空间和安全边界')
    return
  }
  const chains = normalizeDirectorActionChains(rawChains)
  const actionKinds = new Set(['fight', 'sport', 'chase', 'struggle', 'spell', 'other'])
  const phases = new Set(['setup', 'contact', 'turn', 'result', 'reaction'])
  for (const [index, chain] of chains.entries()) {
    const label = `D1 动作链 ${chain.actionId || index + 1}`
    const isAction = ['fight', 'sport', 'chase', 'struggle', 'spell'].includes(chain.kind)
    if (!chain.actionId) add('D1-ACTION', 'error', `${label}缺少 actionId`, label, '使用稳定动作链 ID')
    if (!actionKinds.has(chain.kind)) add('D1-ACTION', 'error', `${label}缺少或使用未知 kind`, chain.kind || '-', '使用 fight/sport/chase/struggle/spell/other')
    if (!chain.sceneKey) add('D1-ACTION', 'error', `${label}缺少 sceneKey`, label, '绑定 D1 场次')
    else if (sceneKeys.size && !sceneKeys.has(chain.sceneKey)) add('D1-ACTION', 'error', `${label}引用不存在的场次 ${chain.sceneKey}`, chain.sceneKey, '先补场次')
    const cast = new Set(array(record(sceneByKey.get(chain.sceneKey))?.cast).map(text).filter(Boolean))
    if (!chain.participants.length) {
      add('D1-ACTION', isAction ? 'error' : 'warning', `${label}没有参与者`, label, '写清各方参与者及其位置/方向')
    }
    for (const participant of chain.participants) {
      if (cast.size && !cast.has(participant)) add('D1-ACTION', 'warning', `${label}参与者 ${participant} 不在本场 cast`, participant, '补 cast 或改为已有角色/记录例外')
    }
    if (chain.events.length < 3) add('D1-ACTION', 'error', `${label}少于 3 个事件，无法形成动作因果`, String(chain.events.length), '补起势、接触/局势变化、结果与反应')
    const present = new Set(chain.events.map(event => event.phase))
    for (const phase of ['setup', 'result']) {
      if (!present.has(phase)) add('D1-ACTION', 'error', `${label}缺少 ${phase} 事件`, label, '补起势与结果事件')
    }
    if (!present.has('contact') && !present.has('turn')) add('D1-ACTION', 'error', `${label}缺少 contact/turn 事件`, label, '补接触、命中、比分变化或局势转折')
    for (const [eventIndex, event] of chain.events.entries()) {
      const eventLabel = `${label} 事件 ${eventIndex + 1}`
      if (!phases.has(event.phase)) add('D1-ACTION', 'error', `${eventLabel}使用未知 phase`, event.phase || '-', '使用 setup/contact/turn/result/reaction')
      if (!event.description) add('D1-ACTION', 'error', `${eventLabel}缺少 description`, eventLabel, '写可拍的动作/反应描述')
      checkSourceRefs(event.sourceRefs, options.sourceLength, options.sourceText, add, eventLabel, 'D1-ACTION-SOURCE', options)
      if (['contact', 'turn', 'result'].includes(event.phase) && !event.cuttableAt) {
        add('D1-ACTION', 'warning', `${eventLabel}没有可剪切端点`, eventLabel, '写可安全切出的画面端点或动作落点')
      }
      if (isAction && !event.positions) add('D1-ACTION', 'warning', `${eventLabel}缺少位置`, eventLabel, '写参与者位置/与地标的关系')
      if (isAction && !event.direction) add('D1-ACTION', 'warning', `${eventLabel}缺少运动方向`, eventLabel, '写运动/朝向/击打方向')
      if (isAction && (!event.stateBefore || !event.stateAfter)) {
        add('D1-ACTION', 'warning', `${eventLabel}缺少动作前后状态`, eventLabel, '写姿势/持物/比分/损伤等前后状态')
      }
    }
    if (!chain.coverage.length) {
      add('D1-ACTION', 'error', `${label}没有动作覆盖`, label, '至少补 main 与全景地理/反应/插入覆盖')
    } else {
      if (!chain.coverage.some(item => item.type === 'main')) add('D1-ACTION', 'error', `${label}缺少主动作覆盖`, label, '补 main 覆盖')
      if (!chain.coverage.some(item => item.type === 'geography')) add('D1-ACTION-COVERAGE', 'warning', `${label}缺少全景地理`, label, '补 geography，交代空间与双方位置')
      const reactions = chain.coverage.filter(item => item.type === 'reaction')
      if (chain.participants.length >= 2 && reactions.length < 2) add('D1-ACTION-COVERAGE', 'warning', `${label}缺少双方反应覆盖`, label, '为主动作双方各补 reaction')
      if (!chain.coverage.some(item => item.type === 'insert')) add('D1-ACTION-COVERAGE', 'warning', `${label}缺少细节插入`, label, '补 insert，交代手/武器/球/道具状态')
      if (isAction && chain.kind !== 'spell' && !chain.coverage.some(item => ['vfx', 'crowd', 'slow_motion', 'repeat', 'emphasis'].includes(item.type))) {
        add('D1-ACTION-COVERAGE', 'warning', `${label}缺少特效/慢镜/强调/群演覆盖`, label, '按动作需要补强调或安全覆盖')
      }
      for (const item of chain.coverage) {
        if (!item.type) add('D1-ACTION-COVERAGE', 'warning', `${label}覆盖项缺少 type`, label, '写 main/reaction/geography/insert 等类型')
        if (item.shotRef && shotIds.size && !shotIds.has(item.shotRef) && !beatIds.has(item.shotRef)) {
          add('D1-ACTION-COVERAGE', 'warning', `${label}覆盖引用不存在的镜头/Beat ${item.shotRef}`, item.shotRef, '对到 D1 关键镜头或 Beat')
        }
      }
    }
    // 法术不是“一个人手上发光”：大型法术必须同时有规模全景、施法主体、承受方反应、
    // 施法细节与余波，否则落地只会得到一张中景光效图，撑不起场面。
    if (chain.kind === 'spell') {
      const hasGeography = chain.coverage.some(item => item.type === 'geography')
      const hasVfx = chain.coverage.some(item => item.type === 'vfx')
      const wideRefs = chain.coverage
        .filter(item => item.type === 'geography' || item.type === 'aftermath')
        .map(item => item.shotRef)
        .filter(ref => ref && keyShotSizes.get(ref) === 'wide')
      if (!hasGeography) {
        add('D1-SPELL-SCALE', 'error', `${label}法术缺少全景地理覆盖`, label, '补 geography 关键镜，交代法术规模、环境与施法者位置')
      }
      if (!hasVfx) {
        add('D1-SPELL-VFX', 'error', `${label}法术缺少特效覆盖`, label, '补 vfx 关键镜，写清核心、扩散与余波')
      }
      if (!chain.coverage.some(item => item.type === 'reaction')) {
        add('D1-SPELL-REACTION', 'warning', `${label}法术缺少承受方/旁观者反应`, label, '补 reaction，让规模通过人的反应被看见')
      }
      if (!chain.coverage.some(item => item.type === 'insert')) {
        add('D1-SPELL-INSERT', 'warning', `${label}法术缺少施法细节插入`, label, '补手印/法器/阵眼/符文等可读细节')
      }
      if (chain.scale === 'large') {
        if (!chain.vfx.length) {
          add('D1-SPELL-VFX', 'error', `${label}大型法术没有写出规模效果`, label, '在 vfx 里写清天地/建筑/地面/水面等环境级效果')
        }
        if (wideRefs.length < 1) {
          add('D1-SPELL-SCALE', 'error', `${label}大型法术没有全景/大远景关键镜`, label, '至少一个 wide 关键镜承载法术规模，不能只用中景和特写')
        }
      }
      if (!chain.safety) {
        add('D1-ACTION-SAFETY', 'warning', `${label}缺少法术作用范围/反噬/群演安全边界`, label, '写清作用半径、承伤表现和无关群众的安全边界')
      }
    }
    if (chain.kind === 'sport') {
      for (const [field, missing] of [
        ['score', !chain.score],
        ['round', !chain.round],
        ['equipment', !chain.equipment.length],
        ['boundary', !chain.boundary],
      ] as const) {
        if (missing) add('D1-ACTION-SPORT', 'warning', `${label}缺少比赛字段 ${field}`, label, '补比分/回合/器材/边界，保证比赛可追踪')
      }
    }
    if (isAction && chain.kind !== 'spell' && !chain.safety) add('D1-ACTION-SAFETY', 'warning', `${label}缺少安全边界`, label, '写武器/接触/群演/特效的安全边界')
    // 武术默认快节奏：一场交手不该由 6-8 秒的长镜堆成。只有明确慢镜/升格/定格
    // 才允许长镜；否则提示回 D1 拆成更短的接触/受力/反应镜。
    if (['fight', 'struggle', 'chase'].includes(chain.kind)) {
      const refs = [...new Set(chain.coverage.map(item => item.shotRef).filter(Boolean))]
      const durations = refs
        .map(ref => keyShotSeconds.get(ref) || 0)
        .filter(value => value > 0)
      const slow = refs.some(ref => slowKeyShots.has(ref))
      if (durations.length >= 2 && !slow) {
        const average = durations.reduce((sum, value) => sum + value, 0) / durations.length
        if (average > 4.2) {
          add('D1-ACTION-PACE', 'warning', `${label}动作镜均长 ${average.toFixed(1)}s，默认快节奏偏慢`, label,
            '未明确慢镜/升格时，动作镜按 1.5–3.5s 设计，用更多接触/受力/反应镜完成同一段交手')
        }
      }
    }
    if (chain.kind === 'other' && chain.coverage.some(item => ['vfx', 'slow_motion', 'repeat'].includes(item.type))) {
      add('D1-ACTION-EXPAND', 'warning', `${label}普通动作扩展了特效/慢镜/重复覆盖`, label, '确认有剧本依据，避免把普通戏扩成动作特效戏')
    }
  }
}

function countGate(issues: DirectorPlanIssue[]): DirectorPlanGate {
  const errorCount = issues.filter(issue => issue.severity === 'error').length
  const warningCount = issues.filter(issue => issue.severity === 'warning').length
  return { passed: errorCount === 0, errorCount, warningCount }
}

/**
 * 本集每个剧本段应有的 BeatSheet 节拍 ID（段标签 → beatId[]）。
 *
 * 段级拍摄方案的 beatIds 必须落在 BeatSheet 的节拍上——分镜层消费的就是这套 ID，
 * 用 D0 的 keyBeat ID（B1-xxx）写段级方案会让分镜层匹配不到任何节拍。
 * 只有 D1 真的带 segmentPlans 时才构建，避免给普通保存增加解析成本。
 */
/**
 * 这份计划是否带段级拍摄方案。
 *
 * 六个校验调用点（创建 / 审批 / 修订 / 恢复 / 读取时重算）都要判断这件事，
 * 过去各写一遍 `Array.isArray(...) && length > 0`，漏一处就会让段级方案被误判成
 * 「不属于本集任何剧本段」——实测读取路径（869）漏了，界面直接报错。
 * 统一走这个函数，不再各写各的。
 */
function hasSegmentPlans(plan: unknown): boolean {
  const raw = record(plan)?.segmentPlans
  return Array.isArray(raw) && raw.length > 0
}

/**
 * 段级校验的三类事实打包成 validateDirectorPlan 的 options 片段。
 *
 * 五个调用点（创建 / 读取重算 / 修订 / 恢复 / 审批）过去各写一遍 `segmentBeats: ...`，
 * 漏一处就会让段级方案被误判成「不属于本集任何剧本段」；现在新增的道具清单与节拍秒数
 * 同样不能只在某一条路径上生效，所以统一走这个函数。
 */
function segmentValidationOptions(episodeId: number, plan: unknown): {
  segmentBeats?: Map<string, string[]>
  segmentBeatSeconds?: Map<string, number>
  segmentProps?: string[]
} {
  if (!hasSegmentPlans(plan)) return {}
  const facts = segmentFactsOfEpisode(episodeId)
  return {
    segmentBeats: facts.beats,
    segmentBeatSeconds: facts.seconds,
    segmentProps: facts.props,
  }
}

/**
 * 本集段级校验需要的两类事实：每段应有的节拍 ID，以及每个节拍的估算秒数。
 *
 * 秒数是「单镜不得超过时长上限」这条门禁的输入——D1 可以写一个盖住 8 个节拍的镜，
 * 分镜层只能按时间硬切成同机位连镜（ep14 S01 连续 5 镜 63.5 秒），所以必须在 D1 就拦住。
 */
function segmentFactsOfEpisode(episodeId: number): {
  beats: Map<string, string[]>
  seconds: Map<string, number>
  props: string[]
} {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  const beats = new Map<string, string[]>()
  const seconds = new Map<string, number>()
  const props: string[] = []
  if (!episode || episode.deletedAt) return { beats, seconds, props }
  const script = String(episode.scriptContent || '').trim()
  if (!script) return { beats, seconds, props }
  const characters = db.select({ id: schema.characters.id, name: schema.characters.name })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const propRows = db.select({ id: schema.props.id, name: schema.props.name })
    .from(schema.props)
    .where(and(eq(schema.props.dramaId, episode.dramaId), isNull(schema.props.deletedAt)))
    .all()
  const sceneGroups = captureCanonicalSceneGroups(episode.dramaId)
  const contracts = captureSceneContractMap(episode.dramaId)
  const sheet = buildBeatSheet({ script, characters, props: propRows, sceneGroups, sceneContracts: contracts })
  for (const scene of sheet.scenes) beats.set(scene.label, scene.beats.map(beat => beat.beatId))
  for (const beat of sheet.beats) seconds.set(beat.beatId, Number(beat.estimatedSeconds) || 0)
  return { beats, seconds, props: propRows.map(row => String(row.name || '').trim()).filter(Boolean) }
}

/**
 * D0/D1 structural validation. It deliberately does not replace D1's DR gates or
 * P1-G gates; those run later against the actual Beat/Shot plan.
 */
export function validateDirectorPlan(
  stage: DirectorPlanStage,
  rawPlan: unknown,
  options: DirectorPlanValidationOptions = {},
): DirectorPlanValidation {
  const issues: DirectorPlanIssue[] = []
  const add = (ruleId: string, severity: DirectorPlanIssueSeverity, message: string, evidence: string, action: string) => {
    issues.push({ ruleId, severity, message, evidence, action })
  }
  const plan = record(rawPlan)
  if (!plan) {
    add('D0-SCHEMA', 'error', '导演计划必须是对象', '-', '重新生成或补齐 JSON')
    return { issues, gate: countGate(issues) }
  }

  const sceneKeys = new Set<string>()
  const keyShotIds = new Set<string>()
  const knownCharacters = new Set((options.knownCharacters || []).map(name => name.trim()).filter(Boolean))

  if (stage === 'preproduction') {
    if (!formatEpisodeIntent(plan.episodeIntent)) add('D0-INTENT', 'error', '缺少 episodeIntent', 'episodeIntent', '写本集核心看点/情绪弧/集尾钩子')
    const scenes = array(plan.scenes)
    if (!scenes.length) add('D0-SCENE', 'error', 'D0 没有场次', 'scenes', '至少建立一个场次')
    for (const [index, rawScene] of scenes.entries()) {
      const scene = record(rawScene)
      const label = `第 ${index + 1} 场`
      if (!scene) { add('D0-SCENE', 'error', `${label}不是对象`, label, '补齐场次字段'); continue }
      const sceneKey = text(scene.sceneKey)
      if (!sceneKey) add('D0-SCENE', 'error', `${label}缺少 sceneKey`, label, '使用稳定的 d0SceneId')
      else if (sceneKeys.has(sceneKey)) add('D0-SCENE', 'error', `sceneKey 重复：${sceneKey}`, sceneKey, '场次 ID 必须唯一')
      else sceneKeys.add(sceneKey)
      if (!text(scene.goal)) add('D0-SCENE', 'error', `${label}缺少 goal`, sceneKey || label, '写场景目标')
      if (!text(scene.result)) add('D0-SCENE', 'error', `${label}缺少 result`, sceneKey || label, '写场景结果/变化')
      if (!text(scene.obstacle)) add('D0-SCENE', 'warning', `${label}缺少 obstacle`, sceneKey || label, '补冲突/阻碍')
      if (!text(scene.turn)) add('D0-SCENE', 'warning', `${label}缺少 turn`, sceneKey || label, '补转折/让步/发现')
      checkSourceRefs(sourceRefs(scene.sourceRefs), options.sourceLength, options.sourceText, add, `${label} sourceRefs`)
      for (const name of array(scene.cast).map(text).filter(Boolean)) {
        if (knownCharacters.size && !knownCharacters.has(name) && !options.sourceText?.includes(name)) {
          add('D0-ASSET', 'warning', `${label}引用了未建档角色：${name}`, name, '先提取资产或改为已有角色/记录风险例外')
        }
      }
    }

    const keyBeats = array(plan.keyBeats)
    if (!keyBeats.length) add('D0-BEAT', 'warning', 'D0 没有关键 Beat', 'keyBeats', '至少标记本集关键信息/关系/情绪变化')
    for (const [index, rawBeat] of keyBeats.entries()) {
      const beat = record(rawBeat)
      if (!beat) {
        if (!text(rawBeat)) add('D0-BEAT', 'error', `第 ${index + 1} 个关键 Beat 为空`, '-', '补 Beat ID/描述')
        else add('D0-BEAT', 'warning', `第 ${index + 1} 个关键 Beat 只有描述，没有 sourceRefs`, text(rawBeat), '补源文范围，不能只给摘要')
        continue
      }
      if (!text(beat.beatId) && !text(beat.id) && !text(beat.text)) add('D0-BEAT', 'error', `第 ${index + 1} 个关键 Beat 缺少 ID/描述`, '-', '补 beatId 或 text')
      if (!sourceRefs(beat.sourceRefs).length) add('D0-BEAT', 'warning', `关键 Beat ${index + 1} 没有 sourceRefs`, text(beat.beatId || beat.id || beat.text || '-'), '补源文证据')
    }

    const keyShots = array(plan.keyShots)
    if (!keyShots.length) add('D0-KEYSHOT', 'error', 'D0 没有关键导演镜头', 'keyShots', '至少规划关键建立/OTS/反应/插入镜头')
    if (keyShots.length && (keyShots.length < 3 || keyShots.length > 8)) {
      add('D0-KEYSHOT', 'warning', `关键镜头数量 ${keyShots.length} 不在建议范围 3–8`, String(keyShots.length), '按剧集复杂度调整或记录理由')
    }
    for (const [index, rawShot] of keyShots.entries()) {
      const shot = record(rawShot)
      const label = `关键镜头 ${index + 1}`
      if (!shot) { add('D0-KEYSHOT', 'error', `${label}不是对象`, label, '补齐关键镜头字段'); continue }
      const id = text(shot.directorShotId || shot.shotId)
      if (!id) add('D0-KEYSHOT', 'error', `${label}缺少 directorShotId`, label, '使用稳定 d0ShotId')
      else if (keyShotIds.has(id)) add('D0-KEYSHOT', 'error', `关键镜头 ID 重复：${id}`, id, '关键镜头 ID 必须唯一')
      else keyShotIds.add(id)
      if (!text(shot.sceneKey)) add('D0-KEYSHOT', 'error', `${label}缺少 sceneKey`, id || label, '绑定场次')
      else if (sceneKeys.size && !sceneKeys.has(text(shot.sceneKey))) add('D0-KEYSHOT', 'error', `${label}引用不存在的场次 ${text(shot.sceneKey)}`, id || label, '先补场次')
      if (!text(shot.purpose)) add('D0-KEYSHOT', 'error', `${label}缺少 purpose`, id || label, '写镜头叙事目的')
      if (!array(shot.beatIds).length) add('D0-KEYSHOT', 'warning', `${label}没有 beatIds`, id || label, '绑定关键 Beat')
      checkSourceRefs(sourceRefs(shot.sourceRefs), options.sourceLength, options.sourceText, add, `${label} sourceRefs`)
    }
    const d0BeatIds = new Set(array(plan.keyBeats).map(raw => {
      const beat = record(raw)
      return beat ? text(beat.beatId || beat.id) : ''
    }).filter(Boolean))
    const derivations = checkDerivations('D0', plan.derivations, sceneKeys, d0BeatIds, keyShotIds, options, add)
    const derivationBeatTargets = new Set(
      derivations.map(item => item.target.beatId).filter((id): id is string => Boolean(id)),
    )
    for (const [index, rawBeat] of array(plan.keyBeats).entries()) {
      const beat = record(rawBeat)
      if (!beat || sourceRefs(beat.sourceRefs).length) continue
      const beatId = text(beat.beatId || beat.id)
      if (beatId && derivationBeatTargets.has(beatId)) continue
      add('D0-TRACE', 'error', `关键 Beat ${index + 1} 既无逐字 sourceRefs 也无改写依据`, beatId || text(beat.text) || '-', '补源文逐字片段，或补 derivations（sourceRefs/result/reason，并 target 到该 Beat）')
    }
    return { issues, gate: countGate(issues) }
  }

  const d0 = record(options.d0Plan)
  if (!d0) add('D1-SOURCE', 'error', '导演拍摄方案缺少已批准的导演剧本方案', 'd0Plan', '先批准导演剧本方案再生成导演拍摄方案')
  const d0Scenes = new Set(array(d0?.scenes).map(scene => text(record(scene)?.sceneKey)).filter(Boolean))
  const d0Shots = new Set(array(d0?.keyShots).map(shot => text(record(shot)?.directorShotId || record(shot)?.shotId)).filter(Boolean))
  if (!record(plan.coverageLadder)) add('D1-COVERAGE', 'warning', 'D1 缺少 coverageLadder', 'coverageLadder', '补允许景别/次数/递进规则')
  const scenes = array(plan.scenes)
  if (!scenes.length) add('D1-SCENE', 'error', 'D1 没有场次', 'scenes', '至少覆盖一个场景')
  for (const [index, rawScene] of scenes.entries()) {
    const scene = record(rawScene)
    const label = `D1 第 ${index + 1} 场`
    if (!scene) { add('D1-SCENE', 'error', `${label}不是对象`, label, '补齐场次字段'); continue }
    const sceneKey = text(scene.sceneKey)
    if (!sceneKey) add('D1-SCENE', 'error', `${label}缺少 sceneKey`, label, '使用 D0 场次 ID')
    else if (sceneKeys.has(sceneKey)) add('D1-SCENE', 'error', `sceneKey 重复：${sceneKey}`, sceneKey, '场次 ID 必须唯一')
    else sceneKeys.add(sceneKey)
    if (d0Scenes.size && sceneKey && !d0Scenes.has(sceneKey)) add('D1-SCENE', 'error', `D1 新增了 D0 不存在的场次：${sceneKey}`, sceneKey, '回到 D0 修改并重新批准')
    if (!array(scene.beatIds).length) add('D1-SCENE', 'error', `${label}没有 beatIds`, sceneKey || label, '绑定剧本 Beat')
    checkSourceRefs(sourceRefs(scene.sourceRefs), options.sourceLength, options.sourceText, add, `${label} sourceRefs`, 'D1-SOURCE', options)
  }

  const keyShots = array(plan.keyShots)
  // D1 的交付物有两种形态：
  // ① 段级拍摄方案 segmentPlans —— 现行设计（docs/说明.md 3.2），覆盖段内全部节拍；
  // ② 关键镜头 keyShots —— 旧口径，每个必须绑一个 D0 关键镜头。
  // 有段级方案时不再要求 keyShots 绑定 D0，否则镜头数又被 D0 的关键镜头数锁死
  // （真实数据：D0 有 8 个关键镜头 → D1 只有 8 镜 → 分镜 88 镜中 83 镜无导演依据）。
  const segmentPlans = array(plan.segmentPlans)
  // 局部名不能与顶层 hasSegmentPlans() 函数同名：会遮蔽它，且掩盖「判断标准只有一份」的意图。
  const planHasSegments = segmentPlans.length > 0
  if (planHasSegments) {
    const normalized = normalizeSegmentPlans(segmentPlans)
    // 道具清单与节拍秒数必须一起传：只传节拍 ID 的话，「道具是否指向真实资产」和
    // 「单镜是否超过时长上限」这两条门禁在落库路径上会被静默跳过——
    // 门禁存在但永远不触发，比没有门禁更危险。
    const issuesFromSegments = validateSegmentPlans(normalized, options.segmentBeats || new Map(), {
      knownProps: options.segmentProps,
      beatSeconds: options.segmentBeatSeconds,
    })
    for (const issue of issuesFromSegments) {
      add(issue.ruleId, issue.severity, issue.message, issue.evidence, issue.action)
    }
    // 段级方案必须落在 D1 已有场次上，不能凭空新增段。
    // 优先按 sceneKey 匹配（旧 D1 场次没有 segmentLabel 字段），再退回段标签。
    for (const segment of normalized) {
      const sceneKeysOfPlan = array(plan.scenes).map(rawScene => text(record(rawScene)?.sceneKey)).filter(Boolean)
      const labelsOfPlan = array(plan.scenes).flatMap(rawScene => {
        const scene = record(rawScene)
        if (!scene) return []
        return [text(scene.segmentLabel), text(scene.sceneLabel), text(scene.segmentKey)].filter(Boolean)
      })
      const matched = segment.sceneKey
        ? sceneKeysOfPlan.includes(segment.sceneKey)
        : labelsOfPlan.includes(segment.segmentLabel)
      if (!matched) {
        add('D1-SEG-SCENE', 'error',
          `段级方案 ${segment.segmentLabel || segment.sceneKey} 没有对应的 D1 场次`,
          segment.sceneKey || segment.segmentLabel,
          '补 segmentPlan.sceneKey（= D1 场次的 sceneKey），或先补该场次')
      }
    }
  }
  if (!keyShots.length && !planHasSegments) {
    add('D1-KEYSHOT', 'error', 'D1 既没有段级拍摄方案也没有关键导演镜头', 'keyShots/segmentPlans',
      '按剧本段补 segmentPlans（space + shots），或保留 D0 的关键镜头')
  }
  for (const [index, rawShot] of keyShots.entries()) {
    const shot = record(rawShot)
    const label = `D1 关键镜头 ${index + 1}`
    if (!shot) { add('D1-KEYSHOT', 'error', `${label}不是对象`, label, '补齐关键镜头字段'); continue }
    const id = text(shot.directorShotId || shot.shotId)
    if (!id) add('D1-KEYSHOT', 'error', `${label}缺少 directorShotId`, label, '使用稳定 d1ShotId')
    else if (keyShotIds.has(id)) add('D1-KEYSHOT', 'error', `关键镜头 ID 重复：${id}`, id, '关键镜头 ID 必须唯一')
    else keyShotIds.add(id)
    if (!text(shot.sceneKey)) add('D1-KEYSHOT', 'error', `${label}缺少 sceneKey`, id || label, '绑定场次')
    else if (sceneKeys.size && !sceneKeys.has(text(shot.sceneKey))) add('D1-KEYSHOT', 'error', `${label}引用不存在的 D1 场次 ${text(shot.sceneKey)}`, id || label, '先补场次')
    if (!text(shot.purpose)) add('D1-KEYSHOT', 'error', `${label}缺少 purpose`, id || label, '写镜头叙事目的')
    const sourceD0ShotId = text(shot.sourceD0ShotId)
    if (!sourceD0ShotId) add('D1-KEYSHOT', 'error', `${label}缺少 sourceD0ShotId`, id || label, '绑定 D0 关键镜头')
    else if (d0Shots.size && !d0Shots.has(sourceD0ShotId)) add('D1-KEYSHOT', 'error', `${label}引用不存在的 D0 关键镜头 ${sourceD0ShotId}`, id || label, '先修 D0 映射')
    if (!array(shot.beatIds).length) add('D1-KEYSHOT', 'warning', `${label}没有 beatIds`, id || label, '绑定 Beat')
    checkSourceRefs(sourceRefs(shot.sourceRefs), options.sourceLength, options.sourceText, add, `${label} sourceRefs`, 'D1-SOURCE', options)
  }

  // D1 不是“有 purpose 就能落镜”：检查每个关键镜头是否真的带有可解析的
  // 景别/角度/左右轴，并检查场次 Beat 是否至少有一个关键镜头覆盖。
  const sceneByKey = new Map<string, Record<string, any>>()
  for (const rawScene of scenes) {
    const scene = record(rawScene)
    const sceneKey = text(scene?.sceneKey)
    if (scene) sceneByKey.set(sceneKey, scene)
  }
  const coveredBeats = new Set<string>()
  const sidesByScene = new Map<string, Set<string>>()
  const keyShotSizes = new Map<string, string>()
  const keyShotSeconds = new Map<string, number>()
  const slowKeyShots = new Set<string>()
  for (const rawShot of keyShots) {
    const shot = record(rawShot)
    if (!shot) continue
    const sceneKey = text(shot.sceneKey)
    const scene = sceneByKey.get(sceneKey)
    const cast = array(scene?.cast).map(text).filter(Boolean)
    const hints = parseDirectorShotHints(shot, cast)
    const directorShotId = text(shot.directorShotId || shot.shotId)
    if (directorShotId) {
      if (hints.shotSize) keyShotSizes.set(directorShotId, hints.shotSize)
      const seconds = declaredKeyShotSeconds(shot)
      if (seconds > 0) keyShotSeconds.set(directorShotId, seconds)
      if (SLOW_SHOT_RE.test([hints.rawText, text(shot.purpose), text(shot.speed), text(shot.notes)].join(' '))) {
        slowKeyShots.add(directorShotId)
      }
    }
    for (const beatId of array(shot.beatIds).map(text).filter(Boolean)) coveredBeats.add(beatId)
    if (!hints.steps.length) {
      add('D1-SHOT-TEXT', 'warning', `${text(shot.directorShotId || shot.shotId) || '关键镜头'} 没有可解析的 coverage（景别/角度/运镜）`, sceneKey, '补覆盖步骤；未补时分镜只按镜头功能取默认机位，无法体现导演调度')
    } else if (!hints.rawText) {
      add('D1-SHOT-TEXT', 'warning', `${text(shot.directorShotId || shot.shotId) || '关键镜头'} 缺少可解析的 coverage/blocking`, sceneKey, '补覆盖步骤和站位文字，分镜才能执行')
    }
    // 结构化机位字段不得因「字段为空」静默通过（方案 4.1）：autofix 已用解析器从 coverage
    // 文本补齐过，这里仍为空说明导演既没写结构化字段也没写可解析的文本，分镜层拿不到机位。
    if (directorShotId && !hints.shotSize) {
      add('D1-SHOT-CAMERA', 'warning', `${directorShotId} 缺少可解析的景别（shotSize）`, directorShotId, '在 coverage 首段写 <景别> / <角度> / <运镜>，或直接给结构化 shotSize')
    }
    if (directorShotId && !hints.angle) {
      add('D1-SHOT-CAMERA', 'warning', `${directorShotId} 缺少可解析的角度（angle）`, directorShotId, '在 coverage 首段写角度（如 eye_level 平视）')
    }
    if (hints.screenLeft && hints.screenRight) {
      const key = `${hints.screenLeft}|${hints.screenRight}|${hints.axisSide || 'A'}`
      const set = sidesByScene.get(sceneKey) || new Set<string>()
      set.add(key)
      sidesByScene.set(sceneKey, set)
    }
  }
  for (const rawScene of scenes) {
    const scene = record(rawScene)
    if (!scene) continue
    const sceneKey = text(scene.sceneKey)
    const missingBeats = array(scene.beatIds).map(text).filter(Boolean).filter(beatId => !coveredBeats.has(beatId))
    if (missingBeats.length) {
      add('D1-BEAT-SHOT', 'warning', `D1 场次 ${sceneKey || '未定'} 的 Beat 没有关键镜头覆盖：${missingBeats.join('、')}`, sceneKey, '补关键镜头，或确认这些 Beat 由 ShotPlan 展开')
    }
    const sides = sidesByScene.get(sceneKey)
    if (sides && sides.size > 1) {
      add('D1-SPACE-CONFLICT', 'warning', `D1 场次 ${sceneKey || '未定'} 的关键镜头左右轴互相冲突`, [...sides].join('；'), '统一同场屏幕左右和轴线')
    }
    if (!sides && array(scene.cast).map(text).filter(Boolean).length >= 2) {
      add('D1-SPACE', 'warning', `D1 场次 ${sceneKey || '未定'} 没有可执行的屏幕左右/轴线`, sceneKey, '在关键镜头里写明确「画面左/右」或过肩关系')
    }
  }
  const d1BeatIds = new Set<string>()
  for (const rawScene of scenes) {
    for (const id of array(record(rawScene)?.beatIds).map(text).filter(Boolean)) d1BeatIds.add(id)
  }
  for (const rawShot of keyShots) {
    for (const id of array(record(rawShot)?.beatIds).map(text).filter(Boolean)) d1BeatIds.add(id)
  }
  checkContinuityStates(plan.continuityStates ?? plan.continuity, keyShots, sceneKeys, d1BeatIds, options, add)
  checkActionChains(plan.actionChains, sceneKeys, sceneByKey, keyShotIds, d1BeatIds, keyShotSizes, keyShotSeconds, slowKeyShots, options, add)
  checkDerivations('D1', plan.derivations, sceneKeys, d1BeatIds, keyShotIds, options, add)
  return { issues, gate: countGate(issues) }
}

function parseDocument(row: typeof schema.storyboardV2Plans.$inferSelect): DirectorPlanDocument {
  const document = JSON.parse(row.planJson) as DirectorPlanDocument
  // 旧导演剧本方案 可能把 episodeIntent 存成对象；读出时先归一化，避免 UI 显示 [object Object]。
  if (document?.plan && (document.stage === 'preproduction' || document.stage === 'production')) {
    document.plan = normalizeDirectorPlanSpace(
      document.stage,
      normalizeDirectorPlanIntent(document.stage, document.plan as Record<string, any>),
    )
  }
  return document
}

function episodeOrThrow(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  return episode
}

function sourceTextOf(episode: typeof schema.episodes.$inferSelect, kind: 'raw_content' | 'formatted_script'): string {
  return String(kind === 'raw_content' ? episode.content : episode.scriptContent).trim()
}

function defaultSourceKind(episode: typeof schema.episodes.$inferSelect): 'raw_content' | 'formatted_script' {
  return String(episode.content || '').trim() ? 'raw_content' : 'formatted_script'
}

function sourceIsStale(row: typeof schema.storyboardV2Plans.$inferSelect, document: DirectorPlanDocument): boolean {
  if (document.stage === 'preproduction' && document.source.kind === 'formatted_script') {
    // 冻结快照是 D0 的事实源；剧本适配写 scriptContent 不等于改 D0 源。
    return !document.source.snapshot || document.source.hash !== sha256(document.source.snapshot)
  }
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, row.episodeId)).get()
  if (!episode) return true
  const current = document.stage === 'preproduction'
    ? sourceTextOf(episode, 'raw_content')
    : sourceTextOf(episode, 'formatted_script')
  if (!current) return true
  return sha256(current) !== document.source.hash
}

function sourcePlanIsStale(row: typeof schema.storyboardV2Plans.$inferSelect, document: DirectorPlanDocument): boolean {
  if (document.stage !== 'production' || !document.source.sourcePlanId) return false
  const source = db.select().from(schema.storyboardV2Plans).where(eq(schema.storyboardV2Plans.id, document.source.sourcePlanId)).get()
  if (!source || source.planKind !== 'director' || source.stage !== 'preproduction') return true
  if (source.status !== 'approved') return true
  if (source.planHash !== document.source.d0Hash) return true
  // D1 绑定的是“已批准导演剧本方案”的版本，不是最新草稿。
  // 新草稿只是审阅中的候选版本，不能让已批准版本及其下游失活；
  // 只有批准了新版本（旧版被置 superseded）或源材料变化才需要重新生成 D1。
  return sourceIsStale(source, parseDocument(source))
}

export function directorPlanView(row: typeof schema.storyboardV2Plans.$inferSelect): DirectorPlanView {
  const document = parseDocument(row)
  // 只由源材料与上游计划决定是否过期。
  // 资产清单的增减（系统自动补齐同名主体、关联状态）不构成过期：方案里的镜头内容没变，
  // 下游按当前资产取参考图即可。把资产算进 stale 曾让一次后台自动维护作废整条视觉链。
  const stale = sourceIsStale(row, document) || sourcePlanIsStale(row, document)
  if (document.stage === 'production' && row.sourcePlanId) {
    const source = getDirectorPlan(row.sourcePlanId)
    const episode = episodeOrThrow(row.episodeId)
    const characters = db.select({ name: schema.characters.name }).from(schema.characters)
      .where(and(eq(schema.characters.dramaId, row.dramaId), isNull(schema.characters.deletedAt))).all()
    const script = String(episode.scriptContent || '').trim()
    document.gates = validateDirectorPlan('production', document.plan, {
      sourceText: script, sourceLength: script.length,
      d0Plan: source?.document.plan,
      d0SourceText: source?.document.source.snapshot,
      knownCharacters: characters.map(item => item.name),
      ...segmentValidationOptions(row.episodeId, document.plan),
    })
  }
  const episodeNumber = db.select({ episodeNumber: schema.episodes.episodeNumber })
    .from(schema.episodes)
    .where(eq(schema.episodes.id, row.episodeId))
    .get()?.episodeNumber ?? null
  return {
    id: row.id,
    episode_id: row.episodeId,
    episode_number: episodeNumber,
    drama_id: row.dramaId,
    plan_kind: 'director',
    stage: document.stage,
    family_id: row.familyId ?? null,
    version: row.version,
    status: row.status,
    stale,
    source_plan_id: row.sourcePlanId ?? null,
    source_plan_version: row.sourcePlanVersion ?? null,
    source_kind: row.sourceKind || document.source.kind,
    source_hash: row.sourceHash || document.source.hash,
    plan_hash: row.planHash || '',
    d0_hash: document.source.d0Hash || null,
    schema_version: row.schemaVersion || document.schemaVersion || 1,
    skill_versions: row.skillVersionsJson ? JSON.parse(row.skillVersionsJson) : null,
    knowledge_versions: row.knowledgeVersionsJson ? JSON.parse(row.knowledgeVersionsJson) : null,
    asset_versions: row.assetVersionsJson ? JSON.parse(row.assetVersionsJson) : null,
    document,
    issues: document.gates?.issues || [],
    gate: document.gates?.gate || { passed: false, errorCount: 1, warningCount: 0 },
    approved_by: row.approvedBy ?? null,
    approved_at: row.approvedAt ?? null,
    approval_note: row.approvalNote ?? null,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

export function getDirectorPlan(id: number): DirectorPlanView | null {
  const row = db.select().from(schema.storyboardV2Plans).where(eq(schema.storyboardV2Plans.id, id)).get()
  return row && row.planKind === 'director' ? directorPlanView(row) : null
}

export function getLatestDirectorPlan(episodeId: number, stage?: DirectorPlanStage): DirectorPlanView | null {
  const conditions = [
    eq(schema.storyboardV2Plans.episodeId, episodeId),
    eq(schema.storyboardV2Plans.planKind, 'director'),
  ]
  if (stage) conditions.push(eq(schema.storyboardV2Plans.stage, stage))
  const row = db.select().from(schema.storyboardV2Plans)
    .where(and(...conditions))
    .orderBy(desc(schema.storyboardV2Plans.version), desc(schema.storyboardV2Plans.id))
    .get()
  return row ? directorPlanView(row) : null
}

export function listDirectorPlans(episodeId: number, stage?: DirectorPlanStage): DirectorPlanView[] {
  const conditions = [
    eq(schema.storyboardV2Plans.episodeId, episodeId),
    eq(schema.storyboardV2Plans.planKind, 'director'),
  ]
  if (stage) conditions.push(eq(schema.storyboardV2Plans.stage, stage))
  return db.select().from(schema.storyboardV2Plans)
    .where(and(...conditions))
    .orderBy(desc(schema.storyboardV2Plans.version), desc(schema.storyboardV2Plans.id))
    .all()
    .map(directorPlanView)
}

export function getApprovedDirectorPlan(episodeId: number, stage: DirectorPlanStage): DirectorPlanView | null {
  const row = db.select().from(schema.storyboardV2Plans)
    .where(and(
      eq(schema.storyboardV2Plans.episodeId, episodeId),
      eq(schema.storyboardV2Plans.planKind, 'director'),
      eq(schema.storyboardV2Plans.stage, stage),
      eq(schema.storyboardV2Plans.status, 'approved'),
    ))
    .orderBy(desc(schema.storyboardV2Plans.version), desc(schema.storyboardV2Plans.id))
    .get()
  if (!row) return null
  // approved baseline 与 draft 并存是正常状态：剧本/拍摄方案/分镜只消费基线，
  // 草稿审阅不会让基线消失。批准新版本时 approveDirectorPlan 会把旧版置 superseded。
  const view = directorPlanView(row)
  return view.stale ? null : view
}

export function assertApprovedDirectorPlan(episodeId: number, stage: DirectorPlanStage): DirectorPlanView {
  const plan = getApprovedDirectorPlan(episodeId, stage)
  if (plan) return plan
  throw new Error(stage === 'preproduction'
    ? '本集还没有已批准的导演剧本方案，请先预览并批准'
    : '本集还没有已批准的导演拍摄方案，请先预览并批准')
}

export async function createDirectorPlan(input: CreateDirectorPlanInput): Promise<DirectorPlanView> {
  return db.transaction(() => {
  if (input.expectedInputFingerprint && directorSourceFingerprint(input.episodeId, input.stage) !== input.expectedInputFingerprint) throw new Error('导演生成期间源材料或依赖已变化，旧草案未写入，请重新读取源材料')
  const episode = episodeOrThrow(Number(input.episodeId))
  const stage = input.stage
  if (stage !== 'preproduction' && stage !== 'production') throw new Error('导演计划阶段无效')
  const rawPlan = record(input.plan)
  if (!rawPlan) throw new Error('导演计划必须是对象')
  const inputContext = input.context
  if (!inputContext?.skills?.hash || !inputContext?.knowledge?.version) {
    throw new Error('导演计划缺少 Skill/知识上下文，不能保存；请通过 director_planner 或捕获上下文后再创建')
  }

  const sourceKind = stage === 'preproduction'
    ? (input.sourceKind || defaultSourceKind(episode))
    : 'formatted_script'
  const sourceText = sourceTextOf(episode, sourceKind)
  if (!sourceText) {
    throw new Error(stage === 'preproduction' ? '该集没有可用的源材料' : '该集还没有格式化剧本，不能生成导演拍摄方案')
  }
  const sourceHash = sha256(sourceText)

  let sourcePlan: DirectorPlanView | null = null
  if (stage === 'production') {
    const requestedId = Number(input.sourcePlanId || 0)
    sourcePlan = requestedId ? getDirectorPlan(requestedId) : getApprovedDirectorPlan(episode.id, 'preproduction')
    if (!sourcePlan
      || sourcePlan.episode_id !== episode.id
      || sourcePlan.stage !== 'preproduction'
      || sourcePlan.status !== 'approved'
      || sourcePlan.stale) {
      throw new Error('导演拍摄方案必须引用已批准且未过期的导演剧本方案')
    }
  }
  const context = stage === 'production'
    ? { ...inputContext, assets: episodeDirectorAssetVersions(episode.id) }
    : inputContext

  const characters = db.select({ name: schema.characters.name }).from(schema.characters)
    .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const alignSources = [sourceText, sourcePlan?.document.source.snapshot].filter((item): item is string => Boolean(item))
  const plan = alignDirectorSourceReferences(autofixDirectorPlan(stage, normalizeDirectorPlanIntent(stage, rawPlan), {
    knownCharacters: characters.map(item => item.name),
    d0Plan: sourcePlan?.document.plan || null,
  }), alignSources)
  // 段级拍摄方案：归一化后回写，保证落库的是结构稳定的对象；节拍覆盖由 validateSegmentPlans 核对。
  if (stage === 'production') {
    const record_ = record(plan)
    if (record_ && Array.isArray(record_.segmentPlans) && record_.segmentPlans.length) {
      record_.segmentPlans = normalizeSegmentPlans(record_.segmentPlans)
    }
  }
  const validation = validateDirectorPlan(stage, plan, {
    sourceLength: sourceText.length,
    sourceText,
    knownCharacters: characters.map(item => item.name),
    d0Plan: sourcePlan?.document.plan || null,
    d0SourceText: sourcePlan?.document.source.snapshot,
    ...segmentValidationOptions(episode.id, plan),
  })
  const ts = now()
  const document: DirectorPlanDocument = {
    schemaVersion: DIRECTOR_PLAN_SCHEMA_VERSION,
    kind: 'director',
    stage,
    source: {
      kind: sourceKind,
      hash: sourceHash,
      ...(stage === 'preproduction' ? { snapshot: sourceText } : {}),
      episodeId: episode.id,
      dramaId: episode.dramaId,
      ...(sourcePlan ? {
        sourcePlanId: sourcePlan.id,
        sourcePlanVersion: sourcePlan.version,
        d0Hash: sourcePlan.plan_hash,
      } : {}),
    },
    context,
    plan,
    gates: validation,
    createdBy: input.createdBy || 'local-operator',
  }
  const planHash = directorPlanHash(plan)
  const latest = db.select({ version: schema.storyboardV2Plans.version })
    .from(schema.storyboardV2Plans)
    .where(and(
      eq(schema.storyboardV2Plans.episodeId, episode.id),
      eq(schema.storyboardV2Plans.planKind, 'director'),
      eq(schema.storyboardV2Plans.stage, stage),
    ))
    .orderBy(desc(schema.storyboardV2Plans.version))
    .get()
  const version = Number(latest?.version || 0) + 1

  const inserted = db.insert(schema.storyboardV2Plans).values({
    episodeId: episode.id,
    dramaId: episode.dramaId,
    planKind: 'director',
    stage,
    familyId: sourcePlan ? (sourcePlan.family_id || sourcePlan.id) : null,
    sourcePlanId: sourcePlan?.id ?? null,
    sourcePlanVersion: sourcePlan?.version ?? null,
    sourceKind,
    sourceHash,
    planHash,
    schemaVersion: DIRECTOR_PLAN_SCHEMA_VERSION,
    skillVersionsJson: JSON.stringify(context.skills),
    knowledgeVersionsJson: JSON.stringify(context.knowledge),
    assetVersionsJson: JSON.stringify(context.assets),
    version,
    status: 'draft',
    planJson: JSON.stringify(document),
    issuesJson: JSON.stringify(validation.issues),
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()

  if (stage === 'preproduction' && !inserted.familyId) {
    db.update(schema.storyboardV2Plans)
      .set({ familyId: inserted.id, updatedAt: ts })
      .where(eq(schema.storyboardV2Plans.id, inserted.id))
      .run()
  }
  return getDirectorPlan(inserted.id)!
  }, { behavior: 'immediate' })
}

export function directorSourceFingerprint(
  episodeId: number,
  stage?: 'preproduction' | 'production',
): string {
  return db.transaction(() => {
    const episode = episodeOrThrow(episodeId)
    const drama = db.select().from(schema.dramas).where(eq(schema.dramas.id, episode.dramaId)).get()
    const d0 = getApprovedDirectorPlan(episodeId, 'preproduction')
    return sha256(JSON.stringify({ content: episode.content, script: episode.scriptContent, drama,
      d0: d0 ? [d0.id, d0.version, d0.plan_hash] : null,
      assets: stage === 'production'
        ? episodeDirectorAssetVersions(episodeId)
        : currentDirectorAssetVersions(episode.dramaId),
      contracts: db.select().from(schema.sceneContracts).where(eq(schema.sceneContracts.dramaId, episode.dramaId)).all() }))
  })
}

export interface DirectorPatchOperation {
  op: 'set' | 'add' | 'remove'
  path: string
  value?: any
}

export interface DirectorPlanPatchInput {
  baseHash: string
  operations: DirectorPatchOperation[]
  reason?: string
  scope?: { allowPaths?: string[] }
  createdBy?: string
}

export interface ReviseDirectorPlanInput {
  baseHash: string
  plan: Record<string, any>
  reason?: string
  createdBy?: string
}

function deepEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right))
}

function sceneKeyOf(value: unknown): string {
  return text(record(value)?.sceneKey)
}

function keyShotIdOf(value: unknown): string {
  const shot = record(value)
  return text(shot?.directorShotId || shot?.shotId)
}

function assertDirectorPlanIdentity(basePlan: Record<string, any>, nextPlan: Record<string, any>, stage: DirectorPlanStage, sources: string[] = []): void {
  const nextScenes = new Map<string, any>()
  for (const scene of array(nextPlan.scenes)) {
    const key = sceneKeyOf(scene)
    if (key) nextScenes.set(key, scene)
  }
  for (const baseScene of array(basePlan.scenes)) {
    const key = sceneKeyOf(baseScene)
    if (!key) continue
    const nextScene = nextScenes.get(key)
    if (!nextScene) throw new Error(`修改不能删除或重命名场次：${key}`)
    if (!deepEqual(record(baseScene)?.sourceRefs, record(nextScene)?.sourceRefs) && !sourceReferenceCorrectionAllowed(record(baseScene)?.sourceRefs, record(nextScene)?.sourceRefs, sources)) {
      throw new Error(`场次 ${key} 的 sourceRefs 是不可变依据，不能通过修改器改写`)
    }
  }

  const nextShots = new Map<string, any>()
  for (const shot of array(nextPlan.keyShots)) {
    const id = keyShotIdOf(shot)
    if (id) nextShots.set(id, shot)
  }
  for (const baseShot of array(basePlan.keyShots)) {
    const id = keyShotIdOf(baseShot)
    if (!id) continue
    const nextShot = nextShots.get(id)
    if (!nextShot) throw new Error(`修改不能删除或重命名关键镜头：${id}`)
    if (!deepEqual(record(baseShot)?.sourceRefs, record(nextShot)?.sourceRefs) && !sourceReferenceCorrectionAllowed(record(baseShot)?.sourceRefs, record(nextShot)?.sourceRefs, sources)) {
      throw new Error(`关键镜头 ${id} 的 sourceRefs 是不可变依据，不能通过修改器改写`)
    }
    if (stage === 'production' && text(record(baseShot)?.sourceD0ShotId) !== text(record(nextShot)?.sourceD0ShotId)) {
      throw new Error(`关键镜头 ${id} 的 sourceD0ShotId 是不可变映射，不能通过修改器改写`)
    }
  }
}

function decodePointerSegment(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~')
}

function splitPointer(path: string): string[] {
  if (!path.startsWith('/') || path === '/') throw new Error(`补丁 path 必须指向字段：${path}`)
  return path.slice(1).split('/').map(decodePointerSegment)
}

function assertScope(path: string, allowPaths?: string[]): void {
  if (!allowPaths?.length) return
  const allowed = allowPaths.some(prefix => path === prefix || path.startsWith(`${prefix}/`))
  if (!allowed) throw new Error(`补丁超出允许范围：${path}`)
}

function applyPatchOperation(plan: Record<string, any>, operation: DirectorPatchOperation): void {
  const segments = splitPointer(operation.path)
  const key = segments.pop()!
  let parent: any = plan
  for (const segment of segments) {
    if (parent == null || typeof parent !== 'object') throw new Error(`补丁 path 无法解析：${operation.path}`)
    parent = Array.isArray(parent) ? parent[Number(segment)] : parent[segment]
  }
  if (parent == null || typeof parent !== 'object') throw new Error(`补丁 path 无法解析：${operation.path}`)

  if (Array.isArray(parent)) {
    if (key === '-') {
      if (operation.op === 'add' || operation.op === 'set') parent.push(operation.value)
      else throw new Error(`数组 - 只能用于 add/set：${operation.path}`)
      return
    }
    const index = Number(key)
    if (!Number.isSafeInteger(index) || index < 0) throw new Error(`补丁数组下标无效：${operation.path}`)
    if (operation.op === 'add') {
      if (index > parent.length) throw new Error(`补丁 add 下标越界：${operation.path}`)
      parent.splice(index, 0, operation.value)
      return
    }
    if (index >= parent.length) throw new Error(`补丁目标不存在：${operation.path}`)
    if (operation.op === 'remove') parent.splice(index, 1)
    else parent[index] = operation.value
    return
  }

  if (operation.op === 'add') {
    if (Object.prototype.hasOwnProperty.call(parent, key)) throw new Error(`补丁 add 目标已存在：${operation.path}`)
    parent[key] = operation.value
    return
  }
  // set 按 upsert 处理：AI 返修常需要补一个原本不存在的字段（如 actionId），
  // 强制区分 add/set 会让模型在“字段已存在吗”上反复失败，形成无意义返修循环。
  // remove 仍严格校验目标存在，避免静默删除失败被当成成功。
  if (operation.op === 'remove' && !Object.prototype.hasOwnProperty.call(parent, key)) {
    throw new Error(`补丁目标不存在：${operation.path}`)
  }
  if (operation.op === 'remove') delete parent[key]
  else parent[key] = operation.value
}

function validateRevisionSource(
  old: DirectorPlanView,
): { sourceLength: number; sourceText: string; sourcePlan: DirectorPlanView | null; characters: string[] } {
  if (old.stale) throw new Error('导演计划基于旧源材料/旧剧本，不能修改；请重新生成或重新核对')
  const episode = episodeOrThrow(old.episode_id)
  const sourceText = old.stage === 'preproduction'
    ? String(old.document.source.snapshot || '')
    : String(episode.scriptContent || '').trim()
  const sourceLength = sourceText.length
  if (!sourceLength) throw new Error('计划缺少可用源材料，不能修改')
  let sourcePlan: DirectorPlanView | null = null
  if (old.stage === 'production') {
    if (!old.source_plan_id) throw new Error('导演拍摄方案缺少导演剧本方案来源，不能修改')
    sourcePlan = getDirectorPlan(old.source_plan_id)
    if (!sourcePlan || sourcePlan.episode_id !== old.episode_id || sourcePlan.status !== 'approved' || sourcePlan.stale) {
      throw new Error('导演拍摄方案引用的导演剧本方案已失效，不能继续修改')
    }
  }
  const characters = db.select({ name: schema.characters.name }).from(schema.characters)
    .where(and(eq(schema.characters.dramaId, old.drama_id), isNull(schema.characters.deletedAt)))
    .all()
    .map(item => item.name)
  return { sourceLength, sourceText, sourcePlan, characters }
}

export function reviseDirectorPlan(id: number, input: ReviseDirectorPlanInput): DirectorPlanView {
  const old = getDirectorPlan(id)
  if (!old) throw new Error('导演计划不存在')
  if (old.status === 'superseded') throw new Error('导演计划已被新版本替代')
  const latestView = getLatestDirectorPlan(old.episode_id, old.stage)
  if (latestView && latestView.id !== old.id) throw new Error('已有更新版本，请基于最新版本修改')
  if (!input.baseHash || input.baseHash !== old.plan_hash) throw new Error('导演计划已变化，请基于最新版本修改')
  const rawPlan = record(input.plan)
  if (!rawPlan) throw new Error('导演计划必须是对象')
  const { sourceLength, sourceText, sourcePlan, characters } = validateRevisionSource(old)
  const alignSources = [sourceText, sourcePlan?.document.source.snapshot].filter((item): item is string => Boolean(item))
  const normalized = alignDirectorSourceReferences(normalizeDirectorPlanSpace(old.stage, normalizeDirectorPlanIntent(old.stage, rawPlan)), alignSources)
  assertDirectorPlanIdentity(old.document.plan, normalized, old.stage, [sourceText, sourcePlan?.document.source.snapshot || ''])
  const plan = autofixDirectorPlan(old.stage, normalized, {
    knownCharacters: characters,
    d0Plan: sourcePlan?.document.plan || null,
  })
  const validation = validateDirectorPlan(old.stage, plan, {
    sourceLength,
    sourceText,
    knownCharacters: characters,
    d0Plan: sourcePlan?.document.plan || null,
    d0SourceText: sourcePlan?.document.source.snapshot,
    ...segmentValidationOptions(old.episode_id, plan),
  })
  const latestRow = db.select({ version: schema.storyboardV2Plans.version })
    .from(schema.storyboardV2Plans)
    .where(and(
      eq(schema.storyboardV2Plans.episodeId, old.episode_id),
      eq(schema.storyboardV2Plans.planKind, 'director'),
      eq(schema.storyboardV2Plans.stage, old.stage),
    ))
    .orderBy(desc(schema.storyboardV2Plans.version))
    .get()
  const version = Number(latestRow?.version || 0) + 1
  const ts = now()
  const document: DirectorPlanDocument = {
    ...old.document,
    plan,
    gates: validation,
    createdBy: input.createdBy || old.document.createdBy || 'local-operator',
    lastChange: {
      reason: input.reason || '',
      createdBy: input.createdBy || 'local-operator',
      at: ts,
    },
  }
  const planHash = directorPlanHash(plan)
  const inserted = db.insert(schema.storyboardV2Plans).values({
    episodeId: old.episode_id,
    dramaId: old.drama_id,
    planKind: 'director',
    stage: old.stage,
    familyId: old.family_id,
    sourcePlanId: old.source_plan_id,
    sourcePlanVersion: old.source_plan_version,
    sourceKind: old.source_kind,
    sourceHash: old.source_hash,
    planHash,
    schemaVersion: old.schema_version,
    skillVersionsJson: old.skill_versions ? JSON.stringify(old.skill_versions) : null,
    knowledgeVersionsJson: old.knowledge_versions ? JSON.stringify(old.knowledge_versions) : null,
    assetVersionsJson: old.asset_versions ? JSON.stringify(old.asset_versions) : null,
    version,
    status: 'draft',
    planJson: JSON.stringify(document),
    issuesJson: JSON.stringify(validation.issues),
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  return getDirectorPlan(inserted.id)!
}

/** D1 场次 beatIds 是可由关键镜头/上游 D0 推导的字段；缺字段时生成一个新草稿版本。 */
export function deriveD1SceneBeatIds(
  planId: number,
  input: { createdBy?: string } = {},
): { view: DirectorPlanView; repaired: number } {
  const old = getDirectorPlan(planId)
  if (!old) throw new Error('导演计划不存在')
  if (old.stage !== 'production') throw new Error('只有导演拍摄方案支持按关键镜头补全场次 Beat')
  if (old.status !== 'draft') throw new Error('只有草案可以自动补全场次 Beat；已批准计划请先重新生成草案')
  if (old.stale) throw new Error('导演计划基于旧剧本，不能自动修复；请重新生成导演拍摄方案')
  const plan = JSON.parse(JSON.stringify(old.document.plan)) as AnyRecord
  const scenes = array(plan.scenes)
  const keyShots = array(plan.keyShots)
  const source = old.source_plan_id ? getDirectorPlan(old.source_plan_id) : null
  const d0Plan = record(source?.document?.plan) || {}
  const d0Scenes = array(d0Plan.scenes)
  const d0Beats = array(d0Plan.keyBeats)
  let repaired = 0
  for (const rawScene of scenes) {
    const scene = record(rawScene)
    if (!scene) continue
    const existing = array(scene.beatIds).map(text).filter(Boolean)
    if (existing.length) continue
    const sceneKey = text(scene.sceneKey)
    const fromShots = keyShots
      .filter(shot => text(record(shot)?.sceneKey) === sceneKey)
      .flatMap(shot => array(record(shot)?.beatIds).map(text).filter(Boolean))
    const d0Scene = d0Scenes.map(record).find(item => text(item?.sceneKey) === sceneKey)
    const fromD0Scene = array(d0Scene?.beatIds).map(text).filter(Boolean)
    const fromD0Beats = d0Beats
      .map(record)
      .filter(beat => !text(beat?.sceneKey) || text(beat?.sceneKey) === sceneKey)
      .map(beat => text(beat?.beatId || beat?.id))
      .filter(Boolean)
    const beatIds = [...new Set([...fromShots, ...fromD0Scene, ...fromD0Beats])]
    if (!beatIds.length) continue
    scene.beatIds = beatIds
    repaired++
  }
  if (!repaired) return { view: old, repaired: 0 }
  const view = reviseDirectorPlan(planId, {
    baseHash: old.plan_hash,
    plan,
    reason: '按关键镜头补全场次 beatIds',
    createdBy: input.createdBy || 'local-operator',
  })
  return { view, repaired }
}

export function applyDirectorPlanPatch(id: number, input: DirectorPlanPatchInput): DirectorPlanView {
  const old = getDirectorPlan(id)
  if (!old) throw new Error('导演计划不存在')
  if (!input.baseHash || input.baseHash !== old.plan_hash) throw new Error('导演计划已变化，请基于最新版本修改')
  if (!Array.isArray(input.operations) || !input.operations.length) throw new Error('补丁不能为空')
  const plan = JSON.parse(JSON.stringify(old.document.plan)) as Record<string, any>
  for (const operation of input.operations) {
    if (!operation || !['set', 'add', 'remove'].includes(operation.op)) throw new Error('补丁操作无效')
    assertScope(operation.path, input.scope?.allowPaths)
    applyPatchOperation(plan, operation)
  }
  return reviseDirectorPlan(id, {
    baseHash: input.baseHash,
    plan,
    reason: input.reason,
    createdBy: input.createdBy,
  })
}

/** Q6：从历史版本恢复为新的 draft，不覆盖当前版本，不自动批准。 */
export function restoreDirectorPlan(id: number, input: { createdBy?: string; reason?: string } = {}): DirectorPlanView {
  const source = getDirectorPlan(id)
  if (!source) throw new Error('导演计划不存在')
  if (source.stale) throw new Error('要恢复的导演计划已过期，不能恢复')
  const { sourceLength, sourceText, sourcePlan, characters } = validateRevisionSource(source)
  const alignSources = [sourceText, sourcePlan?.document.source.snapshot].filter((item): item is string => Boolean(item))
  const restoredPlan = alignDirectorSourceReferences(autofixDirectorPlan(source.stage, normalizeDirectorPlanIntent(source.stage, source.document.plan as Record<string, any>), {
    knownCharacters: characters,
    d0Plan: sourcePlan?.document.plan || null,
  }), alignSources)
  const validation = validateDirectorPlan(source.stage, restoredPlan, {
    sourceLength,
    sourceText,
    knownCharacters: characters,
    d0Plan: sourcePlan?.document.plan || null,
    d0SourceText: sourcePlan?.document.source.snapshot,
    ...segmentValidationOptions(source.episode_id, restoredPlan),
  })
  const latestRow = db.select({ version: schema.storyboardV2Plans.version })
    .from(schema.storyboardV2Plans)
    .where(and(
      eq(schema.storyboardV2Plans.episodeId, source.episode_id),
      eq(schema.storyboardV2Plans.planKind, 'director'),
      eq(schema.storyboardV2Plans.stage, source.stage),
    ))
    .orderBy(desc(schema.storyboardV2Plans.version))
    .get()
  const version = Number(latestRow?.version || 0) + 1
  const ts = now()
  const document: DirectorPlanDocument = {
    ...source.document,
    plan: restoredPlan,
    gates: validation,
    createdBy: input.createdBy || 'local-operator',
    lastChange: {
      reason: input.reason || `恢复历史版本 v${source.version}`,
      createdBy: input.createdBy || 'local-operator',
      at: ts,
    },
  }
  const inserted = db.insert(schema.storyboardV2Plans).values({
    episodeId: source.episode_id,
    dramaId: source.drama_id,
    planKind: 'director',
    stage: source.stage,
    familyId: source.family_id,
    sourcePlanId: source.source_plan_id,
    sourcePlanVersion: source.source_plan_version,
    sourceKind: source.source_kind,
    sourceHash: source.source_hash,
    planHash: directorPlanHash(restoredPlan),
    schemaVersion: source.schema_version,
    skillVersionsJson: source.skill_versions ? JSON.stringify(source.skill_versions) : null,
    knowledgeVersionsJson: source.knowledge_versions ? JSON.stringify(source.knowledge_versions) : null,
    assetVersionsJson: source.asset_versions ? JSON.stringify(source.asset_versions) : null,
    version,
    status: 'draft',
    planJson: JSON.stringify(document),
    issuesJson: JSON.stringify(validation.issues),
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  return getDirectorPlan(inserted.id)!
}

export function approveDirectorPlan(id: number, input: { approvedBy?: string; note?: string; automaticReviewKey?: string } = {}): DirectorPlanView {
  const view = getDirectorPlan(id)
  if (!view) throw new Error('导演计划不存在')
  if (view.status === 'approved') throw new Error('导演计划已经批准')
  if (view.status === 'superseded') throw new Error('导演计划已被新版替代')
  if (view.stale) throw new Error('导演计划基于旧源材料/旧剧本，不能批准')
  // 审批只针对当前展示给操作者的不可变内容。修复必须通过显式保存产生新草稿。
  const { sourceLength, sourceText, sourcePlan, characters } = validateRevisionSource(view)
  // 段级方案的节拍覆盖必须按本集 BeatSheet 校验：与 createDirectorPlan 同一口径。
  // 不传的话审批期会把段级方案误判为「不属于本集任何剧本段」（段标签与节拍都拿不到基准）。
  const validation = validateDirectorPlan(view.stage, view.document.plan as Record<string, any>, {
    sourceLength,
    sourceText,
    knownCharacters: characters,
    d0Plan: sourcePlan?.document.plan || null,
    d0SourceText: sourcePlan?.document.source.snapshot,
    ...segmentValidationOptions(view.episode_id, view.document.plan),
  })
  // 结构门禁是批准的硬不变量：审核岗位证据不能替代 sourceRefs/连续性等 error 修复。
  //
  // 唯一例外：段级方案的「缺段」（D1-SEG-MISSING）。缺段说明还有段没产出，
  // 那是待补的工作，不是这份计划内容有错——拦住它会让已产出的段全部作废
  // （ep13：S03 一次失败，S01/S02 的 29 镜一起不生效）。
  // 缺段由下游 D1-MAP-SEGMENT / P1-G1 显式阻断，界面能看到「还缺哪段」并单独补。
  // 只对段级方案放行：D1-SEG-MISSING 只可能由段级方案产生。
  const hasSegments = view.stage === 'production' && hasSegmentPlans(view.document.plan)
  const firstError = validation.issues.find(issue =>
    issue.severity === 'error' && !(hasSegments && issue.ruleId === 'D1-SEG-MISSING'))
  if (firstError) {
    throw new Error(`导演计划存在未解决的结构问题：${firstError.ruleId} ${firstError.message}`)
  }
  const warnings = validation.issues.filter(issue => issue.severity === 'warning')
  const note = String(input.note || '').trim()
  if (warnings.length && !note) throw new Error('导演计划有警告，批准时必须填写例外理由')
  const approvedBy = String(input.approvedBy || 'local-operator').trim() || 'local-operator'
  const ts = now()
  db.transaction((tx) => {
    tx.update(schema.storyboardV2Plans)
      .set({ status: 'superseded', updatedAt: ts })
      .where(and(
        eq(schema.storyboardV2Plans.episodeId, view.episode_id),
        eq(schema.storyboardV2Plans.planKind, 'director'),
        eq(schema.storyboardV2Plans.stage, view.stage),
        eq(schema.storyboardV2Plans.status, 'approved'),
      ))
      .run()
    tx.update(schema.storyboardV2Plans)
      .set({
        status: 'approved',
        approvedBy,
        approvedAt: ts,
        approvalNote: note || null,
        confirmedAt: ts,
        updatedAt: ts,
      })
      .where(eq(schema.storyboardV2Plans.id, id))
      .run()
  })
  return getDirectorPlan(id)!
}
