/**
 * 剪辑导出（设计 §6.10）：
 * - 启动即返回 export_id，渲染在后台继续（RUNNING 集合 + 台账 status 双保险防同工程并发）；
 * - 产物落在项目存储 episodes/<episodeId>/exports/<exportId>/ 下（与拼接/混音导出同一台账 episode_exports）；
 * - 完成后把成片投影进成片中心（video_merges，kind=edit/origin=export），
 *   set_current 时经 film-hub 收口设为当前成片；
 * - 草稿领先于当前版本时自动创建「导出里程碑」版本。
 */
import fsp from 'node:fs/promises'
import crypto from 'node:crypto'
import path from 'node:path'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getReadableEpisode } from './edit-access.js'
import { EditWorkspaceError } from './edit-errors.js'
import { draftFor, loadProjectPlan, currentRevisionFor } from './edit-draft-service.js'
import { requireEditProject, type EditProjectRow } from './edit-project-service.js'
import {
  computeLayout,
  editSyncHashOf,
  planHashOf,
  validateEditPlan,
  type EditPlanV1,
} from './edit-plan.js'
import { buildEditAss, buildEditSrt } from './edit-subtitle-ass.js'
import { suggestSubtitles } from './edit-timeline.js'
import { buildTimelineForPlan } from './edit-timeline-data.js'
import { renderEditVideo, resolveExportPlan } from './edit-render-plan.js'
import { EXPORT_PRESETS } from './export-presets.js'
import { projectFilmFromExport } from './film-hub.js'
import { createEditRevision } from './edit-revision-service.js'
import { projectStorageRelative, projectSubdirPath } from './project-storage.js'
import { getAbsolutePath } from '../utils/storage.js'
import { getStoryboardPlanLineageError } from './storyboard-plan-document.js'
import { editDeliveryFingerprint, evaluateEditDelivery, type DialogueDeliveryCue } from './edit-delivery.js'
import { deliveryStateFingerprint } from './delivery-state.js'
import { evaluateEpisodeAcceptanceGate } from './storyboard-acceptance.js'

const EDIT_PRESETS = new Set(['vertical-hd', 'horizontal-hd', 'vertical-high'])
const SUBTITLE_MODES = new Set(['burn', 'soft', 'none'])
const RUNNING_STATUSES = ['pending', 'running', 'rendering']
/** project_id 级进程内并发守卫；取消时中断对应渲染子进程 */
const RUNNING = new Map<number, { exportId: number; controller: AbortController; completion?: Promise<void> }>()

export async function resetEditExportRuntime(): Promise<void> {
  const jobs = [...RUNNING.values()]
  for (const job of jobs) job.controller.abort()
  await Promise.all(jobs.map(job => job.completion))
}

function now(): string {
  return new Date().toISOString()
}

/**
 * 模块加载时收尾上次进程遗留的剪辑导出（kind=edit 的 pending/running/rendering），
 * 语义与 export-service.recoverInterruptedExports 一致：标为 failed，
 * 避免 UI 永远转圈或新导出被 EXPORT_ALREADY_RUNNING 永久挡住。
 */
export function recoverInterruptedEditExports(): void {
  try {
    db.update(schema.episodeExports)
      .set({ status: 'failed', error: '服务重启，任务已中断', finishedAt: now() })
      .where(and(
        eq(schema.episodeExports.kind, 'edit'),
        inArray(schema.episodeExports.status, RUNNING_STATUSES),
      ))
      .run()
  } catch {
    /* 数据库尚未就绪时忽略 */
  }
}

recoverInterruptedEditExports()

