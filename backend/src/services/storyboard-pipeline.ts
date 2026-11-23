/**
 * 四段式分镜管线
 *
 * 1 预拆：按场次分块产出分镜骨架（逐字原文摘录，不写最终台词/提示词）
 * 2 逐镜修补：严格按镜头顺序，目标骨架 + 前 1-2 镜成稿 + 后 1-2 镜草稿 + 完整场景原文
 * 3 逐镜校验：修补一镜立即校验一镜，通过才进入下一镜；失败同镜最多重试 2 次后停下等人工
 * 4 声音设计：全部普通分镜校验通过后，按场景/剧情声音单元生成跨镜 BGM/环境声/音效/静默
 *
 * 模块化（计划点2）：视图与共享基础层 → pipeline-views；三段消息与默认 Runner → pipeline-prompts；
 * 单镜操作 → pipeline-shot-ops；四阶段引擎与 scope 回滚 → pipeline-stages；互斥集合 → storyboard-pipeline-locks。
 * 本文件保留控制面与编排（创建 / 暂停 / 参数调整 / 续跑 / runStoryboardPipelineJob 调度 / 启动恢复），
 * 并 re-export 全部对外导出，routes / agents / automation 的 import 路径保持不变。
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { logTaskError, logTaskProgress, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
import { emitChange } from './sync-events.js'
import {
  buildRunSnapshot,
  finishStepRun,
  resolveChainForRun,
  resolvePipelineParameters,
  setCurrentStep,
  startStepRun,
  validatePipelineOverrides,
} from './pipeline-chain.js'
import { splitScriptIntoChunks } from './storyboard-split-jobs.js'
import { buildEpisodeSegmentShotMap } from './storyboard-segment-map.js'
import { normalizeSegmentKey } from './script-segments.js'
import { cleanupStagingStoryboards, finalizeScopedSegmentSplit, rollbackScopedSegmentSplit } from './storyboard-segment-split.js'
import { getStoryboardPlanEngine } from './storyboard-v2-config.js'
import { createV3ProductionJob } from './storyboard-v3-production.js'
import { startVideoPromptBatch } from './video-prompts.js'
import { interruptStoryboardAuditForEpisode } from './storyboard-audit-jobs.js'
import { optimizingEpisodes, runningJobs } from './storyboard-pipeline-locks.js'
import {
  chunkStartShot,
  getJobRow,
  getLatestStoryboardPipelineJob,
  getStoryboardPipelineJob,
  getStoryboardPipelineTrace,
  nonWsLength,
  parseJsonObject,
  parseState,
  persistState,
  runParameters,
  runStepInput,
  skeletonShots,
  stepVersion,
  toView,
  type CreatePipelineInput,
  type PipelineChunkRecord,
  type PipelineJobRow,
  type PipelineJobView,
  type PipelineRunners,
  type PipelineSegmentScope,
  type StoryboardPipelineStage,
} from './pipeline-views.js'
import { defaultRepairRunner, defaultSkeletonRunner, defaultSoundRunner } from './pipeline-prompts.js'
import { runIntentPlanStage, runRepairStage, runSkeletonStage, runSoundStage, rollbackScopedSplitIfFailed } from './pipeline-stages.js'

async function ensureRunSnapshot(row: PipelineJobRow): Promise<void> {
  if (row.snapshotJson) return
  try {
    const { chain, overrides } = resolveChainForRun(row.chainKey || 'standard-four-stage', row.dramaId, row.episodeId)
    const parameters = runParameters(row)
    const snapshot = await buildRunSnapshot({
      chain,
      parameters,
      overrides,
      model: row.model,
      configId: row.configId,
    })
    db.update(schema.storyboardPipelineJobs).set({
      snapshotJson: JSON.stringify(snapshot),
      updatedAt: now(),
    }).where(eq(schema.storyboardPipelineJobs.id, row.id)).run()
  } catch (error) {
    logTaskWarn('StoryboardPipeline', 'snapshot-failed', {
      jobId: row.id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

function failRunningStepRuns(jobId: number, message: string): void {
  db.update(schema.pipelineStepRuns).set({
    status: 'failed',
    issuesJson: JSON.stringify([message]),
    finishedAt: now(),
    updatedAt: now(),
  }).where(and(
    eq(schema.pipelineStepRuns.jobId, jobId),
    eq(schema.pipelineStepRuns.status, 'running'),
  )).run()
}

export async function createStoryboardPipelineJob(
  input: CreatePipelineInput,
  options: { autorun?: boolean; runners?: PipelineRunners } = {},
): Promise<{ job: PipelineJobView; alreadyRunning: boolean }> {
  const episodeId = Number(input.episodeId)
  const dramaId = Number(input.dramaId)
  if (!episodeId || !dramaId) throw new Error('需要 drama_id 与 episode_id')
  const episode = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, episodeId))
    .get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  if (episode.dramaId !== dramaId) throw new Error('剧集不属于当前项目')
  const fullScript = String(episode.scriptContent || episode.content || '').trim()
  if (!fullScript) throw new Error('该集还没有剧本，无法拆分分镜')
  if (optimizingEpisodes.has(episodeId)) throw new Error('该集正在优化单镜，请稍后再拆分')

  const active = db.select().from(schema.storyboardPipelineJobs)
    .where(and(
      eq(schema.storyboardPipelineJobs.episodeId, episodeId),
      inArray(schema.storyboardPipelineJobs.status, ['pending', 'running']),
    ))
    .orderBy(desc(schema.storyboardPipelineJobs.id))
    .limit(1)
    .get()
  if (active) return { job: toView(active), alreadyRunning: true }

  // 全局默认 V3：整集与单段都走五层计划→确认→落镜；单段只替换目标场景。
  if (getStoryboardPlanEngine() === 'v3') {
    cleanupStagingStoryboards(episodeId)
    const result = await createV3ProductionJob({
      episodeId,
      dramaId,
      message: input.message,
      replace: true,
      segmentKey: input.segmentKey,
    })
    const v3Row = getJobRow(result.jobId)
    if (!v3Row) throw new Error('V3 拆分完成但读取任务失败')
    try {
      await runSoundStage(v3Row, parseState(v3Row), { sound: defaultSoundRunner })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      db.update(schema.storyboardPipelineJobs).set({
        status: 'failed',
        soundStatus: 'failed',
        errorMsg: `V3 声音设计失败：${message}`,
        updatedAt: now(),
      }).where(eq(schema.storyboardPipelineJobs.id, result.jobId)).run()
      throw new Error(`V3 拆分已落镜，但声音设计失败：${message}`)
    }
    // 提示词批量生成是异步任务；不阻塞拆分返回，前端可轮询 video-prompts-status。
    void startVideoPromptBatch(episodeId, dramaId, {}).catch(error => {
      logTaskWarn('StoryboardV3', 'prompt-batch-failed', {
        episodeId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
    const job = getStoryboardPipelineJob(result.jobId)
    if (!job) throw new Error('V3 拆分完成但读取任务视图失败')
    return { job, alreadyRunning: false }
  }

  // 新任务启动前清掉上一次未完成单段拆分遗留的 staging 分镜；旧场次分镜未被移动。
  cleanupStagingStoryboards(episodeId)

  let scope: PipelineSegmentScope | undefined
  let script = fullScript
  if (input.segmentKey) {
    const segmentKey = normalizeSegmentKey(input.segmentKey)
    const map = buildEpisodeSegmentShotMap(episodeId, fullScript)
    const targetIndex = map.segments.findIndex(segment => segment.key === segmentKey)
    if (targetIndex < 0) throw new Error(`剧本中不存在 ${segmentKey} 段`)
    const orderByKey = new Map(map.segments.map((segment, index) => [segment.key, index]))
    const oldShots = (map.byKey.get(segmentKey) || []).sort((a, b) => a.storyboard_number - b.storyboard_number)
    const preceding = map.shots
      .filter(shot => shot.segment_key && (orderByKey.get(shot.segment_key) ?? targetIndex) < targetIndex)
      .sort((a, b) => a.storyboard_number - b.storyboard_number)
    const previousShot = preceding[preceding.length - 1] || null
    const liveRows = db.select().from(schema.storyboards)
      .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
      .all()
      .filter(row => String(row.status || '') !== 'staging')
    const maxNumber = liveRows.reduce((max, row) => Math.max(max, Number(row.storyboardNumber) || 0), 0)
    let previousStoryboard: PipelineSegmentScope['previousStoryboard'] = null
    if (previousShot?.storyboard_id) {
      const row = liveRows.find(item => item.id === previousShot.storyboard_id)
      if (row) {
        previousStoryboard = {
          id: row.id,
          storyboardNumber: row.storyboardNumber,
          sceneId: row.sceneId,
          location: row.location,
          time: row.time,
          screenLeft: row.screenLeft,
          screenRight: row.screenRight,
          axisSide: row.axisSide,
          landmarkSide: null,
          videoPrompt: row.videoPrompt,
          transition: row.transition,
          characterIds: db.select().from(schema.storyboardCharacters)
            .where(eq(schema.storyboardCharacters.storyboardId, row.id))
            .all()
            .map(link => link.characterId),
        }
      }
    }
    scope = {
      segmentKey,
      shotNumberBase: maxNumber + 1000,
      oldStoryboardIds: oldShots.map(shot => Number(shot.storyboard_id)).filter(Boolean),
      oldStoryboardNumbers: oldShots.map(shot => shot.storyboard_number),
      previousStoryboardNumber: previousStoryboard?.storyboardNumber ?? null,
      previousStoryboard,
    }
    script = map.segments[targetIndex].text
  }

  const chainKey = String(input.chainKey || 'standard-four-stage')
  const chainResolution = resolveChainForRun(chainKey, dramaId, episodeId)
  const mergedOverrides = validatePipelineOverrides({
    parameters: {
      ...(chainResolution.overrides.parameters || {}),
      ...(input.parameters || {}),
    },
    stepToggles: chainResolution.overrides.stepToggles,
    knowledgeRefs: chainResolution.overrides.knowledgeRefs,
  })
  const parameters = resolvePipelineParameters(chainResolution.chain, mergedOverrides)
  // 旁白形态是项目级生产决策：启动时冻结进快照，运行中改项目不影响本次运行
  const drama = db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId)).get()
  parameters.narrationForm = drama?.narrationForm === 'narration' ? 'narration' : 'dialogue'
  const snapshot = await buildRunSnapshot({
    chain: chainResolution.chain,
    parameters,
    overrides: mergedOverrides,
    model: input.model || null,
    configId: input.configId || null,
  }).catch(error => {
    logTaskWarn('StoryboardPipeline', 'snapshot-failed', {
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  })

  await interruptStoryboardAuditForEpisode(episodeId, '重新拆分，检验作废')

  const parts = splitScriptIntoChunks(script, input.budgetChars)
  if (!parts.length) throw new Error('剧本为空，无法拆分分镜')
  const chunks: PipelineChunkRecord[] = parts.map((part, index) => ({
    index,
    label: part.label,
    script: part.script,
    status: 'pending',
    shots: 0,
  }))
  const ts = now()
  const row = db.insert(schema.storyboardPipelineJobs).values({
    episodeId,
    dramaId,
    status: 'pending',
    stage: 'skeleton',
    chainKey: chainResolution.chain.key,
    chainVersion: chainResolution.chain.version,
    parametersJson: JSON.stringify(parameters),
    snapshotJson: snapshot ? JSON.stringify(snapshot) : null,
    currentStepKey: 'prepare',
    runStartedAt: ts,
    message: scope
      ? `单段拆分 ${scope.segmentKey}：${String(input.message || '').trim() || '请拆分目标场次'}`
      : String(input.message || '').trim() || '请按四段式管线拆分本集分镜',
    model: input.model || null,
    configId: input.configId || null,
    stateJson: JSON.stringify({ chunks, ...(scope ? { scope } : {}) }),
    totalShots: 0,
    soundStatus: 'none',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()

  const prepareRun = startStepRun({
    jobId: row.id,
    stepKey: 'prepare',
    stepVersion: stepVersion('prepare'),
    scope: scope ? 'chunk' : 'episode',
    itemKey: scope ? `chunk-0` : 'episode',
    input: { episodeId, dramaId, chunks: chunks.length, chain: chainResolution.chain.key, segmentKey: scope?.segmentKey },
  })
  finishStepRun(prepareRun, {
    status: 'passed',
    output: { chunks: chunks.length, scriptChars: nonWsLength(script), segmentKey: scope?.segmentKey },
  })
  setCurrentStep(row.id, 'skeleton-split')

  logTaskProgress('StoryboardPipeline', 'created', {
    jobId: row.id,
    episodeId,
    chunks: chunks.length,
    scriptChars: nonWsLength(script),
    chain: chainResolution.chain.key,
    parameters,
  })
  if (options.autorun !== false) {
    void runStoryboardPipelineJob(row.id, options.runners).catch(error => {
      logTaskError('StoryboardPipeline', 'run-crashed', {
        jobId: row.id,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }
  return { job: toView(row), alreadyRunning: false }
}

export function pauseStoryboardPipelineJob(jobId: number): PipelineJobView {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (!['pending', 'running'].includes(String(row.status || ''))) throw new Error('当前任务不在进行中，无法暂停')
  db.update(schema.storyboardPipelineJobs)
    .set({ pauseRequested: 1, updatedAt: now() })
    .where(eq(schema.storyboardPipelineJobs.id, jobId))
    .run()
  return toView(getJobRow(jobId)!)
}

export function setStoryboardPipelineAutoSkip(jobId: number, attempts: number): PipelineJobView {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (row.status === 'done') throw new Error('任务已完成，不能再调整自动跳过')
  if (runningJobs.has(jobId)) throw new Error('流水线正在运行，请先暂停后再调整自动跳过')
  const value = Math.max(0, Math.min(10, Math.round(Number(attempts) || 0)))
  const nextParameters = { ...runParameters(row), autoSkipAfterAttempts: value }
  const snapshot = parseJsonObject(row.snapshotJson)
  if (Object.keys(snapshot).length) {
    const snapshotParameters = snapshot.parameters && typeof snapshot.parameters === 'object' && !Array.isArray(snapshot.parameters)
      ? snapshot.parameters as Record<string, unknown>
      : {}
    snapshot.parameters = { ...snapshotParameters, autoSkipAfterAttempts: value }
  }
  db.update(schema.storyboardPipelineJobs).set({
    parametersJson: JSON.stringify(nextParameters),
    ...(Object.keys(snapshot).length ? { snapshotJson: JSON.stringify(snapshot) } : {}),
    updatedAt: now(),
  }).where(eq(schema.storyboardPipelineJobs.id, jobId)).run()
  logTaskProgress('StoryboardPipeline', 'auto-skip-updated', {
    jobId,
    attempts: value,
  })
  return toView(getJobRow(jobId)!)
}

export function setStoryboardPipelineMaxSilentRun(jobId: number, value: number): PipelineJobView {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (row.status === 'done') throw new Error('任务已完成，不能再调整连续无声上限')
  if (runningJobs.has(jobId)) throw new Error('流水线正在运行，请先暂停后再调整连续无声上限')
  const maxSilentRun = Math.max(1, Math.min(4, Math.round(Number(value) || 0)))
  const nextParameters = { ...runParameters(row), maxSilentRun }
  const snapshot = parseJsonObject(row.snapshotJson)
  if (Object.keys(snapshot).length) {
    const snapshotParameters = snapshot.parameters && typeof snapshot.parameters === 'object' && !Array.isArray(snapshot.parameters)
      ? snapshot.parameters as Record<string, unknown>
      : {}
    snapshot.parameters = { ...snapshotParameters, maxSilentRun }
  }
  db.update(schema.storyboardPipelineJobs).set({
    parametersJson: JSON.stringify(nextParameters),
    ...(Object.keys(snapshot).length ? { snapshotJson: JSON.stringify(snapshot) } : {}),
    updatedAt: now(),
  }).where(eq(schema.storyboardPipelineJobs.id, jobId)).run()
  logTaskProgress('StoryboardPipeline', 'max-silent-run-updated', {
    jobId,
    maxSilentRun,
  })
  return toView(getJobRow(jobId)!)
}

export async function resumeStoryboardPipelineJob(
  jobId: number,
  options: { autorun?: boolean; runners?: PipelineRunners } = {},
): Promise<PipelineJobView> {
  const row = getJobRow(jobId)
  if (!row) throw new Error('分镜管线任务不存在')
  if (optimizingEpisodes.has(row.episodeId)) throw new Error('该集正在优化单镜，请稍后再继续流水线')
  if (row.status === 'done') return toView(row)
  if (runningJobs.has(jobId)) return toView(row)
  const state = parseState(row)
  if (state.scope && state.scopeRolledBack) {
    throw new Error('单段拆分失败后已回滚，请重新拆分本段')
  }
  await interruptStoryboardAuditForEpisode(row.episodeId, '重新拆分，检验作废')
  // 失败/中断的预拆块重新开始，并清掉该块半截骨架
  for (const chunk of state.chunks) {
    if (chunk.status === 'running' || chunk.status === 'failed') {
      const shotStart = chunkStartShot(state.chunks, chunk)
      db.delete(schema.storyboardSkeletons)
        .where(and(
          eq(schema.storyboardSkeletons.jobId, jobId),
          eq(schema.storyboardSkeletons.chunkIndex, chunk.index),
        ))
        .run()
      chunk.status = 'pending'
      chunk.shots = 0
      chunk.error = undefined
      chunk.startedAt = undefined
      chunk.finishedAt = undefined
      void shotStart
    }
  }
  // 修补阶段的半截镜头：把 repairing 重置为 draft，已 validated 的保留
  db.update(schema.storyboardSkeletons)
    .set({ status: 'draft', updatedAt: now() })
    .where(and(
      eq(schema.storyboardSkeletons.jobId, jobId),
      eq(schema.storyboardSkeletons.status, 'repairing'),
    ))
    .run()

  persistState(jobId, state, {
    status: 'pending',
    errorMsg: null,
    finishedAt: null,
    currentShotNumber: null,
  })
  db.update(schema.storyboardPipelineJobs)
    .set({ pauseRequested: 0, runStartedAt: now(), updatedAt: now() })
    .where(eq(schema.storyboardPipelineJobs.id, jobId))
    .run()
  logTaskProgress('StoryboardPipeline', 'resume', {
    jobId,
    episodeId: row.episodeId,
    stage: row.stage,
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

export async function runStoryboardPipelineJob(
  jobId: number,
  runners: PipelineRunners = {},
): Promise<void> {
  if (runningJobs.has(jobId)) return
  const initialRow = getJobRow(jobId)
  if (!initialRow || initialRow.status === 'done') return
  if (optimizingEpisodes.has(initialRow.episodeId)) return
  runningJobs.add(jobId)
  try {
    let row = getJobRow(jobId)
    if (!row || row.status === 'done') return
    await ensureRunSnapshot(row)
    row = getJobRow(jobId)!
    const state = parseState(row)
    const resolved: PipelineRunners = {
      skeleton: runners.skeleton || defaultSkeletonRunner,
      repair: runners.repair || defaultRepairRunner,
      sound: runners.sound || defaultSoundRunner,
    }
    persistState(jobId, state, { status: 'running', errorMsg: null })

    let stage = (row.stage || 'skeleton') as StoryboardPipelineStage
    if (stage === 'skeleton') {
      setCurrentStep(jobId, 'skeleton-split')
      const ok = await runSkeletonStage(row, state, resolved as any)
      if (!ok) return
      stage = 'intent'
      const next = getJobRow(jobId)
      if (!next) return
      row = next
    }
    if (stage === 'intent') {
      const ok = await runIntentPlanStage(row, state)
      if (!ok) return
      stage = 'repair'
      const next = getJobRow(jobId)
      if (!next) return
      row = next
    }
    if (stage === 'repair') {
      setCurrentStep(jobId, 'shot-repair')
      const ok = await runRepairStage(row, state, resolved as any)
      if (!ok) return
      if (state.scope) {
        const finalizeRunId = startStepRun(runStepInput(row, 'finalize', 'episode', `segment-${state.scope.segmentKey}`, {
          segmentKey: state.scope.segmentKey,
        }))
        let mergedCommitted = false
        try {
          const merged = finalizeScopedSegmentSplit(row.episodeId, jobId, state.scope)
          mergedCommitted = true
          state.segmentCommitted = true
          finishStepRun(finalizeRunId, { status: 'passed', output: merged })
          const updated = skeletonShots(jobId)
          persistState(jobId, state, {
            status: 'running',
            stage: 'sound',
            soundStatus: 'running',
            soundUnits: 0,
            totalShots: updated.length,
            validatedShots: updated.filter(item => item.status === 'validated').length,
            failedShots: 0,
            currentShotNumber: null,
            errorMsg: null,
            finishedAt: null,
          })
          logTaskSuccess('StoryboardPipeline', 'segment-split-finalized', {
            jobId,
            episodeId: row.episodeId,
            ...merged,
          })
          emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          finishStepRun(finalizeRunId, { status: 'failed', issues: [message] })
          // finalize 事务提交后再失败（如状态写入异常）不能删已合并的新分镜
          if (!mergedCommitted) {
            rollbackScopedSegmentSplit(row.episodeId, jobId)
            state.scopeRolledBack = true
          }
          persistState(jobId, state, {
            status: 'failed',
            errorMsg: `单段拆分合并${mergedCommitted ? '后收尾' : ''}失败：${message}`,
          })
          logTaskError('StoryboardPipeline', 'segment-split-merge-failed', { jobId, error: message })
          emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
          return
        }
      }
      stage = 'sound'
      const next = getJobRow(jobId)
      if (!next) return
      row = next
    }
    if (stage === 'sound') {
      try {
        setCurrentStep(jobId, 'sound-design')
        persistState(jobId, state, { status: 'running', stage: 'sound', soundStatus: 'running', errorMsg: null })
        await runSoundStage(row, state, resolved as any)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        persistState(jobId, state, {
          status: 'failed',
          soundStatus: 'failed',
          errorMsg: `声音设计失败：${message}`,
        })
        logTaskError('StoryboardPipeline', 'sound-failed', { jobId, error: message })
        emitChange({ method: 'POST', path: `/api/v1/episodes/${row.episodeId}`, source: 'pipeline' })
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const budgetExceeded = message.includes('墙钟预算')
    const latest = getJobRow(jobId)
    if (latest && latest.status !== 'done') {
      db.update(schema.storyboardPipelineJobs).set({
        status: budgetExceeded ? 'interrupted' : 'failed',
        errorMsg: budgetExceeded ? message : `分镜管线异常终止：${message}`,
        updatedAt: now(),
      }).where(eq(schema.storyboardPipelineJobs.id, jobId)).run()
      if (!budgetExceeded) rollbackScopedSplitIfFailed(jobId, parseState(latest))
    }
    failRunningStepRuns(jobId, message)
    logTaskError('StoryboardPipeline', 'job-crashed', { jobId, error: message })
  } finally {
    runningJobs.delete(jobId)
  }
}

/** 启动恢复：上次进程退出时未完成的管线标记为中断，可继续 */
export function markInterruptedStoryboardPipelines(): number {
  const ts = now()
  db.update(schema.pipelineStepRuns).set({
    status: 'failed',
    issuesJson: JSON.stringify(['应用退出导致步骤中断']),
    finishedAt: ts,
    updatedAt: ts,
  }).where(eq(schema.pipelineStepRuns.status, 'running')).run()
  const result = db.update(schema.storyboardPipelineJobs).set({
    status: 'interrupted',
    errorMsg: '应用退出导致分镜管线中断，可继续',
    updatedAt: ts,
  }).where(inArray(schema.storyboardPipelineJobs.status, ['pending', 'running'])).run()
  return Number(result.changes || 0)
}

export { getLatestStoryboardPipelineJob, getStoryboardPipelineJob, getStoryboardPipelineTrace }

export type {
  CreatePipelineInput,
  PipelineChunkRecord,
  PipelineJobRow,
  PipelineJobView,
  PipelineRunners,
  PipelineSegmentScope,
  PipelineShotView,
  PipelineState,
  RepairRunner,
  RepairRunnerInput,
  SkeletonRow,
  SkeletonRunner,
  SkeletonRunnerInput,
  SoundRunner,
  SoundRunnerInput,
  StoryboardPipelineStage,
  StoryboardPipelineStatus,
} from './pipeline-views.js'

export {
  optimizeStoryboardShot,
  revalidateSkippedStoryboardPipelineShots,
  rerunStoryboardPipelineSound,
  skipStoryboardPipelineShot,
} from './pipeline-shot-ops.js'

export type { OptimizeStoryboardShotResult } from './pipeline-shot-ops.js'
