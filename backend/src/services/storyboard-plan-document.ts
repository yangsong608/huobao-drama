/** 五层计划信封：P1 → P2 → P3 → P4 一条门禁链，v2/v3 共用 storyboard_v2_plans。 */
import { createHash } from 'node:crypto'
import { and, desc, eq, inArray, isNull, ne } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import {
  buildBeatSheet,
  buildShotPlan,
  renderBeatShotPlanMarkdown,
  validateShotPlan,
  type BeatSheet,
  type ShotPlan,
  type ShotPlanOptions,
  type ShotPlanValidation,
} from './beat-shot-plan.js'
import {
  buildEditorialPlan,
  renderEditorialPlanMarkdown,
  type EditorialIssue,
  type EditorialPlan,
  type EditorialPolicy,
} from './editorial-plan.js'
import {
  resolveGenerationProfile,
  sliceEditorialShots,
  validateGenerationSlices,
  type GenerationProfile,
  type GenerationProfileInput,
  type GenerationSlice,
  type GenerationSliceValidation,
} from './generation-profile.js'
import {
  buildContinuityGate,
  type ContinuityGate,
  type ContinuitySoundUnit,
} from './storyboard-continuity.js'
import { getCanonicalSceneGroups } from './scene-canonical.js'
import { getSceneContractMap } from './scene-contract.js'
import { getV2ReviewChecklist } from './storyboard-v2-config.js'
import { getApprovedDirectorPlan, type DirectorPlanView } from './director-plan.js'
import { buildDirectorShotMappings, type DirectorMappingIssue, type DirectorShotMapping } from './director-shot-map.js'
import { normalizeShotPlanSceneSides } from './storyboard-side-normalizer.js'

export interface PlanDocumentOptions {
  p1?: ShotPlanOptions
  p2?: Partial<EditorialPolicy>
  profile?: GenerationProfileInput
  soundUnits?: ContinuitySoundUnit[]
  /** D1 approved 后传入；V3 生产默认强制。 */
  directorPlan?: DirectorPlanView | null
  requireDirectorPlan?: boolean
}

export type PlanStop = 'p1' | 'director' | 'p2' | 'p3' | 'p4' | null

export interface StoryboardPlanDocument {
  version: 3
  kind: 'v3'
  source: {
    episodeId: number | null
    dramaId: number | null
    sourceChars: number
    scenes: number
    beats: number
    /** 剧本指纹：剧本改写后旧计划必须重新生成。 */
    scriptHash: string
    directorPlanId?: number
    directorPlanVersion?: number
    directorPlanHash?: string
  }
  layers: {
    beatSheet: BeatSheet
    shotPlan: ShotPlan
    editorialPlan: EditorialPlan | null
    generationProfile: GenerationProfile | null
    slices: GenerationSlice[]
    continuity: ContinuityGate | null
    directorMappings?: DirectorShotMapping[]
  }
  gates: {
    p1: ShotPlanValidation
    director?: { passed: boolean; errorCount: number; warningCount: number } | null
    directorIssues?: DirectorMappingIssue[] | null
    p2: EditorialPlan['gate'] | null
    p2Issues: EditorialIssue[] | null
    p3: GenerationSliceValidation | null
    p4: ContinuityGate['gate'] | null
    combined: { passed: boolean; errorCount: number; warningCount: number; stoppedAt: PlanStop }
  }
}

export interface PlanDocumentView {
  id: number
  episode_id: number
  drama_id: number
  plan_kind: 'v3'
  version: number
  status: string
  stale: boolean
  document: StoryboardPlanDocument
  issues: PlanDocumentIssue[]
  review_checklist: ReturnType<typeof getV2ReviewChecklist>
  confirmed_at: string | null
  created_at: string
  updated_at: string
}