export async function startEditExport(episodeId: number, body: {
  project_id?: unknown
  preset?: unknown
  subtitle_mode?: unknown
  set_current?: unknown
  title?: unknown
  base_version?: unknown
}): Promise<{ exportId: number; draftVersion: number }> {
  getReadableEpisode(episodeId)
  const lineageError = getStoryboardPlanLineageError(episodeId, '导出')
  if (lineageError) {
    throw new EditWorkspaceError(409, 'V3_PLAN_STALE', lineageError)
  }
  const projectId = Number(body.project_id)
  if (!Number.isSafeInteger(projectId) || projectId <= 0) {
    throw new EditWorkspaceError(400, 'EDIT_PROJECT_ID', '缺少有效的 project_id')
  }
  const project = requireEditProject(episodeId, projectId)
  const preset = String(body.preset ?? '')
  if (!EDIT_PRESETS.has(preset)) {
    throw new EditWorkspaceError(400, 'EDIT_PRESET_INVALID', '导出预设无效')
  }
  const subtitleMode = body.subtitle_mode === undefined || body.subtitle_mode === null
    ? 'burn'
    : String(body.subtitle_mode)
  if (!SUBTITLE_MODES.has(subtitleMode)) {
    throw new EditWorkspaceError(400, 'EDIT_SUBTITLE_MODE_INVALID', '字幕模式必须为 burn / soft / none')
  }
  if (!project.sourceMergeId) {
    throw new EditWorkspaceError(400, 'EDIT_LEGACY_EXPORT', '旧版工程不支持导出，请先另存为成片工程')
  }

  const draft = db.select().from(schema.episodeEditDrafts)
    .where(eq(schema.episodeEditDrafts.projectId, project.id)).get()
  const draftVersion = draft?.version ?? 0
  if (Number(body.base_version) !== draftVersion) {
    throw new EditWorkspaceError(409, 'EDIT_VERSION_CONFLICT', '计划已更新，请刷新后重试')
  }

  const runningRow = db.select().from(schema.episodeExports)
    .where(and(
      eq(schema.episodeExports.kind, 'edit'),
      inArray(schema.episodeExports.status, RUNNING_STATUSES),
      isNull(schema.episodeExports.deletedAt),
    )).all()
    .find((row) => row.projectId === project.id)
  if (runningRow || RUNNING.has(project.id)) {
    throw new EditWorkspaceError(409, 'EXPORT_ALREADY_RUNNING', '该工程已有导出任务进行中')
  }

  const plan = loadProjectPlan(project)
  const acceptance = await evaluateEpisodeAcceptanceGate(episodeId, undefined, { formal: true })
  if (!acceptance.allowed) throw new EditWorkspaceError(409, 'EDIT_ACCEPTANCE_BLOCKED',
    `正式交付审核未通过：${acceptance.blockers.map(item => item.message).join('；')}`)
  const blocking = validateEditPlan(plan).find((issue) => issue.severity === 'error')
  if (blocking) {
    throw new EditWorkspaceError(400, 'EDIT_PLAN_INVALID', `计划无法导出：${blocking.message}`)
  }
  const dialogueManifest = evaluateEditDelivery(episodeId, plan)
  const inputFingerprint = editDeliveryFingerprint(episodeId, plan)

  // 草稿领先于版本时自动创建里程碑版本（设计 6.10 流程 3）
  const currentRevision = currentRevisionFor(project.id)
  let revisionId = currentRevision?.id ?? null
  let revisionNo = currentRevision?.revisionNo ?? 0
  if (!currentRevision || currentRevision.planHash !== planHashOf(plan)) {
    const created = createEditRevision(project, { note: '导出里程碑', plan })
    revisionId = created.revision.id
    revisionNo = created.revision.revision_no ?? 0
  }

  const set_current = body.set_current === true
  const title = typeof body.title === 'string' && body.title.trim()
    ? body.title.trim().slice(0, 200)
    : null
  const exportRow = db.insert(schema.episodeExports).values({
    episodeId,
    kind: 'edit',
    preset,
    status: 'pending',
    progress: 0,
    projectId: project.id,
    sourceMergeId: project.sourceMergeId,
    editRevisionId: revisionId,
    editPlanHash: planHashOf(plan),
    editSyncHash: editSyncHashOf(plan),
    subtitleMode,
    renderMode: 'edit',
    paramsJson: JSON.stringify({ set_current, title, inputFingerprint, dialogueManifest }),
    isCurrent: false,
    createdAt: now(),
  }).returning().get()

  const controller = new AbortController()
  const job: { exportId: number; controller: AbortController; completion?: Promise<void> } = { exportId: exportRow.id, controller }
  RUNNING.set(project.id, job)
  job.completion = runEditExport({
    exportId: exportRow.id,
    episodeId,
    project,
    plan,
    subtitleMode: subtitleMode as 'burn' | 'soft' | 'none',
    preset,
    setCurrent: set_current,
    title,
    revisionId,
    revisionNo,
    signal: controller.signal,
    inputFingerprint,
    dialogueManifest,
  })
  return { exportId: exportRow.id, draftVersion: draftFor(project.id)?.version ?? 0 }
}

