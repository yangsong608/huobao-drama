import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { executeCrewRole, reviewCrewArtifact } from './crew-role-execution.js'
import {
  getLatestScriptAdaptation,
  saveScriptForEpisode,
  scriptContentFingerprint,
  scriptRewriteInputFingerprint,
} from './script-adaptation.js'
import { validateFormattedScript } from './script-format.js'
import { parseScriptSegments, replaceScriptSegment } from './script-segments.js'
import { extractScriptDialogueSegments, extractSpokenQuotes } from './dialogue-integrity.js'
import { getApprovedDirectorPlan } from './director-plan.js'
import { crewDigest } from './crew-stage-state.js'
import { groupCrewIssues } from './crew-responsibility.js'
import { renderScriptStyleBrief, resolveScriptStyle } from './script-style-presets.js'

/** 风格档位段落：项目未选择预设时返回空串，返修与接管上下文保持原样。 */
function scriptStyleBriefFor(episodeId: number): string {
  const episode = db.select({ dramaId: schema.episodes.dramaId }).from(schema.episodes)
    .where(eq(schema.episodes.id, episodeId)).get()
  if (!episode) return ''
  const drama = db.select({
    genre: schema.dramas.genre,
    style: schema.dramas.style,
    metadata: schema.dramas.metadata,
  }).from(schema.dramas).where(eq(schema.dramas.id, episode.dramaId)).get()
  const resolved = resolveScriptStyle(drama || null)
  return resolved.main ? renderScriptStyleBrief(resolved) : ''
}

export function validateScriptRepairDialogue(source: string, before: string, after: string) {
  const original = extractScriptDialogueSegments(before)
  const repaired = extractScriptDialogueSegments(after)
  const sourceLines = extractScriptDialogueSegments(source)
  const sourceQuotes = extractSpokenQuotes(source)
  const identity = (row: { speaker: string; text: string; os?: boolean }) => JSON.stringify([row.speaker, row.text, Boolean(row.os)])
  const counts = (rows: typeof original) => {
    const result = new Map<string, number>()
    for (const row of rows) result.set(identity(row), (result.get(identity(row)) || 0) + 1)
    return result
  }
  const existing = counts(original), next = counts(repaired), canonical = counts(sourceLines)
  for (const [key, count] of existing) {
    const row = original.find(item => identity(item) === key)!
    const correctedSpeaker = sourceLines.find(item => item.text === row.text && item.speaker !== row.speaker && (next.get(identity(item)) || 0) >= (canonical.get(identity(item)) || 0))
    if ((next.get(key) || 0) < count && !correctedSpeaker) throw new Error('返修删除或改写已有逐字对白，保留原稿并继续')
  }
  const quoteCounts = new Map<string, number>()
  for (const quote of sourceQuotes) quoteCounts.set(quote.text, (quoteCounts.get(quote.text) || 0) + 1)
  for (const [key, count] of next) {
    const row = repaired.find(item => identity(item) === key)!
    if (count <= (existing.get(key) || 0)) continue
    if (count <= (canonical.get(key) || 0)) continue
    if (!sourceLines.some(item => item.text === row.text) && !original.some(item => item.text === row.text)
      && repaired.filter(item => item.text === row.text).length <= (quoteCounts.get(row.text) || 0)) continue
    throw new Error('返修新增对白或说话人缺少逐字源文依据，保留原稿并继续')
  }
  let cursor = 0
  for (const row of original) {
    const match = repaired.findIndex((candidate, index) => index >= cursor && candidate.text === row.text
      && (identity(candidate) === identity(row) || sourceLines.some(sourceRow => identity(sourceRow) === identity(candidate))))
    if (match < 0) throw new Error('返修改变已有对白顺序或表达方式，保留原稿并继续')
    cursor = match + 1
  }
}

