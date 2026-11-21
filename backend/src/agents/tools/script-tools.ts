/**
 * 剧本改写 Agent 工具
 * 模块级单例 — episodeId 通过 RequestContext 按请求注入
 */
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { db, schema } from '../../db/index.js'
import { eq } from 'drizzle-orm'
import { getEpisodeId, getScriptSegmentKey } from '../context.js'
import { validateFormattedScript } from '../../services/script-format.js'
import { normalizeSegmentKey, parseScriptSegments, replaceScriptSegment } from '../../services/script-segments.js'
import { saveScriptForEpisode } from '../../services/script-adaptation.js'

const readEpisodeScript = createTool({
  id: 'read_episode_script',
  description: 'Read the script content of the current episode.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const episodeId = getEpisodeId(context?.requestContext)
    if (!episodeId) return { error: 'Missing episodeId in request context' }
    const [ep] = await db.select().from(schema.episodes)
      .where(eq(schema.episodes.id, episodeId))
    if (!ep) return { error: `Episode not found (id=${episodeId})` }
    const content = ep.content || ep.scriptContent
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
    const episodeId = getEpisodeId(context?.requestContext)
    if (!episodeId) return { error: 'Missing episodeId in request context' }
    const [ep] = await db.select().from(schema.episodes)
      .where(eq(schema.episodes.id, episodeId))
    if (!ep) return { error: `Episode not found` }
    const source = ep.content || ep.scriptContent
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
    const episodeId = getEpisodeId(context?.requestContext)
    if (!episodeId) return { error: 'Missing episodeId in request context' }
    if (getScriptSegmentKey(context?.requestContext)) {
      return { error: '当前是单段重写任务，不能调用 save_script 覆盖整集；请调用 save_script_segment 保存目标场次。' }
    }
    const formatErrors = validateFormattedScript(content)
    if (formatErrors.length) {
      return { error: `拒绝保存：${formatErrors.join('；')}。请按系统提示词修正后重新调用 save_script。` }
    }
    try {
      const saved = saveScriptForEpisode({ episodeId, script: content, createdBy: 'script_rewriter' })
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
      return { error: `拒绝保存：${error instanceof Error ? error.message : String(error)}。请先处理 D0 覆盖问题或回到导演预演修改。` }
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
    const episodeId = getEpisodeId(context?.requestContext)
    if (!episodeId) return { error: 'Missing episodeId in request context' }
    const expectedKey = getScriptSegmentKey(context?.requestContext)
    if (!expectedKey) return { error: '当前不是单段重写任务，请使用 save_script' }
    const requestedKey = normalizeSegmentKey(segment_key || expectedKey)
    if (requestedKey !== expectedKey) {
      return { error: `目标场次不一致：本次任务锁定 ${expectedKey}，收到 ${requestedKey}` }
    }
    const [episode] = await db.select().from(schema.episodes)
      .where(eq(schema.episodes.id, episodeId))
    if (!episode) return { error: `Episode not found (id=${episodeId})` }
    let replaced
    try {
      replaced = replaceScriptSegment(episode.scriptContent || '', expectedKey, content)
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
    const segments = parseScriptSegments(replaced.script)
    if (!segments.length) return { error: '替换后剧本无法解析，已取消保存' }
    try {
      const saved = saveScriptForEpisode({ episodeId, script: replaced.script, createdBy: 'script_rewriter' })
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
      return { error: `拒绝保存：${error instanceof Error ? error.message : String(error)}。请先处理 D0 覆盖问题或回到导演预演修改。` }
    }
  },
})

export const scriptTools = { readEpisodeScript, rewriteToScreenplay, saveScript, saveScriptSegment }