async function runEditExport(ctx: {
  exportId: number
  episodeId: number
  project: EditProjectRow
  plan: EditPlanV1
  subtitleMode: 'burn' | 'soft' | 'none'
  preset: string
  setCurrent: boolean
  title: string | null
  revisionId: number | null
  revisionNo: number
  signal: AbortSignal
  inputFingerprint: string
  dialogueManifest: DialogueDeliveryCue[]
}): Promise<void> {
  const patch = (values: Record<string, unknown>) =>
    db.update(schema.episodeExports).set(values as never)
      .where(eq(schema.episodeExports.id, ctx.exportId)).run()
  let outputDir: string | null = null
  try {
    if (ctx.signal.aborted) throw new Error('导出已取消')
    patch({ status: 'rendering', progress: 5, error: null })
    const layout = computeLayout(ctx.plan)
    const episode = db.select().from(schema.episodes)
      .where(eq(schema.episodes.id, ctx.episodeId)).get()
    if (!episode) throw new Error('分集不存在，无法导出')
    const lineageError = getStoryboardPlanLineageError(ctx.episodeId, '导出')
    if (lineageError) throw new Error(lineageError)

    // 文本配音模式没有音频对白清单，剪辑计划里的字幕 cue 会为空；
    // 此时按对白文本 + 镜头排布补出字幕，避免导出挂空字幕文件。
    if (!ctx.plan.subtitles.length) {
      const timeline = buildTimelineForPlan(ctx.episodeId, ctx.plan)
      const suggested = suggestSubtitles(ctx.plan, timeline.linePlacements)
      if (suggested.length) ctx.plan = { ...ctx.plan, subtitles: suggested }
    }
    // 整片来源（单个 merge 片段）时台词无法映射到镜头，剪辑计划仍无 cue；
    // 直接用当前集已产出的字幕文件作为软字幕，时间轴与拼接成片一致。
    let fallbackSrtPath: string | null = null
    if (!ctx.plan.subtitles.length && ctx.subtitleMode === 'soft') {
      if (episode.subtitleUrl) {
        const abs = getAbsolutePath(episode.subtitleUrl)
        const stat = await fsp.stat(abs).catch(() => null)
        if (stat && stat.size > 0) fallbackSrtPath = abs
      }
      // 字幕指针可能被旧成片切换清空；仍可从本集字幕产物目录取最近一份。
      if (!fallbackSrtPath) {
        const dir = projectSubdirPath(ctx.project.dramaId, 'subtitles')
        const names = await fsp.readdir(dir).catch(() => [] as string[])
        const latest = names
          .filter(name => new RegExp(`^ep${ctx.episodeId}-\\d+\\.srt$`).test(name))
          .sort()
          .pop()
        if (latest) {
          const abs = path.join(dir, latest)
          const stat = await fsp.stat(abs).catch(() => null)
          if (stat && stat.size > 0) fallbackSrtPath = abs
        }
      }
    }

    // 产物目录：项目存储 episodes/<episodeId>/exports/<exportId>/（与拼接/混音导出一致）
    const subDir = `episodes/${ctx.episodeId}/exports/${ctx.exportId}`
    const dirAbs = projectSubdirPath(ctx.project.dramaId, subDir)
    outputDir = dirAbs
    await fsp.mkdir(dirAbs, { recursive: true })
    const baseName = `第${episode.episodeNumber ?? '-'}集-剪辑-v${ctx.revisionNo}-${ctx.exportId}`
    const outputRel = projectStorageRelative(ctx.project.dramaId, subDir, `${baseName}.mp4`)
    const outputAbs = path.join(dirAbs, `${baseName}.mp4`)

    // 预设尺寸同时覆盖 ASS PlayRes，保证烧录字幕与输出画幅一致
    const presetDef = EXPORT_PRESETS[ctx.preset as keyof typeof EXPORT_PRESETS] ?? null
    let assPath: string | undefined
    let srtPath: string | undefined
    if (ctx.subtitleMode === 'burn' && ctx.plan.subtitles.length) {
      assPath = path.join(dirAbs, `${baseName}.ass`)
      srtPath = path.join(dirAbs, `${baseName}.srt`)
      await fsp.writeFile(assPath, buildEditAss(resolveExportPlan(ctx.plan, presetDef)), 'utf8')
      await fsp.writeFile(srtPath, buildEditSrt(ctx.plan), 'utf8')
    } else if (ctx.subtitleMode === 'soft') {
      if (fallbackSrtPath) {
        srtPath = fallbackSrtPath
      } else {
        srtPath = path.join(dirAbs, `${baseName}.srt`)
        await fsp.writeFile(srtPath, buildEditSrt(ctx.plan), 'utf8')
      }
    }

    const { durationMs } = await renderEditVideo({
      plan: ctx.plan,
      preset: presetDef,
      outputPath: outputAbs,
      subtitleMode: ctx.subtitleMode,
      assPath,
      srtPath,
      onProgress: (pct) => {
        if (!ctx.signal.aborted) patch({ progress: Math.max(10, Math.min(95, Math.round(pct))) })
      },
      signal: ctx.signal,
    })

    if (ctx.signal.aborted) throw new Error('导出已取消')
    const frameMs = 1000 / Math.max(1, ctx.plan.project.fps)
    if (Math.abs(durationMs - layout.durationMs) > frameMs) {
      throw new Error(`导出时长偏差超过 1 帧：${durationMs}ms vs ${layout.durationMs}ms`)
    }
    const finalLineageError = getStoryboardPlanLineageError(ctx.episodeId, '登记剪辑导出产物')
    if (finalLineageError) throw new Error(finalLineageError)
    const finalAcceptance = await evaluateEpisodeAcceptanceGate(ctx.episodeId, undefined, { formal: true })
    if (!finalAcceptance.allowed) throw new Error(`正式交付审核未通过：${finalAcceptance.blockers.map(item => item.message).join('；')}`)
    evaluateEditDelivery(ctx.episodeId, ctx.plan)
    if (editDeliveryFingerprint(ctx.episodeId, loadProjectPlan(ctx.project)) !== ctx.inputFingerprint) {
      throw new Error('剪辑导出输入已变化，请重新创建导出')
    }
    if (ctx.signal.aborted) throw new Error('导出已取消')
    const stat = await fsp.stat(outputAbs)
    if (ctx.signal.aborted) throw new Error('导出已取消')
    patch({
      status: 'completed',
      progress: 100,
      outputUrl: outputRel,
      durationMs,
      sizeBytes: stat.size,
      fileName: `${baseName}.mp4`,
      finishedAt: now(),
      paramsJson: JSON.stringify({ setCurrent: ctx.setCurrent, set_current: ctx.setCurrent, title: ctx.title,
        inputFingerprint: ctx.inputFingerprint, dialogueManifest: ctx.dialogueManifest,
        deliveryStateFingerprint: deliveryStateFingerprint(ctx.episodeId, ctx.project.id),
        outputFingerprint: crypto.createHash('sha256').update(await fsp.readFile(outputAbs)).digest('hex') }),
    })

    // 成片投影只能经过 film-hub，保证导出台账、成片指针和当前版本同源。
    projectFilmFromExport(ctx.exportId, ctx.episodeId, { promoteExport: true })
  } catch (cause) {
    if (ctx.signal.aborted) {
      patch({ status: 'cancelled', error: null, finishedAt: now() })
      if (outputDir) await fsp.rm(outputDir, { recursive: true, force: true }).catch(() => {})
    } else {
      patch({
        status: 'failed',
        error: cause instanceof Error ? cause.message.slice(0, 2000) : '导出失败',
        finishedAt: now(),
      })
    }
  } finally {
    const running = RUNNING.get(ctx.project.id)
    if (running?.exportId === ctx.exportId) RUNNING.delete(ctx.project.id)
  }
}

