/**
 * 分镜流水线 · 四阶段引擎（计划点2 自 storyboard-pipeline.ts 拆出）
 *
 * runSkeletonStage / runIntentPlanStage / runRepairStage / runSoundStage 四段边界
 * 原样保留（V2 直插分支原位平移，供五层架构 P3–P5 后续替换），并承载 scope 回滚
 * （rollbackScopedSplitIfFailed）。阶段函数只经入参接收 Runner，不感知互斥锁；
 * 与 pipeline-shot-ops 互不 import（硬约束），共享数据仅经 pipeline-views。
 */
import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { logTaskError, logTaskProgress, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
import { emitChange } from './sync-events.js'
import { getEpisodeCoverage, getMaxSegmentSeconds } from './breakdown-methods.js'
import { finishStepRun, setCurrentStep, startStepRun, type NarrationForm, type PipelineRunParameters } from './pipeline-chain.js'
import { planProductionStoryboardShots } from './storyboard-v2-production.js'
import { getActiveV2CoveragePreset, isStoryboardV2ProductionEnabled } from './storyboard-v2-config.js'
import { collectVoiceTimingProfiles } from './voice-timing.js'
import { validateRepairedShot } from './storyboard-shot-validation.js'
import { rollbackScopedSegmentSplit } from './storyboard-segment-split.js'
import { cleanupFrameAssetsForEpisode } from './storyboard-frame-assets.js'
import { validateSilentRuns, type SilentRunEntry } from './shot-intent-plan.js'
import { getCanonicalSceneGroups } from './scene-canonical.js'
import { getSceneContractMap } from './scene-contract.js'
import { previousShotPayload, repairPreviousStoryboards, skeletonPayload } from './pipeline-prompts.js'
import {
  chunkStartShot,
  computeIntentPlan,
  ensureSkeletonIntentPlan,
  findNovelSceneText,
  findSceneTextForExcerpt,
  getJobRow,
  intentPlanFromSkeleton,
  liveStoryboards,
  markSkeletonSkipped,
  nonWsLength,
  persistIntentPlan,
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
  type PipelineJobRow,
  type PipelineRunners,
  type PipelineState,
  type SkeletonRow,
} from './pipeline-views.js'

function budgetMessage(params: PipelineRunParameters): string {
  return `本次运行已超过 ${params.maxWallClockMinutes} 分钟墙钟预算，已暂停；可提高上限后继续，或重新运行。`
}

function wallClockExceeded(row: PipelineJobRow, params: PipelineRunParameters): boolean {
  const limit = Number(params.maxWallClockMinutes)
  if (!Number.isFinite(limit) || limit <= 0) return false
  const started = Date.parse(row.runStartedAt || row.createdAt || '')
  return Number.isFinite(started) && Date.now() - started > limit * 60_000
}

function skeletonHasSpeechRequirement(skeleton: SkeletonRow): boolean {
  try {
    return Boolean(JSON.parse(skeleton.speechRequirementJson || 'null'))
  } catch {
    return false
  }
}

function clearEpisodeStoryboards(episodeId: number) {
  const ts = now()
  const rows = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .all()
  for (const row of rows) {
    db.delete(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, row.id)).run()
    db.delete(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, row.id)).run()
  }
  db.update(schema.storyboardLines)
    .set({ deletedAt: ts, updatedAt: ts })
    .where(and(
      eq(schema.storyboardLines.episodeId, episodeId),
      isNotNull(schema.storyboardLines.storyboardId),
      isNull(schema.storyboardLines.deletedAt),
    ))
    .run()
  db.delete(schema.storyboards).where(eq(schema.storyboards.episodeId, episodeId)).run()
  cleanupFrameAssetsForEpisode(db, episodeId, ts)
}

/** 统一生成连续无声门禁输入；意图阶段与续跑修补共用同一套口径。 */
function buildSilentRunEntries(skeletons: SkeletonRow[], styleText: string, narrationForm: NarrationForm = 'dialogue'): SilentRunEntry[] {
  const openingShotNumber = skeletons[0]?.storyboardNumber
  const seenCharacterIds: number[] = []
  return skeletons.map(skeleton => {
    const plan = ensureSkeletonIntentPlan(
      skeleton,
      styleText,
      seenCharacterIds,
      skeleton.storyboardNumber === openingShotNumber,
      narrationForm,
    )
    seenCharacterIds.push(...skeletonCharacterIds(skeleton))
    return {
      storyboardNumber: skeleton.storyboardNumber,
      intent: plan.intent,
      duration: skeleton.duration || 0,
      speechCount: skeletonSpeechSegments(skeleton).length,
      speechRequirement: skeletonHasSpeechRequirement(skeleton),
      narrationMode: plan.narration.mode,
    }
  })
}

