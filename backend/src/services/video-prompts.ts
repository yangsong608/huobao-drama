/**
 * 批量视频提示词任务 — 异步为缺少 video_prompt 的分镜逐个运行 prompt_generator Agent
 * 进程内内存态：按集跟踪一份任务，运行中不重复启动；重启后状态丢失
 */
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { mastra } from '../mastra/index.js'
import { buildAgentRequestContext } from '../agents/context.js'
import { logTaskError, logTaskProgress, logTaskStart, logTaskSuccess } from '../utils/task-logger.js'
import { renderPipelineRule } from './pipeline-rules.js'
import { deriveProjectNegativeConstraints, formatProjectNegativeAnalysis } from './project-negative-constraints.js'
import { failAiTaskRun, finishAiTaskRun, patchAiTaskRun, startAiTaskRun } from './ai-task-runs.js'
import { getStoryboardPlanLineageError } from './storyboard-plan-document.js'

export interface VideoPromptBatchStatus {
  status: 'running' | 'done' | 'error'
  total: number
  completed: number
  failed: number
  current_storyboard_id?: number
  started_at: string
  finished_at?: string
  error?: string
}

const tasks = new Map<number, VideoPromptBatchStatus>()

function sideNames(value: unknown): string[] {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (Array.isArray(parsed)) return parsed.map(item => String(item || '').trim()).filter(Boolean)
    if (typeof parsed === 'string' && parsed.trim()) return [parsed.trim()]
  } catch {
    if (typeof value === 'string' && value.trim()) return [value.trim()]
  }
  return []
}

function innerOsContractBlock(storyboard: typeof schema.storyboards.$inferSelect): string {
  const description = String(storyboard.description || '')
  const matches = [...description.matchAll(/([^「\n]{1,24}?)（内心OS[^）]*）\s*[：:]\s*「([^」]+)」/g)]
  if (!matches.length) return ''
  const lines = matches.map((match, index) => {
    const speaker = String(match[1] || '').replace(/^@/, '').trim() || '角色'
    return `- 第${index + 1}段内心OS：@${speaker}（内心OS，嘴唇闭合）：「${match[2]}」；必须逐字写入，不得写成旁白（画外音），不得改成角色开口`
  })
  return [
    '## 本镜语音类型（硬约束）',
    ...lines,
    '- 内心OS只允许出现在画面中该角色可见且嘴唇闭合的镜头里；同一句只能出现一次，不能在不同时间帧重复。',
  ].join('\n')
}

function directorContractBlock(storyboard: typeof schema.storyboards.$inferSelect): string {
  const left = sideNames(storyboard.screenLeft)
  const right = sideNames(storyboard.screenRight)
  const d1 = storyboard.directorShotIdsJson || ''
  const cameraDesign = /【D1-CAMERA-V1】([^【]*)/.exec(String(storyboard.description || ''))?.[1]?.trim() || ''
  let landmarks: any[] = []
  try {
    const parsed = JSON.parse(storyboard.backgroundLandmarks || '[]')
    if (Array.isArray(parsed)) landmarks = parsed
  } catch {}
  if (!left.length && !right.length && !storyboard.axisSide && !d1 && !landmarks.length) return ''
  const landmarkText = landmarks
    .map(item => `${item.name || item.label || '地标'}：${item.side === 'right' ? '画面右' : item.side === 'left' ? '画面左' : (item.side || '未定')}`)
    .join('；')
  return [
    '## 本镜 V3/D1 分镜合同（硬约束，优先级高于剧本）',
    `- 分镜：#${storyboard.storyboardNumber}${storyboard.planId ? `；计划 ${storyboard.planId}` : ''}${d1 ? `；D1 关键镜头 ${d1}` : ''}`,
    `- 屏幕左：${left.join('、') || '未写'}`,
    `- 屏幕右：${right.join('、') || '未写'}`,
    `- 轴线：${storyboard.axisSide || '未写'}`,
    `- 过肩：${storyboard.foregroundShoulder || '无'}`,
    ...(cameraDesign ? [`- 景别/角度/运镜与 coverage 步骤（V1）：${cameraDesign}`] : []),
    `- 背景地标：${landmarkText || '未写'}`,
    '- 画面调度必须逐字沿用以上景别/角度/运镜/coverage 步骤/屏幕左右/轴线/过肩/背景地标，不得按剧本、常识或人物顺序重排或重新交换左右。',
  ].join('\n')
}

/** 启动批量生成（立即返回）；运行中返回 started:false,total:-1；无待生成分镜返回 started:false,total:0；
 *  传入 storyboardIds 时只处理所选分镜（即使已有提示词也重新生成），否则处理全部缺失提示词的分镜 */
