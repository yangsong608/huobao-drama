/**
 * Agent 请求上下文 — 通过 Mastra RequestContext 按请求注入
 * 路由层 build → generate({ requestContext }) → 工具 execute 内读取
 */
import { RequestContext } from '@mastra/core/request-context'
import { getContentLanguage, type ContentLanguage } from '../services/app-settings.js'
import type { PlannedStoryboardShot } from '../services/storyboard-planner.js'

export interface AgentRequestContextValues {
  episodeId: number
  dramaId: number
  modelOverride?: string
  textConfigId?: number
  /** AI 内容语言；缺省时读全局设置（app_settings.content_language） */
  language?: ContentLanguage
  /** 剧本单段重写：当前目标场次 key（S01 / 第1场） */
  scriptSegmentKey?: string
  /** 分镜单段拆分：新镜头先以 staging 状态保存，完成后合并回目标场次 */
  pipelineSegmentSplit?: boolean
  /** 分块拆分：当前块剧本（read_storyboard_context 只返回该块） */
  storyboardChunkScript?: string
  /** 分块拆分：块序号（0 起）、总块数与范围文案 */
  storyboardChunkIndex?: number
  storyboardChunkTotal?: number
  storyboardChunkLabel?: string
  /** 分块拆分：本块起始镜头号；分块模式由系统统一连续编号 */
  storyboardChunkShotStart?: number
  /** 分块拆分：块内共享状态（是否已替换旧分镜、下一镜头号） */
  storyboardChunkState?: { replaced: boolean; nextShot: number }
  /** 动作检验：当前任务、阶段与语义窗口；只在任务内部注入，聊天入口不设置 */
  auditJobId?: number
  auditPhase?: 'audit' | 'repair'
  auditWindowIndex?: number
  /** 动作检验：成对连贯判定的当前配对键（P{fromId}-{toId}） */
  auditPairKey?: string
  /** 四段式管线：阶段（skeleton / repair / sound）与当前任务 */
  pipelineJobId?: number
  pipelineStage?: 'skeleton' | 'repair' | 'sound'
  /** 链式流水线：当前步骤与步骤级知识绑定；设置后优先于 Agent 默认知识 */
  pipelineStepKey?: string
  pipelineKnowledgeIds?: string[]
  /** 链式流水线：本次运行覆盖的拆分方案 key；inherit/空表示跟随剧集 */
  pipelineBreakdownMethod?: string
  /** 预拆：当前块剧本、块序号与起始镜号 */
  pipelineChunkScript?: string
  pipelineChunkIndex?: number
  pipelineChunkTotal?: number
  pipelineChunkLabel?: string
  pipelineChunkShotStart?: number
  pipelineChunkState?: {
    replaced: boolean
    nextShot: number
    saved: number
    excerptCursor?: number
    /** 拆分主算法锁定的镜头清单；保存工具按顺序对齐，禁止模型改边界 */
    plannedShots?: PlannedStoryboardShot[]
  }
  /** 逐镜修补：目标骨架、已修补前镜、后续草稿、完整场景原文、校验问题 */
  pipelineShotNumber?: number
  pipelineSkeleton?: Record<string, unknown>
  pipelinePreviousShots?: Array<Record<string, unknown>>
  pipelineNextDrafts?: Array<Record<string, unknown>>
  pipelineSceneText?: string
  pipelineNovelSceneText?: string
  pipelineIssues?: string[]
}

