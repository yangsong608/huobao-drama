import { createHash } from 'node:crypto'
import { and, eq, isNull, like } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { currentExtractionDeliveries } from './crew-stage-state.js'
import {
  episodeAssetHasCurrentStructure,
  episodeDirectorAssetVersions,
} from './director-asset-versions.js'
import { getApprovedDirectorPlan, getLatestDirectorPlan } from './director-plan.js'
import { getLatestScriptAdaptation, scriptContentFingerprint } from './script-adaptation.js'
import { captureSceneContractMap } from './scene-contract.js'
import { parseScriptSegments } from './script-segments.js'
import { isLocalShim } from './adapters/minimax-video.js'

export type EpisodeLineageIssueCode =
  | 'source_missing'
  | 'd0_missing'
  | 'd0_stale'
  | 'script_missing'
  | 'script_not_approved'
  | 'script_stale'
  | 'assets_incomplete'
  | 'd1_missing'
  | 'd1_stale'
  | 'asset_structure_stale'

export interface EpisodeLineageIssue {
  code: EpisodeLineageIssueCode
  message: string
}

export interface EpisodeWorkflowLineage {
  episode_id: number
  drama_id: number
  source_hash: string
  script_hash: string
  latest_d0_id: number | null
  approved_d0_id: number | null
  latest_d1_id: number | null
  approved_d1_id: number | null
  script_adaptation_id: number | null
  asset_structure_hash: string
  d0_current: boolean
  script_current: boolean
  extraction_complete: boolean
  assets_extracted: boolean
  asset_structure_current: boolean
  d1_current: boolean
  issues: EpisodeLineageIssue[]
}

function sha256(value: unknown): string {
  return createHash('sha256').update(String(value ?? '')).digest('hex')
}

function issue(code: EpisodeLineageIssueCode, message: string): EpisodeLineageIssue {
  return { code, message }
}

/**
 * The only current-readiness projection shared by page state, plan generation,
 * pair review, storyboard application and media consumers.
 */
