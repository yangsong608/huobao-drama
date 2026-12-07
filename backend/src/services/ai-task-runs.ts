/**
 * 内存型 AI 任务的持久化记录：提取 / 视频提示词 / 批量 Take / 整集配音。
 * 只在开始时写一行、关键节点更新，成功的单句语音仍以 line_takes 为准。
 */
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'

export interface AiTaskRunInput {
  type: 'text' | 'audio'
  stage: string
  episodeId?: number | null
  dramaId?: number | null
  provider?: string | null
  model?: string | null
  configId?: number | null
  prompt?: string | null
  params?: Record<string, unknown>
}

export interface AiTaskRunPatch {
  configId?: number | null
  stage?: string
  status?: 'processing' | 'completed' | 'failed'
  params?: Record<string, unknown>
  errorMsg?: string | null
  resultUrl?: string | null
  provider?: string | null
  model?: string | null
}

export class AiTaskRegistrationError extends Error {
  constructor(cause: unknown) {
    super('AI任务登记失败，未启动执行', { cause })
  }
}

/**
 * Persist model inputs and outputs as readable evidence. Agent results are not
 * guaranteed to be JSON-serializable, so circular references and BigInt values
 * are converted without preventing the business task from finishing.
 */
export function serializeAiTaskEvidence(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  const seen = new WeakSet<object>()
  try {
    return JSON.stringify(value, (_key, item) => {
      if (typeof item === 'bigint') return item.toString()
      if (item && typeof item === 'object') {
        if (seen.has(item)) return '[Circular]'
        seen.add(item)
      }
      return item
    }, 2)
  } catch {
    return String(value)
  }
}

function readTaskParams(id: number): Record<string, unknown> {
  const row = db.select({ params: schema.sysTask.params }).from(schema.sysTask)
    .where(eq(schema.sysTask.id, id)).get()
  if (!row?.params) return {}
  try {
    const parsed = JSON.parse(row.params)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export function startAiTaskRun(input: AiTaskRunInput): number {
  try {
    const ts = now()
    const res = db.insert(schema.sysTask).values({
      type: input.type,
      stage: input.stage,
      episodeId: input.episodeId ?? null,
      dramaId: input.dramaId ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
      configId: input.configId ?? null,
      prompt: input.prompt ?? null,
      params: JSON.stringify(input.params ?? {}),
      status: 'processing',
      createdAt: ts,
      updatedAt: ts,
    }).run()
    return Number(res.lastInsertRowid)
  } catch (error: any) {
    throw new AiTaskRegistrationError(error)
  }
}

export function patchAiTaskRun(id: number | null | undefined, patch: AiTaskRunPatch) {
  if (!id) return
  try {
    const ts = now()
    db.update(schema.sysTask).set({
      ...(patch.stage !== undefined ? { stage: patch.stage } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.params !== undefined ? { params: JSON.stringify(patch.params) } : {}),
      ...(patch.errorMsg !== undefined ? { errorMsg: patch.errorMsg } : {}),
      ...(patch.resultUrl !== undefined ? { resultUrl: patch.resultUrl } : {}),
      ...(patch.provider !== undefined ? { provider: patch.provider } : {}),
      ...(patch.model !== undefined ? { model: patch.model } : {}),
      ...(patch.configId !== undefined ? { configId: patch.configId } : {}),
      ...(patch.status && patch.status !== 'processing' ? { completedAt: ts } : {}),
      updatedAt: ts,
    }).where(eq(schema.sysTask.id, id)).run()
  } catch (error: any) {
    console.warn('[ai-task-run] 更新任务记录失败：', error?.message || error)
  }
}

export function finishAiTaskRun(id: number | null | undefined, params?: Record<string, unknown>) {
  patchAiTaskRun(id, { status: 'completed', ...(params ? { params } : {}) })
}

export function finishAiTaskRunWithEvidence(
  id: number | null | undefined,
  evidence: { input?: unknown; output?: unknown; metadata?: Record<string, unknown> },
) {
  if (!id) return
  patchAiTaskRun(id, {
    status: 'completed',
    params: {
      ...readTaskParams(id),
      ...(evidence.input !== undefined ? { inputEvidence: serializeAiTaskEvidence(evidence.input) } : {}),
      ...(evidence.output !== undefined ? { outputEvidence: serializeAiTaskEvidence(evidence.output) } : {}),
      ...(evidence.metadata ? { evidenceMetadata: evidence.metadata } : {}),
    },
  })
}

export function failAiTaskRun(
  id: number | null | undefined,
  message: string,
  params?: Record<string, unknown>,
) {
  patchAiTaskRun(id, {
    status: 'failed',
    errorMsg: String(message || '任务失败').slice(0, 500),
    ...(params ? { params } : {}),
  })
}

export function failAiTaskRunWithEvidence(
  id: number | null | undefined,
  message: string,
  evidence: { input?: unknown; output?: unknown; metadata?: Record<string, unknown> },
) {
  if (!id) return
  patchAiTaskRun(id, {
    status: 'failed',
    errorMsg: String(message || '任务失败').slice(0, 500),
    params: {
      ...readTaskParams(id),
      ...(evidence.input !== undefined ? { inputEvidence: serializeAiTaskEvidence(evidence.input) } : {}),
      ...(evidence.output !== undefined ? { outputEvidence: serializeAiTaskEvidence(evidence.output) } : {}),
      ...(evidence.metadata ? { evidenceMetadata: evidence.metadata } : {}),
    },
  })
}
