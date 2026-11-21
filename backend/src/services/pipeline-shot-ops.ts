/**
 * 分镜流水线 · 单镜/单集操作（计划点2 自 storyboard-pipeline.ts 拆出）
 *
 * revalidateSkippedStoryboardPipelineShots / rerunStoryboardPipelineSound /
 * optimizeStoryboardShot / skipStoryboardPipelineShot 及 syncJobShotCounts。
 * 与 pipeline-stages 互不 import（硬约束）；共享互斥经 storyboard-pipeline-locks。
 * 对主文件唯一的回引是 runStoryboardPipelineJob（跳镜/重跑声音后的自动续跑），
 * 仅在函数体内调用，ESM 惰性绑定下安全。
 */
import type { RequestContext } from '@mastra/core/request-context'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { getContentLanguageFromRC } from '../agents/context.js'
import { getMaxSegmentSeconds } from './breakdown-methods.js'
import { finishStepRun, setCurrentStep, startStepRun } from './pipeline-chain.js'
import { logTaskError, logTaskProgress, logTaskSuccess } from '../utils/task-logger.js'
import { validateRepairedShot } from './storyboard-shot-validation.js'
import { parseSoundSection, setSoundSection } from './storyboard-sound.js'
import { defaultRepairRunner, previousShotPayload, skeletonPayload } from './pipeline-prompts.js'
import { runStoryboardPipelineJob } from './storyboard-pipeline.js'
import { optimizingEpisodes, runningJobs } from './storyboard-pipeline-locks.js'
import {
  ensureSkeletonIntentPlan,
  findNovelSceneText,
  findSceneTextForExcerpt,
  getJobRow,
  intentPlanFromSkeleton,
  liveStoryboards,
  markSkeletonSkipped,
  parseState,
  persistState,
  pipelineContext,
  projectStyleText,
  runParameters,
  runStepInput,
  skeletonCharacterIds,
  skeletonShots,
  skeletonSpeechSegments,
  stepKnowledgeIds,
  storyboardCharacterIds,
  toView,
  type PipelineJobRow,
  type PipelineJobView,
  type PipelineRunners,
} from './pipeline-views.js'

