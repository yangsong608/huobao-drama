/**
 * Agent 请求上下文 — 通过 Mastra RequestContext 按请求注入
 * 路由层 build → generate({ requestContext }) → 工具 execute 内读取
 */
import { RequestContext } from '@mastra/core/request-context'
import { getContentLanguage, type ContentLanguage } from '../services/app-settings.js'
import { captureProjectProfileVersions } from '../services/crew-profiles.js'
import { freezeCrewRequestModels } from '../services/crew-request-models.js'
import { db, schema } from '../db/index.js'
import { eq } from 'drizzle-orm'
import { createHash } from 'node:crypto'

export interface AgentRequestContextValues {
  episodeId: number
  dramaId: number
  modelOverride?: string
  textConfigId?: number
  /** Internal orchestration pins; never populate from untrusted model output. */
  crewProfileVersions?: Partial<Record<string, number>>
  projectCrewProfileVersions?: Record<string, number | null>
  crewModelConfig?: import('../services/ai.js').AIConfig
  crewDispatch?: Record<string, string>
  /** AI 内容语言；缺省时读全局设置（app_settings.content_language） */
  language?: ContentLanguage
  /** 剧本单段重写：当前目标场次 key（S01 / 第1场） */
  scriptSegmentKey?: string
  /** Agent 启动时的剧本版本；保存工具与自动保存均用它拒绝覆盖并发修改 */
  scriptBaseVersion?: number
  scriptInputFingerprint?: string
  scriptInputSnapshot?: { content: string; script: string; hash: string }
  extractionTarget?: string
  /** 动作检验：当前任务、阶段与语义窗口；只在任务内部注入，聊天入口不设置 */
  auditJobId?: number
  auditPhase?: 'audit'
  auditWindowIndex?: number
  /** 动作检验：成对连贯判定的当前配对键（P{fromId}-{toId}） */
  auditPairKey?: string
}

export function buildAgentRequestContext(values: AgentRequestContextValues): RequestContext<AgentRequestContextValues> {
  const rc = new RequestContext<AgentRequestContextValues>()
  rc.set('episodeId', values.episodeId)
  rc.set('dramaId', values.dramaId)
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, values.episodeId)).get()
  if (episode && episode.dramaId === values.dramaId) {
    const sourceHash = createHash('sha256').update(JSON.stringify([episode.content, episode.scriptContent])).digest('hex')
    const dispatch: Record<string, string> = {}
    for (const row of db.select().from(schema.appSettings).all().filter(row => row.key.startsWith(`crew.dispatch.${values.episodeId}.`))) {
      let value: any
      try { value = JSON.parse(row.value) } catch { continue }
      if (value.sourceHash === sourceHash && typeof value.brief === 'string') dispatch[value.producer] = [value.brief,
        value.taskScope?.contract, value.missing?.length ? `待补依赖：${JSON.stringify(value.missing)}` : ''].filter(Boolean).join('\n')
    }
    rc.set('crewDispatch', dispatch)
  }
  rc.set('projectCrewProfileVersions', captureProjectProfileVersions(values.dramaId))
  freezeCrewRequestModels(rc)
  if (values.extractionTarget) rc.set('extractionTarget', values.extractionTarget)
  if (values.modelOverride) rc.set('modelOverride', values.modelOverride)
  if (values.textConfigId) rc.set('textConfigId', values.textConfigId)
  if (values.crewProfileVersions) rc.set('crewProfileVersions', { ...values.crewProfileVersions })
  if (values.crewModelConfig) rc.set('crewModelConfig', values.crewModelConfig)
  if (typeof values.auditJobId === 'number') rc.set('auditJobId', values.auditJobId)
  if (values.auditPhase) rc.set('auditPhase', values.auditPhase)
  if (typeof values.auditWindowIndex === 'number') rc.set('auditWindowIndex', values.auditWindowIndex)
  if (values.auditPairKey) rc.set('auditPairKey', values.auditPairKey)
  if (values.scriptSegmentKey) rc.set('scriptSegmentKey', values.scriptSegmentKey)
  if (typeof values.scriptBaseVersion === 'number') rc.set('scriptBaseVersion', values.scriptBaseVersion)
  if (values.scriptInputFingerprint) rc.set('scriptInputFingerprint', values.scriptInputFingerprint)
  if (values.scriptInputSnapshot) rc.set('scriptInputSnapshot', values.scriptInputSnapshot)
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

export function getScriptBaseVersion(requestContext: RequestContext | undefined): number | undefined {
  const v = requestContext?.get('scriptBaseVersion' as never)
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined
}

export function getAuditJobId(requestContext: RequestContext | undefined): number | null {
  const v = requestContext?.get('auditJobId' as never)
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
}

export function getAuditPhase(requestContext: RequestContext | undefined): 'audit' | null {
  const v = requestContext?.get('auditPhase' as never)
  return v === 'audit' ? v : null
}

export function getAuditWindowIndex(requestContext: RequestContext | undefined): number | null {
  const v = requestContext?.get('auditWindowIndex' as never)
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null
}

export function getAuditPairKey(requestContext: RequestContext | undefined): string | null {
  const v = requestContext?.get('auditPairKey' as never)
  return typeof v === 'string' && v.trim() ? v.trim() : null
}
