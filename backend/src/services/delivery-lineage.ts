/**
 * 单集交付血缘（只读）：episode → 镜头媒体/台词 Take → 成片 → 混音版本 → 剪辑版本 → 导出。
 * 只做比对与定位，不重做产物；stale 只代表“当前来源已不同于产出时来源”。
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { sourceVideoHashOf, subtitleHashOf } from './export-service.js'
import { compileMixPlan, hashMixPlan } from './mix-plan.js'
import { currentRevisionFor, draftFor } from './edit-draft-service.js'
import { parsePlanJson } from './edit-response.js'
import { editSyncHashOf, planHashOf, renderHashOf, type EditPlanV1 } from './edit-plan.js'

export interface DeliveryFinding {
  target: 'film' | 'mix' | 'edit' | 'export'
  id: number | null
  label: string
  stale: boolean
  reasons: string[]
  action: string
  trace?: Record<string, unknown>
}

export interface DeliveryLineage {
  episode_id: number
  generated_at: string
  sources: {
    shots: Array<Record<string, unknown>>
    lines: Array<Record<string, unknown>>
    subtitle_url: string | null
    bgm_url: string | null
    video_audio_mode: string
    current_source_video_hash: string
    current_mix_plan_hash: string | null
    current_subtitle_hash: string | null
    current_mix_plan_error: string | null
    current_film_id: number | null
    mix_source_film_id: number | null
    mix_revision_id: number | null
    edit_project_id: number | null
    edit_revision_id: number | null
    edit_source_issues: string[]
  }
  current_film: Record<string, unknown> | null
  mix_revision: Record<string, unknown> | null
  edit_revision: Record<string, unknown> | null
  exports: Array<Record<string, unknown>>
  findings: DeliveryFinding[]
  summary: { stale: number; ok: number }
}

function json<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function urlsOf(raw: string | null | undefined): string[] {
  const value = json<unknown>(raw, [])
  return Array.isArray(value) ? value.map(item => String(item || '')).filter(Boolean) : []
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function uniqueReasons(reasons: string[]): string[] {
  return [...new Set(reasons)]
}

type LineRow = typeof schema.storyboardLines.$inferSelect
type ShotRow = typeof schema.storyboards.$inferSelect
type TakeRow = typeof schema.lineTakes.$inferSelect

/**
 * 剪辑计划是创建时快照：跟随字幕与引用素材不会因上游台词/镜头变动自动改写。
 * 仅在上游记录晚于当前版本创建时间时判 stale，避免把用户在剪辑台内的手动改字误报为来源变化。
 */
function editSourceIssuesOf(
  plan: EditPlanV1 | null,
  revisionCreatedAt: string | null | undefined,
  lines: LineRow[],
  shots: ShotRow[],
  takes: TakeRow[],
): string[] {
  if (!plan) return []
  const issues: string[] = []
  const lineById = new Map(lines.map(row => [row.id, row]))
  const shotById = new Map(shots.map(row => [row.id, row]))
  const takeById = new Map(takes.map(row => [row.id, row]))
  const snapshotAt = String(revisionCreatedAt || '')

  for (const cue of plan.subtitles || []) {
    if (cue.lineId == null || cue.source !== 'line' || !cue.follow) continue
    const line = lineById.get(cue.lineId)
    if (!line || line.deletedAt) {
      issues.push('edit_subtitle_source_missing')
      continue
    }
    if (!snapshotAt || !line.updatedAt || line.updatedAt <= snapshotAt) continue
    const currentText = String(line.subtitleText || line.text || '').trim()
    if (cue.text.trim() !== currentText) issues.push('edit_subtitle_source_changed')
    if (cue.role && line.speakerName && cue.role !== line.speakerName) issues.push('edit_subtitle_source_changed')
  }

  for (const clip of plan.clips || []) {
    const source = clip.source
    const sourceId = Number(source.id)
    if (source.kind === 'take' && Number.isSafeInteger(sourceId) && sourceId > 0) {
      const take = takeById.get(sourceId)
      if (!take || take.deletedAt) issues.push('edit_take_source_missing')
      else if (String(take.audioUrl || '') !== String(source.url || '')) issues.push('edit_take_source_changed')
      continue
    }
    if (source.kind === 'storyboard' && Number.isSafeInteger(sourceId) && sourceId > 0) {
      const shot = shotById.get(sourceId)
      if (!shot) issues.push('edit_storyboard_source_missing')
      else if (String(shot.videoUrl || shot.composedVideoUrl || '') !== String(source.url || '')) {
        issues.push('edit_storyboard_source_changed')
      }
    }
  }

  return uniqueReasons(issues)
}

