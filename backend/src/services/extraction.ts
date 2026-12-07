/**
 * 资产提取任务 — 异步执行，按「集 × 类型」粒度跟踪
 * 角色 / 场景 / 道具 可分别单独提取，同一集的不同类型可并行
 * 任务状态为进程内内存态：后端重启后运行中的任务状态丢失（Agent 调用本身已被中断）
 */
import { mastra } from '../mastra/index.js'
import { buildAgentRequestContext } from '../agents/context.js'
import { logTaskError, logTaskProgress, logTaskStart, logTaskSuccess } from '../utils/task-logger.js'
import { renderPipelineRule } from './pipeline-rules.js'
import { withStoryBible } from './drama-story-bible.js'
import { failAiTaskRun, finishAiTaskRun, startAiTaskRun } from './ai-task-runs.js'
import { extractionScope } from './extended-assets.js'
import { registeredAgentRun } from './registered-agent-run.js'
import { assetIdentityContract } from './asset-state.js'
import { currentExtractionDelivery } from './crew-stage-state.js'

export type ExtractTarget = 'characters' | 'scenes' | 'props' | 'animals' | 'items' | 'systems'
export const EXTRACT_TARGETS: ExtractTarget[] = ['characters', 'scenes', 'props', 'animals', 'items', 'systems']

export interface ExtractTask {
  status: 'running' | 'done' | 'error'
  started_at: string
  finished_at?: string
  error?: string
  segment_key?: string
}

const tasks = new Map<string, ExtractTask>()
const keyOf = (episodeId: number, target: string, segmentKey = '') => `${episodeId}:${target}:${segmentKey || 'all'}`

/**
 * 执行一次资产提取（可 await，供全自动流水线串行调用）。
 * 规则文本来自「流水线规则」设置，可在设置页编辑。
 */
export async function runExtraction(
  episodeId: number,
  dramaId: number,
  target: ExtractTarget,
  opts: { model?: string; configId?: number; segmentKey?: string } = {},
): Promise<void> {
  const agent = mastra.getAgent('extractor')
  if (!agent) throw new Error('提取 Agent 不可用')
  const requestContext = buildAgentRequestContext({
    episodeId,
    dramaId,
    modelOverride: opts.model || undefined,
    textConfigId: opts.configId || undefined,
    scriptSegmentKey: opts.segmentKey || undefined,
    extractionTarget: target,
  })
  const messages = [{ role: 'user' as const, content: withStoryBible(`${renderPipelineRule(`extract.${target}` as const)}\n本次任务仅处理 ${target}。${extractionScope(target)}\n${assetIdentityContract}\n提取时generate_assets=false，图片由后续阶段执行。必须调用本类别保存工具，合法空类别也保存空数组。`, dramaId, 4000) }]
  const result = await registeredAgentRun({ type: 'extractor', stage: `assets.extract.${target}`, requestContext, messages,
    execute: () => agent.generate(messages, {
    maxSteps: 20,
    requestContext,
    onStepFinish: (step: any) => {
      const tools = (step?.toolCalls || [])
        .map((t: any) => t?.toolName || t?.payload?.toolName)
        .filter(Boolean)
      logTaskProgress('Extract', `${target}-step`, {
        episodeId,
        tools: tools.length ? tools.join(',') : undefined,
        text: (step?.text || '').slice(0, 200) || undefined,
      })
    },
  }) })
  const toolNames = (result?.toolCalls || []).map((t: any) => t?.toolName).filter(Boolean)
  // 身份核对是数据整理，不是交付内容：它失败不能把已提取的资产判成失败。
  // 处理不了的记录会在下次提取或打开资产页时由自愈接口继续消化。
  try { await (await import('./asset-resolution.js')).resolveEpisodeAssetsAutomatically(episodeId, target) }
  catch (error) { logTaskProgress('Extract', `${target}-identity`, { episodeId, error: error instanceof Error ? error.message : String(error) }) }
  if (!currentExtractionDelivery(episodeId, target, opts.segmentKey || '')) throw new Error('场务AI未保存当前类别交付，已保留待办，后续流程可继续')
  logTaskSuccess('Extract', target, {
    episodeId,
    steps: result?.steps?.length,
    toolCalls: toolNames.join(',') || undefined,
    reply: (result?.text || '').slice(0, 300) || undefined,
  })
}

/** 启动异步提取任务（立即返回）；同集同类型已在运行时返回 false；可指定文本模型覆盖 */
export function startExtraction(episodeId: number, dramaId: number, target: ExtractTarget, opts: { model?: string; configId?: number; segmentKey?: string } = {}): boolean {
  const key = keyOf(episodeId, target, opts.segmentKey)
  if (tasks.get(key)?.status === 'running') return false

  const task: ExtractTask = {
    status: 'running',
    started_at: new Date().toISOString(),
    ...(opts.segmentKey ? { segment_key: opts.segmentKey } : {}),
  }
  const runTaskId = startAiTaskRun({
    type: 'text',
    stage: `extract.${target}`,
    episodeId,
    dramaId,
    model: opts.model || null,
    params: { target, segmentKey: opts.segmentKey || null },
  })
  tasks.set(key, task)

  logTaskStart('Extract', target, { episodeId, dramaId, segmentKey: opts.segmentKey || undefined, model: opts.model || undefined, configId: opts.configId || undefined })
  runExtraction(episodeId, dramaId, target, opts)
    .then(() => {
      task.status = 'done'
      task.finished_at = new Date().toISOString()
      finishAiTaskRun(runTaskId, { target, segmentKey: opts.segmentKey || null })
    })
    .catch((err: any) => {
      task.status = 'error'
      task.finished_at = new Date().toISOString()
      task.error = err?.message || '提取失败'
      failAiTaskRun(runTaskId, task.error || '提取失败', { target, segmentKey: opts.segmentKey || null })
      logTaskError('Extract', target, { episodeId, segmentKey: opts.segmentKey || undefined, error: err?.message })
    })
  return true
}

/** 查询某集三类资产的提取任务状态（未启动过的类型为 null） */
export function getExtractionStatus(episodeId: number, segmentKey = ''): Record<ExtractTarget, ExtractTask | null> {
  const result = {} as Record<ExtractTarget, ExtractTask | null>
  for (const target of EXTRACT_TARGETS) result[target] = tasks.get(keyOf(episodeId, target, segmentKey)) || null
  return result
}
