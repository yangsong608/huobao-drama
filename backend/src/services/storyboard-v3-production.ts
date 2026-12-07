/** V3 落镜入口：只接受已合审的计划对，落镜后生成兼容管线任务视图。 */
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { getPlanDocument } from './storyboard-plan-document.js'
import { applyPlanDocumentInTransaction } from './storyboard-plan-apply.js'
import { resolvePlanAsset } from './plan-asset-resolution.js'
import { assertApprovedPlanPair } from './production-contracts.js'
import { logTaskError, logTaskSuccess } from '../utils/task-logger.js'
import { normalizeSegmentKey, parseScriptSegments } from './script-segments.js'
import { backfillSegmentKeysFromScript, buildEpisodeSegmentShotMap } from './storyboard-segment-map.js'
import { canonicalSceneKey } from './scene-canonical.js'
import { approvedDirectorSceneBindings } from './director-scene-bindings.js'
import { storyboardScopeFingerprint } from './storyboard-scope-fingerprint.js'
import {
  finalizeScopedSegmentSplitInTransaction,
  type SegmentStageScope,
} from './storyboard-segment-split.js'

export interface V3ProductionResult {
  jobId: number
  planId: number
  planVersion: number
  storyboards: number
  deleted: number
}

interface SegmentSceneRow {
  sceneId: number
  location: string | null
  time: string | null
}

function planSegmentKey(shot: { sceneLabel?: string | null }): string {
  const label = String(shot.sceneLabel || '').trim()
  return normalizeSegmentKey(label) || label
}

function linkedSegmentSceneSelect() {
  return db.select({
    sceneId: schema.episodeScenes.sceneId,
    location: schema.scenes.location,
    time: schema.scenes.time,
  })
    .from(schema.episodeScenes)
    .innerJoin(schema.scenes, eq(schema.scenes.id, schema.episodeScenes.sceneId))
}

function projectSegmentSceneSelect() {
  return db.select({
    sceneId: schema.scenes.id,
    location: schema.scenes.location,
    time: schema.scenes.time,
  }).from(schema.scenes)
}

function assertUnambiguousSceneMatch(
  segmentKey: string,
  matched: SegmentSceneRow[],
  targetTime: string,
  source: 'episode' | 'project',
): void {
  const canonical = new Set(matched.map(row => canonicalSceneKey(row.location)).filter(Boolean))
  if (canonical.size > 1) {
    const places = [...new Set(matched.map(row => String(row.location || '').trim()).filter(Boolean))]
    throw new Error(
      `${segmentKey} 段在${source === 'episode' ? '本集' : '项目'}匹配到多个不同场景（${places.join(' / ')}），无法确定段落边界`,
    )
  }
  if (!targetTime) {
    const times = new Set(matched.map(row => String(row.time || '').trim()).filter(Boolean))
    if (times.size > 1) {
      throw new Error(`${segmentKey} 段匹配到多个时段（${[...times].join(' / ')}），请在段场头补充时间或拆分场景`)
    }
  }
}