export function buildPlanDocument(sheet: BeatSheet, options: PlanDocumentOptions = {}): StoryboardPlanDocument {
  const shotPlan = buildShotPlan(sheet, options.p1)
  const p1 = validateShotPlan(sheet, shotPlan, { maxShotSeconds: options.p1?.maxShotSeconds })
  const base: StoryboardPlanDocument = {
    version: 3,
    kind: 'v3',
    source: {
      episodeId: null,
      dramaId: null,
      sourceChars: sheet.sourceChars,
      scenes: sheet.scenes.length,
      beats: sheet.beats.length,
      scriptHash: '',
    },
    layers: {
      beatSheet: sheet,
      shotPlan,
      editorialPlan: null,
      generationProfile: null,
      slices: [],
      continuity: null,
    },
    gates: {
      p1,
      p2: null,
      p2Issues: null,
      p3: null,
      p4: null,
      combined: {
        passed: false,
        errorCount: p1.gate.errorCount,
        warningCount: p1.gate.warningCount,
        stoppedAt: 'p1',
      },
    },
  }
  if (!p1.gate.passed) return base

  let directorErrors = 0
  let directorWarnings = 0
  if (options.directorPlan || options.requireDirectorPlan) {
    const director = options.directorPlan
      ? buildDirectorShotMappings(shotPlan, options.directorPlan, sheet)
      : {
          mappings: [] as DirectorShotMapping[],
          issues: [{
            ruleId: 'D1-MAP-00',
            severity: 'error' as const,
            shotIds: [],
            message: 'V3 分镜必须有已批准 D1',
            evidence: 'directorPlan',
            action: '先预览并批准 D1 镜头导演预演',
          }],
          gate: { passed: false, errorCount: 1, warningCount: 0 },
        }
    base.source.directorPlanId = options.directorPlan?.id
    base.source.directorPlanVersion = options.directorPlan?.version
    base.source.directorPlanHash = options.directorPlan?.plan_hash
    base.layers.directorMappings = director.mappings
    base.gates.director = director.gate
    base.gates.directorIssues = director.issues
    directorErrors = director.gate.errorCount
    directorWarnings = director.gate.warningCount
    if (!director.gate.passed) {
      base.gates.combined = {
        passed: false,
        errorCount: p1.gate.errorCount + directorErrors,
        warningCount: p1.gate.warningCount + directorWarnings,
        stoppedAt: 'director',
      }
      return base
    }
  }

  // 仅补缺省；显式轴线/人物关系不得被整场归一化抹除，冲突留给 P4。
  normalizeShotPlanSceneSides(shotPlan, base.layers.directorMappings || [])
  const editorialPlan = buildEditorialPlan(sheet, shotPlan, { policy: options.p2 })
  base.layers.editorialPlan = editorialPlan
  base.gates.p2 = editorialPlan.gate
  base.gates.p2Issues = editorialPlan.issues
  if (!editorialPlan.gate.passed) {
    base.gates.combined = {
      passed: false,
      errorCount: p1.gate.errorCount + directorErrors + editorialPlan.gate.errorCount,
      warningCount: p1.gate.warningCount + directorWarnings + editorialPlan.gate.warningCount,
      stoppedAt: 'p2',
    }
    return base
  }

  const profile = resolveGenerationProfile(options.profile || {})
  const slices = sliceEditorialShots(editorialPlan, profile)
  const p3 = validateGenerationSlices(editorialPlan, slices, profile)
  base.layers.generationProfile = profile
  base.layers.slices = slices
  base.gates.p3 = p3
  if (!p3.gate.passed) {
    base.gates.combined = {
      passed: false,
      errorCount: p1.gate.errorCount + directorErrors + editorialPlan.gate.errorCount + p3.gate.errorCount,
      warningCount: p1.gate.warningCount + directorWarnings + editorialPlan.gate.warningCount + p3.gate.warningCount,
      stoppedAt: 'p3',
    }
    return base
  }

  const continuity = buildContinuityGate({
    shotPlan,
    editorialPlan,
    slices,
    soundUnits: options.soundUnits,
  })
  base.layers.continuity = continuity
  base.gates.p4 = continuity.gate
  const passed = continuity.gate.passed
  base.gates.combined = {
    passed,
    errorCount: p1.gate.errorCount + directorErrors + editorialPlan.gate.errorCount + p3.gate.errorCount + continuity.gate.errorCount,
    warningCount: p1.gate.warningCount + directorWarnings + editorialPlan.gate.warningCount + p3.gate.warningCount + continuity.gate.warningCount,
    stoppedAt: passed ? null : 'p4',
  }
  return base
}

export interface PlanDocumentIssue {
  ruleId: string
  severity: 'error' | 'warning'
  layer: string
  shotIds: string[]
  message: string
  evidence: string
  action: string
}

export function flattenPlanIssues(document: StoryboardPlanDocument): PlanDocumentIssue[] {
  const issues: PlanDocumentIssue[] = []
  const push = (layer: string, list: Array<{ ruleId: string; severity: 'error' | 'warning' | string; shotIds: string[]; message: string; evidence: string; action: string }>) => {
    for (const issue of list) {
      issues.push({
        ruleId: issue.ruleId,
        severity: issue.severity === 'error' ? 'error' : 'warning',
        layer,
        shotIds: issue.shotIds,
        message: issue.message,
        evidence: issue.evidence,
        action: issue.action,
      })
    }
  }
  push('p1', document.gates.p1.issues)
  if (document.gates.directorIssues) push('director', document.gates.directorIssues)
  if (document.layers.editorialPlan) push('p2', document.layers.editorialPlan.issues)
  if (document.gates.p3) push('p3', document.gates.p3.issues)
  if (document.layers.continuity) {
    push('p4', document.layers.continuity.issues.map(issue => ({ ...issue, shotIds: issue.shotIds })))
  }
  return issues
}

