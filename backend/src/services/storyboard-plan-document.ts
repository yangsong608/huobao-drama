/** 五层计划信封：P1 → P2 → P3 → P4 一条门禁链，v2/v3 共用 storyboard_v2_plans。 */
import { createHash } from 'node:crypto'
import { approvedDirectorSceneBindings } from './director-scene-bindings.js'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import {
  buildBeatSheet,
  buildShotPlan,
  buildShotPlanFromSegmentPlans,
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
import { captureCanonicalSceneGroups, matchesSceneLocation } from './scene-canonical.js'
import { captureSceneContractMap } from './scene-contract.js'
import { getPlanReviewChecklist, type PlanReviewChecklist } from './storyboard-plan-guidance.js'
import { getApprovedDirectorPlan, type DirectorPlanView } from './director-plan.js'
import { buildDirectorShotMappings, directorCutPlan, expandActionCoverageShots, type DirectorBeatRewrite, type DirectorMappingIssue, type DirectorShotMapping } from './director-shot-map.js'
import { normalizeSegmentPlans, type SegmentPlan } from './director-segment-plan.js'
import { deriveSceneCoverageRules } from './scene-coverage-rules.js'
import { normalizeShotPlanSceneSides } from './storyboard-side-normalizer.js'
import { applyActionPacing } from './action-pacing.js'
import { mergeContinuousActionShots } from './action-continuity.js'
import { assertPlanShotSpecialistsComplete, evaluatePlanReviewGate, healSelfGeneratedPlanGates } from './production-contracts.js'
import {
  assertEpisodeD1Current,
  episodePlanInputFingerprint,
  episodeGenerationProfile,
  episodeVideoCapabilityOptions,
  planLineageIssues,
} from './episode-workflow-lineage.js'

export interface PlanDocumentOptions {
  /** 不可变修订以现有计划为基线，只替换受控字段后重建完整 P1-P4 链。 */
  baseShotPlan?: ShotPlan
  p1?: ShotPlanOptions
  p2?: Partial<EditorialPolicy>
  profile?: GenerationProfileInput
  soundUnits?: ContinuitySoundUnit[]
  /** D1 approved 后传入；V3 生产默认强制。 */
  directorPlan?: DirectorPlanView | null
  requireDirectorPlan?: boolean
  editorial?: import('./editorial-plan.js').EditorialOptions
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
    invalidatedReason?: string
    inputFingerprint?: string
  }
  layers: {
    beatSheet: BeatSheet
    shotPlan: ShotPlan
    editorialPlan: EditorialPlan | null
    generationProfile: GenerationProfile | null
    slices: GenerationSlice[]
    continuity: ContinuityGate | null
    directorMappings?: DirectorShotMapping[]
    specialistDescriptions?: Record<string, Array<{
      role: 'action' | 'effects'
      content: string
      contentHash: string
      submissionId: number
    }>>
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
    /** 门禁失败但下游层仍按 P1 事实构建时为真（方案 0.3），不是放行。 */
    degraded?: boolean
    degradedReason?: string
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
  review_checklist: PlanReviewChecklist
  confirmed_at: string | null
  created_at: string
  updated_at: string
  revision: {
    of_plan_id: number | null
    of_plan_version: number | null
    reason: string | null
    diff: unknown
    revised_by: string | null
    revised_at: string | null
  }
}

/**
 * 门禁失败时的下游层兜底（方案阶段 0.3 的通用化）。
 * generationProfile / editorialPlan / slices / continuity 都是 P1 事实，
 * 不依赖 D1 是否通过；任何门禁提前返回前都必须先跑完，不能静默留空。
 * 返回 editorial gate 供调用方按各自门禁口径重算 combined。
 */
function fillDownstreamLayers(
  base: StoryboardPlanDocument,
  sheet: BeatSheet,
  options: PlanDocumentOptions,
  reason: string,
): { errorCount: number; warningCount: number } {
  const profile = resolveGenerationProfile(options.profile || {})
  base.layers.generationProfile = profile
  const editorial = buildEditorialPlan(sheet, base.layers.shotPlan, { ...options.editorial, policy: options.p2, maxShotSeconds: options.p1?.maxShotSeconds })
  base.layers.editorialPlan = editorial
  base.gates.p2 = editorial.gate
  base.gates.p2Issues = editorial.issues
  const slices = sliceEditorialShots(editorial, profile)
  base.layers.slices = slices
  base.gates.p3 = validateGenerationSlices(editorial, slices, profile)
  base.layers.continuity = buildContinuityGate({
    shotPlan: base.layers.shotPlan,
    editorialPlan: editorial,
    slices,
    soundUnits: options.soundUnits,
  })
  base.gates.degraded = true
  base.gates.degradedReason = reason
  return { errorCount: editorial.gate.errorCount, warningCount: editorial.gate.warningCount }
}

/**
 * 从已批准的 D1 取段级拍摄方案。只有 D1 真的带 segmentPlans 才返回非空，
 * 旧的关键镜头式 D1 返回空数组，调用方据此回退到旧切分。
 */
function segmentPlansOf(directorPlan: PlanDocumentOptions['directorPlan']): SegmentPlan[] {
  const raw = (directorPlan?.document?.plan as Record<string, any> | undefined)?.segmentPlans
  if (!Array.isArray(raw) || !raw.length) return []
  const normalized = normalizeSegmentPlans(raw)
  return normalized.filter(plan => plan.segmentLabel && plan.shots.length)
}

export function buildPlanDocument(sheet: BeatSheet, options: PlanDocumentOptions = {}): StoryboardPlanDocument {
  const directorCuts = options.directorPlan ? directorCutPlan(sheet, options.directorPlan) : null
  // 从 D1 已批准的 coverageMode 确定性派生场次覆盖规则（禁 OTS / 首选镜型）。
  // 规则进入 P1 生成期与门禁期，让「不用 OTS」这类场次调度覆盖全片而不是只管关键镜。
  const sceneCoverageRules = options.directorPlan
    ? deriveSceneCoverageRules(options.directorPlan)
    : undefined
  // 段级拍摄方案是分镜切分的唯一依据（docs/说明.md 3.2）：
  // D1 给了 segmentPlans 就按它的镜头切换序列划分大分镜，位置/调度/朝向/机位原样继承；
  // 没有段级方案时才回退到旧的启发式切分，并在计划里标记待补 D1。
  const segmentPlans = segmentPlansOf(options.directorPlan)
  // D1 有段级方案时，切点由 D1 定；没有时回退到旧启发式，但必须在计划里
  // 明确标记「待补 D1」——否则下游会把启发式切分当成导演定稿（说明.md 3.2）。
  const segmentMissing = options.directorPlan && !segmentPlans.length
  const shotPlan = options.baseShotPlan
    ? structuredClone(options.baseShotPlan)
    : segmentPlans.length
      ? buildShotPlanFromSegmentPlans(sheet, segmentPlans, options.p1)
      : buildShotPlan(sheet, { ...options.p1,
          sceneCoverageRules,
          breakBeforeBeatIds: [...(options.p1?.breakBeforeBeatIds || []), ...(directorCuts?.breakBeforeBeatIds || [])],
          insertBeatIds: [...(options.p1?.insertBeatIds || []), ...(directorCuts?.insertBeatIds || [])],
          breakBeforeReasons: { ...(options.p1?.breakBeforeReasons || {}), ...(directorCuts?.reasons || {}) },
        })
  // 动作/VFX 的 D1 关键镜常比一句一镜更细；先按覆盖展开，再做 P1 校验与映射，
  // 否则同 Beat 的“硬架中景 + 火星特写”会竞争同一 P1 镜并被 D1-MAP-13 阻断。
  // 段级方案已经把镜头序列定死，不能再按关键镜展开——那等于推翻 D1 的切点。
  if (options.directorPlan && !segmentPlans.length) expandActionCoverageShots(shotPlan, sheet, options.directorPlan)
  if (segmentPlans.length) shotPlan.flags = [...new Set([...shotPlan.flags, 'segments_from_d1'])]
  if (segmentMissing) {
    shotPlan.flags = [...new Set([...shotPlan.flags, 'segments_missing_d1'])]
  }
  const p1 = validateShotPlan(sheet, shotPlan, {
    maxShotSeconds: options.p1?.maxShotSeconds,
    sceneCoverageRules,
  })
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
  if (!p1.gate.passed) {
    // P1 门禁失败同样不能让下游层静默留空（阶段 0.3 通用化：读库复核发现的遗漏）。
    const editorialGate = fillDownstreamLayers(base, sheet, options,
      `P1 门禁有 ${p1.gate.errorCount} 个错误，后续层按当前 P1 事实构建并标 degraded`)
    base.gates.combined = {
      passed: false,
      errorCount: p1.gate.errorCount + editorialGate.errorCount,
      warningCount: p1.gate.warningCount + editorialGate.warningCount,
      stoppedAt: 'p1',
    }
    return base
  }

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
  }
  if (directorErrors > 0) {
    // 阶段 0.3：门禁失败也不能让下游层静默留空。
    // generationProfile / editorialPlan / slices / continuity 不依赖 D1 是否通过，
    // 它们只消费已跑过部分映射的 shotPlan。缺 generationProfile 会让视频生成前的
    // 确定性检查整段失效；缺 editorialPlan 会让切片与逐镜规则无输入。
    // 门禁结论不变（仍停在 director），但这些层用 P1 事实照常构建，并标 degraded。
    const editorialGate = fillDownstreamLayers(base, sheet, options,
      `director 门禁有 ${directorErrors} 个错误，后续层按 P1 事实构建，未应用冲突镜头的 D1 调度`)
    base.gates.combined = {
      passed: false,
      errorCount: p1.gate.errorCount + directorErrors + editorialGate.errorCount,
      warningCount: p1.gate.warningCount + directorWarnings + editorialGate.warningCount,
      stoppedAt: 'director',
    }
    return base
  }

  // 连续动作（同一机位、同一组人、动作没停）合并成一镜，用时间帧交代内部节拍。
  // 必须在 D1 映射之后：此时景别/人物/左右位已经落定，判据是事实而不是猜测；
  // 也必须在时长收口之前，合并出来的镜头才不会再被快切规则压回碎片。
  //
  // D1 有段级方案时**不合并**：切点由导演与摄影定稿，分镜层再合并等于替上游改切点
  // （说明.md 规则 13）。相邻同机位镜应由 D1 自己合并，段级校验 D1-SEG-MERGE 会拦住。
  const actionContinuity = segmentPlans.length
    ? { merged: 0, pairs: [] as Array<{ from: string; into: string }>, issues: [] as any[] }
    : mergeContinuousActionShots(shotPlan, sheet, base.layers.directorMappings || [])
  if (actionContinuity.issues.length) {
    base.gates.directorIssues = [...(base.gates.directorIssues || []), ...actionContinuity.issues]
    base.gates.director = {
      passed: (base.gates.director?.errorCount || 0) === 0,
      errorCount: base.gates.director?.errorCount || 0,
      warningCount: (base.gates.director?.warningCount || 0) + actionContinuity.issues.length,
    }
    directorWarnings += actionContinuity.issues.length
  }

  // 仅补缺省；显式轴线/人物关系不得被整场归一化抹除，冲突留给 P4。
  normalizeShotPlanSceneSides(shotPlan, base.layers.directorMappings || [])
  // D1 声明的时长是节奏意图，不是必须照抄的成片长度。动作镜在这里统一收口到
  // 快切节奏；明确慢镜、升格与大型法术保留长镜。必须在 P2 之前改，剪辑层和
  // 切片才会跟着重算，而不是到落镜时才临时裁时长。
  const pacing = applyActionPacing(shotPlan, sheet, options.directorPlan)
  if (pacing.issues.length) {
    base.gates.directorIssues = [...(base.gates.directorIssues || []), ...pacing.issues]
    base.gates.director = {
      passed: (base.gates.director?.errorCount || 0) === 0,
      errorCount: base.gates.director?.errorCount || 0,
      warningCount: (base.gates.director?.warningCount || 0) + pacing.issues.length,
    }
    directorWarnings += pacing.issues.length
  }
  const editorialPlan = buildEditorialPlan(sheet, shotPlan, { ...options.editorial, policy: options.p2, maxShotSeconds: options.p1?.maxShotSeconds })
  base.layers.editorialPlan = editorialPlan
  base.gates.p2 = editorialPlan.gate
  base.gates.p2Issues = editorialPlan.issues
  // 生成配置只描述运行参数（模型/分辨率/时长信封），与 P2 创作判断无关。
  // 必须在 P2 放行分支之前落库：剪辑层被越过时下游仍要能切片、能跑逐镜规则，
  // 空 generationProfile 会让视频生成前的确定性检查整段失效。
  const profile = resolveGenerationProfile(options.profile || {})
  base.layers.generationProfile = profile
  if (!editorialPlan.gate.passed) {
    base.gates.combined = {
      passed: false,
      errorCount: p1.gate.errorCount + directorErrors + editorialPlan.gate.errorCount,
      warningCount: p1.gate.warningCount + directorWarnings + editorialPlan.gate.warningCount,
      stoppedAt: 'p2',
    }
    return base
  }
  const slices = sliceEditorialShots(editorialPlan, profile)
  const p3 = validateGenerationSlices(editorialPlan, slices, profile)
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
  const passed = p1.gate.passed && directorErrors === 0 && editorialPlan.gate.passed && p3.gate.passed && continuity.gate.passed
  base.gates.combined = {
    passed,
    errorCount: p1.gate.errorCount + directorErrors + editorialPlan.gate.errorCount + p3.gate.errorCount + continuity.gate.errorCount,
    warningCount: p1.gate.warningCount + directorWarnings + editorialPlan.gate.warningCount + p3.gate.warningCount + continuity.gate.warningCount,
    stoppedAt: passed ? null : !p1.gate.passed ? 'p1' : directorErrors ? 'director' : !editorialPlan.gate.passed ? 'p2' : !p3.gate.passed ? 'p3' : 'p4',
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
  const parsed = JSON.parse(row.planJson) as StoryboardPlanDocument
  return healSelfGeneratedPlanGates(parsed)
}

/**
 * 阶段 0.2：自愈必须修数据，不只修门禁。
 *
 * 历史计划可能在 D1 映射门禁失败时被整批丢弃映射（旧 bug），留下
 * directorShotIds/coverageReason 全空的「空壳」。读取时只把 D1-MAP-* 降级为
 * warning 放行，等于放行阻断却丢了信息 —— 下游景别落库、提示词都会继续错。
 *
 * 这里用已批准的 D1 重跑映射（映射本身已按镜头粒度应用，见 buildDirectorShotMappings），
 * 把导演机位写回 shotPlan，并记录修复了哪些镜头、降级了哪些规则。
 * 只做数据修复，不改门禁结论（门禁仍由 healSelfGeneratedPlanGates 判定）。
 */
export function healPlanDataWithDirectorMappings(
  document: StoryboardPlanDocument,
  directorPlan: DirectorPlanView | null,
): { repairedShotIds: string[]; demotedRuleIds: string[]; mappingsApplied: number; beatRewrites: DirectorBeatRewrite[]; needsDataPersist: boolean } {
  const empty = { repairedShotIds: [] as string[], demotedRuleIds: [] as string[], mappingsApplied: 0, beatRewrites: [] as DirectorBeatRewrite[], needsDataPersist: false }
  if (!document || !document.layers?.shotPlan || !directorPlan?.document?.plan) return empty

  // 只处理确实被系统自产问题污染、且映射数据缺失的计划。
  // 兼容两种状态：自愈前是 error，自愈后（parseDocument 已降级）是 warning。
  const demoted = (document.gates?.directorIssues || [])
    .filter(issue => String(issue.ruleId || '').startsWith('D1-MAP-')
      && issue.ruleId !== 'D1-MAP-00')
    .map(issue => String(issue.ruleId))
  const shots = document.layers.shotPlan.shots || []
  const missingMappings = shots.length > 0 && shots.every(shot => !(shot.directorShotIds || []).length)
  // 映射已修复过的计划仍要重算一次：D1 的旧格式 Beat 引用必须写回（方案 4.2），
  // 否则每次重算都再报一次 D1-MAP-17。映射重算是幂等的（同一份 D1 与 shotPlan）。
  if (!demoted.length || !shots.length) return empty

  const beforeIds = new Map(shots.map(shot => [shot.shotId, shot.directorShotIds || []]))
  const result = buildDirectorShotMappings(
    document.layers.shotPlan,
    directorPlan,
    document.layers.beatSheet as BeatSheet,
  )
  document.layers.directorMappings = result.mappings
  const repairedShotIds = shots
    .filter(shot => !(beforeIds.get(shot.shotId) || []).length && (shot.directorShotIds || []).length)
    .map(shot => shot.shotId)
  return {
    repairedShotIds,
    demotedRuleIds: [...new Set(demoted)],
    mappingsApplied: result.mappings.length,
    beatRewrites: result.beatRewrites,
    // 仅在映射确实缺失时才修数据；已有映射的计划只做 Beat 写回，不覆盖落库。
    needsDataPersist: missingMappings && repairedShotIds.length > 0,
  }
}

/**
 * 把 D1 旧格式 Beat 引用的解析结果写回 D1 的 plan_json（方案 4.2）。
 *
 * D1-06-SH6 写的是 B8/B9，解析器每次都要重新消歧并报 D1-MAP-17。写回本集 V3 Beat ID 后，
 * 下次重算直接命中显式身份，不再报错。不让用户去改 D1 —— 用户不知道该填哪个 Beat ID。
 *
 * 只更新 plan_json/updated_at，不改 plan_hash：这是同一份计划的数据修复，
 * 改 hash 会让历史复核记录与指纹全部失效。
 */
export function persistDirectorBeatRewrites(
  directorPlan: DirectorPlanView | null,
  rewrites: Array<{ directorShotId: string; from: string[]; to: string[] }>,
): number {
  if (!directorPlan?.document?.plan || !rewrites.length) return 0
  const plan = directorPlan.document.plan as Record<string, any>
  const keyShots = Array.isArray(plan.keyShots) ? plan.keyShots : []
  if (!keyShots.length) return 0
  let changed = 0
  for (const rewrite of rewrites) {
    const shot = keyShots.find(item => String(item?.directorShotId || item?.shotId || '') === rewrite.directorShotId)
    if (!shot || !rewrite.to.length) continue
    const current: string[] = Array.isArray(shot.beatIds) ? shot.beatIds.map((id: unknown) => String(id)) : []
    if (current.length === rewrite.to.length && current.every((id: string, index: number) => id === rewrite.to[index])) continue
    shot.beatIds = [...rewrite.to]
    shot.beatIdsRewrittenFrom = current
    changed += 1
  }
  if (!changed) return 0
  const ts = now()
  db.update(schema.storyboardV2Plans)
    .set({ planJson: JSON.stringify(directorPlan.document), updatedAt: ts })
    .where(eq(schema.storyboardV2Plans.id, directorPlan.id))
    .run()
  return changed
}

/**
 * 把数据自愈的结果落回真实 plan_json，并写自动放行台账（方案 0.2）。
 * 只更新 plan_json/updated_at，不改 plan_hash —— 内容是同一份计划的数据修复，
 * 不是新的输入版本，改 hash 会让历史复核记录与指纹全部失效。
 */
function persistHealedPlanData(
  row: typeof schema.storyboardV2Plans.$inferSelect,
  document: StoryboardPlanDocument,
  repair: { repairedShotIds: string[]; demotedRuleIds: string[]; mappingsApplied: number },
): void {
  if (!repair.repairedShotIds.length) return
  const ts = now()
  db.update(schema.storyboardV2Plans)
    .set({ planJson: JSON.stringify(document), updatedAt: ts })
    .where(eq(schema.storyboardV2Plans.id, row.id))
    .run()

  const key = `workflow.autorelease.${row.episodeId}`
  const existing = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, key)).get()
  let releases: Array<Record<string, unknown>> = []
  if (existing?.value) {
    try {
      const parsed = JSON.parse(existing.value)
      if (Array.isArray(parsed)) releases = parsed
    } catch { releases = [] }
  }
  const fingerprint = String(document.source.inputFingerprint || '')
  if (!releases.some(item => item.stageKey === 'plan_data.heal' && item.fingerprint === fingerprint)) {
    releases = [...releases, {
      stageKey: 'plan_data.heal',
      actionId: 'storyboard.approve_pair',
      fingerprint,
      reason: `系统自愈：D1-MAP 门禁降级后重跑映射，修复 ${repair.repairedShotIds.length} 个镜头的导演机位`
        + `（规则 ${repair.demotedRuleIds.join('、')}）；责任岗：分镜导演`,
      responsibility: '分镜导演',
      ruleIds: repair.demotedRuleIds,
      repairedShotIds: repair.repairedShotIds,
      at: ts,
    }].slice(-80)
    db.insert(schema.appSettings).values({ key, value: JSON.stringify(releases), updatedAt: ts })
      .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: JSON.stringify(releases), updatedAt: ts } })
      .run()
  }
}