export function segmentSceneIds(episodeId: number, segmentKey: string, script: string): number[] {
  const segments = parseScriptSegments(script)
  const target = segments.find(segment => normalizeSegmentKey(segment.key) === segmentKey)
  if (!target) throw new Error(`剧本中不存在 ${segmentKey} 段`)
  const episode = db.select({ dramaId: schema.episodes.dramaId })
    .from(schema.episodes)
    .where(eq(schema.episodes.id, episodeId))
    .get()
  if (!episode) throw new Error('剧集不存在')
  const approvedId = approvedDirectorSceneBindings(episodeId, segments.map(segment => ({ label: segment.key, location: segment.location }))).get(target.key)
  if (approvedId != null) return [approvedId]
  const linkedRows = linkedSegmentSceneSelect()
    .where(and(eq(schema.episodeScenes.episodeId, episodeId), isNull(schema.scenes.deletedAt)))
    .all()
  const location = String(target.location || '').trim()
  const time = String(target.time || '').trim()
  type MatchStrategy = 'exact' | 'location' | 'substring' | 'none'
  const match = (rows: SegmentSceneRow[]): { rows: SegmentSceneRow[]; strategy: MatchStrategy } => {
    const exact = rows.filter(row =>
      (!location || canonicalSceneKey(row.location) === canonicalSceneKey(location))
      && (!time || String(row.time || '').trim() === time),
    )
    if (exact.length) return { rows: exact, strategy: 'exact' }
    const byLocation = location
      ? rows.filter(row => canonicalSceneKey(row.location) === canonicalSceneKey(location))
      : []
    if (byLocation.length) {
      const times = new Set(byLocation.map(row => String(row.time || '').trim()).filter(Boolean))
      if (time && times.size > 1) {
        throw new Error(`${segmentKey} 段的 ${location} 匹配到多个时段（${[...times].join(' / ')}），无法确定应落镜的场景`)
      }
      return { rows: byLocation, strategy: 'location' }
    }
    return {
      rows: rows.filter(row => {
        const place = String(row.location || '').trim()
        return Boolean(place) && (target.header.includes(place) || target.body.includes(place))
      }),
      strategy: 'substring',
    }
  }
  const linked = match(linkedRows)
  let matched = linked.rows
  let source: 'episode' | 'project' = 'episode'
  if (!matched.length || linked.strategy === 'substring') {
    // 项目资产可能尚未建立 episode_scenes 关联；只在当前项目内兜底，绝不跨项目。
    const project = match(projectSegmentSceneSelect()
      .where(and(eq(schema.scenes.dramaId, episode.dramaId), isNull(schema.scenes.deletedAt)))
      .all())
    if (!matched.length) {
      matched = project.rows
      source = 'project'
    } else if (project.strategy === 'substring') {
      // 弱匹配必须合并本集直连与项目兜底候选，否则“面馆”会静默吞掉“面馆后巷”。
      const merged = new Map<number, SegmentSceneRow>()
      for (const row of [...matched, ...project.rows]) merged.set(Number(row.sceneId), row)
      matched = [...merged.values()]
    } else if (project.rows.length) {
      // 项目里存在精确/地点匹配时，优先于本集的子串弱匹配。
      matched = project.rows
      source = 'project'
    }
  }
  if (!matched.length) throw new Error(`${segmentKey} 段没有匹配到项目场景，无法按 D1 落镜`)
  assertUnambiguousSceneMatch(segmentKey, matched, time, source)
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
  planId: number
  planVersion?: number
  message?: string
  replace?: boolean
  segmentKey?: string
}): Promise<V3ProductionResult> {
  const episodeId = Number(input.episodeId)
  const dramaId = Number(input.dramaId)
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  if (episode.dramaId !== dramaId) throw new Error('剧集不属于当前项目')
  if (!Number.isSafeInteger(input.planId) || input.planId <= 0) {
    throw new Error('V3 落镜必须提供已获批的 planId')
  }
  const plan = getPlanDocument(Number(input.planId))
  if (!plan) throw new Error('待落镜的 V3 五层计划不存在')
  if (plan.episode_id !== episodeId) throw new Error('待落镜计划不属于当前剧集')
  if (plan.plan_kind !== 'v3') throw new Error('旧 V2 计划已停用，不能落镜')
  if (input.planVersion != null && plan.version !== Number(input.planVersion)) throw new Error('分镜计划版本已变化')
  if (plan.status !== 'confirmed') throw new Error('只有已确认的分镜计划才能落镜')
  if (plan.stale) throw new Error('分镜计划依据已变化，请重新生成并批准')
  if (plan.document.source.invalidatedReason) throw new Error(plan.document.source.invalidatedReason)
  assertApprovedPlanPair(plan.id, plan.version)

  const fullScript = String(episode.scriptContent || episode.content || '').trim()
  const segmentKey = input.segmentKey ? normalizeSegmentKey(input.segmentKey) : ''
  // 只用于校验场次可解析；绝不作为替换范围。S01/S02 可共用同一物理场景。
  const segmentSceneBounds = segmentKey ? segmentSceneIds(episodeId, segmentKey, fullScript) : []
  const ts = now()
  const doc = plan.document
  const shots = segmentKey
    ? doc.layers.shotPlan.shots.filter(shot => planSegmentKey(shot) === segmentKey)
    : doc.layers.shotPlan.shots
  if (!shots.length) throw new Error(`${segmentKey || '目标段'} 没有匹配到 V3 镜头，无法落镜`)
  // 旧行归属：先一次性回填“原文逐字唯一命中”的段身份，再用持久化身份选旧行。
  const backfill = segmentKey ? backfillSegmentKeysFromScript(episodeId, fullScript) : { filled: 0, ambiguous: 0 }
  const liveRows = db.select({
    id: schema.storyboards.id,
    sceneId: schema.storyboards.sceneId,
    number: schema.storyboards.storyboardNumber,
    status: schema.storyboards.status,
    segmentKey: schema.storyboards.segmentKey,
  })
    .from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
    .all()
    .filter(row => String(row.status || '') !== 'staging')
  let oldRows = liveRows
  if (segmentKey) {
    const map = buildEpisodeSegmentShotMap(episodeId, fullScript)
    const directIds = new Set(
      (map.byKey.get(segmentKey) || [])
        .filter(shot => shot.segment_source === 'excerpt')
        .map(shot => Number(shot.storyboard_id))
        .filter(Number.isFinite),
    )
    const persistedIds = new Set(
      liveRows
        .filter(row => normalizeSegmentKey(row.segmentKey) === segmentKey)
        .map(row => row.id),
    )
    const scopedSceneIds = new Set(segmentSceneBounds)
    const unresolved = liveRows.filter(row =>
      !normalizeSegmentKey(row.segmentKey)
      && !directIds.has(row.id)
      && row.sceneId != null
      && scopedSceneIds.has(Number(row.sceneId)))
    if (unresolved.length) {
      throw new Error(
        `${segmentKey} 段有 ${unresolved.length} 条旧分镜无法确定段归属（#${unresolved.map(row => row.id).join(', #')}）；`
        + '请先按原文逐字摘录补齐分镜来源或删除这些旧分镜，禁止按物理场景静默替换其他段',
      )
    }
    oldRows = liveRows.filter(row => persistedIds.has(row.id) || directIds.has(row.id))
  }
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
        expectedFingerprint: storyboardScopeFingerprint(db, episodeId, oldRows.map(row => row.id)),
      }
    : null
  // 历史计划在自愈放行后可能没有剪辑层；落镜时长/转场已有 shotPlan 兜底，不能因此崩溃。
  const editorialById = new Map((doc.layers.editorialPlan?.shots || []).map(shot => [shot.shotId, shot]))
  const characters = db.select({
    id: schema.characters.id, name: schema.characters.name, canonicalName: schema.characters.canonicalName,
    identityKey: schema.characters.identityKey, imageUrl: schema.characters.imageUrl,
    finalPrompt: schema.characters.finalPrompt, referenceImages: schema.characters.referenceImages,
  })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const props = db.select({
    id: schema.props.id, name: schema.props.name, canonicalName: schema.props.canonicalName,
    identityKey: schema.props.identityKey, imageUrl: schema.props.imageUrl,
    finalPrompt: schema.props.finalPrompt, referenceImages: schema.props.referenceImages,
  })
    .from(schema.props)
    .where(and(eq(schema.props.dramaId, dramaId), isNull(schema.props.deletedAt)))
    .all()
  // 与落镜事务共用同一套确定性解析：同名状态记录必须选到同一个主体，
  // 否则骨架里的 propIds 会指向另一条记录，之后参考图和首帧都接不上。
  const resolveIds = (kind: 'characters' | 'props', names: string[]) => {
    const rows = kind === 'characters' ? characters : props
    const map = new Map<string, number>()
    for (const name of [...new Set(names.map(item => String(item || '').trim()).filter(Boolean))]) {
      const assetId = resolvePlanAsset(episodeId, kind, name, rows).assetId
      if (assetId) map.set(name, assetId)
    }
    return map
  }
  const allNames = shots.flatMap(shot => [...shot.castOnScreen, ...shot.speakers, ...(shot.listener ? [shot.listener] : [])])
  const propNames = shots.flatMap(shot => shot.props)
  const characterIdByName = resolveIds('characters', allNames)
  const propIdByName = resolveIds('props', propNames)
  try {
  const outcome = db.transaction((tx) => {
  const job = tx.insert(schema.storyboardPipelineJobs).values({
    episodeId,
    dramaId,
    status: 'running',
    stage: 'apply',
    chainKey: 'v3-five-layer',
    chainVersion: '1',
    parametersJson: JSON.stringify({
      planner: 'v3',
      planId: plan.id,
      planVersion: plan.version,
      replace: input.replace !== false,
      ...(segmentKey ? { segmentKey, legacyBackfilled: backfill.filled, legacyAmbiguous: backfill.ambiguous } : {}),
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

    const applied = applyPlanDocumentInTransaction(tx, plan.id, scope
      ? {
          replace: false,
          segmentKey,
          numberBase: scope.shotNumberBase,
          stagingJobId: job.id,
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
        duration: Math.max(1, Math.round((editorial?.durationSeconds || shot.durationIntent) * 10) / 10),
        transition: editorial?.transitionIn || 'cut',
        continuity: shot.blockingEnd,
        actionStart: shot.blockingStart,
        actionEnd: shot.blockingEnd,
        coverageType: shot.function,
        shotType: shot.function,
        subject: shot.subject,
        planUnitId: shot.shotId,
        segmentKey: planSegmentKey(shot),
        beatIdsJson: JSON.stringify(shot.beatIds),
        speechSegmentsJson: JSON.stringify(speechSegmentsForShot(doc, shot)),
        screenLeft: shot.screenLeft,
        screenRight: shot.screenRight,
        axisSide: shot.axisSide,
        planVersion: plan.version,
        actionSummary: shot.reason || shot.sourceExcerpt.slice(0, 80),
        sourceExcerpt: shot.sourceExcerpt,
        status: 'validated',
        storyboardId: applied.storyboardIds[index],
        attempts: 0,
        createdAt: ts,
        updatedAt: ts,
      }
    })
    if (rows.length) tx.insert(schema.storyboardSkeletons).values(rows).run()
    if (scope) finalizeScopedSegmentSplitInTransaction(tx, episodeId, job.id, scope)
    tx.update(schema.storyboardPipelineJobs).set({
      status: 'done',
      stage: 'apply',
      currentStepKey: null,
      totalShots: shots.length,
      validatedShots: shots.length,
      soundStatus: 'none',
      finishedAt: ts,
      updatedAt: ts,
      stateJson: JSON.stringify({
        chunks: [{ index: 0, label: segmentKey ? `V3 ${segmentKey}` : 'V3 整集', script: '', status: 'done', shots: shots.length }],
        ...(scope ? { scope, segmentCommitted: true } : {}),
        // 资产缺口留痕：计划写了名字但资产库里没有，这些镜不会绑上参考图。
        ...(applied.warnings.length ? { assetWarnings: applied.warnings } : {}),
      }),
    }).where(eq(schema.storyboardPipelineJobs.id, job.id)).run()
    return {
      jobId: job.id,
      planId: plan.id,
      planVersion: plan.version,
      storyboards: applied.created,
      deleted: applied.deleted,
      warnings: applied.warnings,
    }
  }, { behavior: 'immediate' })
    logTaskSuccess('StoryboardV3', 'apply', outcome)
    return outcome
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const failed = db.insert(schema.storyboardPipelineJobs).values({
      episodeId,
      dramaId,
      status: 'failed',
      stage: 'apply',
      chainKey: 'v3-five-layer',
      chainVersion: '1',
      parametersJson: JSON.stringify({
        planner: 'v3',
        planId: plan.id,
        planVersion: plan.version,
        replace: input.replace !== false,
        ...(segmentKey ? { segmentKey, legacyBackfilled: backfill.filled, legacyAmbiguous: backfill.ambiguous } : {}),
      }),
      snapshotJson: null,
      currentStepKey: null,
      runStartedAt: ts,
      message: String(input.message || '').trim() || (segmentKey ? `V3 单段拆分 ${segmentKey}` : 'V3 五层计划拆分本集分镜'),
      stateJson: JSON.stringify({
        chunks: [{ index: 0, label: segmentKey ? `V3 ${segmentKey}` : 'V3 整集', script: '', status: 'failed', shots: 0 }],
        ...(scope ? { scope } : {}),
      }),
      totalShots: shots.length,
      validatedShots: 0,
      soundStatus: 'none',
      errorMsg: message,
      finishedAt: now(),
      createdAt: now(),
      updatedAt: now(),
    }).returning({ id: schema.storyboardPipelineJobs.id }).get()
    logTaskError('StoryboardV3', 'apply-failed', { jobId: failed.id, error: message })
    throw error
  }
}
