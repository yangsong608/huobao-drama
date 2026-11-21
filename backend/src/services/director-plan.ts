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
  knownCharacters?: string[]
  d0Plan?: Record<string, any> | null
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
  return Boolean(text(ref.text))
    || Number.isFinite(Number(ref.start))
    || Number.isFinite(Number(ref.end))
}

function checkSourceRefs(
  refs: any[],
  sourceLength: number | undefined,
  add: (ruleId: string, severity: DirectorPlanIssueSeverity, message: string, evidence: string, action: string) => void,
  label: string,
  ruleId = 'D0-SOURCE',
): void {
  if (!refs.length) {
    add(ruleId, 'error', `${label}缺少 sourceRefs`, label, '补源文/剧本片段范围或明确例外')
    return
  }
  if (refs.some(ref => !hasSourceEvidence(ref))) {
    add(ruleId, 'error', `${label}的 sourceRefs 没有可验证的源文证据`, label, 'sourceRefs 至少写 text 或 start/end')
  }
  if (sourceLength != null) {
    const invalid = refs.find(ref => (Number.isFinite(Number(ref.start)) && Number(ref.start) < 0)
      || (Number.isFinite(Number(ref.end)) && Number(ref.end) > sourceLength)
      || (Number.isFinite(Number(ref.start)) && Number.isFinite(Number(ref.end)) && Number(ref.start) > Number(ref.end)))
    if (invalid) add(ruleId, 'error', `${label}的源文范围越界或起止颠倒`, label, '修正 sourceRefs 的 start/end')
  }
}

function countGate(issues: DirectorPlanIssue[]): DirectorPlanGate {
  const errorCount = issues.filter(issue => issue.severity === 'error').length
  const warningCount = issues.filter(issue => issue.severity === 'warning').length
  return { passed: errorCount === 0, errorCount, warningCount }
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
    if (!text(plan.episodeIntent)) add('D0-INTENT', 'error', '缺少 episodeIntent', 'episodeIntent', '写本集核心看点/情绪弧/集尾钩子')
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
      checkSourceRefs(sourceRefs(scene.sourceRefs), options.sourceLength, add, `${label} sourceRefs`)
      for (const name of array(scene.cast).map(text).filter(Boolean)) {
        if (knownCharacters.size && !knownCharacters.has(name)) {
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
      checkSourceRefs(sourceRefs(shot.sourceRefs), options.sourceLength, add, `${label} sourceRefs`)
    }
    return { issues, gate: countGate(issues) }
  }

  const d0 = record(options.d0Plan)
  if (!d0) add('D1-SOURCE', 'error', 'D1 缺少已批准 D0', 'd0Plan', '先批准 D0 再生成 D1')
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
    checkSourceRefs(sourceRefs(scene.sourceRefs), options.sourceLength, add, `${label} sourceRefs`, 'D1-SOURCE')
  }

  const keyShots = array(plan.keyShots)
  if (!keyShots.length) add('D1-KEYSHOT', 'error', 'D1 没有关键导演镜头', 'keyShots', '至少保留 D0 的关键镜头')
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
    checkSourceRefs(sourceRefs(shot.sourceRefs), options.sourceLength, add, `${label} sourceRefs`, 'D1-SOURCE')
  }
  return { issues, gate: countGate(issues) }
}

function parseDocument(row: typeof schema.storyboardV2Plans.$inferSelect): DirectorPlanDocument {
  return JSON.parse(row.planJson) as DirectorPlanDocument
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
  return sourceIsStale(source, parseDocument(source))
}