export async function revalidateSkippedStoryboardPipelineShots(jobId: number) {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (['pending', 'running'].includes(String(row.status || '')) || runningJobs.has(jobId)) {
    throw new Error('流水线正在运行，不能重新校验跳过镜头')
  }
  const skeletons = skeletonShots(jobId)
  const live = liveStoryboards(row.episodeId)
  const byNumber = new Map(live.map(item => [item.storyboardNumber, item]))
  const params = runParameters(row)
  const splitPresetKey = params.splitPresetKey && params.splitPresetKey !== 'inherit'
    ? params.splitPresetKey
    : (db.select({ method: schema.episodes.breakdownMethod }).from(schema.episodes)
        .where(eq(schema.episodes.id, row.episodeId)).get()?.method || null)
  const schemeMaxSeconds = getMaxSegmentSeconds(splitPresetKey)
  const styleText = await projectStyleText(row.dramaId)
  const characters = db.select({ id: schema.characters.id, name: schema.characters.name })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, row.dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const openingShotNumber = skeletons[0]?.storyboardNumber
  const revalidateRunId = startStepRun(runStepInput(row, 'shot-validate', 'episode', 'revalidate-skipped', {
    skipped: skeletons.filter(item => item.status === 'skipped').length,
  }))
  let recovered = 0
  let remaining = 0
  let seenCharacterIds: number[] = []
  for (const skeleton of skeletons) {
    const intentPlan = ensureSkeletonIntentPlan(
      skeleton,
      styleText,
      seenCharacterIds,
      skeleton.storyboardNumber === openingShotNumber,
      params.narrationForm,
    )
    seenCharacterIds.push(...skeletonCharacterIds(skeleton))
    if (skeleton.status !== 'skipped') continue
    const storyboard = byNumber.get(skeleton.storyboardNumber)
    if (!storyboard) {
      remaining += 1
      continue
    }
    const previous = live.filter(item => item.storyboardNumber < skeleton.storyboardNumber).slice(-1)[0]
    const validation = validateRepairedShot({
      sourceExcerpt: skeleton.sourceExcerpt,
      planSpeechSegments: skeletonSpeechSegments(skeleton),
      intentPlan,
      maxAllowedSeconds: schemeMaxSeconds,
      expectedActionStart: skeleton.actionStart,
      expectedActionEnd: skeleton.actionEnd,
      expectedShotType: skeleton.shotType,
      description: storyboard.description,
      videoPrompt: storyboard.videoPrompt,
      characterIds: storyboardCharacterIds(storyboard.id),
      characters,
      duration: storyboard.duration,
      sceneId: storyboard.sceneId,
      shotLabel: `第 ${skeleton.storyboardNumber} 镜`,
      previous: previous ? {
        storyboardNumber: previous.storyboardNumber,
        sceneId: previous.sceneId,
        videoPrompt: previous.videoPrompt,
        transition: previous.transition,
        characterIds: storyboardCharacterIds(previous.id),
      } : null,
      transition: storyboard.transition,
    })
    if (!validation.errors.length) {
      db.update(schema.storyboardSkeletons).set({
        status: 'validated',
        issuesJson: validation.warnings.length ? JSON.stringify(validation.warnings) : null,
        updatedAt: now(),
      }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
      recovered += 1
    } else {
      db.update(schema.storyboardSkeletons).set({
        issuesJson: JSON.stringify(validation.errors),
        updatedAt: now(),
      }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
      remaining += 1
    }
  }
  syncJobShotCounts(jobId)
  finishStepRun(revalidateRunId, {
    status: 'passed',
    output: { recovered, remaining },
  })
  logTaskSuccess('StoryboardPipeline', 'revalidate-skipped', { jobId, recovered, remaining })
  return {
    job: toView(getJobRow(jobId)!),
    recovered,
    remaining,
  }
}

/** 只重跑第四步声音设计：不重新拆分、不重新修补，生成新版本声音计划并重写各镜声音行。 */
export async function rerunStoryboardPipelineSound(
  jobId: number,
  options: { autorun?: boolean; runners?: PipelineRunners } = {},
): Promise<PipelineJobView> {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (['pending', 'running'].includes(String(row.status || '')) || runningJobs.has(jobId)) {
    throw new Error('任务正在进行中，不能重跑声音设计')
  }
  if (optimizingEpisodes.has(row.episodeId)) throw new Error('该集正在优化单镜，请稍后再重跑声音设计')
  const skeletons = skeletonShots(jobId)
  const unfinished = skeletons.filter(item => !['validated', 'skipped'].includes(String(item.status || '')))
  if (unfinished.length) {
    throw new Error(`还有 ${unfinished.length} 镜未通过校验，不能重跑声音设计`)
  }
  const ordinaryShots = liveStoryboards(row.episodeId).filter(item => !item.transitionKind)
  if (!ordinaryShots.length) throw new Error('没有可设计声音的普通分镜')

  const state = parseState(row)
  state.soundPlanId = undefined
  persistState(jobId, state, {
    status: 'pending',
    stage: 'sound',
    soundStatus: 'none',
    soundUnits: 0,
    errorMsg: null,
    finishedAt: null,
    currentShotNumber: null,
  })
  db.update(schema.storyboardPipelineJobs)
    .set({ pauseRequested: 0, runStartedAt: now(), updatedAt: now() })
    .where(eq(schema.storyboardPipelineJobs.id, jobId))
    .run()
  logTaskProgress('StoryboardPipeline', 'sound-rerun', {
    jobId,
    episodeId: row.episodeId,
    shots: ordinaryShots.length,
  })
  if (options.autorun !== false) {
    void runStoryboardPipelineJob(jobId, options.runners).catch(error => {
      logTaskError('StoryboardPipeline', 'sound-rerun-crashed', {
        jobId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
  return toView(getJobRow(jobId)!)
}

export interface OptimizeStoryboardShotResult {
  storyboard_id: number
  shot_number: number
  attempts: number
  warnings: string[]
}

/**
 * 单镜优化：对指定分镜重跑第二段逐镜修补 + 第三段逐镜校验。
 * 不重新拆分、不清理其它分镜；沿用该集最近一次拆分的计划与边界。
 */
export async function optimizeStoryboardShot(
  storyboardId: number,
  options: { runners?: PipelineRunners } = {},
): Promise<OptimizeStoryboardShotResult> {
  const storyboard = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, Number(storyboardId)))
    .get()
  if (!storyboard || storyboard.deletedAt) throw new Error('分镜不存在')
  const episode = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, storyboard.episodeId))
    .get()
  if (!episode) throw new Error('剧集不存在')
  const row = db.select().from(schema.storyboardPipelineJobs)
    .where(eq(schema.storyboardPipelineJobs.episodeId, episode.id))
    .orderBy(desc(schema.storyboardPipelineJobs.id))
    .limit(1)
    .get()
  if (!row) throw new Error('该集还没有分镜拆分记录，请先拆分分镜')
  if (['pending', 'running'].includes(String(row.status || '')) || runningJobs.has(row.id)) {
    throw new Error('流水线正在运行，请稍后再优化')
  }
  if (optimizingEpisodes.has(episode.id)) throw new Error('已有分镜正在优化，请稍后再试')
  const optimizeSkeletons = skeletonShots(row.id)
  const initialSkeleton = optimizeSkeletons
    .find(item => item.storyboardNumber === storyboard.storyboardNumber)
  if (!initialSkeleton) throw new Error('该分镜没有拆分计划，请先重新拆分分镜')
  const optimizeStyleText = await projectStyleText(row.dramaId)
  const previousCharacterIds = optimizeSkeletons
    .filter(item => item.storyboardNumber < storyboard.storyboardNumber)
    .flatMap(item => skeletonCharacterIds(item))
  const initialIntentPlan = ensureSkeletonIntentPlan(
    initialSkeleton,
    optimizeStyleText,
    previousCharacterIds,
    initialSkeleton.storyboardNumber === optimizeSkeletons[0]?.storyboardNumber,
    runParameters(row).narrationForm,
  )

  const previousStoryboard = liveStoryboards(episode.id)
    .filter(item => item.storyboardNumber < storyboard.storyboardNumber)
    .slice(-1)[0]
  const previousFrameAsset = previousStoryboard
    ? db.select().from(schema.assets)
        .where(and(
          eq(schema.assets.storyboardId, previousStoryboard.id),
          eq(schema.assets.category, 'storyboard_frame'),
          isNull(schema.assets.deletedAt),
        ))
        .orderBy(desc(schema.assets.id))
        .get()
    : null
  const previousFrameAnchor = previousStoryboard && previousFrameAsset?.url
    ? { shotNumber: previousStoryboard.storyboardNumber, url: previousFrameAsset.url }
    : null

  const script = String(episode.scriptContent || episode.content || '')
  const novelContent = String(episode.content || '')
  const hasSeparateNovel = Boolean(novelContent.trim()) && novelContent.trim() !== script.trim()
  const sceneText = findSceneTextForExcerpt(script, initialSkeleton.sourceExcerpt)
  const novelSceneText = hasSeparateNovel
    ? findNovelSceneText(novelContent, initialSkeleton.sourceExcerpt)
    : ''
  const params = runParameters(row)
  const maxAttempts = Math.max(1, Number(params.shotMaxAttempts || 3))
  const splitPresetKey = params.splitPresetKey && params.splitPresetKey !== 'inherit'
    ? params.splitPresetKey
    : (episode.breakdownMethod || null)
  const schemeMaxSeconds = getMaxSegmentSeconds(splitPresetKey)
  const previousSound = parseSoundSection(storyboard.videoPrompt)
  const hasPreviousSound = Boolean(previousSound && [
    previousSound.bgm, previousSound.ambience, previousSound.sfx, previousSound.silence,
  ].some(Boolean))
  let lastIssues: string[] = (() => {
    try {
      const parsed = JSON.parse(initialSkeleton.issuesJson || '[]')
      return Array.isArray(parsed) ? parsed.map(String) : []
    } catch {
      return []
    }
  })()

  optimizingEpisodes.add(episode.id)
  logTaskProgress('StoryboardPipeline', 'shot-optimize-start', {
    jobId: row.id,
    episodeId: episode.id,
    shot: storyboard.storyboardNumber,
    storyboardId: storyboard.id,
  })
  try {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const current = db.select().from(schema.storyboardSkeletons)
        .where(eq(schema.storyboardSkeletons.id, initialSkeleton.id))
        .get()
      if (!current) throw new Error('拆分计划已被删除，无法优化')
      const previousShots = liveStoryboards(episode.id)
        .filter(item => item.storyboardNumber < current.storyboardNumber)
        .slice(-2)
        .map(previousShotPayload)
      const nextDrafts = skeletonShots(row.id)
        .filter(item => item.storyboardNumber > current.storyboardNumber && item.status === 'draft')
        .slice(0, 2)
        .map(skeletonPayload)
      const knowledgeIds = stepKnowledgeIds(row, 'shot-repair')
      const requestContext = pipelineContext({
        episodeId: episode.id,
        dramaId: row.dramaId,
        modelOverride: row.model || undefined,
        textConfigId: row.configId || undefined,
        pipelineJobId: row.id,
        pipelineStage: 'repair',
        pipelineStepKey: 'shot-repair',
        ...(knowledgeIds.length ? { pipelineKnowledgeIds: knowledgeIds } : {}),
        ...(splitPresetKey ? { pipelineBreakdownMethod: splitPresetKey } : {}),
        pipelineShotNumber: current.storyboardNumber,
        pipelineSkeleton: skeletonPayload(current),
        pipelinePreviousShots: previousShots,
        pipelineNextDrafts: nextDrafts,
        pipelineSceneText: sceneText,
        pipelineNovelSceneText: novelSceneText,
        pipelineIssues: lastIssues,
      })
      const repairRunId = startStepRun(runStepInput(row, 'shot-repair', 'shot', `shot-${current.storyboardNumber}`, {
        optimize: true,
        storyboardId: storyboard.id,
        attempt: attempt + 1,
        maxAttempts,
        issues: lastIssues,
      }))
      let runnerError: string | null = null
      try {
        await (options.runners?.repair || defaultRepairRunner)({
          jobId: row.id,
          episodeId: episode.id,
          dramaId: row.dramaId,
          skeleton: current,
          previousShots,
          nextDrafts,
          sceneText,
          novelSceneText,
          issues: lastIssues,
          attempt,
          requestContext,
          previousFrameAnchor,
        })
      } catch (error) {
        runnerError = `修补调用失败：${error instanceof Error ? error.message : String(error)}`
        lastIssues = [runnerError]
      }

      const latestSkeleton = db.select().from(schema.storyboardSkeletons)
        .where(eq(schema.storyboardSkeletons.id, current.id))
        .get()
      const saveAttempted = (latestSkeleton?.attempts || 0) > (current.attempts || 0)
      if (!saveAttempted) {
        lastIssues = [...lastIssues, `第 ${current.storyboardNumber} 镜本轮没有执行保存。`]
        finishStepRun(repairRunId, { status: 'failed', issues: lastIssues })
        db.update(schema.storyboardSkeletons).set({
          attempts: attempt + 1,
          issuesJson: JSON.stringify(lastIssues),
          updatedAt: now(),
        }).where(eq(schema.storyboardSkeletons.id, current.id)).run()
        continue
      }

      const fresh = liveStoryboards(episode.id)
        .find(item => item.storyboardNumber === current.storyboardNumber)
      if (!fresh) {
        lastIssues = [...lastIssues, `第 ${current.storyboardNumber} 镜没有保存成稿。`]
        finishStepRun(repairRunId, { status: 'failed', issues: lastIssues })
        continue
      }
      finishStepRun(repairRunId, {
        status: 'passed',
        issues: runnerError ? [runnerError] : [],
        output: { optimize: true, storyboardId: fresh.id, attempt: attempt + 1 },
      })

      const previous = liveStoryboards(episode.id)
        .filter(item => item.storyboardNumber < current.storyboardNumber)
        .slice(-1)[0]
      const validation = validateRepairedShot({
        sourceExcerpt: current.sourceExcerpt,
        planSpeechSegments: skeletonSpeechSegments(current),
        intentPlan: intentPlanFromSkeleton(current) || initialIntentPlan,
        maxAllowedSeconds: schemeMaxSeconds,
        expectedActionStart: current.actionStart,
        expectedActionEnd: current.actionEnd,
        expectedShotType: current.shotType,
        description: fresh.description,
        videoPrompt: fresh.videoPrompt,
        characterIds: storyboardCharacterIds(fresh.id),
        duration: fresh.duration,
        sceneId: fresh.sceneId,
        shotLabel: `第 ${current.storyboardNumber} 镜`,
        previous: previous ? {
          storyboardNumber: previous.storyboardNumber,
          sceneId: previous.sceneId,
          videoPrompt: previous.videoPrompt,
          transition: previous.transition,
          characterIds: storyboardCharacterIds(previous.id),
        } : null,
        transition: fresh.transition,
      })
      const validateRunId = startStepRun(runStepInput(row, 'shot-validate', 'shot', `shot-${current.storyboardNumber}`, {
        optimize: true,
        storyboardId: fresh.id,
        attempt: attempt + 1,
        duration: fresh.duration,
      }))
      if (!validation.errors.length) {
        finishStepRun(validateRunId, {
          status: 'passed',
          issues: validation.warnings,
          output: { optimize: true, warnings: validation.warnings.length, attempt: attempt + 1 },
        })
        if (hasPreviousSound && previousSound) {
          const prompt = setSoundSection(
            fresh.videoPrompt || '',
            previousSound,
            getContentLanguageFromRC(requestContext as RequestContext),
          )
          db.update(schema.storyboards).set({
            videoPrompt: prompt,
            updatedAt: now(),
          }).where(eq(schema.storyboards.id, fresh.id)).run()
        }
        db.update(schema.storyboardSkeletons).set({
          status: 'validated',
          issuesJson: validation.warnings.length ? JSON.stringify(validation.warnings) : null,
          updatedAt: now(),
        }).where(eq(schema.storyboardSkeletons.id, current.id)).run()
        syncJobShotCounts(row.id, String(row.status) === 'failed' && String(row.stage) === 'repair'
          ? {
              status: 'interrupted',
              stage: 'repair',
              currentShotNumber: null,
              errorMsg: '该镜已优化，可继续拆分',
              finishedAt: null,
            }
          : {})
        logTaskSuccess('StoryboardPipeline', 'shot-optimize-done', {
          jobId: row.id,
          episodeId: episode.id,
          shot: current.storyboardNumber,
          storyboardId: fresh.id,
          attempts: attempt + 1,
        })
        return {
          storyboard_id: fresh.id,
          shot_number: current.storyboardNumber,
          attempts: attempt + 1,
          warnings: validation.warnings,
        }
      }
      finishStepRun(validateRunId, {
        status: 'failed',
        issues: validation.errors,
        output: { optimize: true, errors: validation.errors.length, attempt: attempt + 1 },
      })
      lastIssues = validation.errors
      db.update(schema.storyboardSkeletons).set({
        status: 'manual',
        attempts: attempt + 1,
        issuesJson: JSON.stringify(lastIssues),
        updatedAt: now(),
      }).where(eq(schema.storyboardSkeletons.id, current.id)).run()
    }
    db.update(schema.storyboardSkeletons).set({
      status: 'manual',
      attempts: maxAttempts,
      issuesJson: JSON.stringify(lastIssues),
      updatedAt: now(),
    }).where(eq(schema.storyboardSkeletons.id, initialSkeleton.id)).run()
    syncJobShotCounts(row.id, {
      status: 'failed',
      stage: 'repair',
      currentShotNumber: storyboard.storyboardNumber,
      errorMsg: `第 ${storyboard.storyboardNumber} 镜优化未通过：${lastIssues.join('；')}`,
      finishedAt: null,
    })
    throw new Error(`第 ${storyboard.storyboardNumber} 镜优化未通过：${lastIssues.join('；')}`)
  } finally {
    optimizingEpisodes.delete(episode.id)
  }
}

/** 人工跳过当前失败镜：标记问题、记录原因，继续下一镜或进入声音设计。 */
export async function skipStoryboardPipelineShot(
  jobId: number,
  shotNumber: number,
  reason?: string,
  options: { autorun?: boolean; runners?: PipelineRunners } = {},
): Promise<PipelineJobView> {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (optimizingEpisodes.has(row.episodeId)) throw new Error('该集正在优化单镜，请稍后再跳过镜头')
  if (row.status === 'done') throw new Error('任务已完成，不能再跳过镜头')
  const skeleton = db.select().from(schema.storyboardSkeletons)
    .where(and(
      eq(schema.storyboardSkeletons.jobId, jobId),
      eq(schema.storyboardSkeletons.storyboardNumber, Number(shotNumber)),
    ))
    .get()
  if (!skeleton) throw new Error(`第 ${shotNumber} 镜不存在`)
  if (skeleton.status === 'validated') throw new Error(`第 ${shotNumber} 镜已通过，不需要跳过`)
  if (skeleton.status === 'skipped') return toView(row)

  let issues: string[] = []
  try {
    const parsed = JSON.parse(skeleton.issuesJson || '[]')
    issues = Array.isArray(parsed) ? parsed.map(String) : []
  } catch { /* 旧记录没有结构化问题 */ }
  markSkeletonSkipped(row, skeleton, issues, String(reason || '').trim() || '人工跳过并标记问题')

  const state = parseState(row)
  persistState(jobId, state, {
    status: 'running',
    stage: 'repair',
    currentShotNumber: null,
    errorMsg: null,
    finishedAt: null,
  })
  db.update(schema.storyboardPipelineJobs)
    .set({ pauseRequested: 0, runStartedAt: now(), updatedAt: now() })
    .where(eq(schema.storyboardPipelineJobs.id, jobId))
    .run()
  setCurrentStep(jobId, 'shot-repair')
  logTaskProgress('StoryboardPipeline', 'shot-skip-requested', {
    jobId,
    shotNumber,
    reason: reason || '',
  })
  if (options.autorun !== false) {
    void runStoryboardPipelineJob(jobId, options.runners).catch(error => {
      logTaskError('StoryboardPipeline', 'run-crashed', {
        jobId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
  return toView(getJobRow(jobId)!)
}

function syncJobShotCounts(jobId: number, patch: Partial<Pick<PipelineJobRow,
  'status' | 'stage' | 'currentShotNumber' | 'errorMsg' | 'finishedAt'>> = {}) {
  const updated = skeletonShots(jobId)
  db.update(schema.storyboardPipelineJobs).set({
    repairedShots: updated.filter(item => ['repaired', 'validated'].includes(String(item.status))).length,
    validatedShots: updated.filter(item => item.status === 'validated').length,
    failedShots: updated.some(item => item.status === 'manual') ? 1 : 0,
    updatedAt: now(),
    ...patch,
  }).where(eq(schema.storyboardPipelineJobs.id, jobId)).run()
}