function parseDocument(row: typeof schema.storyboardV2Plans.$inferSelect): StoryboardPlanDocument {
  return JSON.parse(row.planJson) as StoryboardPlanDocument
}

export function scriptFingerprint(script: string): string {
  return createHash('sha256').update(String(script || '')).digest('hex')
}

function currentScriptHash(episodeId: number): string {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  const script = String(episode?.scriptContent || episode?.content || '').trim()
  return script ? scriptFingerprint(script) : ''
}

export function planDocumentView(row: typeof schema.storyboardV2Plans.$inferSelect): PlanDocumentView {
  const document = parseDocument(row)
  const current = currentScriptHash(row.episodeId)
  const directorSource = document.source.directorPlanId
    ? getApprovedDirectorPlan(row.episodeId, 'production')
    : null
  const directorStale = Boolean(document.source.directorPlanId && (
    !directorSource
    || directorSource.id !== document.source.directorPlanId
    || directorSource.version !== document.source.directorPlanVersion
    || directorSource.plan_hash !== document.source.directorPlanHash
  ))
  return {
    id: row.id,
    episode_id: row.episodeId,
    drama_id: row.dramaId,
    plan_kind: 'v3',
    version: row.version,
    status: row.status,
    stale: directorStale || Boolean(document.source.scriptHash && document.source.scriptHash !== current),
    document,
    issues: flattenPlanIssues(document),
    review_checklist: getV2ReviewChecklist(),
    confirmed_at: row.confirmedAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

function firstModel(raw: string | null | undefined): string {
  const value = String(raw || '').trim()
  if (!value) return ''
  try {
    const parsed = JSON.parse(value)
    if (Array.isArray(parsed)) return String(parsed[0] || '').trim()
    if (typeof parsed === 'string') return parsed.trim()
  } catch {
    // 兼容逗号分隔的旧配置
  }
  return value.split(',')[0].trim()
}

async function episodeProfileInput(episode: typeof schema.episodes.$inferSelect): Promise<GenerationProfileInput> {
  const resolution = String(episode.resolution || '720p')
  if (!episode.videoConfigId) return { provider: 'comfyui', model: '', resolution }
  const config = db.select().from(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.id, episode.videoConfigId)).get()
  if (!config) return { provider: 'comfyui', model: '', resolution }
  return {
    provider: String(config.provider || 'comfyui'),
    model: firstModel(config.model),
    resolution,
  }
}

export async function buildPlanDocumentForEpisode(input: {
  episodeId: number
  options?: PlanDocumentOptions
}): Promise<{ episode: typeof schema.episodes.$inferSelect; document: StoryboardPlanDocument }> {
  const episodeId = Number(input.episodeId)
  if (!Number.isSafeInteger(episodeId) || episodeId <= 0) throw new Error('剧集编号无效')
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const script = String(episode.scriptContent || episode.content || '').trim()
  if (!script) throw new Error('该集还没有剧本')
  const characters = db.select({ name: schema.characters.name })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const sceneGroups = await getCanonicalSceneGroups(episode.dramaId)
  const sceneContracts = await getSceneContractMap(episode.dramaId)
  const sheet = buildBeatSheet({ script, characters, sceneGroups, sceneContracts })
  const profile = input.options?.profile || await episodeProfileInput(episode)
  const directorPlan = input.options && 'directorPlan' in input.options
    ? input.options.directorPlan || null
    : getApprovedDirectorPlan(episode.id, 'production')
  const document = buildPlanDocument(sheet, {
    ...input.options,
    profile,
    directorPlan,
    requireDirectorPlan: input.options?.requireDirectorPlan === true,
  })
  document.source.episodeId = episode.id
  document.source.dramaId = episode.dramaId
  document.source.scriptHash = scriptFingerprint(script)
  return { episode, document }
}

export async function createPlanDocumentForEpisode(input: {
  episodeId: number
  options?: PlanDocumentOptions
}): Promise<PlanDocumentView> {
  const { episode, document } = await buildPlanDocumentForEpisode({
    ...input,
    options: { ...input.options, requireDirectorPlan: input.options?.requireDirectorPlan !== false },
  })
  const episodeId = episode.id
  const latest = db.select({ version: schema.storyboardV2Plans.version })
    .from(schema.storyboardV2Plans)
    .where(and(eq(schema.storyboardV2Plans.episodeId, episodeId), eq(schema.storyboardV2Plans.planKind, 'v3')))
    .orderBy(desc(schema.storyboardV2Plans.version))
    .get()
  const version = Number(latest?.version || 0) + 1
  const ts = now()
  const row = db.insert(schema.storyboardV2Plans).values({
    episodeId,
    dramaId: episode.dramaId,
    planKind: 'v3',
    version,
    status: 'draft',
    planJson: JSON.stringify(document),
    issuesJson: JSON.stringify(flattenPlanIssues(document)),
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  return planDocumentView(row)
}

export function getPlanDocument(id: number): PlanDocumentView | null {
  const row = db.select().from(schema.storyboardV2Plans).where(eq(schema.storyboardV2Plans.id, id)).get()
  return row && row.planKind === 'v3' ? planDocumentView(row) : null
}

export interface StoryboardPlanLineageIssue {
  storyboardId: number
  code: 'plan_missing' | 'plan_not_current' | 'plan_version_stale' | 'plan_stale'
  message: string
}

/** Checks the current approved plan lineage for V3 storyboard rows before production use. */
export function getStoryboardPlanLineageIssues(episodeId: number, storyboardIds?: number[]): StoryboardPlanLineageIssue[] {
  const ids = storyboardIds?.map(Number).filter(id => Number.isSafeInteger(id) && id > 0)
  const rows = db.select({
    id: schema.storyboards.id,
    planId: schema.storyboards.planId,
    planKind: schema.storyboards.planKind,
    planVersion: schema.storyboards.planVersion,
  }).from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.episodeId, episodeId),
      isNull(schema.storyboards.deletedAt),
      ...(ids?.length ? [inArray(schema.storyboards.id, ids)] : []),
    ))
    .all()
    .filter(row => row.planKind === 'v3' || Number(row.planId) > 0)

  const issues: StoryboardPlanLineageIssue[] = []
  for (const row of rows) {
    const planId = Number(row.planId)
    const plan = Number.isSafeInteger(planId) && planId > 0 ? getPlanDocument(planId) : null
    if (!plan) {
      issues.push({ storyboardId: row.id, code: 'plan_missing', message: `第 ${row.id} 镜引用的 V3 计划不存在，请重新生成并落镜。` })
    } else if (plan.episode_id !== episodeId || plan.status !== 'confirmed') {
      issues.push({ storyboardId: row.id, code: 'plan_not_current', message: `第 ${row.id} 镜引用的 V3 计划不属于当前剧集或已不再是已批准版本，请重新落镜。` })
    } else if (Number(row.planVersion) !== plan.version) {
      issues.push({ storyboardId: row.id, code: 'plan_version_stale', message: `第 ${row.id} 镜引用旧 V3 计划版本，请从当前计划重新落镜。` })
    } else if (plan.stale) {
      issues.push({ storyboardId: row.id, code: 'plan_stale', message: `第 ${row.id} 镜所依赖的剧本或 D1 导演计划已变化，请重新生成并批准计划后再落镜。` })
    }
  }
  return issues
}