export function scriptFingerprint(script: string): string {
  return createHash('sha256').update(String(script || '')).digest('hex')
}

export function planDocumentHash(document: StoryboardPlanDocument): string {
  return createHash('sha256').update(JSON.stringify(document)).digest('hex')
}

function currentScriptHash(episodeId: number): string {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  const script = String(episode?.scriptContent || episode?.content || '').trim()
  return script ? scriptFingerprint(script) : ''
}

export function planDocumentView(row: typeof schema.storyboardV2Plans.$inferSelect): PlanDocumentView {
  const document = parseDocument(row)
  const specialistRows = db.select().from(schema.planShotSpecialistSubmissions).where(and(
    eq(schema.planShotSpecialistSubmissions.planId, row.id),
    eq(schema.planShotSpecialistSubmissions.planVersion, row.version),
    eq(schema.planShotSpecialistSubmissions.status, 'approved'),
  )).all()
  if (specialistRows.length) {
    document.layers.specialistDescriptions = Object.fromEntries(
      [...new Set(specialistRows.map(item => item.planShotId))].map(shotId => [
        shotId,
        specialistRows
          .filter(item => item.planShotId === shotId)
          .sort((left, right) => left.role.localeCompare(right.role))
          .map(item => ({
            role: item.role as 'action' | 'effects',
            content: item.content,
            contentHash: item.contentHash,
            submissionId: item.id,
          })),
      ]),
    )
  }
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
  const lineageIssues = planLineageIssues(row.episodeId, document.source)
  return {
    id: row.id,
    episode_id: row.episodeId,
    drama_id: row.dramaId,
    plan_kind: 'v3',
    version: row.version,
    status: row.status,
    stale: Boolean(document.source.invalidatedReason)
      || directorStale
      || Boolean(document.source.scriptHash && document.source.scriptHash !== current)
      || lineageIssues.length > 0,
    document,
    issues: flattenPlanIssues(document),
    review_checklist: getPlanReviewChecklist(),
    confirmed_at: row.confirmedAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
    revision: {
      of_plan_id: row.revisionOfPlanId ?? null,
      of_plan_version: row.revisionOfPlanVersion ?? null,
      reason: row.revisionReason ?? null,
      diff: (() => {
        if (!row.revisionDiffJson) return null
        try { return JSON.parse(row.revisionDiffJson) } catch { return null }
      })(),
      revised_by: row.revisedBy ?? null,
      revised_at: row.revisedAt ?? null,
    },
  }
}

