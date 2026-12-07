/**
 * Agent 聊天路由 — 非流式版本
 */
import { Hono } from 'hono'
import { createHash } from 'node:crypto'
import { startAiTaskRun, finishAiTaskRun, failAiTaskRun } from '../services/ai-task-runs.js'
import { captureScriptInput } from '../services/script-input-snapshot.js'
import { eq } from 'drizzle-orm'
import { validAgentTypes, selectedCrewProfile } from '../agents/index.js'
import { buildAgentRequestContext } from '../agents/context.js'
import { db, schema } from '../db/index.js'
import { withStoryBible } from '../services/drama-story-bible.js'
import { getApprovedDirectorPlan } from '../services/director-plan.js'
import { renderDirectorPlanForScript } from '../services/director-plan-prompt.js'
import { saveScriptForEpisode, getLatestScriptAdaptation, ScriptVersionConflict, scriptRewriteInputFingerprint } from '../services/script-adaptation.js'
import { buildSegmentRewriteBrief, normalizeSegmentKey } from '../services/script-segments.js'
import { renderScriptStyleBrief, resolveScriptStyle } from '../services/script-style-presets.js'
import {
  createStoryboardPipelineJob,
  getLatestStoryboardPipelineJob,
  getStoryboardPipelineJob,
} from '../services/storyboard-pipeline.js'
import {
  getLatestStoryboardAuditJob,
  getStoryboardAuditJob,
} from '../services/storyboard-audit-jobs.js'
import { mastra } from '../mastra/index.js'
import { success, badRequest, notFound, now } from '../utils/response.js'
import { extractFormattedScreenplay, scriptFormatIssues, validateFormattedScript } from '../services/script-format.js'
import { logTaskError, logTaskPayload, logTaskProgress, logTaskStart, logTaskSuccess } from '../utils/task-logger.js'
import { workflowGate } from '../utils/workflow-gate.js'

const app = new Hono()

const AGENT_WORKFLOW_ACTIONS: Record<string, string> = {
  script_rewriter: 'script.rewrite',
  director_planner: 'd0.generate',
  storyboard_director: 'storyboard.plan',
  storyboard_breaker: 'storyboard.split',
  photography: 'storyboard.first_frames',
  action_director: 'storyboard.specialists',
  effects_director: 'storyboard.specialists',
  sound_designer: 'storyboard.sound_plan',
  voice_designer: 'assets.voice',
  editor: 'storyboard.edit',
}

function scriptAdaptationBlocked(c: any, error: any) {
  if (error?.code !== 'SCRIPT_ADAPTATION_BLOCKED') return null
  return c.json({
    code: 422,
    error_code: error.code,
    message: error.message,
    data: error.data ?? { issues: [] },
  }, 422)
}

// Mastra v1.17 的 ToolCallChunk / ToolResultChunk 结构：
// { type: 'tool-call', payload: { toolCallId, toolName, args } }
// { type: 'tool-result', payload: { toolCallId, toolName, result, isError } }
function normalizeToolName(entry: any) {
  return entry?.payload?.toolName
    || entry?.toolName
    || entry?.tool?.toolName
    || entry?.tool?.id
    || entry?.name
    || entry?.type
    || null
}

function normalizeToolResult(entry: any) {
  const result = entry?.payload?.result ?? entry?.result ?? entry?.payload?.output ?? entry?.output ?? entry?.data ?? null
  return typeof result === 'string' ? result : JSON.stringify(result)
}

// ===== 已退役的分镜分块拆分任务 =====
function retiredSplitJob(c: any) {
  return c.json({
    success: false,
    error: {
      code: 'GONE',
      message: '旧分块拆分已下线；请先完成计划对合审，再由分镜导演执行 V3 落镜。',
    },
  }, 410)
}

app.post('/:type/split-jobs', retiredSplitJob)
app.get('/:type/split-jobs/latest/:episodeId', retiredSplitJob)
app.get('/:type/split-jobs/:id', retiredSplitJob)
app.post('/:type/split-jobs/:id/pause', retiredSplitJob)
app.post('/:type/split-jobs/:id/resume', retiredSplitJob)

// ===== V3 落镜任务：只消费已合审的计划对 =====
function pipelineJobTypeGuard(c: any) {
  const agentType = c.req.param('type')
  if (agentType !== 'storyboard_director') {
    return badRequest(c, `该 Agent 不支持 V3 计划落镜：${agentType}`)
  }
  return null
}