export async function startVideoPromptBatch(
  episodeId: number,
  dramaId: number,
  opts: { model?: string; configId?: number } = {},
  storyboardIds?: number[],
): Promise<{ started: boolean; total: number }> {
  if (tasks.get(episodeId)?.status === 'running') return { started: false, total: -1 }

  const sbs = await db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
    .orderBy(schema.storyboards.storyboardNumber)
  const hasFullPrompt = (storyboard: typeof sbs[number]) => {
    const prompt = String(storyboard.videoPrompt || '').trim()
    return /^出场人物[：:]/m.test(prompt) && /(?:^|\n)\s*0\s*-/.test(prompt)
  }
  const pending = storyboardIds?.length
    ? sbs.filter(sb => storyboardIds.includes(sb.id))
    : sbs.filter(sb => !hasFullPrompt(sb))
  if (!pending.length) return { started: false, total: 0 }
  const lineageError = getStoryboardPlanLineageError(episodeId, '生成视频提示词', pending.map(sb => sb.id))
  if (lineageError) throw new Error(lineageError)

  // 视频模型标签：跟随该集锁定的视频配置，供 Agent 按模型特性生成
  const [ep] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  let videoLabel = '默认'
  if (ep?.videoConfigId) {
    const [cfg] = await db.select().from(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.id, ep.videoConfigId))
    if (cfg) videoLabel = `${cfg.name} (${cfg.provider})`
  }

  const task: VideoPromptBatchStatus = {
    status: 'running',
    total: pending.length,
    completed: 0,
    failed: 0,
    started_at: new Date().toISOString(),
  }
  tasks.set(episodeId, task)
  const runTaskId = startAiTaskRun({
    type: 'text',
    stage: 'video_prompts',
    episodeId,
    dramaId,
    model: opts.model || null,
    params: { total: pending.length, completed: 0, failed: 0 },
  })
  const projectNegative = await deriveProjectNegativeConstraints(dramaId, episodeId)
  const progress = (currentStoryboardId?: number) => ({
    total: task.total,
    completed: task.completed,
    failed: task.failed,
    ...(currentStoryboardId ? { current_storyboard_id: currentStoryboardId } : {}),
  })

  logTaskStart('VideoPrompt', 'batch', { episodeId, dramaId, total: pending.length, model: opts.model || undefined })
  ;(async () => {
    const agent = mastra.getAgent('prompt_generator')
    if (!agent) throw new Error('视频提示词 Agent 不可用')
    const requestContext = buildAgentRequestContext({
      episodeId,
      dramaId,
      modelOverride: opts.model || undefined,
      textConfigId: opts.configId || undefined,
    })
    for (const sb of pending) {
      task.current_storyboard_id = sb.id
      logTaskProgress('VideoPrompt', 'batch-shot', { episodeId, storyboardId: sb.id, index: task.completed + task.failed + 1, total: task.total })
      try {
        await agent.generate([{
          role: 'user',
          content: [
            directorContractBlock(sb),
            innerOsContractBlock(sb),
            renderPipelineRule('video_prompts', {
              shotNumber: sb.storyboardNumber,
              storyboardId: sb.id,
              videoModel: videoLabel,
              projectNegatives: projectNegative.rule,
            }),
            formatProjectNegativeAnalysis(projectNegative),
          ].filter(Boolean).join('\n\n'),
        }], { maxSteps: 8, requestContext })
        // 以实际落库为准判定成败
        const [fresh] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id))
        if ((fresh?.videoPrompt || '').trim()) task.completed++
        else {
          task.failed++
          logTaskError('VideoPrompt', 'batch-shot', { storyboardId: sb.id, error: 'agent finished but video_prompt is empty' })
        }
      } catch (err: any) {
        task.failed++
        logTaskError('VideoPrompt', 'batch-shot', { storyboardId: sb.id, error: err?.message })
      }
      patchAiTaskRun(runTaskId, { params: progress() })
    }
  })()
    .then(() => {
      task.status = 'done'
      task.finished_at = new Date().toISOString()
      task.current_storyboard_id = undefined
      finishAiTaskRun(runTaskId, progress())
      logTaskSuccess('VideoPrompt', 'batch', { episodeId, total: task.total, completed: task.completed, failed: task.failed })
    })
    .catch((err: any) => {
      task.status = 'error'
      task.finished_at = new Date().toISOString()
      task.error = err?.message || '批量生成失败'
      failAiTaskRun(runTaskId, task.error || '批量生成失败', progress())
      logTaskError('VideoPrompt', 'batch', { episodeId, error: err?.message })
    })
  return { started: true, total: pending.length }
}

export function getVideoPromptBatchStatus(episodeId: number): VideoPromptBatchStatus | null {
  return tasks.get(episodeId) || null
}