export async function runSkeletonStage(
  row: PipelineJobRow,
  state: PipelineState,
  runners: Required<Pick<PipelineRunners, 'skeleton'>>,
) {
  const episode = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, row.episodeId))
    .get()
  const params = runParameters(row)
  const splitPresetKey = params.splitPresetKey && params.splitPresetKey !== 'inherit'
    ? params.splitPresetKey
    : (episode?.breakdownMethod || null)
  const maxSegmentSeconds = getMaxSegmentSeconds(splitPresetKey)
  // 第一次进入预拆：清掉本任务旧骨架；续拆时保留已完成块。
  // 规划器在任务首次进入预拆时锁定，续跑不会被全局开关中途切换。
  if (!state.skeletonsInitialized) {
    db.delete(schema.storyboardSkeletons).where(eq(schema.storyboardSkeletons.jobId, row.id)).run()
    for (const chunk of state.chunks) {
      chunk.status = 'pending'
      chunk.shots = 0
      chunk.error = undefined
    }
    state.skeletonsInitialized = true
    state.plannerMode = isStoryboardV2ProductionEnabled() ? 'v2' : 'v1'
    persistState(row.id, state, { status: 'running' })
  }
  const useV2Production = state.plannerMode === 'v2'
  const v2CoveragePreset = useV2Production ? getActiveV2CoveragePreset() : null
  const v2TimingProfiles = useV2Production ? await collectVoiceTimingProfiles(row.dramaId) : null
  for (const chunk of state.chunks) {
    if (chunk.status === 'done') continue
    const fresh = getJobRow(row.id)
    if (fresh?.pauseRequested) {
      persistState(row.id, state, { status: 'interrupted', errorMsg: '已暂停，可继续', finishedAt: null })
      return false
    }
    if (wallClockExceeded(row, params)) {
      persistState(row.id, state, { status: 'interrupted', errorMsg: budgetMessage(params), finishedAt: null })
      return false
    }
    chunk.status = 'running'
    chunk.startedAt = now()
    chunk.error = undefined
    chunk.shots = 0
    persistState(row.id, state, { status: 'running', errorMsg: null })
    const shotStart = chunkStartShot(state.chunks, chunk, state.scope?.shotNumberBase || 1)
    const allHistory = skeletonShots(row.id).filter(item => item.storyboardNumber < shotStart)
    const previousDrafts = allHistory.slice(-2).map(skeletonPayload)
    const previousSkeleton = allHistory[allHistory.length - 1]
    const sceneGroups = await getCanonicalSceneGroups(row.dramaId)
    const sceneContracts = await getSceneContractMap(row.dramaId)
    const characters = db.select({ id: schema.characters.id, name: schema.characters.name })
      .from(schema.characters)
      .where(and(eq(schema.characters.dramaId, row.dramaId), isNull(schema.characters.deletedAt)))
      .all()
    const props = db.select({ id: schema.props.id, name: schema.props.name })
      .from(schema.props)
      .where(and(eq(schema.props.dramaId, row.dramaId), isNull(schema.props.deletedAt)))
      .all()
    const previousShot = previousSkeleton ? {
      shotNumber: previousSkeleton.storyboardNumber,
      sceneId: previousSkeleton.sceneId,
      location: previousSkeleton.location,
      time: previousSkeleton.time,
      screenLeft: previousSkeleton.screenLeft,
      screenRight: previousSkeleton.screenRight,
      axisSide: previousSkeleton.axisSide,
      landmarkSide: previousSkeleton.landmarkSide,
    } : state.scope?.previousStoryboard ? {
      shotNumber: state.scope.previousStoryboard.storyboardNumber,
      sceneId: state.scope.previousStoryboard.sceneId,
      location: state.scope.previousStoryboard.location,
      time: state.scope.previousStoryboard.time,
      screenLeft: state.scope.previousStoryboard.screenLeft,
      screenRight: state.scope.previousStoryboard.screenRight,
      axisSide: state.scope.previousStoryboard.axisSide,
      landmarkSide: state.scope.previousStoryboard.landmarkSide,
    } : null
    const planned = planProductionStoryboardShots({
      script: chunk.script,
      shotStart,
      sceneGroups,
      characters,
      props,
      previousShot,
      sceneContracts,
      minDuration: 6,
      maxDuration: maxSegmentSeconds,
      silentDuration: params.silentShotSeconds,
      narrationForm: params.narrationForm,
    }, {
      useV2: useV2Production,
      timingProfiles: v2TimingProfiles || undefined,
      coveragePreset: v2CoveragePreset || undefined,
    })
    if (!planned.shots.length) {
      persistState(row.id, state, {
        status: 'failed',
        errorMsg: `第 ${chunk.index + 1}/${state.chunks.length} 段没有可拆分的台词或动作节拍`,
      })
      return false
    }
    logTaskProgress('StoryboardPipeline', 'skeleton-plan', {
      jobId: row.id,
      chunk: `${chunk.index + 1}/${state.chunks.length}`,
      shots: planned.shots.length,
      coverage: Number(planned.coverage.toFixed(3)),
      shotStart,
      planner: useV2Production ? 'v2' : 'v1',
    })
    if (useV2Production) {
      const splitRunId = startStepRun(runStepInput(row, 'skeleton-split', 'chunk', `chunk-${chunk.index}`, {
        label: chunk.label,
        chars: nonWsLength(chunk.script),
        shotStart,
        attempt: 1,
        planner: 'v2',
        directSkeletons: true,
      }))
      if (planned.coverage < params.excerptRejectRatio) {
        const issue = `本段 V2 骨架只覆盖了约 ${(planned.coverage * 100).toFixed(0)}% 的原文，低于拒收阈值 ${(params.excerptRejectRatio * 100).toFixed(0)}%。`
        finishStepRun(splitRunId, { status: 'failed', issues: [issue] })
        persistState(row.id, state, { status: 'failed', errorMsg: issue })
        return false
      }
      const characterIdByName = new Map(characters.map(character => [character.name, character.id]))
      const groups = sceneGroups || []
      const ts = now()
      const rows = planned.shots.map(shot => {
        const ids = [...new Set([shot.speaker, ...(shot.subjects || [])].filter(Boolean))]
          .map(name => characterIdByName.get(String(name)))
          .filter((id): id is number => typeof id === 'number')
        const sceneId = shot.sceneId ?? groups.find(group => group.name === shot.location)?.canonicalId ?? null
        return {
          jobId: row.id,
          episodeId: row.episodeId,
          dramaId: row.dramaId,
          chunkIndex: chunk.index,
          storyboardNumber: shot.storyboardNumber,
          sceneId,
          title: shot.titleHint,
          location: shot.location,
          time: shot.time,
          characterIds: JSON.stringify(ids),
          propIds: JSON.stringify([]),
          duration: shot.duration,
          transition: shot.transition || 'cut',
          continuity: '',
          actionStart: shot.actionStart,
          actionEnd: shot.actionEnd,
          coverageType: shot.coverageType,
          shotType: shot.shotType,
          subject: shot.subject,
          planUnitId: shot.longTakeUnitId || null,
          beatPlanJson: JSON.stringify(shot.beats || []),
          actionArcJson: JSON.stringify(shot.actionArc || null),
          speechRequirementJson: null,
          narrativeRunJson: null,
          speechSegmentsJson: JSON.stringify(shot.speechSegments || []),
          boundaryType: shot.boundaryType,
          boundaryWord: shot.boundaryWord,
          boundaryOutJson: JSON.stringify({}),
          screenLeft: shot.screenLeft,
          screenRight: shot.screenRight,
          axisSide: shot.axisSide,
          landmarkSide: shot.landmarkSide,
          intentType: null,
          narrationJson: null,
          actionPlanJson: null,
          planVersion: 2,
          actionSummary: shot.summaryHint || shot.sourceExcerpt.slice(0, 80),
          sourceExcerpt: shot.sourceExcerpt,
          status: 'draft',
          createdAt: ts,
          updatedAt: ts,
        }
      })
      if (rows.length) db.insert(schema.storyboardSkeletons).values(rows).run()
      chunk.status = 'done'
      chunk.shots = rows.length
      chunk.finishedAt = ts
      const totalShots = skeletonShots(row.id).length
      persistState(row.id, state, { status: 'running', totalShots, errorMsg: null })
      finishStepRun(splitRunId, {
        status: 'passed',
        output: { shots: rows.length, coverage: planned.coverage, planner: 'v2', direct: true },
      })
      logTaskSuccess('StoryboardPipeline', 'skeleton-v2-direct-done', {
        jobId: row.id,
        chunk: `${chunk.index + 1}/${state.chunks.length}`,
        shots: rows.length,
        coverage: Number(planned.coverage.toFixed(3)),
      })
      continue
    }
    let chunkDone = false
    let lastError = ''
    for (let blockAttempt = 1; blockAttempt <= params.blockMaxAttempts; blockAttempt += 1) {
      if (wallClockExceeded(row, params)) {
        persistState(row.id, state, { status: 'interrupted', errorMsg: budgetMessage(params), finishedAt: null })
        return false
      }
      const chunkState = {
        replaced: false,
        nextShot: shotStart,
        saved: 0,
        excerptCursor: 0,
        plannedShots: planned.shots,
      }
      const knowledgeIds = stepKnowledgeIds(row, 'skeleton-split')
      const requestContext = pipelineContext({
        episodeId: row.episodeId,
        dramaId: row.dramaId,
        modelOverride: row.model || undefined,
        textConfigId: row.configId || undefined,
        pipelineJobId: row.id,
        pipelineStage: 'skeleton',
        pipelineStepKey: 'skeleton-split',
        ...(knowledgeIds.length ? { pipelineKnowledgeIds: knowledgeIds } : {}),
        ...(splitPresetKey ? { pipelineBreakdownMethod: splitPresetKey } : {}),
        pipelineChunkScript: chunk.script,
        pipelineChunkIndex: chunk.index,
        pipelineChunkTotal: state.chunks.length,
        pipelineChunkLabel: chunk.label,
        pipelineChunkShotStart: shotStart,
        pipelineChunkState: chunkState,
        pipelinePreviousShots: previousDrafts,
      })
      const splitRunId = startStepRun(runStepInput(row, 'skeleton-split', 'chunk', `chunk-${chunk.index}`, {
        label: chunk.label,
        chars: nonWsLength(chunk.script),
        shotStart,
        attempt: blockAttempt,
        maxSegmentSeconds,
      }))
      try {
        logTaskProgress('StoryboardPipeline', 'skeleton-chunk-start', {
          jobId: row.id,
          chunk: `${chunk.index + 1}/${state.chunks.length}`,
          label: chunk.label,
          shotStart,
          attempt: blockAttempt,
        })
        await runners.skeleton({
          jobId: row.id,
          episodeId: row.episodeId,
          dramaId: row.dramaId,
          chunk,
          totalChunks: state.chunks.length,
          shotStart,
          baseMessage: row.message,
          maxSegmentSeconds,
          previousDrafts,
          plannedShots: planned.shots,
          narrationForm: params.narrationForm,
          requestContext,
        })
        if (chunkState.saved <= 0) throw new Error('本段没有保存任何分镜骨架（模型可能只回复了文字）')
        const chunkSkeletons = skeletonShots(row.id)
          .filter(item => item.chunkIndex === chunk.index)
        const excerptChars = chunkSkeletons.reduce((sum, item) => sum + nonWsLength(item.sourceExcerpt), 0)
        const coverage = nonWsLength(chunk.script) ? excerptChars / nonWsLength(chunk.script) : 1
        const gateRunId = startStepRun(runStepInput(row, 'skeleton-gate', 'chunk', `chunk-${chunk.index}`, {
          coverage,
          shotStart,
          excerptRejectRatio: params.excerptRejectRatio,
          excerptWarnRatio: params.excerptWarnRatio,
        }))
        if (coverage < params.excerptRejectRatio) {
          const issue = `本段骨架只覆盖了约 ${(coverage * 100).toFixed(0)}% 的原文，低于拒收阈值 ${(params.excerptRejectRatio * 100).toFixed(0)}%。`
          finishStepRun(gateRunId, { status: 'failed', issues: [issue] })
          throw new Error(issue)
        }
        const gateIssues = coverage < params.excerptWarnRatio
          ? [`本段摘录覆盖率 ${(coverage * 100).toFixed(0)}%，低于警告阈值 ${(params.excerptWarnRatio * 100).toFixed(0)}%。`]
          : []
        finishStepRun(gateRunId, { status: 'passed', issues: gateIssues, output: { coverage } })
        finishStepRun(splitRunId, {
          status: 'passed',
          output: { shots: chunkState.saved, coverage, attempt: blockAttempt },
        })
        chunk.shots = chunkState.saved
        chunk.status = 'done'
        chunk.finishedAt = now()
        const totalShots = skeletonShots(row.id).length
        persistState(row.id, state, {
          status: 'running',
          totalShots,
          errorMsg: null,
        })
        logTaskSuccess('StoryboardPipeline', 'skeleton-chunk-done', {
          jobId: row.id,
          chunk: `${chunk.index + 1}/${state.chunks.length}`,
          shots: chunk.shots,
          totalShots,
          attempt: blockAttempt,
        })
        chunkDone = true
        break
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
        finishStepRun(splitRunId, { status: 'failed', issues: [lastError] })
        db.delete(schema.storyboardSkeletons)
          .where(and(
            eq(schema.storyboardSkeletons.jobId, row.id),
            eq(schema.storyboardSkeletons.chunkIndex, chunk.index),
          ))
          .run()
        chunk.shots = 0
        if (blockAttempt < params.blockMaxAttempts) {
          logTaskWarn('StoryboardPipeline', 'skeleton-chunk-retry', {
            jobId: row.id,
            chunk: chunk.index + 1,
            attempt: blockAttempt,
            maxAttempts: params.blockMaxAttempts,
            error: lastError,
          })
          continue
        }
        break
      }
    }
    if (!chunkDone) {
      chunk.status = 'failed'
      chunk.error = lastError
      chunk.finishedAt = now()
      chunk.shots = 0
      persistState(row.id, state, {
        status: 'failed',
        errorMsg: `第 ${chunk.index + 1}/${state.chunks.length} 段预拆失败：${lastError}`,
      })
      logTaskError('StoryboardPipeline', 'skeleton-chunk-failed', {
        jobId: row.id,
        chunk: `${chunk.index + 1}/${state.chunks.length}`,
        error: lastError,
      })
      emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
      return false
    }
  }
  const skeletons = skeletonShots(row.id)
  if (!skeletons.length) {
    persistState(row.id, state, { status: 'failed', errorMsg: '预拆没有产出任何分镜骨架' })
    return false
  }
  const coverage = getEpisodeCoverage(row.episodeId, params.coverageFloorRatio, skeletons.length, splitPresetKey)
  const coverageGateRun = startStepRun(runStepInput(row, 'skeleton-gate', 'episode', 'episode', {
    coverage,
    coverageGateEnabled: params.coverageGateEnabled,
    coverageFloorRatio: params.coverageFloorRatio,
    segmentKey: state.scope?.segmentKey,
  }))
  if (!state.scope && params.coverageGateEnabled && coverage && coverage.floor > 0 && !coverage.ok) {
    const issue = `整集只有 ${coverage.actual} 个分镜，低于方案下限 ${coverage.floor} 个（单段最长 ${coverage.maxSegmentSeconds} 秒，覆盖比例 ${params.coverageFloorRatio}）。`
    logTaskError('StoryboardPipeline', 'coverage-gate-failed', {
      jobId: row.id,
      episodeId: row.episodeId,
      coverage,
      coverageFloorRatio: params.coverageFloorRatio,
    })
    finishStepRun(coverageGateRun, { status: 'failed', issues: [issue], output: { coverage } })
    persistState(row.id, state, {
      status: 'failed',
      stage: 'skeleton',
      errorMsg: issue,
    })
    emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
    return false
  }
  finishStepRun(coverageGateRun, { status: 'passed', output: { coverage } })
  setCurrentStep(row.id, 'shot-intent-plan')
  persistState(row.id, state, {
    status: 'running',
    stage: 'intent',
    totalShots: skeletons.length,
    repairedShots: skeletons.filter(item => ['repaired', 'validated'].includes(item.status)).length,
    validatedShots: skeletons.filter(item => item.status === 'validated').length,
    errorMsg: null,
  })
  logTaskSuccess('StoryboardPipeline', 'skeleton-stage-done', {
    jobId: row.id,
    shots: skeletons.length,
    coverage: coverage ? { actual: coverage.actual, floor: coverage.floor, ok: coverage.ok } : null,
  })
  return true
}

