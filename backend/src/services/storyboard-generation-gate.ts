/**
 * 生成前门禁：只阻断计划对和计划镜谱系缺失。
 *
 * 语义审计、合同覆盖和视觉预检属于质检提示，保留证据与责任定位，但不阻止
 * 用户继续查看或生成。实际视频提交还必须通过 promptRevision + promptHash
 * 的最终性校验，提示门禁不能替代该生产契约。
 */
import { and, desc, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getCoveragePlan } from './scene-planning.js'
import { getStoryboardPlanLineageIssues } from './storyboard-plan-document.js'
import { getPreflightState } from './storyboard-visual-preflight.js'
import { buildAuditEpisodeContext } from './storyboard-audit-context.js'
import { evaluateStoryboardRules } from './storyboard-audit-rules.js'
import { assertApprovedPlanPair } from './production-contracts.js'

export interface GenerationGateItem {
  code: string
  message: string
  severity: 'error' | 'warning' | 'info'
  issue_id?: string
  storyboard_number?: number
  /** 系统已自行处理或下游本就按规则解析，只作留痕，不该出现在用户待办里。 */
  informational?: boolean
}

export interface GenerationGateResult {
  allowed: boolean
  blockers: GenerationGateItem[]
  warnings: GenerationGateItem[]
}