export function cancelEditExport(episodeId: number, exportId: number) {
  const row = db.select().from(schema.episodeExports)
    .where(and(
      eq(schema.episodeExports.id, exportId),
      eq(schema.episodeExports.episodeId, episodeId),
      eq(schema.episodeExports.kind, 'edit'),
      isNull(schema.episodeExports.deletedAt),
    ))
    .get()
  if (!row) throw new EditWorkspaceError(404, 'EXPORT_NOT_FOUND', '导出任务不存在')
  if (row.status === 'cancelled') return getEditExportStatus(episodeId, exportId)
  if (!RUNNING_STATUSES.includes(row.status || '')) {
    throw new EditWorkspaceError(409, 'EDIT_EXPORT_NOT_RUNNING', '导出任务已结束，无法取消')
  }
  db.update(schema.episodeExports)
    .set({ status: 'cancelled', error: null, finishedAt: now() })
    .where(eq(schema.episodeExports.id, exportId)).run()
  const running = row.projectId ? RUNNING.get(row.projectId) : null
  if (running?.exportId === exportId) running.controller.abort()
  return getEditExportStatus(episodeId, exportId)
}

export function getEditExportStatus(episodeId: number, exportId: number) {
  const row = db.select().from(schema.episodeExports)
    .where(and(
      eq(schema.episodeExports.id, exportId),
      eq(schema.episodeExports.episodeId, episodeId),
      isNull(schema.episodeExports.deletedAt),
    ))
    .get()
  if (!row) throw new EditWorkspaceError(404, 'EXPORT_NOT_FOUND', '导出任务不存在')
  return {
    id: row.id,
    episode_id: row.episodeId,
    kind: row.kind,
    preset: row.preset,
    status: row.status,
    progress: row.progress ?? 0,
    subtitle_mode: row.subtitleMode ?? null,
    render_mode: row.renderMode ?? null,
    output_url: row.outputUrl ?? null,
    duration_ms: row.durationMs ?? null,
    size_bytes: row.sizeBytes ?? null,
    error: row.error ?? null,
    project_id: row.projectId ?? null,
    source_merge_id: row.sourceMergeId ?? null,
    edit_revision_id: row.editRevisionId ?? null,
    created_at: row.createdAt,
    finished_at: row.finishedAt ?? null,
  }
}

export async function waitForEditExportCompletion(
  episodeId: number,
  exportId: number,
  options: { timeoutMs?: number; pollMs?: number } = {},
) {
  const timeoutMs = options.timeoutMs ?? 90 * 60 * 1000
  const pollMs = options.pollMs ?? 1000
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const status = getEditExportStatus(episodeId, exportId)
    if (status.status === 'completed') {
      if (!status.output_url) throw new Error(`剪辑导出 #${exportId} 已完成但没有输出文件`)
      return status
    }
    if (status.status === 'failed') throw new Error(status.error || `剪辑导出 #${exportId} 失败`)
    if (status.status === 'cancelled') throw new Error(`剪辑导出 #${exportId} 已取消`)
    await new Promise(resolve => setTimeout(resolve, pollMs))
  }
  throw new Error(`剪辑导出 #${exportId} 超时，仍可在任务中心继续查看`)
}