export function getStoryboardPlanLineageError(episodeId: number, action: string, storyboardIds?: number[]): string | null {
  const issues = getStoryboardPlanLineageIssues(episodeId, storyboardIds)
  return issues.length
    ? `V3 分镜计划已过期，不能${action}：${issues.map(issue => issue.message).join('；')}`
    : null
}

export function getLatestPlanDocument(episodeId: number): PlanDocumentView | null {
  const row = db.select().from(schema.storyboardV2Plans)
    .where(and(eq(schema.storyboardV2Plans.episodeId, episodeId), eq(schema.storyboardV2Plans.planKind, 'v3')))
    .orderBy(desc(schema.storyboardV2Plans.version))
    .get()
  return row ? planDocumentView(row) : null
}

export function confirmPlanDocument(id: number): PlanDocumentView {
  const row = db.select().from(schema.storyboardV2Plans).where(eq(schema.storyboardV2Plans.id, id)).get()
  if (!row || row.planKind !== 'v3') throw new Error('五层计划不存在')
  const view = planDocumentView(row)
  if (view.stale) {
    throw new Error('计划基于旧剧本或旧 D1 导演计划，请重新生成后再确认')
  }
  const document = view.document
  if (!document.gates.combined.passed) {
    const first = flattenPlanIssues(document).find(issue => issue.severity === 'error')
    throw new Error(first ? `计划门禁未通过：${first.ruleId} ${first.message}` : '计划门禁未通过，不能确认')
  }
  const ts = now()
  db.update(schema.storyboardV2Plans)
    .set({ status: 'superseded', updatedAt: ts })
    .where(and(
      eq(schema.storyboardV2Plans.episodeId, row.episodeId),
      eq(schema.storyboardV2Plans.planKind, 'v3'),
      eq(schema.storyboardV2Plans.status, 'confirmed'),
      ne(schema.storyboardV2Plans.id, row.id),
    ))
    .run()
  db.update(schema.storyboardV2Plans)
    .set({ status: 'confirmed', confirmedAt: ts, updatedAt: ts })
    .where(eq(schema.storyboardV2Plans.id, row.id))
    .run()
  return planDocumentView(db.select().from(schema.storyboardV2Plans).where(eq(schema.storyboardV2Plans.id, row.id)).get()!)
}

