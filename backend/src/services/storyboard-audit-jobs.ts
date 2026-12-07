/**
 * 分镜动作检验任务 — 只读视图、互斥、中断/恢复与判定记录
 *
 * 旧批量审计与自动返修引擎均已下线：
 * 生产入口 POST /agent/storyboard_auditor/audit-jobs 固定 410，
 * 分镜拆分完成不再自动触发审计。保留：
 * - 只读视图 getStoryboardAuditJob / getLatestStoryboardAuditJob
 * - 中断 interruptStoryboardAuditForEpisode 与恢复 recoverInterruptedStoryboardAuditJobs
 * - 判定记录 recordAuditContinuityVerdict / recordAuditWindowIssues（语义复检复用面）
 * 质检只记录有证据的提示，不修改分镜、不插入过渡、不触发付费任务或代签。
 */
import { and, desc, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { logTaskWarn } from '../utils/task-logger.js'
import { failAiTaskRun } from './ai-task-runs.js'
import {
  getStoryboardAuditPolicy,
  sanitizeStoryboardAuditPolicy,
  type StoryboardAuditPolicy,
} from './app-settings.js'
import {
  validateAuditIssueDraft,
  MAX_WINDOW_SEMANTIC_ISSUES,
  type AuditIssue,
  type AuditIssueDraft,
} from './storyboard-audit-rules.js'
import { loadAuditFingerprintSnapshot, type AuditFingerprintSnapshot } from './storyboard-audit-context.js'

export type StoryboardAuditJobStatus =
  | 'pending'
  | 'preparing'
  | 'auditing'
  | 'repairing'
  | 'rechecking'
  | 'done'
  | 'failed'
  | 'interrupted'

export type StoryboardAuditPhase = 'wait_prompts' | 'rule' | 'semantic' | 'repair' | 'recheck'
export type StoryboardAuditSemanticStatus =
  | 'pending'
  | 'running'
  | 'done'
  | 'partial'
  | 'skipped_no_model'
  | 'disabled'
  | 'failed'
  | 'truncated'
export type StoryboardAuditShotStatus = 'pending' | 'running' | 'done' | 'failed'
export type StoryboardAuditTrigger = 'manual' | 'split' | 'automation'
export type AuditWindowStatus = 'pending' | 'running' | 'done' | 'failed'
export type AuditPairStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped'

export interface AuditShotStatusEntry {
  status: StoryboardAuditShotStatus
  ruleDone: boolean
  semanticDone: boolean
  ruleOnly: boolean
  transition: boolean
  errorCount: number
  warningCount: number
  infoCount: number
  updatedAt: string
}

export interface AuditShotStatusView extends AuditShotStatusEntry {
  stale: boolean
}

export interface AuditPairRecord {
  key: string
  fromId: number
  toId: number
  fromNumber: number
  toNumber: number
  crossCard: boolean
  bridgeNumbers: number[]
  status: AuditPairStatus
  attempts: number
  error: string | null
  startedAt: string | null
  finishedAt: string | null
}

export interface AuditWindowRecord {
  index: number
  fromNumber: number
  toNumber: number
  targetIds: number[]
  contextBeforeId: number | null
  contextAfterId: number | null
  status: AuditWindowStatus
  attempts: number
  error: string | null
  fingerprint: string
  pairs: AuditPairRecord[]
  startedAt: string | null
  finishedAt: string | null
}

export interface StoryboardAuditSummary {
  ruleOnly?: boolean
  semantic?: StoryboardAuditSemanticStatus
  failedWindows?: number
  completedWindows?: number
  totalWindows?: number
  pairTotal?: number
  pairDone?: number
  pairFailed?: number
  pairSkipped?: number
  ruleIssueCount?: number
  semanticIssueCount?: number
  issueCount?: number
  promptWaitMs?: number
  semanticTruncated?: boolean
  truncated?: boolean
  truncatedWindows?: number
  ruleOnlyShots?: number
  [key: string]: unknown
}

export interface StoryboardAuditJobView {
  id: number
  episode_id: number
  drama_id: number
  trigger: StoryboardAuditTrigger
  status: StoryboardAuditJobStatus
  phase: StoryboardAuditPhase | null
  total_shots: number
  total_windows: number
  completed_windows: number
  issue_count: number
  error_count: number
  warning_count: number
  info_count: number
  semantic_status: StoryboardAuditSemanticStatus
  model: string | null
  config_id: number | null
  issues: AuditIssue[]
  windows: AuditWindowRecord[]
  shot_status: Record<string, AuditShotStatusView>
  summary: StoryboardAuditSummary | null
  stale: boolean
  running: boolean
  error_msg: string | null
  started_at: string | null
  finished_at: string | null
  created_at: string
  updated_at: string
}

export interface AuditContinuityVerdictInput {
  verdict: 'connected' | 'broken'
  severity?: 'error' | 'warning' | 'info'
  evidence?: string
  suggestion?: string
  suggestedTransition?: 'empty' | 'scene' | 'text' | null
}

export interface RecordAuditVerdictResult {
  accepted: boolean
  broken: boolean
  reason?: string
}

export interface RecordAuditIssuesResult {
  accepted: number
  rejected: string[]
  truncated: boolean
}

type JobRow = typeof schema.storyboardAuditJobs.$inferSelect

const LEGACY_ACTIVE_STATUSES: StoryboardAuditJobStatus[] = ['preparing', 'auditing', 'repairing', 'rechecking']
const RUNNING_STATUSES: StoryboardAuditJobStatus[] = ['preparing', 'auditing']
const stagedIssues = new Map<string, AuditIssueDraft[]>()

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** 任务创建时快照策略，运行期不随设置变更漂移 */
export function resolveJobPolicy(row: JobRow): StoryboardAuditPolicy {
  const parsed = parseJson<unknown>(row.policyJson, null)
  return parsed && typeof parsed === 'object'
    ? sanitizeStoryboardAuditPolicy(parsed)
    : getStoryboardAuditPolicy()
}

function getJobRow(jobId: number): JobRow | null {
  if (!Number.isFinite(jobId) || jobId <= 0) return null
  return db.select().from(schema.storyboardAuditJobs)
    .where(eq(schema.storyboardAuditJobs.id, jobId))
    .get() ?? null
}

function getLatestRow(episodeId: number): JobRow | null {
  if (!Number.isFinite(episodeId) || episodeId <= 0) return null
  return db.select().from(schema.storyboardAuditJobs)
    .where(eq(schema.storyboardAuditJobs.episodeId, episodeId))
    .orderBy(desc(schema.storyboardAuditJobs.id))
    .all()[0] ?? null
}

function pendingEntry(updatedAt = now()): AuditShotStatusEntry {
  return {
    status: 'pending',
    ruleDone: false,
    semanticDone: false,
    ruleOnly: false,
    transition: false,
    errorCount: 0,
    warningCount: 0,
    infoCount: 0,
    updatedAt,
  }
}

function normalizeEntry(raw: Partial<AuditShotStatusEntry> | null | undefined): AuditShotStatusEntry {
  return {
    status: raw?.status && ['pending', 'running', 'done', 'failed'].includes(raw.status) ? raw.status : 'pending',
    ruleDone: Boolean(raw?.ruleDone),
    semanticDone: Boolean(raw?.semanticDone),
    ruleOnly: Boolean(raw?.ruleOnly),
    transition: Boolean(raw?.transition),
    errorCount: Number(raw?.errorCount) || 0,
    warningCount: Number(raw?.warningCount) || 0,
    infoCount: Number(raw?.infoCount) || 0,
    updatedAt: raw?.updatedAt || now(),
  }
}

function normalizeStatusMap(raw: Record<string, Partial<AuditShotStatusEntry>> | null | undefined) {
  const result: Record<string, AuditShotStatusEntry> = {}
  for (const [shotId, entry] of Object.entries(raw || {})) {
    result[shotId] = normalizeEntry(entry)
  }
  return result
}

function staleDecoratedStatuses(row: JobRow, statuses: Record<string, AuditShotStatusEntry>): {
  shot_status: Record<string, AuditShotStatusView>
  stale: boolean
} {
  const stored = parseJson<{ shots?: Record<string, string>; lines?: Record<string, string> } | null>(
    row.fingerprintsJson,
    null,
  )
  const plain = (stale: boolean): Record<string, AuditShotStatusView> => {
    const result: Record<string, AuditShotStatusView> = {}
    for (const [shotId, entry] of Object.entries(statuses)) result[shotId] = { ...entry, stale }
    return result
  }
  if (!stored?.shots || !Object.keys(stored.shots).length) {
    return { shot_status: plain(false), stale: false }
  }

  let snapshot: AuditFingerprintSnapshot
  try {
    snapshot = loadAuditFingerprintSnapshot(row.episodeId)
  } catch {
    return { shot_status: plain(false), stale: false }
  }

  let stale = false
  const result: Record<string, AuditShotStatusView> = {}
  for (const [shotId, entry] of Object.entries(statuses)) {
    const current = snapshot.shots[shotId]
    if (current == null) {
      stale = true
      continue
    }
    const changed = current !== stored.shots[shotId]
    if (changed) stale = true
    result[shotId] = { ...entry, stale: changed }
  }
  for (const [shotId, fingerprint] of Object.entries(snapshot.shots)) {
    if (result[shotId]) continue
    stale = true
    result[shotId] = { ...pendingEntry(), stale: fingerprint !== stored.shots[shotId] ? true : false }
  }

  const storedLines = stored.lines || {}
  const currentLines = snapshot.lines
  const lineKeys = new Set([...Object.keys(storedLines), ...Object.keys(currentLines)])
  for (const key of lineKeys) {
    if ((storedLines[key] ?? '') !== (currentLines[key] ?? '')) {
      stale = true
      break
    }
  }
  return { shot_status: result, stale }
}

function toView(row: JobRow): StoryboardAuditJobView {
  const statuses = normalizeStatusMap(parseJson(row.shotStatusJson, {}))
  const decorated = staleDecoratedStatuses(row, statuses)
  const summary = parseJson<StoryboardAuditSummary | null>(row.summaryJson, null)
  return {
    id: row.id,
    episode_id: row.episodeId,
    drama_id: row.dramaId,
    trigger: row.trigger as StoryboardAuditTrigger,
    status: row.status as StoryboardAuditJobStatus,
    phase: (row.phase as StoryboardAuditPhase | null) ?? null,
    total_shots: row.totalShots,
    total_windows: row.totalWindows,
    completed_windows: row.completedWindows,
    issue_count: row.issueCount,
    error_count: row.errorCount,
    warning_count: row.warningCount,
    info_count: row.infoCount,
    semantic_status: row.semanticStatus as StoryboardAuditSemanticStatus,
    model: row.model,
    config_id: row.configId,
    issues: parseJson<AuditIssue[]>(row.issuesJson, []),
    windows: parseJson<AuditWindowRecord[]>(row.windowsJson, []),
    shot_status: decorated.shot_status,
    summary,
    stale: decorated.stale,
    running: RUNNING_STATUSES.includes(row.status as StoryboardAuditJobStatus),
    error_msg: row.errorMsg,
    started_at: row.startedAt,
    finished_at: row.finishedAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

export function getStoryboardAuditJob(jobId: number): StoryboardAuditJobView | null {
  const row = getJobRow(jobId)
  return row ? toView(row) : null
}

export function getLatestStoryboardAuditJob(episodeId: number): StoryboardAuditJobView | null {
  const row = getLatestRow(episodeId)
  return row ? toView(row) : null
}

function persistJob(jobId: number, patch: Record<string, unknown>) {
  db.update(schema.storyboardAuditJobs).set({
    ...patch,
    updatedAt: now(),
  } as never).where(eq(schema.storyboardAuditJobs.id, jobId)).run()
}

function stageKey(jobId: number, windowIndex: number) {
  return `${jobId}:${windowIndex}`
}

interface StagedVerdict {
  verdict: 'connected' | 'broken'
  severity: 'error' | 'warning' | 'info'
  evidence?: string
  suggestion?: string
  suggestedTransition: 'empty' | 'scene' | 'text' | null
}

const stagedVerdicts = new Map<string, StagedVerdict>()

function verdictKey(jobId: number, windowIndex: number, pairKey: string) {
  return `${jobId}:${windowIndex}:${pairKey}`
}

function clearStagedVerdict(jobId: number, windowIndex: number, pairKey: string) {
  stagedVerdicts.delete(verdictKey(jobId, windowIndex, pairKey))
}

function consumeStagedVerdict(jobId: number, windowIndex: number, pairKey: string): StagedVerdict | null {
  const key = verdictKey(jobId, windowIndex, pairKey)
  const verdict = stagedVerdicts.get(key) ?? null
  stagedVerdicts.delete(key)
  return verdict
}

/** 成对判定结论只接受工具上报，窗口批量上报不得伪造检查 2。 */
export function recordAuditContinuityVerdict(
  jobId: number,
  windowIndex: number,
  pairKey: string,
  input: AuditContinuityVerdictInput,
): RecordAuditVerdictResult {
  const rejected = (reason: string): RecordAuditVerdictResult => ({ accepted: false, broken: false, reason })
  const row = getJobRow(jobId)
  if (!row || row.status !== 'auditing') return rejected('检验任务不在检查阶段')
  if (row.phase !== 'semantic') return rejected('当前不在语义检查阶段')
  const key = (pairKey || '').trim()
  if (!key) return rejected('缺少成对判定配对键')
  const windows = parseJson<AuditWindowRecord[]>(row.windowsJson, [])
  const window = windows.find((item) => item.index === windowIndex)
  if (!window) return rejected(`窗口 ${windowIndex} 不存在或不属于该任务`)
  const pair = (window.pairs || []).find((item) => item.key === key)
  if (!pair) return rejected(`配对 ${key} 不属于窗口 ${windowIndex}`)
  const policy = resolveJobPolicy(row)
  if (!policy.checks.continuity) return rejected('策略已关闭检查 2')
  if (input.verdict !== 'connected' && input.verdict !== 'broken') return rejected('结论必须为 connected 或 broken')
  if (input.verdict === 'broken' && !String(input.evidence || '').trim()) {
    return rejected('判为 broken 时必须提供两侧提示词的具体实见证据')
  }

  const severity = input.severity === 'error' || input.severity === 'info' ? input.severity : 'warning'
  const rawTransition = input.suggestedTransition
  const validTransition = rawTransition === 'empty' || rawTransition === 'scene' || rawTransition === 'text'
    ? rawTransition
    : null
  const suggestedTransition = input.verdict === 'broken' && !pair.crossCard
    ? validTransition
    : null
  stagedVerdicts.set(verdictKey(jobId, windowIndex, key), {
    verdict: input.verdict,
    severity: input.verdict === 'connected' ? 'info' : severity,
    evidence: clampText(input.evidence, 500),
    suggestion: clampText(input.suggestion, 300),
    suggestedTransition,
  })
  return { accepted: true, broken: input.verdict === 'broken' }
}

function clampText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (!text) return undefined
  return text.length > max ? `${text.slice(0, max)}…` : text
}

export type AuditWindowIssueInput = Omit<
  AuditIssueDraft,
  'storyboardId' | 'storyboardNumber'
> & {
  storyboardId?: number
  storyboardNumber?: number
  relatedStoryboardNumbers?: number[]
}

export function recordAuditWindowIssues(
  jobId: number,
  windowIndex: number,
  drafts: AuditWindowIssueInput[],
): RecordAuditIssuesResult {
  const rejected: string[] = []
  const row = getJobRow(jobId)
  if (!row || row.status !== 'auditing') {
    const reason = '检验任务不在检查阶段'
    return { accepted: 0, rejected: drafts.map(() => reason), truncated: false }
  }
  if (row.phase !== 'semantic') {
    const reason = '检验任务不在语义检查阶段'
    return { accepted: 0, rejected: drafts.map(() => reason), truncated: false }
  }
  const windows = parseJson<AuditWindowRecord[]>(row.windowsJson, [])
  const window = windows.find((item) => item.index === windowIndex)
  if (!window) {
    const reason = `窗口 ${windowIndex} 不存在或不属于该任务`
    return { accepted: 0, rejected: drafts.map(() => reason), truncated: false }
  }
  const targets = new Set(window.targetIds)
  const episodeShots = db
    .select({
      id: schema.storyboards.id,
      storyboardNumber: schema.storyboards.storyboardNumber,
      planShotId: schema.storyboards.planUnitId,
      duration: schema.storyboards.duration,
    })
    .from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, row.episodeId))
    .all()
  const shotNumberById = new Map(episodeShots.map((item) => [item.id, item.storyboardNumber] as const))
  const shotIdByNumber = new Map(episodeShots.map((item) => [item.storyboardNumber, item.id] as const))
  const shotById = new Map(episodeShots.map((item) => [item.id, item] as const))
  const key = stageKey(jobId, windowIndex)
  const existing = stagedIssues.get(key) || []
  const accepted: AuditIssueDraft[] = []
  let truncated = false

  for (const raw of Array.isArray(drafts) ? drafts : []) {
    if (!raw || typeof raw !== 'object') {
      rejected.push('问题格式不合法')
      continue
    }
    if (raw.source !== 'semantic') {
      rejected.push('工具只接受 semantic 来源的问题')
      continue
    }
    if (Number(raw.check) === 2) {
      rejected.push('检查 2 只允许通过 report_continuity_verdict 成对判定')
      continue
    }
    // 提示词只暴露镜头号，模型给不出数据库 ID：镜头号优先，storyboardId 再按库 ID/镜头号两路兜底
    const numberValue = Number(raw.storyboardNumber)
    const idValue = Number(raw.storyboardId)
    const resolved =
      (Number.isFinite(numberValue) ? shotIdByNumber.get(numberValue) : undefined) ??
      (Number.isFinite(idValue) && shotNumberById.has(idValue) ? idValue : undefined) ??
      (Number.isFinite(idValue) ? shotIdByNumber.get(idValue) : undefined)
    const target = resolved != null && targets.has(resolved) ? resolved : null
    if (target == null) {
      const label = Number.isFinite(numberValue) ? numberValue : Number.isFinite(idValue) ? idValue : '空'
      rejected.push(`分镜 ${label} 不在窗口 ${windowIndex} 的目标范围内（请用 storyboardNumber 填写镜头号）`)
      continue
    }
    const relatedFromNumbers = (Array.isArray(raw.relatedStoryboardNumbers) ? raw.relatedStoryboardNumbers : [])
      .map((value) => shotIdByNumber.get(Number(value)))
      .filter((value): value is number => value != null)
    const relatedFromIds = (Array.isArray(raw.relatedStoryboardIds) ? raw.relatedStoryboardIds : [])
      .map((value) => {
        const number = Number(value)
        if (!Number.isFinite(number)) return undefined
        return shotNumberById.has(number) ? number : shotIdByNumber.get(number)
      })
      .filter((value): value is number => value != null)
    const relatedStoryboardIds = [...new Set([...relatedFromNumbers, ...relatedFromIds])]
    const { relatedStoryboardNumbers: _ignoredNumbers, ...rest } = raw
    const targetShot = shotById.get(target)
    const draft: AuditIssueDraft = {
      ...rest,
      storyboardId: target,
      storyboardNumber: shotNumberById.get(target) ?? target,
      planShotId: targetShot?.planShotId ?? null,
      relatedStoryboardIds: relatedStoryboardIds.length ? relatedStoryboardIds : undefined,
      windowIndex,
      status: 'open',
      evidence: clampText(raw.evidence, 500),
      suggestion: clampText(raw.suggestion, 300),
      message: clampText(raw.message, 500) || '语义问题',
      expected: clampText(raw.suggestion, 300) ?? null,
      observed: clampText(raw.evidence, 500) ?? clampText(raw.message, 500) ?? null,
      responsibleRole: Number(raw.check) === 5 ? 'production' : 'storyboard',
      timecode: {
        startSeconds: 0,
        endSeconds: Number(targetShot?.duration) || 0,
      },
      checkedCoverage: [Number(raw.check) === 5 ? 'semantic_asset_match' : 'semantic_shot_description'],
      uncheckedCoverage: [],
    }
    const problems = validateAuditIssueDraft(draft)
    if (problems.length) {
      rejected.push(problems.join('；'))
      continue
    }
    if (existing.length + accepted.length >= MAX_WINDOW_SEMANTIC_ISSUES) {
      truncated = true
      rejected.push(`窗口 ${windowIndex} 的问题超过 ${MAX_WINDOW_SEMANTIC_ISSUES} 条上限`)
      continue
    }
    accepted.push(draft)
  }

  if (rejected.length) {
    logTaskWarn('StoryboardAudit', 'semantic-issues-rejected', {
      jobId,
      windowIndex,
      rejectedCount: rejected.length,
      reasons: rejected.slice(0, 5),
    })
  }
  if (accepted.length) stagedIssues.set(key, [...existing, ...accepted])
  return { accepted: accepted.length, rejected, truncated }
}