function exportFinding(row: typeof schema.episodeExports.$inferSelect, current: {
  sourceVideoHash: string
  mixPlanHash: string | null
  subtitleHash: string | null
  editPlanHash: string | null
  editSyncHash: string | null
  editSourceIssues?: string[]
}): DeliveryFinding {
  const reasons: string[] = []
  if (row.sourceVideoHash && row.sourceVideoHash !== current.sourceVideoHash) reasons.push('source_video_changed')
  if (row.planHash && current.mixPlanHash && row.planHash !== current.mixPlanHash) reasons.push('mix_plan_changed')
  if (row.subtitleHash && current.subtitleHash && row.subtitleHash !== current.subtitleHash) reasons.push('subtitle_changed')
  if (row.editPlanHash && current.editPlanHash && row.editPlanHash !== current.editPlanHash) reasons.push('edit_plan_changed')
  if (row.editSyncHash && current.editSyncHash && row.editSyncHash !== current.editSyncHash) reasons.push('edit_timing_changed')
  if (row.editPlanHash && current.editSourceIssues?.length) reasons.push(...current.editSourceIssues)
  const unique = uniqueReasons(reasons)
  return {
    target: 'export',
    id: row.id,
    label: `导出 #${row.id}（${row.kind}${row.isCurrent ? '，当前' : ''}）`,
    stale: unique.length > 0,
    reasons: unique,
    action: unique.length ? '重新导出该版本' : '无需动作',
    trace: {
      film_id: row.filmId,
      source_merge_id: row.sourceMergeId,
      edit_revision_id: row.editRevisionId,
      mix_revision_id: row.mixRevisionId,
      status: row.status,
      output_url: row.outputUrl,
    },
  }
}