export async function buildPlanDocumentForEpisode(input: {
  episodeId: number
  options?: PlanDocumentOptions
}): Promise<{ episode: typeof schema.episodes.$inferSelect; document: StoryboardPlanDocument }> {
  const episodeId = Number(input.episodeId)
  if (!Number.isSafeInteger(episodeId) || episodeId <= 0) throw new Error('剧集编号无效')
  return db.transaction(() => {
  const expectedInput = episodePlanInputFingerprint(episodeId)
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const script = String(episode.scriptContent || episode.content || '').trim()
  if (!script) throw new Error('该集还没有剧本')
  const characters = db.select({ name: schema.characters.name })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt)))
    .all()
  // 提取完成的道具必须进入 Beat 语义，否则 ShotPlan 的 props 永远为空，
  // storyboardProps / storyboardSkeletons.propIds / @资产提示都会断链。
  const props = db.select({ name: schema.props.name })
    .from(schema.props)
    .where(and(eq(schema.props.dramaId, episode.dramaId), isNull(schema.props.deletedAt)))
    .all()
  const sceneGroups = captureCanonicalSceneGroups(episode.dramaId)
  const sceneContracts = captureSceneContractMap(episode.dramaId)
  const sheet = buildBeatSheet({ script, characters, props, sceneGroups, sceneContracts })
  const sceneBindings = approvedDirectorSceneBindings(episodeId, sheet.scenes)
  for (const scene of sheet.scenes) {
    const id = sceneBindings.get(scene.label)
    if (id == null && sceneGroups.some(group => group.aliasIds.length && matchesSceneLocation(group, scene.location || ''))) throw new Error(`${scene.label} 存在多个同名场景身份，请在 D1 明确 sceneId 后重新生成；不能自动选择第一个身份`)
    if (id != null) scene.sceneId = id
  }
  // 生成档位必须按本集真实生成环境解析（云端 H3 与本地/自建网关的时长上限不同），
  // 否则会切出厂商层才拒绝的时长，整条视频链卡在单镜上。
  const profileInput: GenerationProfileInput = input.options?.profile || episodeGenerationProfile(episode)
  const profile: GenerationProfileInput = {
    ...profileInput,
    capabilityOptions: profileInput.capabilityOptions ?? episodeVideoCapabilityOptions(episode),
  }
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
  if (episodePlanInputFingerprint(episodeId) !== expectedInput) throw new Error('计划输入读取期间发生变化，请重新生成；原分镜未修改')
  document.source.inputFingerprint = expectedInput
  return { episode, document }
  })
}