async function interruptJobRow(row: JobRow, reason: string): Promise<{ interrupted: boolean; taskIds: number[] }> {
  if (!LEGACY_ACTIVE_STATUSES.includes(row.status as StoryboardAuditJobStatus)) {
    return { interrupted: false, taskIds: [] }
  }
  const statuses = normalizeStatusMap(parseJson(row.shotStatusJson, {}))
  for (const entry of Object.values(statuses)) {
    if (entry.status === 'running') {
      entry.status = 'pending'
      entry.updatedAt = now()
    }
  }
  const windows = parseJson<AuditWindowRecord[]>(row.windowsJson, [])
  for (const window of windows) {
    if (window.status === 'running') {
      window.status = 'failed'
      window.error = reason
      window.finishedAt = now()
    }
  }
  persistJob(row.id, {
    status: 'interrupted',
    errorMsg: reason,
    shotStatusJson: JSON.stringify(statuses),
    windowsJson: JSON.stringify(windows),
    finishedAt: now(),
  })

  const taskIds: number[] = []
  const tasks = db.select().from(schema.sysTask)
    .where(and(
      eq(schema.sysTask.stage, 'storyboard_audit'),
      eq(schema.sysTask.status, 'processing'),
    ))
    .all()
  for (const task of tasks) {
    const params = parseJson<Record<string, unknown>>(task.params, {})
    const jobId = Number(params.audit_job_id)
    if (jobId === row.id || task.episodeId === row.episodeId) {
      failAiTaskRun(task.id, reason)
      taskIds.push(task.id)
    }
  }
  logTaskWarn('StoryboardAudit', 'interrupted', { jobId: row.id, episodeId: row.episodeId, reason })
  return { interrupted: true, taskIds }
}

export async function interruptStoryboardAuditForEpisode(episodeId: number, reason: string): Promise<number> {
  const rows = db.select().from(schema.storyboardAuditJobs)
    .where(eq(schema.storyboardAuditJobs.episodeId, episodeId))
    .all()
  let interrupted = 0
  for (const row of rows) {
    const result = await interruptJobRow(row, reason)
    if (result.interrupted) interrupted += 1
  }
  return interrupted
}

export async function recoverInterruptedStoryboardAuditJobs(): Promise<{ jobs: number; tasks: number }> {
  const rows = db.select().from(schema.storyboardAuditJobs).all()
    .filter((row) => LEGACY_ACTIVE_STATUSES.includes(row.status as StoryboardAuditJobStatus))
  const taskIds = new Set<number>()
  let jobs = 0
  for (const row of rows) {
    const result = await interruptJobRow(row, '应用重启，检验中断')
    if (result.interrupted) jobs += 1
    for (const taskId of result.taskIds) taskIds.add(taskId)
  }
  if (jobs > 0) {
    logTaskWarn('StoryboardAudit', 'recovered', { jobs, tasks: taskIds.size })
  }
  return { jobs, tasks: taskIds.size }
}