function parseIssues(raw: string | null | undefined): any[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseJsonObject(raw: string | null | undefined): Record<string, any> | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export async function evaluateStoryboardGenerationGate(
  episodeId: number,
  storyboardId: number,
): Promise<GenerationGateResult> {
  const [storyboard] = await db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.id, storyboardId), eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
  if (!storyboard) {
    return {
      allowed: false,
      blockers: [{ code: 'storyboard_not_found', message: '分镜不存在', severity: 'error' }],
      warnings: [],
    }
  }

  const [latestJob] = await db.select().from(schema.storyboardAuditJobs)
    .where(eq(schema.storyboardAuditJobs.episodeId, episodeId))
    .orderBy(desc(schema.storyboardAuditJobs.id))
    .limit(1)

  const blockers: GenerationGateItem[] = []
  const warnings: GenerationGateItem[] = []
  const isV3 = storyboard.planKind === 'v3' || Number(storyboard.planId) > 0
  const addWarning = (code: string, message: string, informational = false) => {
    warnings.push({ code, message, severity: 'warning', informational })
  }
  if (isV3) {
    try {
      assertApprovedPlanPair(Number(storyboard.planId), Number(storyboard.planVersion))
    } catch (error) {
      blockers.push({
        code: 'plan_pair_not_approved',
        message: error instanceof Error ? error.message : String(error),
        severity: 'error',
      })
    }
    for (const issue of getStoryboardPlanLineageIssues(episodeId, [storyboardId])) {
      blockers.push({ code: issue.code, message: issue.message, severity: 'error' })
    }
  }
  const shotStatusMap = parseJsonObject(latestJob?.shotStatusJson)
  const shotStatus = shotStatusMap?.[String(storyboardId)] ?? shotStatusMap?.[storyboardId] ?? null
  const jobUpdatedAt = latestJob?.updatedAt ? Date.parse(latestJob.updatedAt) : 0
  const shotUpdatedAt = storyboard.updatedAt ? Date.parse(storyboard.updatedAt) : 0
  const auditStale = Boolean(latestJob) && (
    Boolean(shotStatus?.stale)
    || (jobUpdatedAt > 0 && shotUpdatedAt > jobUpdatedAt)
  )
  const issues = auditStale ? [] : parseIssues(latestJob?.issuesJson)
  for (const issue of issues) {
    const related = Array.isArray(issue.relatedStoryboardIds) ? issue.relatedStoryboardIds : []
    if (issue.storyboardId !== storyboardId && !related.includes(storyboardId)) continue
    if (['fixed', 'stale', 'rolled_back'].includes(String(issue.status || ''))) continue
    const item: GenerationGateItem = {
      code: String(issue.code || 'audit_issue'),
      message: String(issue.message || issue.code || '审计问题'),
      severity: issue.severity === 'error' ? 'error' : issue.severity === 'warning' ? 'warning' : 'info',
      issue_id: issue.id ? String(issue.id) : undefined,
      storyboard_number: issue.storyboardNumber,
    }
    if (item.severity === 'error' || item.severity === 'warning') warnings.push(item)
  }

  if (!latestJob) {
    if (isV3) {
      warnings.push({
        code: 'semantic_audit_unavailable',
        message: '这一集还没有跨镜复核结果；本次已按逐镜规则检查当前分镜，不影响生成。',
        severity: 'warning',
        informational: true,
      })
    } else {
      addWarning('audit_missing', '该集还没有动作检验结果，建议先检验再生成。')
    }
  } else if (['pending', 'preparing', 'auditing', 'repairing', 'rechecking'].includes(String(latestJob.status || ''))) {
    addWarning('audit_running', '动作检验仍在进行；当前提示不阻止用户确认，结果完成后可再核对。')
  } else if (['failed', 'interrupted', 'cancelled'].includes(String(latestJob.status || ''))) {
    if (isV3) {
      warnings.push({
        code: 'semantic_audit_unavailable',
        message: '最近一次跨镜复核没有跑完；本次已按逐镜规则检查当前分镜，不影响生成。',
        severity: 'warning',
        informational: true,
      })
    } else {
      addWarning('audit_unavailable', '最近一次动作检验未完成；可重跑检验补充证据。')
    }
  } else if (isV3 && auditStale) {
    warnings.push({
      code: 'semantic_audit_unavailable',
      message: '跨镜复核结论已过期；本次已按逐镜规则检查当前分镜，不影响生成。',
      severity: 'warning',
      informational: true,
    })
  }

  if (isV3) {
    try {
      const currentRuleIssues = evaluateStoryboardRules(buildAuditEpisodeContext(episodeId).ruleInput)
      const existingCodes = new Set([...blockers, ...warnings].map(issue => issue.code))
      for (const issue of currentRuleIssues) {
        if (issue.storyboardId !== storyboardId && !(issue.relatedStoryboardIds || []).includes(storyboardId)) continue
        if (existingCodes.has(issue.code)) continue
        existingCodes.add(issue.code)
        const item: GenerationGateItem = {
          code: issue.code,
          message: issue.message,
          severity: issue.severity,
          storyboard_number: issue.storyboardNumber,
          informational: issue.informational === true,
        }
        if (item.severity === 'error' || item.severity === 'warning') warnings.push(item)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      addWarning('rule_audit_unavailable', `本次没能跑完逐镜规则检查（${message}），不影响继续生成；如反复出现请反馈。`, true)
    }
  }

  if ((storyboard.contractVersion || 0) === 0) {
    addWarning('contract_missing', '该镜还没有解析镜头合同（画内人物/屏幕方向/时间帧）；建议先保存一次提示词或同步合同。')
  }

  const preflight = await getPreflightState(storyboardId)
  if (!preflight.report) {
    addWarning('preflight_missing', '该镜还没有视觉预检；建议生成前先跑一次视觉预检。')
  } else if (preflight.stale) {
    addWarning('preflight_stale', '该镜的视觉预检在合同/首帧修改后已过期；可重跑预检补充证据。')
  } else if (preflight.report.verdict === 'block') {
    const details = preflight.report.issues.filter(issue => issue.severity === 'error')
      .map(issue => [issue.message, issue.evidence, issue.suggestion].filter(Boolean).join('；')).join('。')
      || preflight.report.checks.filter(check => check.verdict === 'block').map(check => check.detail).join('；')
    warnings.push({ code: 'preflight_blocked', message: `视觉预检未通过：${details || '预检报告未提供具体原因，请重新预检。'}`, severity: 'warning' })
  } else if (preflight.report.verdict === 'warn') {
    warnings.push({ code: 'preflight_warn', message: '视觉预检有警告；可生成但建议先核对参考图与场景地理。', severity: 'warning' })
  }

  if (storyboard.sceneId) {
    try {
      const plan = await getCoveragePlan(episodeId, storyboard.sceneId)
      const gaps = Array.isArray((plan?.summary as any)?.gaps) ? (plan?.summary as any).gaps as string[] : []
      if (gaps.length) {
        warnings.push({
          code: 'coverage_gap',
          message: `本场覆盖计划有缺口：${gaps.join('、')}。`,
          severity: 'warning',
        })
      }
    } catch {
      // 计划读取失败不影响门禁结论
    }
  }

  return { allowed: blockers.length === 0, blockers, warnings }
}