export function buildAgentRequestContext(values: AgentRequestContextValues): RequestContext<AgentRequestContextValues> {
  const rc = new RequestContext<AgentRequestContextValues>()
  rc.set('episodeId', values.episodeId)
  rc.set('dramaId', values.dramaId)
  if (values.modelOverride) rc.set('modelOverride', values.modelOverride)
  if (values.textConfigId) rc.set('textConfigId', values.textConfigId)
  if (values.storyboardChunkScript) rc.set('storyboardChunkScript', values.storyboardChunkScript)
  if (typeof values.storyboardChunkIndex === 'number') rc.set('storyboardChunkIndex', values.storyboardChunkIndex)
  if (typeof values.storyboardChunkTotal === 'number') rc.set('storyboardChunkTotal', values.storyboardChunkTotal)
  if (values.storyboardChunkLabel) rc.set('storyboardChunkLabel', values.storyboardChunkLabel)
  if (typeof values.storyboardChunkShotStart === 'number') rc.set('storyboardChunkShotStart', values.storyboardChunkShotStart)
  if (values.storyboardChunkState) rc.set('storyboardChunkState', values.storyboardChunkState)
  if (typeof values.auditJobId === 'number') rc.set('auditJobId', values.auditJobId)
  if (values.auditPhase) rc.set('auditPhase', values.auditPhase)
  if (typeof values.auditWindowIndex === 'number') rc.set('auditWindowIndex', values.auditWindowIndex)
  if (values.auditPairKey) rc.set('auditPairKey', values.auditPairKey)
  if (typeof values.pipelineJobId === 'number') rc.set('pipelineJobId', values.pipelineJobId)
  if (values.pipelineStage) rc.set('pipelineStage', values.pipelineStage)
  if (values.pipelineStepKey) rc.set('pipelineStepKey', values.pipelineStepKey)
  if (values.pipelineKnowledgeIds) rc.set('pipelineKnowledgeIds', values.pipelineKnowledgeIds)
  if (values.pipelineBreakdownMethod) rc.set('pipelineBreakdownMethod', values.pipelineBreakdownMethod)
  if (values.pipelineChunkScript) rc.set('pipelineChunkScript', values.pipelineChunkScript)
  if (typeof values.pipelineChunkIndex === 'number') rc.set('pipelineChunkIndex', values.pipelineChunkIndex)
  if (typeof values.pipelineChunkTotal === 'number') rc.set('pipelineChunkTotal', values.pipelineChunkTotal)
  if (values.pipelineChunkLabel) rc.set('pipelineChunkLabel', values.pipelineChunkLabel)
  if (typeof values.pipelineChunkShotStart === 'number') rc.set('pipelineChunkShotStart', values.pipelineChunkShotStart)
  if (values.pipelineChunkState) rc.set('pipelineChunkState', values.pipelineChunkState)
  if (typeof values.pipelineShotNumber === 'number') rc.set('pipelineShotNumber', values.pipelineShotNumber)
  if (values.pipelineSkeleton) rc.set('pipelineSkeleton', values.pipelineSkeleton)
  if (values.pipelinePreviousShots) rc.set('pipelinePreviousShots', values.pipelinePreviousShots)
  if (values.pipelineNextDrafts) rc.set('pipelineNextDrafts', values.pipelineNextDrafts)
  if (values.pipelineSceneText) rc.set('pipelineSceneText', values.pipelineSceneText)
  if (values.pipelineNovelSceneText) rc.set('pipelineNovelSceneText', values.pipelineNovelSceneText)
  if (values.pipelineIssues) rc.set('pipelineIssues', values.pipelineIssues)
  if (values.scriptSegmentKey) rc.set('scriptSegmentKey', values.scriptSegmentKey)
  if (values.pipelineSegmentSplit) rc.set('pipelineSegmentSplit', true)
  // 语言在构建处统一解析：4 条链路（chat/提取/图片提示词/视频提示词）都经过这里，
  // 全局设置一处生效；显式传入 values.language 可按请求覆盖
  rc.set('language', values.language ?? getContentLanguage())
  return rc
}

export function getEpisodeId(requestContext: RequestContext | undefined): number | null {
  const v = requestContext?.get('episodeId' as never)
  return typeof v === 'number' ? v : null
}

export function getDramaId(requestContext: RequestContext | undefined): number | null {
  const v = requestContext?.get('dramaId' as never)
  return typeof v === 'number' ? v : null
}

/** 读取请求上下文中的内容语言；未设置返回 null（调用方按 zh 处理） */
export function getContentLanguageFromRC(requestContext: RequestContext | undefined): ContentLanguage | null {
  const v = requestContext?.get('language' as never)
  return typeof v === 'string' && v ? (v as ContentLanguage) : null
}

export function getScriptSegmentKey(requestContext: RequestContext | undefined): string | null {
  const v = requestContext?.get('scriptSegmentKey' as never)
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

export function getAuditJobId(requestContext: RequestContext | undefined): number | null {
  const v = requestContext?.get('auditJobId' as never)
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
}

export function getAuditPhase(requestContext: RequestContext | undefined): 'audit' | 'repair' | null {
  const v = requestContext?.get('auditPhase' as never)
  return v === 'audit' || v === 'repair' ? v : null
}

export function getAuditWindowIndex(requestContext: RequestContext | undefined): number | null {
  const v = requestContext?.get('auditWindowIndex' as never)
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null
}

export function getAuditPairKey(requestContext: RequestContext | undefined): string | null {
  const v = requestContext?.get('auditPairKey' as never)
  return typeof v === 'string' && v.trim() ? v.trim() : null
}
