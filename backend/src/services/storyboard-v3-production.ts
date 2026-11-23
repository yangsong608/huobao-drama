/** V3 生产入口：整集生成五层计划 → 门禁 → 确认 → 落镜 → 生成兼容管线任务视图。 */
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { createPlanDocumentForEpisode, confirmPlanDocument } from './storyboard-plan-document.js'
import { applyPlanDocument } from './storyboard-plan-apply.js'
import { getApprovedDirectorPlan } from './director-plan.js'
import { interruptStoryboardAuditForEpisode } from './storyboard-audit-jobs.js'
import { flattenPlanIssues } from './storyboard-plan-document.js'
import { logTaskError, logTaskSuccess } from '../utils/task-logger.js'
import { normalizeSegmentKey, parseScriptSegments } from './script-segments.js'
import { buildEpisodeSegmentShotMap } from './storyboard-segment-map.js'
import {
  finalizeScopedSegmentSplit,
  rollbackScopedSegmentSplit,
  type SegmentStageScope,
} from './storyboard-segment-split.js'

export interface V3ProductionResult {
  jobId: number
  planId: number
  planVersion: number
  storyboards: number
  deleted: number
}

function segmentSceneIds(episodeId: number, segmentKey: string, script: string): number[] {
  const segments = parseScriptSegments(script)
  const target = segments.find(segment => normalizeSegmentKey(segment.key) === segmentKey)
  if (!target) throw new Error(`剧本中不存在 ${segmentKey} 段`)
  const rows = db.select({
    sceneId: schema.episodeScenes.sceneId,
    location: schema.scenes.location,
    time: schema.scenes.time,
  })
    .from(schema.episodeScenes)
    .innerJoin(schema.scenes, eq(schema.scenes.id, schema.episodeScenes.sceneId))
    .where(eq(schema.episodeScenes.episodeId, episodeId))
    .all()
  const location = String(target.location || '').trim()
  const time = String(target.time || '').trim()
  let matched = rows.filter(row =>
    (!location || String(row.location || '').trim() === location)
    && (!time || String(row.time || '').trim() === time),
  )
  if (!matched.length && location) {
    matched = rows.filter(row => String(row.location || '').trim() === location)
  }
  if (!matched.length) {
    matched = rows.filter(row => {
      const place = String(row.location || '').trim()
      return Boolean(place) && (target.header.includes(place) || target.body.includes(place))
    })
  }
  const ids = [...new Set(matched.map(row => Number(row.sceneId)).filter(Number.isFinite))]
  if (!ids.length) throw new Error(`${segmentKey} 段没有匹配到项目场景，无法按 D1 落镜`)
  return ids
}

function speechSegmentsForShot(document: any, shot: any) {
  const beats = new Map(document.layers.beatSheet.beats.map((beat: any) => [beat.beatId, beat]))
  return shot.beatIds
    .map((beatId: string) => beats.get(beatId))
    .filter((beat: any) => beat?.kind === 'dialogue')
    .map((beat: any, index: number) => ({
      speaker: beat.speaker,
      text: beat.dialogueText || beat.text,
      sourceQuote: beat.text,
      order: index + 1,
      ...(beat.os ? { os: true, osCue: beat.osCue || '' } : {}),
    }))
}