app.post('/:type/pipeline-jobs', async (c) => {
  const guard = pipelineJobTypeGuard(c)
  if (guard) return guard
  let body: any
  try {
    body = await c.req.json()
  } catch {
    return badRequest(c, '请求体不是合法 JSON')
  }
  const workflowBlocked = await workflowGate(c, Number(body.episode_id), 'storyboard.split')
  if (workflowBlocked) return workflowBlocked
  try {
    const result = await createStoryboardPipelineJob({
      episodeId: Number(body.episode_id),
      dramaId: Number(body.drama_id),
      planId: Number(body.plan_id ?? body.planId),
      planVersion: body.plan_version != null || body.planVersion != null
        ? Number(body.plan_version ?? body.planVersion)
        : undefined,
      message: body.message,
      segmentKey: body.segment_key ? String(body.segment_key) : undefined,
    })
    return success(c, { job: result.job, already_running: result.alreadyRunning })
  } catch (err: any) {
    return badRequest(c, err.message || '创建分镜管线失败')
  }
})

app.get('/:type/pipeline-jobs/latest/:episodeId', async (c) => {
  const guard = pipelineJobTypeGuard(c)
  if (guard) return guard
  return success(c, { job: getLatestStoryboardPipelineJob(Number(c.req.param('episodeId'))) })
})

app.get('/:type/pipeline-jobs/:id', async (c) => {
  const guard = pipelineJobTypeGuard(c)
  if (guard) return guard
  const job = getStoryboardPipelineJob(Number(c.req.param('id')))
  if (!job) return notFound(c, '分镜管线任务不存在')
  return success(c, { job })
})

app.post('/:type/pipeline-jobs/:id/pause', async (c) => {
  const guard = pipelineJobTypeGuard(c)
  if (guard) return guard
  return c.json({
    success: false,
    error: { code: 'GONE', message: 'V3 落镜为单事务同步命令，不支持暂停' },
  }, 410)
})

app.post('/:type/pipeline-jobs/:id/resume', async (c) => {
  const guard = pipelineJobTypeGuard(c)
  if (guard) return guard
  return c.json({
    success: false,
    error: { code: 'GONE', message: '旧分镜生成任务不能续跑；请从当前获批计划对重新落镜' },
  }, 410)
})

// ===== 分镜动作检验任务 =====
// 旧批量动作检验已下线；请在分镜流水线中使用逐镜校验，严格模板将接入语义复检。

function auditJobTypeGuard(c: any, readOnly = false) {
  const agentType = c.req.param('type')
  if (agentType !== 'storyboard_auditor') {
    return badRequest(c, `该 Agent 不支持动作检验：${agentType}`)
  }
  if (readOnly) return null
  return c.json({
    success: false,
    error: {
      code: 'GONE',
      message: '旧批量动作检验已下线；请在分镜流水线中使用逐镜校验，严格模板将接入语义复检。',
    },
  }, 410)
}

// POST /agent/:type/audit-jobs — 已下线（恒 410/400，无请求体解析）
app.post('/:type/audit-jobs', (c) => auditJobTypeGuard(c))

// GET /agent/:type/audit-jobs/latest/:episodeId — 某集最近一次动作检验（必须注册在 /:id 之前）
app.get('/:type/audit-jobs/latest/:episodeId', async (c) => {
  const guard = auditJobTypeGuard(c, true)
  if (guard) return guard
  const job = getLatestStoryboardAuditJob(Number(c.req.param('episodeId')))
  return success(c, { job })
})

// GET /agent/:type/audit-jobs/:id — 按 ID 查询检验进度
app.get('/:type/audit-jobs/:id', async (c) => {
  const guard = auditJobTypeGuard(c, true)
  if (guard) return guard
  const job = getStoryboardAuditJob(Number(c.req.param('id')))
  if (!job) return notFound(c, '检验任务不存在')
  return success(c, { job })
})

// 旧审计自动修复已退役。审计只提交提示，不再提供业务回写入口。
app.post('/:type/audit-jobs/:id/undo', (c) => c.json({
  success: false,
  error: {
    code: 'GONE',
    message: '旧审计自动修复与撤销入口已下线；质检只提交带证据的提示，不修复业务对象',
  },
}, 410))