export function episodeWorkflowLineage(episodeId: number): EpisodeWorkflowLineage {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')

  const source = String(episode.content || '')
  const sourceText = source.trim()
  const script = String(episode.scriptContent || '').trim()
  // D0 stores the trimmed source snapshot. Hash the same canonical input here;
  // otherwise harmless leading/trailing whitespace invalidates an approved D0.
  const sourceHash = sha256(sourceText)
  const scriptHash = script ? scriptContentFingerprint(script) : ''
  const latestD0 = getLatestDirectorPlan(episodeId, 'preproduction')
  const approvedD0 = getApprovedDirectorPlan(episodeId, 'preproduction')
  const adaptation = getLatestScriptAdaptation(episodeId)
  const latestD1 = getLatestDirectorPlan(episodeId, 'production')
  const approvedD1 = getApprovedDirectorPlan(episodeId, 'production')

  const d0Current = Boolean(
    sourceText
    && approvedD0
    && !approvedD0.stale
    && approvedD0.source_hash === sourceHash,
  )
  const scriptCurrent = Boolean(
    d0Current
    && script
    && adaptation
    && adaptation.status === 'approved'
    && adaptation.script_hash === scriptHash
    && adaptation.d0_plan_id === approvedD0!.id
    && adaptation.d0_hash === approvedD0!.plan_hash,
  )

  const segmentKeys = parseScriptSegments(script || source).map(segment => segment.key)
  const extractionStates = currentExtractionDeliveries(
    episodeId,
    ['characters', 'scenes', 'props', 'animals', 'items', 'systems'],
    segmentKeys,
  )
  const extractionComplete = extractionStates.every(row => row.complete)
  const assetsExtracted = Boolean(scriptCurrent && extractionComplete)
  const assetStructure = episodeDirectorAssetVersions(episodeId)
  const assetStructureCurrent = Boolean(
    approvedD1
    && episodeAssetHasCurrentStructure(episodeId, approvedD1.asset_versions),
  )
  // D1 的可用性只由剧本链路决定：原文、D0、剧本改写三者变了，镜头内容才真的不同。
  // 资产集合的增减、补录、重新识别一律不参与这里——改资产的关联记录是系统自己在做的事，
  // 它不能让一份内容完好的拍摄方案失效，更不能因此挡住分镜与媒体。
  // 资产只影响「镜头画面取哪张参考图」，由下游按名字实时解析，不构成 D1 的失效条件。
  const d1Current = Boolean(
    scriptCurrent
    && assetsExtracted
    && approvedD1
    && !approvedD1.stale
    && approvedD1.source_plan_id === approvedD0?.id
    && approvedD1.source_plan_version === approvedD0?.version
    && approvedD1.d0_hash === approvedD0?.plan_hash
    && approvedD1.source_hash === scriptHash,
  )

  const issues: EpisodeLineageIssue[] = []
  if (!sourceText) issues.push(issue('source_missing', '原文尚未保存'))
  if (!approvedD0) issues.push(issue('d0_missing', '当前原文没有已批准的 D0'))
  else if (!d0Current) issues.push(issue('d0_stale', 'D0 不是最新原文对应的批准版本'))
  if (!script) issues.push(issue('script_missing', '格式化剧本尚未保存'))
  else if (!adaptation || adaptation.status !== 'approved') {
    issues.push(issue('script_not_approved', '当前剧本尚未形成已批准版本'))
  } else if (!scriptCurrent) {
    issues.push(issue('script_stale', '当前剧本不是最新导演剧本方案 对应的批准版本'))
  }
  if (!extractionComplete) {
    const incomplete = extractionStates
      .filter(row => !row.complete)
      .map(row => `${row.target}:${row.missing.join('/')}`)
    issues.push(issue('assets_incomplete', `六类资产提取尚未覆盖当前剧本全部场次：${incomplete.join('；')}`))
  }
  if (!approvedD1) issues.push(issue('d1_missing', '当前剧本与资产没有已批准的 D1'))
  else if (!d1Current) issues.push(issue('d1_stale', 'D1 不是当前剧本、D0 和资产结构对应的批准版本'))
  // asset_structure_stale 只作为信息保留：资产清单与 D1 捕获时不同（例如系统自动补齐了
  // 本集需要的道具），下游按当前资产取参考图即可，不需要重建 D1，也不阻断任何动作。

  return {
    episode_id: episodeId,
    drama_id: episode.dramaId,
    source_hash: sourceHash,
    script_hash: scriptHash,
    latest_d0_id: latestD0?.id ?? null,
    approved_d0_id: approvedD0?.id ?? null,
    latest_d1_id: latestD1?.id ?? null,
    approved_d1_id: approvedD1?.id ?? null,
    script_adaptation_id: adaptation?.id ?? null,
    asset_structure_hash: assetStructure.structureHash,
    d0_current: d0Current,
    script_current: scriptCurrent,
    extraction_complete: extractionComplete,
    assets_extracted: assetsExtracted,
    asset_structure_current: assetStructureCurrent,
    d1_current: d1Current,
    issues,
  }
}

export function assertEpisodeScriptAndAssetsCurrent(episodeId: number): EpisodeWorkflowLineage {
  const lineage = episodeWorkflowLineage(episodeId)
  const blockers = lineage.issues.filter(row =>
    ['source_missing', 'd0_missing', 'd0_stale', 'script_missing', 'script_not_approved', 'script_stale', 'assets_incomplete'].includes(row.code))
  if (blockers.length) throw new Error(blockers.map(row => row.message).join('；'))
  return lineage
}