export function renderPlanDocumentMarkdown(document: StoryboardPlanDocument, title = '五层分镜计划'): string {
  const lines: string[] = []
  lines.push(renderBeatShotPlanMarkdown(document.layers.beatSheet, document.layers.shotPlan, `${title} · P1 分镜计划审核`).trim())
  lines.push('')
  lines.push('## 导演镜头映射（D1）')
  if (document.layers.directorMappings) {
    lines.push(`- D1 计划：${document.source.directorPlanId || '-'} v${document.source.directorPlanVersion || '-'}；hash=${document.source.directorPlanHash || '-'}`)
    lines.push(`- 映射数：${document.layers.directorMappings.length}`)
    if (document.gates.director) {
      lines.push(`- 门禁：${document.gates.director.passed ? '通过' : '未通过'}（错误 ${document.gates.director.errorCount}，警告 ${document.gates.director.warningCount}）`)
    }
    for (const mapping of document.layers.directorMappings) {
      lines.push(`- ${mapping.directorShotId} → ${mapping.shotId}｜${mapping.sceneKey}｜${mapping.purpose}｜${mapping.reason}`)
    }
    for (const issue of document.gates.directorIssues || []) {
      lines.push(`- ${issue.ruleId} ${issue.severity}：${issue.message}；${issue.action}`)
    }
  } else {
    lines.push('- 未提供 D1（Legacy/审核预览）')
  }
  lines.push('')
  if (document.layers.editorialPlan) {
    lines.push(renderEditorialPlanMarkdown(document.layers.editorialPlan, `${title} · P2 剪辑计划审核`).trim())
    lines.push('')
  }
  lines.push('## 生成切片（P3）')
  lines.push(`- 模型：${document.layers.generationProfile?.provider || '-'} / ${document.layers.generationProfile?.model || '-'} / ${document.layers.generationProfile?.resolution || '-'}`)
  lines.push(`- 时长范围：${document.layers.generationProfile?.minSeconds ?? '-'}-${document.layers.generationProfile?.maxSeconds ?? '-'} 秒；单镜最多 ${document.layers.generationProfile?.maxSlicesPerShot ?? '-'} 段`)
  lines.push(`- 切片数：${document.layers.slices.length}`)
  if (document.gates.p3) {
    lines.push(`- 门禁：${document.gates.p3.gate.passed ? '通过' : '未通过'}（错误 ${document.gates.p3.gate.errorCount}，警告 ${document.gates.p3.gate.warningCount}）`)
    for (const issue of document.gates.p3.issues) {
      lines.push(`- ${issue.ruleId} ${issue.severity}：${issue.message}；${issue.action}`)
    }
  }
  lines.push('')
  lines.push('## 连续性与统一门禁（P4）')
  if (document.layers.continuity) {
    lines.push(`- 连续性边：${document.layers.continuity.edges.length}`)
    lines.push(`- 门禁：${document.layers.continuity.gate.passed ? '通过' : '未通过'}（错误 ${document.layers.continuity.gate.errorCount}，警告 ${document.layers.continuity.gate.warningCount}）`)
    for (const issue of document.layers.continuity.issues) {
      lines.push(`- ${issue.ruleId} ${issue.severity}：${issue.message}；${issue.action}`)
    }
  } else {
    lines.push('- 未执行（前序门禁未通过）')
  }
  lines.push('')
  lines.push('## 总体门禁')
  lines.push(`- 结论：${document.gates.combined.passed ? '通过' : '未通过'}`)
  lines.push(`- 错误 ${document.gates.combined.errorCount}，警告 ${document.gates.combined.warningCount}；停止层：${document.gates.combined.stoppedAt || '无'}`)
  return lines.join('\n')
}