export function directorPlanView(row: typeof schema.storyboardV2Plans.$inferSelect): DirectorPlanView {
  const document = parseDocument(row)
  const stale = sourceIsStale(row, document) || sourcePlanIsStale(row, document)
  return {
    id: row.id,
    episode_id: row.episodeId,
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
  const view = directorPlanView(row)
  return view.stale ? null : view
}

export function assertApprovedDirectorPlan(episodeId: number, stage: DirectorPlanStage): DirectorPlanView {
  const plan = getApprovedDirectorPlan(episodeId, stage)
  if (plan) return plan
  throw new Error(stage === 'preproduction'
    ? '本集还没有已批准的 D0 剧本导演预演，请先预览并批准 D0'
    : '本集还没有已批准的 D1 镜头导演预演，请先预览并批准 D1')
}

export async function createDirectorPlan(input: CreateDirectorPlanInput): Promise<DirectorPlanView> {
  const episode = episodeOrThrow(Number(input.episodeId))
  const stage = input.stage
  if (stage !== 'preproduction' && stage !== 'production') throw new Error('导演计划阶段无效')
  const plan = record(input.plan)
  if (!plan) throw new Error('导演计划必须是对象')
  const context = input.context
  if (!context?.skills?.hash || !context?.knowledge?.version) {
    throw new Error('导演计划缺少 Skill/知识上下文，不能保存；请通过 director_planner 或捕获上下文后再创建')
  }

  const sourceKind = stage === 'preproduction'
    ? (input.sourceKind || defaultSourceKind(episode))
    : 'formatted_script'
  const sourceText = sourceTextOf(episode, sourceKind)
  if (!sourceText) {
    throw new Error(stage === 'preproduction' ? '该集没有可用的源材料' : '该集还没有格式化剧本，不能生成 D1')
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
      throw new Error('D1 必须引用已批准且未过期的 D0')
    }
  }

  const characters = db.select({ name: schema.characters.name }).from(schema.characters)
    .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const validation = validateDirectorPlan(stage, plan, {
    sourceLength: sourceText.length,
    knownCharacters: characters.map(item => item.name),
    d0Plan: sourcePlan?.document.plan || null,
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

function assertDirectorPlanIdentity(basePlan: Record<string, any>, nextPlan: Record<string, any>, stage: DirectorPlanStage): void {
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
    if (!deepEqual(record(baseScene)?.sourceRefs, record(nextScene)?.sourceRefs)) {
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
    if (!deepEqual(record(baseShot)?.sourceRefs, record(nextShot)?.sourceRefs)) {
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
      if (operation.op !== 'add') throw new Error(`数组 - 只能用于 add：${operation.path}`)
      parent.push(operation.value)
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
  if (!Object.prototype.hasOwnProperty.call(parent, key)) throw new Error(`补丁目标不存在：${operation.path}`)
  if (operation.op === 'remove') delete parent[key]
  else parent[key] = operation.value
}

function validateRevisionSource(
  old: DirectorPlanView,
): { sourceLength: number; sourcePlan: DirectorPlanView | null; characters: string[] } {
  if (old.stale) throw new Error('导演计划基于旧源材料/旧剧本，不能修改；请重新生成或重新核对')
  const episode = episodeOrThrow(old.episode_id)
  const sourceLength = old.stage === 'preproduction'
    ? String(old.document.source.snapshot || '').length
    : String(episode.scriptContent || '').trim().length
  if (!sourceLength) throw new Error('计划缺少可用源材料，不能修改')
  let sourcePlan: DirectorPlanView | null = null
  if (old.stage === 'production') {
    if (!old.source_plan_id) throw new Error('D1 缺少 D0 来源，不能修改')
    sourcePlan = getDirectorPlan(old.source_plan_id)
    if (!sourcePlan || sourcePlan.episode_id !== old.episode_id || sourcePlan.status !== 'approved' || sourcePlan.stale) {
      throw new Error('D1 的 D0 已失效，不能继续修改 D1')
    }
  }
  const characters = db.select({ name: schema.characters.name }).from(schema.characters)
    .where(and(eq(schema.characters.dramaId, old.drama_id), isNull(schema.characters.deletedAt)))
    .all()
    .map(item => item.name)
  return { sourceLength, sourcePlan, characters }
}

export function reviseDirectorPlan(id: number, input: ReviseDirectorPlanInput): DirectorPlanView {
  const old = getDirectorPlan(id)
  if (!old) throw new Error('导演计划不存在')
  if (old.status === 'superseded') throw new Error('导演计划已被新版本替代')
  const latestView = getLatestDirectorPlan(old.episode_id, old.stage)
  if (latestView && latestView.id !== old.id) throw new Error('已有更新版本，请基于最新版本修改')
  if (!input.baseHash || input.baseHash !== old.plan_hash) throw new Error('导演计划已变化，请基于最新版本修改')
  const plan = record(input.plan)
  if (!plan) throw new Error('导演计划必须是对象')
  assertDirectorPlanIdentity(old.document.plan, plan, old.stage)
  const { sourceLength, sourcePlan, characters } = validateRevisionSource(old)
  const validation = validateDirectorPlan(old.stage, plan, {
    sourceLength,
    knownCharacters: characters,
    d0Plan: sourcePlan?.document.plan || null,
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
  assertDirectorPlanIdentity(old.document.plan, plan, old.stage)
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
  const { sourceLength, sourcePlan, characters } = validateRevisionSource(source)
  const validation = validateDirectorPlan(source.stage, source.document.plan, {
    sourceLength,
    knownCharacters: characters,
    d0Plan: sourcePlan?.document.plan || null,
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
    planHash: directorPlanHash(source.document.plan),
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

export function approveDirectorPlan(id: number, input: { approvedBy?: string; note?: string } = {}): DirectorPlanView {
  const view = getDirectorPlan(id)
  if (!view) throw new Error('导演计划不存在')
  if (view.status === 'approved') throw new Error('导演计划已经批准')
  if (view.status === 'superseded') throw new Error('导演计划已被新版本替代')
  if (view.stale) throw new Error('导演计划基于旧源材料/旧剧本，不能批准')
  if (view.issues.some(issue => issue.severity === 'error')) {
    const first = view.issues.find(issue => issue.severity === 'error')
    throw new Error(`导演计划门禁未通过：${first?.ruleId || ''} ${first?.message || ''}`.trim())
  }
  const warnings = view.issues.filter(issue => issue.severity === 'warning')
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