export async function createV3ProductionJob(input: {
  episodeId: number
  dramaId: number
  message?: string
  replace?: boolean
  segmentKey?: string
}): Promise<V3ProductionResult> {
  const episodeId = Number(input.episodeId)
  const dramaId = Number(input.dramaId)
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  if (episode.dramaId !== dramaId) throw new Error('剧集不属于当前项目')
  if (!getApprovedDirectorPlan(episodeId, 'production')) {
    throw new Error('V3 分镜前必须先预览并批准 D1 镜头导演预演')
  }

  const fullScript = String(episode.scriptContent || episode.content || '').trim()
  const segmentKey = input.segmentKey ? normalizeSegmentKey(input.segmentKey) : ''
  const scopeSceneIds = segmentKey ? segmentSceneIds(episodeId, segmentKey, fullScript) : []
  const view = await createPlanDocumentForEpisode({ episodeId })
  if (!view.document.gates.combined.passed) {
    const first = flattenPlanIssues(view.document).find(issue => issue.severity === 'error')
    throw new Error(first ? `V3 计划门禁未通过：${first.ruleId} ${first.message}` : 'V3 计划门禁未通过')
  }
  const confirmed = confirmPlanDocument(view.id)

  await interruptStoryboardAuditForEpisode(episodeId, '重新拆分，检验作废')
  const ts = now()
  const doc = confirmed.document
  const scopedShotIds = new Set(scopeSceneIds)
  const shots = scopedShotIds.size
    ? doc.layers.shotPlan.shots.filter(shot => shot.sceneId != null && scopedShotIds.has(shot.sceneId))
    : doc.layers.shotPlan.shots
  if (!shots.length) throw new Error(`${segmentKey || '目标段'} 没有匹配到 V3 镜头，无法落镜`)
  const liveRows = db.select({
    id: schema.storyboards.id,
    sceneId: schema.storyboards.sceneId,
    number: schema.storyboards.storyboardNumber,
    status: schema.storyboards.status,
  })
    .from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
    .all()
    .filter(row => String(row.status || '') !== 'staging')
  const oldRows = scopedShotIds.size
    ? liveRows.filter(row => row.sceneId != null && scopedShotIds.has(row.sceneId))
    : []
  const maxNumber = liveRows.reduce((max, row) => Math.max(max, Number(row.number) || 0), 0)
  let previousStoryboardNumber = 0
  if (segmentKey) {
    const map = buildEpisodeSegmentShotMap(episodeId, fullScript)
    const targetIndex = map.segments.findIndex(segment => normalizeSegmentKey(segment.key) === segmentKey)
    const orderByKey = new Map(map.segments.map((segment, index) => [normalizeSegmentKey(segment.key), index]))
    const preceding = map.shots
      .filter(shot => shot.segment_key && (orderByKey.get(normalizeSegmentKey(shot.segment_key)) ?? targetIndex) < targetIndex)
      .sort((left, right) => left.storyboard_number - right.storyboard_number)
    previousStoryboardNumber = preceding[preceding.length - 1]?.storyboard_number || 0
  }
  const scope: SegmentStageScope | null = segmentKey
    ? {
        segmentKey,
        shotNumberBase: maxNumber + 1000,
        oldStoryboardIds: oldRows.map(row => row.id),
        oldStoryboardNumbers: oldRows.map(row => row.number),
        previousStoryboardNumber,
      }
    : null
  const editorialById = new Map(doc.layers.editorialPlan!.shots.map(shot => [shot.shotId, shot]))
  const characters = db.select({ id: schema.characters.id, name: schema.characters.name })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const characterIdByName = new Map(characters.map(item => [item.name, item.id]))
  const props = db.select({ id: schema.props.id, name: schema.props.name })
    .from(schema.props)
    .where(and(eq(schema.props.dramaId, dramaId), isNull(schema.props.deletedAt)))
    .all()
  const propIdByName = new Map(props.map(item => [item.name, item.id]))
  const job = db.insert(schema.storyboardPipelineJobs).values({
    episodeId,
    dramaId,
    status: 'running',
    stage: 'sound',
    chainKey: 'v3-five-layer',
    chainVersion: '1',
    parametersJson: JSON.stringify({
      planner: 'v3',
      planId: confirmed.id,
      planVersion: confirmed.version,
      replace: input.replace !== false,
      ...(segmentKey ? { segmentKey, scopeSceneIds } : {}),
    }),
    snapshotJson: null,
    currentStepKey: 'v3-apply',
    runStartedAt: ts,
    message: String(input.message || '').trim() || (segmentKey ? `V3 单段拆分 ${segmentKey}` : 'V3 五层计划拆分本集分镜'),
    stateJson: JSON.stringify({
      chunks: [{ index: 0, label: segmentKey ? `V3 ${segmentKey}` : 'V3 整集', script: '', status: 'pending', shots: 0 }],
      ...(scope ? { scope } : {}),
    }),
    totalShots: shots.length,
    soundStatus: 'none',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()

  try {
    const applied = applyPlanDocument(confirmed.id, scope
      ? {
          replace: false,
          scopeSceneIds,
          numberBase: scope.shotNumberBase,
        }
      : { replace: input.replace !== false })
    const rows: Array<typeof schema.storyboardSkeletons.$inferInsert> = shots.map((shot, index) => {
      const editorial = editorialById.get(shot.shotId)
      const characterIds = [...new Set([
        ...shot.castOnScreen,
        ...shot.speakers,
        ...(shot.listener ? [shot.listener] : []),
      ].map(name => characterIdByName.get(name)).filter((id): id is number => typeof id === 'number'))]
      const propIds = [...new Set(shot.props.map(name => propIdByName.get(name)).filter((id): id is number => typeof id === 'number'))]
      return {
        jobId: job.id,
        episodeId,
        dramaId,
        chunkIndex: 0,
        storyboardNumber: scope ? scope.shotNumberBase + index : index + 1,
        sceneId: shot.sceneId,
        title: shot.shotId,
        location: shot.sceneLabel,
        time: doc.layers.beatSheet.scenes.find(scene => scene.label === shot.sceneLabel)?.time || null,
        characterIds: JSON.stringify(characterIds),
        propIds: JSON.stringify(propIds),
        duration: Math.max(1, Math.round(editorial?.durationSeconds || shot.durationIntent)),
        transition: editorial?.transitionIn || 'cut',
        continuity: shot.blockingEnd,
        actionStart: shot.blockingStart,
        actionEnd: shot.blockingEnd,
        coverageType: shot.function,
        shotType: shot.function,
        subject: shot.subject,
        planUnitId: shot.shotId,
        speechSegmentsJson: JSON.stringify(speechSegmentsForShot(doc, shot)),
        screenLeft: shot.screenLeft,
        screenRight: shot.screenRight,
        axisSide: shot.axisSide,
        planVersion: 3,
        actionSummary: shot.reason || shot.sourceExcerpt.slice(0, 80),
        sourceExcerpt: shot.sourceExcerpt,
        status: 'validated',
        storyboardId: applied.storyboardIds[index],
        attempts: 0,
        createdAt: ts,
        updatedAt: ts,
      }
    })
    if (rows.length) db.insert(schema.storyboardSkeletons).values(rows).run()
    if (scope) finalizeScopedSegmentSplit(episodeId, job.id, scope)
    db.update(schema.storyboardPipelineJobs).set({
      status: 'done',
      stage: 'sound',
      currentStepKey: null,
      totalShots: shots.length,
      validatedShots: shots.length,
      soundStatus: 'none',
      finishedAt: ts,
      updatedAt: ts,
      stateJson: JSON.stringify({
        chunks: [{ index: 0, label: segmentKey ? `V3 ${segmentKey}` : 'V3 整集', script: '', status: 'done', shots: shots.length }],
        ...(scope ? { scope, segmentCommitted: true } : {}),
      }),
    }).where(eq(schema.storyboardPipelineJobs.id, job.id)).run()
    logTaskSuccess('StoryboardV3', 'apply', {
      jobId: job.id,
      planId: confirmed.id,
      planVersion: confirmed.version,
      storyboards: applied.created,
      deleted: applied.deleted,
    })
    return {
      jobId: job.id,
      planId: confirmed.id,
      planVersion: confirmed.version,
      storyboards: applied.created,
      deleted: applied.deleted,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (scope) {
      try { rollbackScopedSegmentSplit(episodeId, job.id) } catch {}
    }
    db.update(schema.storyboardPipelineJobs).set({
      status: 'failed',
      errorMsg: message,
      updatedAt: now(),
    }).where(eq(schema.storyboardPipelineJobs.id, job.id)).run()
    logTaskError('StoryboardV3', 'apply-failed', { jobId: job.id, error: message })
    throw error
  }
}