export async function reviewAndRepairScript(episodeId: number, segmentKey = '', assignedIssues?: unknown) {
  const attempts: Array<Record<string, unknown>> = []
  const readEpisode = () => {
    const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
    if (!episode || episode.deletedAt) throw new Error('剧集不存在')
    return episode
  }
  const reviewScript = async (round: number) => {
    const episode = readEpisode()
    const fingerprint = scriptRewriteInputFingerprint(episodeId)
    const before = getLatestScriptAdaptation(episodeId)
    const review = await reviewCrewArtifact({
      producer: 'script_rewriter',
      episodeId,
      stage: round === 0 ? 'script' : 'script.recheck',
      artifact: {
        taskScope: {
          contract: '仅审核原文、当前D0与格式化剧本：事实、场次和逐字对白。允许补回源文漏句、纠正有明确依据的说话人。不要求后续资产、分镜、视频或声音。',
        },
        source: episode.content,
        d0: getApprovedDirectorPlan(episodeId, 'preproduction'),
        script: episode.scriptContent,
        adaptation: before,
        segmentKey,
        styleBrief: scriptStyleBriefFor(episodeId) || undefined,
        assignedIssues: round === 0 ? assignedIssues : undefined,
      },
    })
    const after = getLatestScriptAdaptation(episodeId)
    if (scriptRewriteInputFingerprint(episodeId) !== fingerprint || before?.id !== after?.id
      || before?.script_hash !== after?.script_hash) {
      throw new Error('剧本审核期间输入已变化，本次审核结果不得采用')
    }
    attempts.push({ fingerprint, round, review, adaptationId: after?.id || null, scriptHash: after?.script_hash || '' })
    return review
  }
  let approvedBy: 'director_review' | 'director_direct_revision' | null = null
  let initialFingerprint = ''
  let approvedFingerprint = ''
  let approvedAdaptationId: number | null = null
  let approvedScriptHash = ''
  try {
    const initial = readEpisode()
    initialFingerprint = scriptRewriteInputFingerprint(episodeId)
    const firstReview = await reviewScript(0)
    if (firstReview.verdict === 'pass' && firstReview.issues.length === 0 && !assignedIssues) {
      approvedBy = 'director_review'
      approvedFingerprint = scriptRewriteInputFingerprint(episodeId)
      let latest = getLatestScriptAdaptation(episodeId)
      // 新集首次审核通过时还没有改编行：格式化剧本本身就是已审定的发布版本，
      // 必须落一条 draft 改编让下游有可引用的版本；否则会以“版本已变化”永久阻断。
      if (!latest) {
        latest = saveScriptForEpisode({
          episodeId,
          script: readEpisode().scriptContent || '',
          createdBy: 'script_review_publish',
          inputFingerprint: approvedFingerprint,
        }).adaptation
      }
      approvedAdaptationId = latest?.id || null
      approvedScriptHash = latest?.script_hash || ''
    } else {
      const issues = [
        ...firstReview.issues,
        ...(Array.isArray(assignedIssues)
          ? assignedIssues.filter((issue): issue is { message: string; responsibility: string; evidence: string } =>
              Boolean(issue && typeof issue === 'object'
                && typeof (issue as any).message === 'string'
                && typeof (issue as any).responsibility === 'string'
                && typeof (issue as any).evidence === 'string'))
          : []),
      ]
      const writerIssues = groupCrewIssues(issues, 'script_rewriter').get('script_rewriter') || issues
      const episode = readEpisode()
      const baseVersion = getLatestScriptAdaptation(episodeId)?.version || 0
      const fingerprint = scriptRewriteInputFingerprint(episodeId)
      const styleBrief = scriptStyleBriefFor(episodeId)
      const repaired = await executeCrewRole({
        type: 'script_rewriter',
        episodeId,
        stage: 'script.repair',
        schema: z.object({ script: z.string().min(1) }),
        prompt: `${styleBrief ? `${styleBrief}\n\n` : ''}根据导演独立审核及派发问题完成唯一一次编剧返修。保留原文事实及已有合法逐字对白；源文漏句必须补回，说话人错误按明确源文纠正，不新增剧情或对白。${segmentKey ? `只返回${segmentKey}段完整内容，其他段不得修改。` : '返回完整格式化剧本。'}返回{"script":"剧本"}。\n${JSON.stringify({ review: firstReview, assignedIssues: writerIssues, source: episode.content, d0: getApprovedDirectorPlan(episodeId, 'preproduction'), script: episode.scriptContent })}`,
      })
      const script = segmentKey ? replaceScriptSegment(episode.scriptContent || '', segmentKey, repaired.script).script : repaired.script
      const errors = validateFormattedScript(script)
      if (errors.length) throw new Error(errors.join('；'))
      const scoped = (value: string) => segmentKey ? parseScriptSegments(value).find(segment => segment.key === segmentKey)?.text || value : value
      validateScriptRepairDialogue(scoped(episode.content || ''), scoped(episode.scriptContent || ''), scoped(script))
      if (crewDigest(script) === crewDigest(episode.scriptContent || '')) {
        attempts.push({ status: 'no_saved_progress', meaning: '编剧返修未保存真实变化，转导演直接修订' })
      } else {
        const saved = saveScriptForEpisode({ episodeId, script, createdBy: 'script_rewriter_ai_repair', baseVersion, inputFingerprint: fingerprint })
        const secondReview = await reviewScript(1)
        if (secondReview.verdict === 'pass' && secondReview.issues.length === 0) {
          approvedBy = 'director_review'
          approvedFingerprint = scriptRewriteInputFingerprint(episodeId)
          approvedAdaptationId = saved.adaptation.id
          approvedScriptHash = saved.adaptation.script_hash
        }
      }
    }

    if (!approvedBy) {
      const episode = readEpisode()
      const baseVersion = getLatestScriptAdaptation(episodeId)?.version || 0
      const fingerprint = scriptRewriteInputFingerprint(episodeId)
      const takeoverStyleBrief = scriptStyleBriefFor(episodeId)
      const fixed = await executeCrewRole({
        type: 'director_planner',
        episodeId,
        stage: 'script.director_takeover',
        schema: z.object({ script: z.string().min(1), revisionNote: z.string().min(5) }),
        prompt: `${takeoverStyleBrief ? `${takeoverStyleBrief}\n\n` : ''}编剧初稿及一次返修后仍未通过。你作为导演直接修订并发布，不进行第三次编剧循环。保留原文事实、场次、逐字对白和被保护的人工作品差异；写明修改依据。${segmentKey ? `只返回${segmentKey}段完整内容，其他段不得修改。` : '返回完整格式化剧本。'}只返回 JSON {"script":"剧本","revisionNote":"真实修改说明"}。\n${JSON.stringify({ source: episode.content, d0: getApprovedDirectorPlan(episodeId, 'preproduction'), script: episode.scriptContent, attempts })}`,
      })
      const script = segmentKey ? replaceScriptSegment(episode.scriptContent || '', segmentKey, fixed.script).script : fixed.script
      const errors = validateFormattedScript(script)
      if (errors.length) throw new Error(`导演直接修订后的剧本格式无效：${errors.join('；')}`)
      const scoped = (value: string) => segmentKey ? parseScriptSegments(value).find(segment => segment.key === segmentKey)?.text || value : value
      validateScriptRepairDialogue(scoped(episode.content || ''), scoped(episode.scriptContent || ''), scoped(script))
      if (crewDigest(script) === crewDigest(episode.scriptContent || '')) {
        throw new Error('导演接管必须保存真实剧本差异，原稿保持不变')
      }
      const saved = saveScriptForEpisode({ episodeId, script, createdBy: 'ai:director_planner:script_takeover', baseVersion, inputFingerprint: fingerprint })
      attempts.push({ producer: 'director_planner', status: 'published', revisionNote: fixed.revisionNote })
      approvedBy = 'director_direct_revision'
      approvedFingerprint = scriptRewriteInputFingerprint(episodeId)
      approvedAdaptationId = saved.adaptation.id
      approvedScriptHash = saved.adaptation.script_hash
    }
  } catch (error) {
    attempts.push({ status: 'blocked', error: error instanceof Error ? error.message : String(error) })
  }
  const finalInput = readEpisode()
  const fingerprint = approvedFingerprint || scriptRewriteInputFingerprint(episodeId)
  const at = new Date().toISOString()
  const inputHash = fingerprint
  const key = `crew.script.review.${episodeId}.${fingerprint}`
  const value = {
    inputHash,
    initialFingerprint,
    status: approvedBy ? 'published' : 'blocked',
    approvedBy,
    qualityPassed: Boolean(approvedBy),
    attempts,
    at,
  }
  db.insert(schema.appSettings).values({ key, value: JSON.stringify(value), updatedAt: at })
    .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: JSON.stringify(value), updatedAt: at } }).run()
  db.transaction(tx => {
    const latest = getLatestScriptAdaptation(episodeId)
    if (!latest || latest.status !== 'draft' || !approvedBy
      || scriptRewriteInputFingerprint(episodeId) !== fingerprint
      || latest.id !== approvedAdaptationId
      || latest.script_hash !== approvedScriptHash
      || scriptContentFingerprint(finalInput.scriptContent || '') !== approvedScriptHash) return
    tx.update(schema.scriptAdaptations).set({ status: 'superseded', updatedAt: at })
      .where(and(eq(schema.scriptAdaptations.episodeId, episodeId), eq(schema.scriptAdaptations.status, 'approved'))).run()
    tx.update(schema.scriptAdaptations).set({ status: 'approved', approvedBy: 'ai:director_planner', approvedAt: at,
      approvalNote: JSON.stringify({ reviewKey: key, qualityPassed: true, approvedBy,
        meaning: '剧本已由导演审核通过或由导演直接修订发布；媒体与整片质量另验' }), updatedAt: at })
      .where(eq(schema.scriptAdaptations.id, latest.id)).run()
  })
  const current = getLatestScriptAdaptation(episodeId)
  if (!approvedBy || !current || current.id !== approvedAdaptationId || current.status !== 'approved'
    || scriptRewriteInputFingerprint(episodeId) !== approvedFingerprint
    || scriptContentFingerprint(finalInput.scriptContent || '') !== approvedScriptHash) {
    const lastError = [...attempts].reverse().find((row: any) => row?.error) as { error?: string } | undefined
    throw new Error(lastError?.error || '剧本审核版本已变化或未完成，相关下游保持阻断')
  }
  return attempts
}