export async function buildDeliveryLineage(episodeId: number): Promise<DeliveryLineage> {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')

  const shots = db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
    .orderBy(schema.storyboards.storyboardNumber)
    .all()
  const lines = db.select().from(schema.storyboardLines)
    .where(and(eq(schema.storyboardLines.episodeId, episodeId), isNull(schema.storyboardLines.deletedAt)))
    .orderBy(schema.storyboardLines.lineNo, schema.storyboardLines.id)
    .all()
  const takeRows = lines.map(line => line.activeTakeId).filter((id): id is number => Number(id) > 0)
  const takes = takeRows.length
    ? db.select().from(schema.lineTakes).where(inArray(schema.lineTakes.id, takeRows)).all()
    : []
  const takeById = new Map(takes.map(take => [take.id, take]))

  const sourceVideoHash = sourceVideoHashOf(episodeId, episode)
  let mixPlan: Awaited<ReturnType<typeof compileMixPlan>> | null = null
  let mixPlanError: string | null = null
  try {
    mixPlan = await compileMixPlan(episodeId, episode.dramaId, {
      sourceFilmId: episode.mixSourceMergeId ?? null,
    })
  } catch (error) {
    mixPlanError = errorMessage(error)
  }
  const currentMixHash = mixPlan ? hashMixPlan(mixPlan) : null
  const currentSubtitleHash = mixPlan ? subtitleHashOf(mixPlan) : null

  const currentFilm = episode.currentFilmId
    ? db.select().from(schema.videoMerges).where(eq(schema.videoMerges.id, episode.currentFilmId)).get() || null
    : null
  const mixRevision = episode.mixRevisionId
    ? db.select().from(schema.mixRevisions).where(eq(schema.mixRevisions.id, episode.mixRevisionId)).get() || null
    : db.select().from(schema.mixRevisions)
      .where(and(eq(schema.mixRevisions.episodeId, episodeId), eq(schema.mixRevisions.isCurrent, true)))
      .orderBy(desc(schema.mixRevisions.id))
      .get() || null
  const editProject = episode.editProjectId
    ? db.select().from(schema.editProjects)
      .where(and(eq(schema.editProjects.id, episode.editProjectId), isNull(schema.editProjects.deletedAt)))
      .get() || null
    : db.select().from(schema.editProjects)
      .where(and(eq(schema.editProjects.episodeId, episodeId), isNull(schema.editProjects.deletedAt)))
      .orderBy(desc(schema.editProjects.updatedAt), desc(schema.editProjects.id))
      .get() || null
  const editRevision = editProject ? currentRevisionFor(editProject.id) : null
  const editPlanRaw = editProject
    ? (draftFor(editProject.id)?.planJson || editRevision?.planJson || null)
    : null
  const editPlan = parsePlanJson(editPlanRaw)
  const editHashes = editPlan ? {
    planHash: planHashOf(editPlan),
    editSyncHash: editSyncHashOf(editPlan),
    renderHash: renderHashOf(editPlan),
  } : null
  const editTakes = editProject
    ? db.select().from(schema.lineTakes).where(eq(schema.lineTakes.episodeId, episodeId)).all()
    : []
  const editSourceIssues = editSourceIssuesOf(
    editPlan,
    editRevision?.createdAt,
    lines,
    shots,
    editTakes,
  )

  const currentUrls = shots.map(row => String(row.videoUrl || row.composedVideoUrl || '')).filter(Boolean)
  const audioMode = String(episode.videoAudioMode || 'auto')
  const drama = db.select({ bgmUrl: schema.dramas.bgmUrl })
    .from(schema.dramas)
    .where(eq(schema.dramas.id, episode.dramaId))
    .get()
  const bgmUrl = String(episode.bgmUrl || drama?.bgmUrl || '').trim() || null
  const exports = db.select().from(schema.episodeExports)
    .where(and(eq(schema.episodeExports.episodeId, episodeId), isNull(schema.episodeExports.deletedAt)))
    .orderBy(desc(schema.episodeExports.id))
    .all()
  const exportRows = exports.map(row => {
    const finding = exportFinding(row, {
      sourceVideoHash,
      mixPlanHash: currentMixHash,
      subtitleHash: currentSubtitleHash,
      editPlanHash: editHashes?.planHash ?? null,
      editSyncHash: editHashes?.editSyncHash ?? null,
      editSourceIssues,
    })
    return { ...row, stale: finding.stale, stale_reasons: finding.reasons }
  })
  const exportById = new Map(exportRows.map(row => [row.id, row]))

  const findings: DeliveryFinding[] = []

  if (currentFilm) {
    const reasons: string[] = []
    if (currentFilm.deletedAt || !currentFilm.mergedUrl) reasons.push('film_missing')
    const filmUrls = urlsOf(currentFilm.scenes)
    if (filmUrls.length && currentUrls.length && JSON.stringify(filmUrls) !== JSON.stringify(currentUrls)) {
      reasons.push('shots_changed')
    }
    const filmAudioMode = String(json<Record<string, any>>(currentFilm.mixOptions, {}).audioMode || '')
    if (filmAudioMode && filmAudioMode !== audioMode) reasons.push('audio_mode_changed')
    if (currentFilm.mixRevisionId) {
      const usedMix = db.select().from(schema.mixRevisions).where(eq(schema.mixRevisions.id, currentFilm.mixRevisionId)).get()
      if (!usedMix) reasons.push('source_mix_missing')
      else if (currentMixHash && usedMix.planHash !== currentMixHash) reasons.push('source_mix_changed')
    }
    if (currentFilm.exportId) {
      const usedExport = exportById.get(currentFilm.exportId)
      if (!usedExport) reasons.push('source_export_missing')
      else if (usedExport.stale) reasons.push('source_export_stale')
    }
    if (currentFilm.editRevisionId) {
      const usedRevision = db.select().from(schema.editRevisions).where(eq(schema.editRevisions.id, currentFilm.editRevisionId)).get()
      if (!usedRevision) reasons.push('source_edit_missing')
      else {
        if (editRevision && usedRevision.id !== editRevision.id) reasons.push('source_edit_not_current')
        if (editHashes && usedRevision.planHash && usedRevision.planHash !== editHashes.planHash) reasons.push('source_edit_changed')
      }
    }
    findings.push({
      target: 'film',
      id: currentFilm.id,
      label: `当前成片 #${currentFilm.id}`,
      stale: reasons.length > 0,
      reasons,
      action: reasons.length ? '重新拼接或重新导出成片' : '无需动作',
      trace: {
        kind: currentFilm.kind,
        origin: currentFilm.origin,
        source_merge_id: currentFilm.sourceMergeId,
        export_id: currentFilm.exportId,
        edit_revision_id: currentFilm.editRevisionId,
        mix_revision_id: currentFilm.mixRevisionId,
        merged_url: currentFilm.mergedUrl,
      },
    })
  }

  if (mixRevision) {
    const reasons: string[] = []
    if (mixPlanError) reasons.push('mix_plan_unavailable')
    if (currentMixHash && mixRevision.planHash !== currentMixHash) reasons.push('mix_plan_changed')
    const sourceFilmId = mixPlan?.source?.filmId ?? null
    if (sourceFilmId && mixRevision.sourceFilmId && mixRevision.sourceFilmId !== sourceFilmId) reasons.push('source_film_changed')
    if (editHashes && mixRevision.editSyncHash && mixRevision.editSyncHash !== editHashes.editSyncHash) reasons.push('edit_timing_changed')
    findings.push({
      target: 'mix',
      id: mixRevision.id,
      label: `混音版本 #${mixRevision.id}`,
      stale: reasons.length > 0,
      reasons,
      action: reasons.length ? '重新编译并保存混音版本' : '无需动作',
      trace: {
        plan_hash: mixRevision.planHash,
        source_film_id: mixRevision.sourceFilmId,
        edit_sync_hash: mixRevision.editSyncHash,
        error: mixPlanError,
      },
    })
  }

  if (editProject) {
    const reasons: string[] = []
    if (!editRevision) reasons.push('edit_revision_missing')
    else if (editHashes) {
      if (editRevision.planHash && editRevision.planHash !== editHashes.planHash) reasons.push('edit_plan_changed')
      if (editRevision.editSyncHash && editRevision.editSyncHash !== editHashes.editSyncHash) reasons.push('edit_timing_changed')
      if (editRevision.renderHash && editRevision.renderHash !== editHashes.renderHash) reasons.push('edit_render_changed')
    }
    reasons.push(...editSourceIssues)
    findings.push({
      target: 'edit',
      id: editRevision?.id ?? editProject.id,
      label: `剪辑工程 #${editProject.id}`,
      stale: reasons.length > 0,
      reasons: uniqueReasons(reasons),
      action: reasons.length ? '重新渲染剪辑版本；必要时恢复旧版本' : '无需动作',
      trace: {
        project_id: editProject.id,
        revision_id: editRevision?.id ?? null,
        plan_hash: editRevision?.planHash ?? null,
        edit_sync_hash: editRevision?.editSyncHash ?? null,
        source_merge_id: editProject.sourceMergeId,
        source_url: editProject.sourceUrl,
        source_issues: editSourceIssues,
      },
    })
  }

  for (const row of exportRows) {
    findings.push(exportFinding(row, {
      sourceVideoHash,
      mixPlanHash: currentMixHash,
      subtitleHash: currentSubtitleHash,
      editPlanHash: editHashes?.planHash ?? null,
      editSyncHash: editHashes?.editSyncHash ?? null,
      editSourceIssues,
    }))
  }

  return {
    episode_id: episodeId,
    generated_at: now(),
    sources: {
      shots: shots.map(row => ({
        id: row.id,
        number: row.storyboardNumber,
        url: row.videoUrl || row.composedVideoUrl || '',
        duration: row.duration,
        updated_at: row.updatedAt,
      })),
      lines: lines.map(line => {
        const take = line.activeTakeId ? takeById.get(line.activeTakeId) : null
        return {
          id: line.id,
          line_no: line.lineNo,
          speaker: line.speakerName,
          text: line.text,
          active_take_id: line.activeTakeId,
          take_hash: take?.hash ?? null,
          audio_hash: line.audioHash,
          audio_stale: Boolean(line.audioStale),
          text_revision: line.textRevision,
        }
      }),
      subtitle_url: episode.subtitleUrl || null,
      bgm_url: bgmUrl,
      video_audio_mode: audioMode,
      current_source_video_hash: sourceVideoHash,
      current_mix_plan_hash: currentMixHash,
      current_subtitle_hash: currentSubtitleHash,
      current_mix_plan_error: mixPlanError,
      current_film_id: episode.currentFilmId ?? null,
      mix_source_film_id: episode.mixSourceMergeId ?? null,
      mix_revision_id: mixRevision?.id ?? null,
      edit_project_id: editProject?.id ?? null,
      edit_revision_id: editRevision?.id ?? null,
      edit_source_issues: editSourceIssues,
    },
    current_film: currentFilm ? {
      id: currentFilm.id,
      kind: currentFilm.kind,
      origin: currentFilm.origin,
      merged_url: currentFilm.mergedUrl,
      duration: currentFilm.duration,
      source_merge_id: currentFilm.sourceMergeId,
      export_id: currentFilm.exportId,
      edit_revision_id: currentFilm.editRevisionId,
      mix_revision_id: currentFilm.mixRevisionId,
    } : null,
    mix_revision: mixRevision ? {
      id: mixRevision.id,
      plan_hash: mixRevision.planHash,
      source_film_id: mixRevision.sourceFilmId,
      edit_sync_hash: mixRevision.editSyncHash,
      is_current: Boolean(mixRevision.isCurrent),
    } : null,
    edit_revision: editRevision ? {
      id: editRevision.id,
      project_id: editRevision.projectId,
      plan_hash: editRevision.planHash,
      edit_sync_hash: editRevision.editSyncHash,
      render_hash: editRevision.renderHash,
      is_current: Boolean(editRevision.isCurrent),
    } : null,
    exports: exportRows.map(row => ({
      id: row.id,
      kind: row.kind,
      status: row.status,
      is_current: Boolean(row.isCurrent),
      output_url: row.outputUrl,
      film_id: row.filmId,
      source_merge_id: row.sourceMergeId,
      edit_revision_id: row.editRevisionId,
      mix_revision_id: row.mixRevisionId,
      plan_hash: row.planHash,
      source_video_hash: row.sourceVideoHash,
      subtitle_hash: row.subtitleHash,
      edit_plan_hash: row.editPlanHash,
      edit_sync_hash: row.editSyncHash,
      stale: row.stale,
      stale_reasons: row.stale_reasons,
      created_at: row.createdAt,
    })),
    findings,
    summary: {
      stale: findings.filter(item => item.stale).length,
      ok: findings.filter(item => !item.stale).length,
    },
  }
}