export async function runIntentPlanStage(
  row: PipelineJobRow,
  state: PipelineState,
) {
  const skeletons = skeletonShots(row.id)
  if (!skeletons.length) {
    persistState(row.id, state, { status: 'failed', errorMsg: '意图计划没有可处理的骨架' })
    return false
  }
  setCurrentStep(row.id, 'shot-intent-plan')
  persistState(row.id, state, { status: 'running', stage: 'intent', errorMsg: null })
  const styleText = await projectStyleText(row.dramaId)
  const params = runParameters(row)
  const seenCharacterIds: number[] = []
  const openingShotNumber = skeletons[0]?.storyboardNumber
  for (const skeleton of skeletons) {
    if (!['validated', 'skipped'].includes(skeleton.status)) {
      const plan = computeIntentPlan(
        skeleton,
        styleText,
        seenCharacterIds,
        skeleton.storyboardNumber === openingShotNumber,
        params.narrationForm,
      )
      const runId = startStepRun(runStepInput(row, 'shot-intent-plan', 'shot', `shot-${skeleton.storyboardNumber}`, {
        intent: plan.intent,
        narrationMode: plan.narration.mode,
        actionCategory: plan.action.category,
      }))
      try {
        const issues: string[] = []
        if (plan.narration.overflow) {
          issues.push(`第 ${skeleton.storyboardNumber} 镜原文旁白超出 ${plan.narration.budgetChars} 字预算，修补时需按原文标点拆到相邻镜。`)
        }
        persistIntentPlan(skeleton, plan)
        finishStepRun(runId, { status: 'passed', issues, output: { intent: plan.intent, tags: plan.tags } })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        finishStepRun(runId, { status: 'failed', issues: [message] })
        persistState(row.id, state, { status: 'failed', errorMsg: `意图计划失败：${message}` })
        return false
      }
    }
    seenCharacterIds.push(...skeletonCharacterIds(skeleton))
  }
  const silentEntries = buildSilentRunEntries(skeletons, styleText, params.narrationForm)
  const silentGateRunId = startStepRun(runStepInput(row, 'shot-intent-plan', 'episode', 'silent-run-gate', {
    shots: silentEntries.length,
  }))
  const silentIssues = validateSilentRuns(silentEntries, params.maxSilentRun, params.silentShotSeconds)
  if (silentIssues.length) {
    finishStepRun(silentGateRunId, { status: 'failed', issues: silentIssues })
    persistState(row.id, state, {
      status: 'failed',
      errorMsg: `连续无声门禁未通过：${silentIssues.join('；')}`,
    })
    return false
  }
  finishStepRun(silentGateRunId, { status: 'passed' })
  setCurrentStep(row.id, 'shot-repair')
  persistState(row.id, state, {
    status: 'running',
    stage: 'repair',
    errorMsg: null,
  })
  logTaskSuccess('StoryboardPipeline', 'intent-plan-stage-done', {
    jobId: row.id,
    shots: skeletons.length,
  })
  return true
}

