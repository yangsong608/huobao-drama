/**
 * 剧本改写 Agent 工具
 * 模块级单例 — episodeId 通过 RequestContext 按请求注入
 */
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { getScriptBaseVersion, getScriptSegmentKey } from '../context.js'
import { scriptFormatIssues, validateFormattedScript } from '../../services/script-format.js'
import { normalizeSegmentKey, parseScriptSegments, replaceScriptSegment } from '../../services/script-segments.js'
import { saveScriptForEpisode, ScriptVersionConflict } from '../../services/script-adaptation.js'
import { resolveAgentEpisodeScope } from '../episode-scope.js'

function saveFailure(error: unknown) {
  const value = error as any
  if (error instanceof ScriptVersionConflict) {
    return { error: error.message, error_code: error.code, status: error.status, ...error.data }
  }
  return {
    error: error instanceof Error ? error.message : String(error),
    ...(value?.code ? { error_code: value.code } : {}),
    ...(value?.status ? { status: value.status } : {}),
    ...(value?.data && typeof value.data === 'object' ? value.data : {}),
  }
}

const readEpisodeScript = createTool({
  id: 'read_episode_script',
  description: 'Read the script content of the current episode.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const scope = resolveAgentEpisodeScope(context?.requestContext)
    if ('error' in scope) return scope
    const { episodeId, episode: ep } = scope
    const frozen = context?.requestContext?.get('scriptInputSnapshot' as never) as { content: string; script: string } | undefined
    const content = frozen ? frozen.content || frozen.script : ep.content || ep.scriptContent
    if (!content) return { error: `Episode has no content (id=${episodeId})` }
    return { content, word_count: content.length, episode_id: episodeId }
  },
})

const rewriteToScreenplay = createTool({
  id: 'rewrite_to_screenplay',
  description: 'Read the original content for AI rewriting. Returns the source text with formatting instructions.',
  inputSchema: z.object({
    instructions: z.string().optional().describe('Additional rewrite instructions'),
  }),
  execute: async ({ instructions }, context) => {
    const scope = resolveAgentEpisodeScope(context?.requestContext)
    if ('error' in scope) return scope
    const { episode: ep } = scope
    const frozen = context?.requestContext?.get('scriptInputSnapshot' as never) as { content: string; script: string } | undefined
    const source = frozen ? frozen.content || frozen.script : ep.content || ep.scriptContent
    if (!source) return { error: `Episode has no content to rewrite` }

    return {
      source_content: source,
      instruction: `请将以下内容改写为格式化剧本。

格式规范：
- 场景头：## S编号 | 内景/外景 · 地点 | 时间段
- 动作行：每行以 △ 开头，一行一个连续可拍节拍；不写镜头语言
- 并行动作：真正同时发生的多人动作写成「△ 同时：A……；B……；C……」一行；出现「最后/随后/然后/接着」等先后关系时另起一行
- 对白：角色名（状态/语气）：台词内容
- 内心OS：角色名（内心OS，嘴唇闭合）：台词内容；画面中角色必须可见且嘴唇闭合
- 无人称叙述：旁白（画外音）：台词内容；画外人物开口：角色名（画外音）：台词内容
- 每个场景 30-60 秒内容
- 不要产生 1-3 秒的孤立短句、短 OS 或短动作；关键细节动作与相邻反应/对白合并，避免用短 OS 隔开两个细节插入
- 原文明确事实优先于时长建议：逐字保留对白和标点，保持站/蹲姿态、左右站位、持物手及事件先后；不得为凑足时长增加动作或改变事实。原文未说明的性别、生死、动机、归属、来车目的保持未知。

${instructions || ''}

【原始内容】
${source}`,
    }
  },
})

const saveScript = createTool({
  id: 'save_script',
  description: 'Save the rewritten screenplay content to the current episode.',
  inputSchema: z.object({
    content: z.string().describe('The formatted screenplay content to save'),
  }),
  execute: async ({ content }, context) => {
    const scope = resolveAgentEpisodeScope(context?.requestContext)
    if ('error' in scope) return scope
    const { episodeId } = scope
    if (getScriptSegmentKey(context?.requestContext)) {
      return { error: '当前是单段重写任务，不能调用 save_script 覆盖整集；请调用 save_script_segment 保存目标场次。' }
    }
    const formatErrors = validateFormattedScript(content)
    if (formatErrors.length) {
      return {
        error: `拒绝保存：${formatErrors.join('；')}。请按系统提示词修正后重新调用 save_script。`,
        error_code: 'SCRIPT_ADAPTATION_BLOCKED',
        status: 422,
        issues: scriptFormatIssues(formatErrors),
      }
    }
    try {
      const saved = saveScriptForEpisode({
        episodeId, script: content, createdBy: 'script_rewriter',
        baseVersion: getScriptBaseVersion(context?.requestContext),
        inputFingerprint: context?.requestContext?.get('scriptInputFingerprint' as never) as string | undefined,
      })
      return {
        message: 'Script saved',
        word_count: content.length,
        adaptation: {
          version: saved.adaptation.version,
          gate: saved.adaptation.gate,
          coverage: saved.adaptation.coverage,
          issues: saved.adaptation.issues,
        },
      }
    } catch (error) {
      return saveFailure(error)
    }
  },
})

const saveScriptSegment = createTool({
  id: 'save_script_segment',
  description: '在单段重写任务中保存目标场次；只替换目标 S 段，其他场次逐字不变。',
  inputSchema: z.object({
    segment_key: z.string().optional().describe('目标场次 key，例如 S02；缺省使用本次任务的锁定场次'),
    content: z.string().describe('重写后的完整场次（必须包含场景头）'),
  }),
  execute: async ({ segment_key, content }, context) => {
    const scope = resolveAgentEpisodeScope(context?.requestContext)
    if ('error' in scope) return scope
    const { episodeId, episode } = scope
    const expectedKey = getScriptSegmentKey(context?.requestContext)
    if (!expectedKey) return { error: '当前不是单段重写任务，请使用 save_script' }
    const requestedKey = normalizeSegmentKey(segment_key || expectedKey)
    if (requestedKey !== expectedKey) {
      return { error: `目标场次不一致：本次任务锁定 ${expectedKey}，收到 ${requestedKey}` }
    }
    let replaced
    try {
      const frozen = context?.requestContext?.get('scriptInputSnapshot' as never) as { script: string } | undefined
      replaced = replaceScriptSegment(frozen?.script ?? episode.scriptContent ?? '', expectedKey, content)
    } catch (error) {
      return saveFailure(error)
    }
    const segments = parseScriptSegments(replaced.script)
    if (!segments.length) return { error: '替换后剧本无法解析，已取消保存' }
    try {
      const saved = saveScriptForEpisode({
        episodeId, script: replaced.script, createdBy: 'script_rewriter',
        baseVersion: getScriptBaseVersion(context?.requestContext),
        inputFingerprint: context?.requestContext?.get('scriptInputFingerprint' as never) as string | undefined,
      })
      return {
        message: `${expectedKey} 已保存，其他场次未改动`,
        segment_key: expectedKey,
        segment_chars: replaced.segment.chars,
        total_segments: segments.length,
        word_count: replaced.script.length,
        adaptation: {
          version: saved.adaptation.version,
          gate: saved.adaptation.gate,
          coverage: saved.adaptation.coverage,
          issues: saved.adaptation.issues,
        },
      }
    } catch (error) {
      return saveFailure(error)
    }
  },
})

export const scriptTools = { readEpisodeScript, rewriteToScreenplay, saveScript, saveScriptSegment }