// POST /agent/:type/chat — 非流式 Agent 对话
app.post('/:type/chat', async (c) => {
  const agentType = c.req.param('type')
  if (!validAgentTypes.includes(agentType)) {
    return badRequest(c, `无效的 Agent 类型：${agentType}`)
  }
  if (agentType === 'storyboard_breaker') {
    return c.json({
      success: false,
      error: {
        code: 'GONE',
        message: '旧分镜拆分 Agent 已退役；V3 请使用分镜导演的计划与落镜命令。',
      },
    }, 410)
  }

  let body: any
  try { body = await c.req.json() } catch { return badRequest(c, '请求体不是合法 JSON') }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(c, '请求体必须是对象')
  const { message, drama_id, episode_id } = body
  if (!Number.isSafeInteger(drama_id) || drama_id <= 0 || !Number.isSafeInteger(episode_id) || episode_id <= 0) {
    return badRequest(c, 'drama_id 与 episode_id 必须为正整数')
  }
  const scopedEpisode = db.select({ dramaId: schema.episodes.dramaId }).from(schema.episodes)
    .where(eq(schema.episodes.id, episode_id)).get()
  if (!scopedEpisode) return notFound(c, '剧集不存在')
  if (scopedEpisode.dramaId !== drama_id) return badRequest(c, '剧集不属于指定项目')
  let segmentKey = String(body.segment_key || '').trim()
  const workflowAction = agentType === 'director_planner' && String(body.stage || '').toLowerCase() === 'production'
    ? 'd1.generate'
    : AGENT_WORKFLOW_ACTIONS[agentType]
  if (!workflowAction) {
    return c.json({
      code: 409,
      error_code: 'WORKFLOW_ACTION_BLOCKED',
      message: `通用 Agent 入口不能证明 ${agentType} 属于当前主链动作，请使用对应正式页面入口`,
      data: { action_id: null },
    }, 409)
  }
  const workflowBlocked = await workflowGate(c, episode_id, workflowAction)
  if (workflowBlocked) return workflowBlocked

  logTaskStart('Agent', agentType, {
    dramaId: drama_id,
    episodeId: episode_id,
    segmentKey: segmentKey || undefined,
    message,
  })
  logTaskPayload('Agent', `${agentType} input`, body)

  if (segmentKey && agentType !== 'script_rewriter') {
    return badRequest(c, '单段重写只支持剧本改写 Agent')
  }

  const agent = mastra.getAgent(agentType)
  if (!agent) {
    logTaskError('Agent', agentType, { reason: 'agent not found' })
    return badRequest(c, 'Agent 不存在')
  }

  let segmentBriefMessage = ''
  if (segmentKey) {
    const [episode] = await db.select().from(schema.episodes)
      .where(eq(schema.episodes.id, Number(episode_id)))
    if (!episode?.scriptContent) return badRequest(c, '该集还没有格式化剧本，无法单独重写场次')
    try {
      const brief = buildSegmentRewriteBrief(episode.scriptContent, segmentKey, String(message || ''))
      segmentKey = brief.key
      segmentBriefMessage = brief.message
    } catch (error: any) {
      return badRequest(c, error?.message || '目标场次不存在')
    }
  }
  segmentKey = segmentKey ? normalizeSegmentKey(segmentKey) : ''

  let rewriteSnapshot: ReturnType<typeof captureScriptInput> | undefined
  let directorPlanBlock = ''
  let styleBlock = ''
  if (agentType === 'script_rewriter') {
    try { await (await import('../services/director-plan-automation.js')).ensureDirectorPlanForEpisode(episode_id, 'preproduction') }
    catch (error: any) { return badRequest(c, `导演AI准备失败：${error.message}`) }
    try { rewriteSnapshot = captureScriptInput(episode_id, segmentKey, String(message || '')) }
    catch (error: any) { return badRequest(c, error.message) }
    directorPlanBlock = renderDirectorPlanForScript(rewriteSnapshot.d0)
    if (rewriteSnapshot.brief) segmentBriefMessage = rewriteSnapshot.brief.message
    // 风格档位：项目未选择预设时保持原有上下文，不注入任何风格段落。
    const dramaStyle = db.select({
      genre: schema.dramas.genre,
      style: schema.dramas.style,
      metadata: schema.dramas.metadata,
    }).from(schema.dramas).where(eq(schema.dramas.id, drama_id)).get()
    const styleResolved = resolveScriptStyle(dramaStyle || null)
    if (styleResolved.main) styleBlock = renderScriptStyleBrief(styleResolved)
  }

  const scriptBaseVersion = agentType === 'script_rewriter'
    ? (body.base_version === undefined ? rewriteSnapshot!.baseVersion : Number(body.base_version))
    : undefined
  if (scriptBaseVersion !== undefined && (!Number.isInteger(scriptBaseVersion) || scriptBaseVersion < 0)) {
    return badRequest(c, 'base_version 必须为非负整数')
  }

  const requestContext = buildAgentRequestContext({
    episodeId: episode_id,
    dramaId: drama_id,
    modelOverride: body.model || undefined,
    textConfigId: body.config_id || undefined,
    scriptSegmentKey: segmentKey || undefined,
    scriptBaseVersion,
    scriptInputFingerprint: rewriteSnapshot?.inputFingerprint,
    scriptInputSnapshot: rewriteSnapshot ? { content: rewriteSnapshot.content, script: rewriteSnapshot.script, hash: rewriteSnapshot.hash } : undefined,
  })

  const startTime = performance.now()

  let runTaskId: number | undefined
  let runSucceeded = false
  let runFailure = 'Agent执行或交付保存未完成'
  try {
    const effectiveMessage = segmentKey ? segmentBriefMessage : String(message || '')
    const profile = selectedCrewProfile(agentType, requestContext)
    if (agentType === 'script_rewriter' && body.expected_profile_version_id !== undefined) {
      if (!Number.isSafeInteger(body.expected_profile_version_id) || body.expected_profile_version_id <= 0) return badRequest(c, 'expected_profile_version_id 必须为正整数')
      if (profile?.id !== body.expected_profile_version_id) return c.json({ code: 409, error_code: 'CREW_PROFILE_CHANGED',
        message: '编剧工作包已变化，请刷新执行依据后重新发起；改写要求已保留', data: { current_profile_version_id: profile?.id || null } }, 409)
    }
    const userMessage = agentType === 'script_rewriter'
      ? `${styleBlock ? `${styleBlock}\n\n` : ''}${directorPlanBlock}\n\n${withStoryBible(effectiveMessage, drama_id, 6000)}`
      : effectiveMessage
    runTaskId = startAiTaskRun({ type: 'text', stage: `agent.${agentType}`, dramaId: drama_id, episodeId: episode_id,
      params: { agentType, profileVersionId: profile?.id ?? null, profileHash: profile?.contentHash ?? null,
        tools: profile?.content.tools ?? [], segmentKey: segmentKey || null,
        scriptBaseVersion: scriptBaseVersion ?? null, scriptInputFingerprint: requestContext.get('scriptInputFingerprint') ?? null,
        inputHash: createHash('sha256').update(userMessage).digest('hex'),
        completionMeaning: 'agent_and_route_delivery_checks_only' } })
    const result = await agent.generate(
      [{ role: 'user', content: userMessage }],
      {
        maxSteps: segmentKey ? 1 : 20,
        requestContext,
        ...(segmentKey
          ? { toolChoice: { type: 'tool' as const, toolName: 'saveScriptSegment' } }
          : {}),
      },
    )

    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1)

    // 收集所有 tool calls 和 results
    const toolCalls = result.toolCalls || []
    const toolResults = result.toolResults || []
    const normalizedToolCalls = toolCalls.map((tc: any) => ({
      toolName: normalizeToolName(tc),
      args: tc?.payload?.args ?? tc?.args ?? tc?.input ?? null,
    }))
    const normalizedToolResults = toolResults.map((tr: any) => ({
      toolName: normalizeToolName(tr),
      result: normalizeToolResult(tr),
    }))

    if (segmentKey) {
      const saveResult = normalizedToolResults.find(item =>
        normalizeToolName(item.toolName) === normalizeToolName('saveScriptSegment'))
      const saveSucceeded = Boolean(saveResult)
        && /"message"\s*:/.test(saveResult!.result)
        && !/"error"\s*:/i.test(saveResult!.result)
      if (!saveSucceeded) {
        let detail = saveResult?.result || '模型没有调用单段保存工具'
        try {
          const parsed = JSON.parse(detail)
          if (parsed?.error_code === 'SCRIPT_VERSION_CONFLICT') {
            return c.json({ code: 409, error_code: parsed.error_code, message: parsed.error, data: {
              current_version: parsed.current_version, current_script: parsed.current_script,
            } }, 409)
          }
          if (parsed?.error_code === 'SCRIPT_ADAPTATION_BLOCKED') {
            return c.json({ code: 422, error_code: parsed.error_code, message: parsed.error, data: {
              issues: parsed.issues || [],
            } }, 422)
          }
          detail = parsed?.error || parsed?.message || detail
        } catch { /* 保留原始文本 */ }
        logTaskError('Agent', agentType, { elapsedSeconds: elapsed, segmentKey, detail })
        return badRequest(c, `单段重写没有保存成功：${String(detail).slice(0, 300)}`)
      }
    }

    let saved = true
    let saveMode: 'tool' | 'auto' | 'none' = 'none'
    if (agentType === 'script_rewriter' && !segmentKey) {
      const toolSaved = normalizedToolResults.some(item =>
        normalizeToolName(item.toolName) === normalizeToolName('saveScript')
        && /"message"\s*:/.test(item.result)
        && !/"error"\s*:/i.test(item.result))
      if (toolSaved) {
        saveMode = 'tool'
      } else {
        const content = extractFormattedScreenplay(String(result.text || ''))
        const errors = content ? validateFormattedScript(content) : ['没有找到格式化剧本正文']
        if (!content) {
          logTaskError('Agent', agentType, { elapsedSeconds: elapsed, reason: 'script_not_saved', errors })
          return badRequest(c, `剧本改写没有保存成功：${errors.join('；')}`)
        }
        if (errors.length) {
          const blocked = scriptAdaptationBlocked(c, Object.assign(
            new Error(`剧本改写没有保存成功：${errors.join('；')}`),
            {
              code: 'SCRIPT_ADAPTATION_BLOCKED',
              status: 422,
              data: { issues: scriptFormatIssues(errors) },
            },
          ))
          if (blocked) return blocked
        }
        try {
          saveScriptForEpisode({
            episodeId: Number(episode_id), script: content, createdBy: 'script_rewriter', baseVersion: scriptBaseVersion,
            inputFingerprint: requestContext.get('scriptInputFingerprint'),
          })
        } catch (error) {
          if (error instanceof ScriptVersionConflict) {
            return c.json({ code: 409, error_code: error.code, message: error.message, data: error.data }, 409)
          }
          const blocked = scriptAdaptationBlocked(c, error)
          if (blocked) return blocked
          const detail = error instanceof Error ? error.message : String(error)
          logTaskError('Agent', agentType, { elapsedSeconds: elapsed, reason: 'script_adaptation_gate', detail })
          return badRequest(c, `剧本改写没有保存成功：${detail}`)
        }
        normalizedToolResults.push({
          toolName: 'saveScript',
          result: JSON.stringify({ message: 'Script saved (auto)', word_count: content.length }),
        })
        saveMode = 'auto'
        logTaskProgress('Agent', 'script-auto-save', { episodeId: episode_id, chars: content.length })
      }
    }

    logTaskSuccess('Agent', agentType, { elapsedSeconds: elapsed })
    logTaskProgress('Agent', 'tool-summary', {
      agentType,
      toolCalls: normalizedToolCalls.map((tc: any) => tc.toolName),
      toolResults: normalizedToolResults.map((tr: any) => tr.toolName),
    })
    logTaskPayload('Agent', `${agentType} tool-results`, normalizedToolResults)

    runSucceeded = true
    return success(c, {
      type: 'done',
      task_id: runTaskId,
      text: result.text || '',
      toolCalls: normalizedToolCalls,
      toolResults: normalizedToolResults,
      saved,
      saveMode,
      reviewWarning: null,
    })
  } catch (err: any) {
    runFailure = err?.message || 'Agent执行失败'
    if (err instanceof ScriptVersionConflict) {
      return c.json({ code: 409, error_code: err.code, message: err.message, data: err.data }, 409)
    }
    const blocked = scriptAdaptationBlocked(c, err)
    if (blocked) return blocked
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1)
    logTaskError('Agent', agentType, { elapsedSeconds: elapsed, error: err.message })
    console.error(err.stack || err)
    return badRequest(c, err.message || 'Agent 执行失败')
  } finally {
    if (runTaskId) {
      if (runSucceeded) finishAiTaskRun(runTaskId)
      else failAiTaskRun(runTaskId, runFailure)
    }
  }
})

// GET /agent/:type/debug
app.get('/:type/debug', async (c) => {
  const agentType = c.req.param('type')
  if (!validAgentTypes.includes(agentType)) return badRequest(c, '无效的 Agent 类型')
  return success(c, { agent_type: agentType, valid: true })
})

export default app