export async function runRepairStage(
  row: PipelineJobRow,
  state: PipelineState,
  runners: Required<Pick<PipelineRunners, 'repair'>>,
) {
  const episode = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, row.episodeId))
    .get()
  if (!episode) throw new Error('剧集不存在')
  const script = String(episode.scriptContent || episode.content || '')
  const novelContent = String(episode.content || '')
  const hasSeparateNovel = Boolean(novelContent.trim()) && novelContent.trim() !== script.trim()
  const params = runParameters(row)
  const autoSkipAfter = Math.max(0, Number(params.autoSkipAfterAttempts || 0))
  const maxAttempts = autoSkipAfter > 0
    ? Math.min(params.shotMaxAttempts, autoSkipAfter)
    : params.shotMaxAttempts
  const splitPresetKey = params.splitPresetKey && params.splitPresetKey !== 'inherit'
    ? params.splitPresetKey
    : (episode.breakdownMethod || null)
  const schemeMaxSeconds = getMaxSegmentSeconds(splitPresetKey)
  const styleText = await projectStyleText(row.dramaId)
  if (!state.storyboardsCleared) {
    if (!state.scope) clearEpisodeStoryboards(row.episodeId)
    state.storyboardsCleared = true
    persistState(row.id, state, { status: 'running', stage: 'repair' })
    emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
  }

  const skeletons = skeletonShots(row.id)
  const openingShotNumber = skeletons[0]?.storyboardNumber
  const gateEntries = buildSilentRunEntries(skeletons, styleText, params.narrationForm)
  const gateIssues = validateSilentRuns(gateEntries, params.maxSilentRun, params.silentShotSeconds)
  if (gateIssues.length) {
    persistState(row.id, state, {
      status: 'failed',
      errorMsg: `连续无声门禁未通过，需要重新拆分：${gateIssues.join('；')}`,
    })
    logTaskError('StoryboardPipeline', 'silent-run-gate-failed', {
      jobId: row.id,
      episodeId: row.episodeId,
      issues: gateIssues,
    })
    return false
  }
  for (const skeleton of skeletons) {
    if (['validated', 'skipped'].includes(skeleton.status)) continue
    const fresh = getJobRow(row.id)
    if (fresh?.pauseRequested) {
      persistState(row.id, state, { status: 'interrupted', errorMsg: '已暂停，可继续', finishedAt: null })
      return false
    }
    if (wallClockExceeded(row, params)) {
      persistState(row.id, state, { status: 'interrupted', errorMsg: budgetMessage(params), finishedAt: null })
      return false
    }
    persistState(row.id, state, {
      status: 'running',
      stage: 'repair',
      currentShotNumber: skeleton.storyboardNumber,
      errorMsg: null,
    })
    const sceneText = findSceneTextForExcerpt(script, skeleton.sourceExcerpt)
    const novelSceneText = hasSeparateNovel ? findNovelSceneText(novelContent, skeleton.sourceExcerpt) : ''
    const previousCharacterIds = skeletons
      .filter(item => item.storyboardNumber < skeleton.storyboardNumber)
      .flatMap(item => skeletonCharacterIds(item))
    const skeletonIntentPlan = ensureSkeletonIntentPlan(
      skeleton,
      styleText,
      previousCharacterIds,
      skeleton.storyboardNumber === openingShotNumber,
      params.narrationForm,
    )
    let attempt = skeleton.attempts || 0
    let lastIssues: string[] = []
    let passed = false

    // 人工已修过的镜头：先校验现有成稿
    if (skeleton.status === 'manual' && skeleton.storyboardId) {
      const existing = db.select().from(schema.storyboards)
        .where(eq(schema.storyboards.id, skeleton.storyboardId))
        .get()
      if (existing && !existing.deletedAt) {
        const previous = repairPreviousStoryboards(row, state, skeleton).slice(-1)[0]
        const validation = validateRepairedShot({
          sourceExcerpt: skeleton.sourceExcerpt,
          planSpeechSegments: skeletonSpeechSegments(skeleton),
          intentPlan: skeletonIntentPlan,
          maxAllowedSeconds: schemeMaxSeconds,
          expectedActionStart: skeleton.actionStart,
          expectedActionEnd: skeleton.actionEnd,
          expectedShotType: skeleton.shotType,
          description: existing.description,
          videoPrompt: existing.videoPrompt,
          characterIds: storyboardCharacterIds(existing.id),
          duration: existing.duration,
          sceneId: existing.sceneId,
          shotLabel: `第 ${skeleton.storyboardNumber} 镜`,
          previous: previous ? {
            storyboardNumber: previous.storyboardNumber,
            sceneId: previous.sceneId,
            videoPrompt: previous.videoPrompt,
            transition: previous.transition,
            characterIds: storyboardCharacterIds(previous.id),
          } : null,
          transition: existing.transition,
        })
        const manualValidateRun = startStepRun(runStepInput(row, 'shot-validate', 'shot', `shot-${skeleton.storyboardNumber}`, {
          manual: true,
          attempt: 0,
        }))
        if (!validation.errors.length) {
          finishStepRun(manualValidateRun, { status: 'passed', issues: validation.warnings, output: { manual: true } })
          markSkeletonValidated(row, skeleton, validation.warnings)
          passed = true
        } else {
          finishStepRun(manualValidateRun, { status: 'failed', issues: validation.errors, output: { manual: true } })
          lastIssues = validation.errors
          attempt = 0
          db.update(schema.storyboardSkeletons).set({
            status: 'repairing',
            attempts: 0,
            issuesJson: JSON.stringify(lastIssues),
            updatedAt: now(),
          }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
        }
      }
    }

    while (!passed && attempt < maxAttempts) {
      if (wallClockExceeded(row, params)) {
        persistState(row.id, state, { status: 'interrupted', errorMsg: budgetMessage(params), finishedAt: null })
        return false
      }
      const current = db.select().from(schema.storyboardSkeletons)
        .where(eq(schema.storyboardSkeletons.id, skeleton.id))
        .get()!
      const currentIntentPlan = intentPlanFromSkeleton(current) || skeletonIntentPlan
      const previousShots = repairPreviousStoryboards(row, state, skeleton).map(previousShotPayload)
      const nextDrafts = skeletons
        .filter(item => item.storyboardNumber > skeleton.storyboardNumber && item.status === 'draft')
        .slice(0, 2)
        .map(skeletonPayload)
      const knowledgeIds = stepKnowledgeIds(row, 'shot-repair')
      const requestContext = pipelineContext({
        episodeId: row.episodeId,
        dramaId: row.dramaId,
        modelOverride: row.model || undefined,
        textConfigId: row.configId || undefined,
        pipelineJobId: row.id,
        pipelineStage: 'repair',
        pipelineStepKey: 'shot-repair',
        pipelineSegmentSplit: Boolean(state.scope),
        ...(knowledgeIds.length ? { pipelineKnowledgeIds: knowledgeIds } : {}),
        ...(splitPresetKey ? { pipelineBreakdownMethod: splitPresetKey } : {}),
        pipelineShotNumber: skeleton.storyboardNumber,
        pipelineSkeleton: skeletonPayload(current),
        pipelinePreviousShots: previousShots,
        pipelineNextDrafts: nextDrafts,
        pipelineSceneText: sceneText,
        pipelineNovelSceneText: novelSceneText,
        pipelineIssues: lastIssues,
      })
      const repairRunId = startStepRun(runStepInput(row, 'shot-repair', 'shot', `shot-${skeleton.storyboardNumber}`, {
        attempt: attempt + 1,
        maxAttempts,
        issues: lastIssues,
        sceneTextChars: nonWsLength(sceneText),
        previousShots: previousShots.length,
        nextDrafts: nextDrafts.length,
      }))
      let runnerError: string | null = null
      try {
        logTaskProgress('StoryboardPipeline', 'shot-repair-start', {
          jobId: row.id,
          shot: skeleton.storyboardNumber,
          attempt: attempt + 1,
          issues: lastIssues.length,
        })
        await runners.repair({
          jobId: row.id,
          episodeId: row.episodeId,
          dramaId: row.dramaId,
          skeleton: current,
          previousShots,
          nextDrafts,
          sceneText,
          novelSceneText,
          issues: lastIssues,
          attempt,
          requestContext,
        })
      } catch (error) {
        runnerError = `修补调用失败：${error instanceof Error ? error.message : String(error)}`
        lastIssues = [runnerError]
        finishStepRun(repairRunId, { status: 'failed', issues: [runnerError] })
      }

      const latestSkeleton = db.select().from(schema.storyboardSkeletons)
        .where(eq(schema.storyboardSkeletons.id, skeleton.id))
        .get()
      const saveAttempted = (latestSkeleton?.attempts || 0) > (current.attempts || 0)
      if (!saveAttempted) {
        lastIssues = [...lastIssues, `第 ${skeleton.storyboardNumber} 镜本轮没有执行保存。`]
        finishStepRun(repairRunId, { status: 'failed', issues: lastIssues })
        attempt += 1
        db.update(schema.storyboardSkeletons).set({
          attempts: attempt,
          issuesJson: JSON.stringify(lastIssues),
          updatedAt: now(),
        }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
        if (attempt < maxAttempts) {
          logTaskWarn('StoryboardPipeline', 'shot-repair-retry', {
            jobId: row.id,
            shot: skeleton.storyboardNumber,
            nextAttempt: attempt + 1,
            issues: lastIssues.join('；'),
          })
        }
        continue
      }

      const storyboard = liveStoryboards(row.episodeId)
        .find(item => item.storyboardNumber === skeleton.storyboardNumber)
      finishStepRun(repairRunId, {
        status: storyboard ? 'passed' : 'failed',
        issues: storyboard ? [] : lastIssues,
        output: { saved: Boolean(storyboard), attempt: attempt + 1 },
      })
      if (!storyboard) {
        lastIssues = [...lastIssues, `第 ${skeleton.storyboardNumber} 镜没有保存成稿。`]
      } else {
        const previous = repairPreviousStoryboards(row, state, skeleton).slice(-1)[0]
        const validation = validateRepairedShot({
          sourceExcerpt: skeleton.sourceExcerpt,
          planSpeechSegments: skeletonSpeechSegments(skeleton),
          intentPlan: currentIntentPlan,
          maxAllowedSeconds: schemeMaxSeconds,
          expectedActionStart: skeleton.actionStart,
          expectedActionEnd: skeleton.actionEnd,
          expectedShotType: skeleton.shotType,
          description: storyboard.description,
          videoPrompt: storyboard.videoPrompt,
          characterIds: storyboardCharacterIds(storyboard.id),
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
        const validateRunId = startStepRun(runStepInput(row, 'shot-validate', 'shot', `shot-${skeleton.storyboardNumber}`, {
          attempt: attempt + 1,
          duration: storyboard.duration,
        }))
        if (!validation.errors.length) {
          finishStepRun(validateRunId, {
            status: 'passed',
            issues: validation.warnings,
            output: { warnings: validation.warnings.length, attempt: attempt + 1 },
          })
          markSkeletonValidated(row, skeleton, validation.warnings)
          passed = true
          break
        }
        finishStepRun(validateRunId, {
          status: 'failed',
          issues: validation.errors,
          output: { errors: validation.errors.length, attempt: attempt + 1 },
        })
        lastIssues = validation.errors
        db.update(schema.storyboardSkeletons).set({
          status: 'repairing',
          issuesJson: JSON.stringify(lastIssues),
          updatedAt: now(),
        }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
      }
      attempt += 1
      db.update(schema.storyboardSkeletons).set({
        attempts: attempt,
        updatedAt: now(),
      }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
      if (attempt < maxAttempts) {
        logTaskWarn('StoryboardPipeline', 'shot-repair-retry', {
          jobId: row.id,
          shot: skeleton.storyboardNumber,
          nextAttempt: attempt + 1,
          issues: lastIssues.join('；'),
        })
      }
    }

    if (!passed) {
      if (autoSkipAfter > 0) {
        markSkeletonSkipped(
          row,
          skeleton,
          lastIssues,
          `自动跳过：连续 ${maxAttempts} 次修补未通过（阈值 ${autoSkipAfter} 次）。`,
        )
        persistState(row.id, state, {
          status: 'running',
          stage: 'repair',
          failedShots: 0,
          currentShotNumber: null,
          errorMsg: null,
        })
        continue
      }
      db.update(schema.storyboardSkeletons).set({
        status: 'manual',
        issuesJson: JSON.stringify(lastIssues),
        updatedAt: now(),
      }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
      persistState(row.id, state, {
        status: 'failed',
        failedShots: 1,
        currentShotNumber: skeleton.storyboardNumber,
        errorMsg: `第 ${skeleton.storyboardNumber} 镜连续 ${maxAttempts} 次修补仍未通过，已停下等待人工。${lastIssues.join('；')}`,
      })
      logTaskError('StoryboardPipeline', 'shot-manual', {
        jobId: row.id,
        shot: skeleton.storyboardNumber,
        issues: lastIssues.join('；'),
      })
      emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
      return false
    }
  }

  const updated = skeletonShots(row.id)
  persistState(row.id, state, {
    status: 'running',
    stage: 'sound',
    totalShots: updated.length,
    repairedShots: updated.filter(item => ['repaired', 'validated'].includes(item.status)).length,
    validatedShots: updated.filter(item => item.status === 'validated').length,
    failedShots: 0,
    currentShotNumber: null,
    soundStatus: 'running',
    errorMsg: null,
  })
  logTaskSuccess('StoryboardPipeline', 'repair-stage-done', {
    jobId: row.id,
    shots: updated.length,
  })
  emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
  return true
}

function markSkeletonValidated(row: PipelineJobRow, skeleton: SkeletonRow, warnings: string[]) {  const ts = now()
  db.update(schema.storyboardSkeletons).set({
    status: 'validated',
    issuesJson: warnings.length ? JSON.stringify(warnings) : null,
    updatedAt: ts,
  }).where(eq(schema.storyboardSkeletons.id, skeleton.id)).run()
  const updated = skeletonShots(row.id)
  db.update(schema.storyboardPipelineJobs).set({
    repairedShots: updated.filter(item => ['repaired', 'validated'].includes(item.status)).length,
    validatedShots: updated.filter(item => item.status === 'validated').length,
    errorMsg: null,
    updatedAt: ts,
  }).where(eq(schema.storyboardPipelineJobs.id, row.id)).run()
  logTaskSuccess('StoryboardPipeline', 'shot-validated', {
    jobId: row.id,
    shot: skeleton.storyboardNumber,
    warnings: warnings.length,
  })
}

export async function runSoundStage(
  row: PipelineJobRow,
  state: PipelineState,
  runners: Required<Pick<PipelineRunners, 'sound'>>,
) {
  const shots = liveStoryboards(row.episodeId).filter(item => !item.transitionKind)
  if (!shots.length) throw new Error('没有可设计声音的普通分镜')
  const params = runParameters(row)
  const episode = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, row.episodeId))
    .get()
  const splitPresetKey = params.splitPresetKey && params.splitPresetKey !== 'inherit'
    ? params.splitPresetKey
    : (episode?.breakdownMethod || null)
  const intentByShot = new Map(skeletonShots(row.id).map(item => [item.storyboardNumber, item.intentType]))
  const shotsPayload = shots.map(shot => ({
    shot_number: shot.storyboardNumber,
    storyboard_id: shot.id,
    scene_id: shot.sceneId,
    location: shot.location || '',
    time: shot.time || '',
    duration: shot.duration || 0,
    transition: shot.transition || 'cut',
    description: shot.description || '',
    has_dialogue: Boolean(String(shot.description || '').match(/「[^」]+」/)),
    intent_type: intentByShot.get(shot.storyboardNumber) || '',
    sound_effect: shot.soundEffect || '',
  }))
  const knowledgeIds = stepKnowledgeIds(row, 'sound-design')
  const requestContext = pipelineContext({
    episodeId: row.episodeId,
    dramaId: row.dramaId,
    modelOverride: row.model || undefined,
    textConfigId: row.configId || undefined,
    pipelineJobId: row.id,
    pipelineStage: 'sound',
    pipelineStepKey: 'sound-design',
    ...(knowledgeIds.length ? { pipelineKnowledgeIds: knowledgeIds } : {}),
    ...(splitPresetKey ? { pipelineBreakdownMethod: splitPresetKey } : {}),
  })
  setCurrentStep(row.id, 'sound-design')
  let lastError = ''
  for (let attempt = 1; attempt <= params.soundMaxAttempts; attempt += 1) {
    if (wallClockExceeded(row, params)) throw new Error(budgetMessage(params))
    const soundRunId = startStepRun(runStepInput(row, 'sound-design', 'episode', 'episode', {
      shots: shots.length,
      attempt,
      maxAttempts: params.soundMaxAttempts,
    }))
    let validateRunId = 0
    try {
      await runners.sound({
        jobId: row.id,
        episodeId: row.episodeId,
        dramaId: row.dramaId,
        shots: shotsPayload,
        requestContext,
      })
      const plan = db.select().from(schema.soundPlans)
        .where(eq(schema.soundPlans.episodeId, row.episodeId))
        .orderBy(desc(schema.soundPlans.id))
        .limit(1)
        .get()
      if (!plan) throw new Error('声音设计没有保存任何声音计划')
      const cues = db.select().from(schema.soundCues)
        .where(eq(schema.soundCues.planId, plan.id))
        .all()
      if (!cues.length) throw new Error('声音计划没有声音线索')
      const units = new Set(cues.map(cue => cue.unitKey)).size
      validateRunId = startStepRun(runStepInput(row, 'sound-validate', 'episode', 'episode', {
        planId: plan.id,
        cues: cues.length,
        units,
        attempt,
      }))
      finishStepRun(validateRunId, {
        status: 'passed',
        output: { planId: plan.id, cues: cues.length, units, attempt },
      })
      finishStepRun(soundRunId, {
        status: 'passed',
        output: { planId: plan.id, cues: cues.length, units, attempt },
      })
      state.soundPlanId = plan.id
      persistState(row.id, state, {
        status: 'done',
        stage: 'sound',
        soundStatus: 'done',
        soundUnits: units,
        errorMsg: null,
        finishedAt: now(),
      })
      const finalizeRunId = startStepRun(runStepInput(row, 'finalize', 'episode', 'episode', {
        planId: plan.id,
        soundUnits: units,
        cues: cues.length,
      }))
      finishStepRun(finalizeRunId, {
        status: 'passed',
        output: { planId: plan.id, soundUnits: units, shots: shots.length },
      })
      setCurrentStep(row.id, null)
      logTaskSuccess('StoryboardPipeline', 'done', {
        jobId: row.id,
        episodeId: row.episodeId,
        shots: shots.length,
        soundUnits: units,
        cues: cues.length,
        attempt,
      })
      emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
      return
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      finishStepRun(soundRunId, { status: 'failed', issues: [lastError] })
      if (validateRunId) finishStepRun(validateRunId, { status: 'failed', issues: [lastError] })
      if (attempt < params.soundMaxAttempts) {
        logTaskWarn('StoryboardPipeline', 'sound-retry', {
          jobId: row.id,
          attempt,
          maxAttempts: params.soundMaxAttempts,
          error: lastError,
        })
        continue
      }
      throw error
    }
  }
}

export function rollbackScopedSplitIfFailed(jobId: number, state: PipelineState): void {
  if (!state.scope || state.segmentCommitted) return
  const latest = getJobRow(jobId)
  if (!latest || latest.status !== 'failed') return
  const removed = rollbackScopedSegmentSplit(latest.episodeId, jobId)
  if (removed) {
    state.scopeRolledBack = true
    persistState(jobId, state, {})
    logTaskWarn('StoryboardPipeline', 'segment-split-rolled-back', {
      jobId,
      segmentKey: state.scope.segmentKey,
      removed,
    })
  }
}