export function planInputFingerprint(episodeId: number) {
  return episodePlanInputFingerprint(episodeId)
}

export async function createPlanDocumentForEpisode(input: {
  episodeId: number
  options?: PlanDocumentOptions
}): Promise<PlanDocumentView> {
  assertEpisodeD1Current(Number(input.episodeId))
  const { episode, document } = await buildPlanDocumentForEpisode({
    ...input,
    options: { ...input.options, requireDirectorPlan: input.options?.requireDirectorPlan !== false },
  })
  const episodeId = episode.id
  return db.transaction(() => {
  assertEpisodeD1Current(episodeId)
  if (document.source.inputFingerprint && episodePlanInputFingerprint(episodeId) !== document.source.inputFingerprint) throw new Error('计划保存前输入已变化，请重新生成')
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
  }, { behavior: 'immediate' })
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
  // 同一集的分镜通常都引用同一个计划；按 planId 去重，避免每镜都重新读库并解析整份计划 JSON。
  const planCache = new Map<number, PlanDocumentView | null>()
  const planOf = (planId: number) => {
    if (!planCache.has(planId)) planCache.set(planId, getPlanDocument(planId))
    return planCache.get(planId) || null
  }
  for (const row of rows) {
    const planId = Number(row.planId)
    const plan = Number.isSafeInteger(planId) && planId > 0 ? planOf(planId) : null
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

/**
 * Internal readiness transition for pair review. This is never a production
 * approval: only the director-approved storyboard/sound pair may be consumed.
 */
export function preparePlanDocumentForPairReview(id: number): PlanDocumentView {
  const row = db.select().from(schema.storyboardV2Plans).where(eq(schema.storyboardV2Plans.id, id)).get()
  if (!row || row.planKind !== 'v3') throw new Error('五层计划不存在')
  const view = planDocumentView(row)
  if (view.document.source.invalidatedReason) throw new Error(view.document.source.invalidatedReason)
  if (view.stale) {
    throw new Error('计划基于旧剧本或旧 D1 导演计划，请重新生成后再准备合审')
  }
  const reviewGate = evaluatePlanReviewGate({
    planId: row.id,
    episodeId: row.episodeId,
    version: row.version,
    document: view.document,
    fingerprint: String(view.document.source.inputFingerprint || ''),
    stageKey: 'plan_pair.review',
    actionId: 'storyboard.approve_pair',
  })
  if (!reviewGate.ready) throw new Error(reviewGate.reason)
  const document = healSelfGeneratedPlanGates(structuredClone(view.document))
  if (!document.gates.combined.passed) {
    const first = flattenPlanIssues(document).find(issue => issue.severity === 'error')
    throw new Error(first ? `计划门禁未通过：${first.ruleId} ${first.message}` : '计划门禁未通过，不能准备合审')
  }
  // 阶段 0.2：门禁降级放行时，必须同时把被丢弃的导演映射数据修回来并落库。
  // 否则放行的是阻断、丢的是信息 —— 下游景别落库与提示词继续按空壳运行。
  const approvedD1 = getApprovedDirectorPlan(row.episodeId, 'production')
  const repair = healPlanDataWithDirectorMappings(document, approvedD1)
  if (repair.needsDataPersist) persistHealedPlanData(row, document, repair)
  // D1 的旧格式 Beat 引用由系统解析后写回，不让用户去改 D1（方案 4.2）。
  persistDirectorBeatRewrites(approvedD1, repair.beatRewrites)
  // 逐镜专业稿由 huobao 自己派工。未齐时不在这里硬抛：完整性校验会按
  // 「已复核计划 + 显式放行台账」继续，并把责任岗与缺失清单留在记录里。
  assertPlanShotSpecialistsComplete(row.id, row.version)
  const ts = now()
  // 单段连续生产会为每段生成独立计划；仍被其它段 live 分镜引用的已确认计划
  // 不能因本段确认而失效，否则先落好的 S01 会突然无法继续媒体生产。
  const previous = db.select({ id: schema.storyboardV2Plans.id })
    .from(schema.storyboardV2Plans)
    .where(and(
      eq(schema.storyboardV2Plans.episodeId, row.episodeId),
      eq(schema.storyboardV2Plans.planKind, 'v3'),
      eq(schema.storyboardV2Plans.status, 'confirmed'),
    ))
    .all()
    .filter(item => item.id !== row.id)
  if (previous.length) {
    const referenced = new Set(db.select({ planId: schema.storyboards.planId })
      .from(schema.storyboards)
      .where(and(
        eq(schema.storyboards.episodeId, row.episodeId),
        isNull(schema.storyboards.deletedAt),
        inArray(schema.storyboards.planId, previous.map(item => item.id)),
      ))
      .all()
      .map(item => Number(item.planId)))
    const staleIds = previous.map(item => item.id).filter(id => !referenced.has(id))
    if (staleIds.length) {
      db.update(schema.storyboardV2Plans)
        .set({ status: 'superseded', updatedAt: ts })
        .where(inArray(schema.storyboardV2Plans.id, staleIds))
        .run()
    }
  }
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