export function assertEpisodeD1Current(episodeId: number): EpisodeWorkflowLineage {
  const lineage = episodeWorkflowLineage(episodeId)
  if (!lineage.d1_current) throw new Error(lineage.issues.map(row => row.message).join('；'))
  return lineage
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

export function episodeGenerationProfile(episode: typeof schema.episodes.$inferSelect) {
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

/**
 * 生成档位的真实能力开关。
 *
 * 同一张能力表在不同参数下给出不同上限：MiniMax 云端 H3 允许 15 秒，
 * 而本地/自建网关的 H3 在 720p 只有 8 秒。计划切片必须按真实生成环境取上限，
 * 否则会切出 8.3 秒这种厂商层才拒绝的时长。这里只作为生成档位解析的补充，
 * 不进入计划输入指纹（指纹仍用 episodeGenerationProfile 保持稳定）。
 */
export function episodeVideoCapabilityOptions(
  episode: typeof schema.episodes.$inferSelect,
): { localShim: boolean } {
  if (!episode.videoConfigId) return { localShim: false }
  const config = db.select().from(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.id, episode.videoConfigId)).get()
  if (!config || String(config.provider || '').toLowerCase() !== 'minimax') return { localShim: false }
  let settings: Record<string, unknown> | null = null
  const rawSettings: unknown = (config as { settings?: unknown }).settings
  if (rawSettings && typeof rawSettings === 'object') settings = rawSettings as Record<string, unknown>
  else if (typeof rawSettings === 'string' && rawSettings.trim()) {
    try { settings = JSON.parse(rawSettings) } catch { settings = null }
  }
  return {
    localShim: settings?.h3_gateway === true || isLocalShim(String(config.baseUrl || '')),
  }
}

/**
 * Plan inputs are episode-scoped. Rebuilding images does not invalidate a plan;
 * changing a linked asset identity/state, script, D0, D1 or generation profile does.
 */
export function episodePlanInputFingerprint(episodeId: number): string {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const lineage = episodeWorkflowLineage(episodeId)
  const d0 = lineage.approved_d0_id
    ? getApprovedDirectorPlan(episodeId, 'preproduction')
    : null
  const d1 = lineage.approved_d1_id
    ? getApprovedDirectorPlan(episodeId, 'production')
    : null
  const adaptation = getLatestScriptAdaptation(episodeId)
  const sceneIds = db.select({ id: schema.episodeScenes.sceneId })
    .from(schema.episodeScenes)
    .where(eq(schema.episodeScenes.episodeId, episodeId))
    .all()
    .map(row => row.id)
  const sceneContracts = [...captureSceneContractMap(episode.dramaId).values()]
    .filter(row => sceneIds.includes(row.sceneId))
    .sort((left, right) => left.sceneId - right.sceneId)
    .map(row => ({
      sceneId: row.sceneId,
      version: row.version,
      status: row.status,
      sides: [row.screenLeft, row.screenRight, row.axisSide, row.landmarkSide],
      geography: row.geography,
    }))
  const bindings = db.select().from(schema.appSettings)
    .where(like(schema.appSettings.key, `asset.binding.${episodeId}.%`))
    .all()
    .map(row => [row.key, row.value])
    .sort((left, right) => String(left[0]).localeCompare(String(right[0])))
  return sha256(JSON.stringify({
    episodeId,
    sourceHash: lineage.source_hash,
    script: String(episode.scriptContent || '').trim(),
    scriptHash: lineage.script_hash,
    adaptation: adaptation ? {
      id: adaptation.id,
      version: adaptation.version,
      status: adaptation.status,
      d0PlanId: adaptation.d0_plan_id,
      d0Hash: adaptation.d0_hash,
      scriptHash: adaptation.script_hash,
    } : null,
    d0: d0 ? [d0.id, d0.version, d0.plan_hash, d0.source_hash] : null,
    d1: d1 ? [d1.id, d1.version, d1.plan_hash, d1.source_hash, d1.d0_hash] : null,
    // 刻意不含 assetStructureHash：资产清单的增减（尤其是系统自动补齐）只改变下游取哪张
    // 参考图，不改变镜头内容。把它算进指纹会让一次自动操作静默作废已生成的分镜计划。
    profile: episodeGenerationProfile(episode),
    sceneContracts,
    bindings,
  }))
}

export function planLineageIssues(
  episodeId: number,
  source: {
    directorPlanId?: number
    directorPlanVersion?: number
    directorPlanHash?: string
    scriptHash?: string
    inputFingerprint?: string
  } | null | undefined,
): EpisodeLineageIssue[] {
  const lineage = episodeWorkflowLineage(episodeId)
  if (!lineage.d1_current) {
    return lineage.issues.length
      ? lineage.issues
      : [issue('d1_stale', '当前导演拍摄方案 已不是可消费版本')]
  }
  const approvedD1 = getApprovedDirectorPlan(episodeId, 'production')
  if (!source
    || Number(source.directorPlanId) !== approvedD1?.id
    || Number(source.directorPlanVersion) !== approvedD1?.version
    || String(source.directorPlanHash || '') !== String(approvedD1?.plan_hash || '')
    || String(source.scriptHash || '') !== lineage.script_hash
    || !String(source.inputFingerprint || '').trim()) {
    return [issue('d1_stale', '分镜计划没有绑定当前剧本、D0、D1 与本集资产结构')]
  }
  if (String(source.inputFingerprint) !== episodePlanInputFingerprint(episodeId)) {
    return [issue('d1_stale', '分镜计划输入已变化，旧计划和旧计划对不能继续消费')]
  }
  return []
}
