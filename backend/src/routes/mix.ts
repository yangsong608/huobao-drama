/**
 * 阶段 4 混音路由（设计 8.12）
 *
 * - 分离任务与素材：/episodes/:id/audio/separate*、/audio/assets*
 * - 混音计划与总线：/episodes/:id/mix、/mix/buses
 * - 版本：/mix/revisions*
 * - 试听与导出：/mix/preview、/mix/render
 *
 * 错误映射：AudioEngineError → 503，业务错误 400/409，不存在 404。
 */
import fs from 'fs'
import path from 'path'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { badRequest, notFound, serverError, success } from '../utils/response.js'
import { db, schema } from '../db/index.js'
import { asc, eq } from 'drizzle-orm'
import {
  MIX_BUS_KEYS,
  MixPlanError,
  compileEpisodePlan,
  compilePlanWithoutSource,
  compileMixPlanDetailed,
  ensureDefaultBuses,
  excludeMixLine,
  hashMixPlan,
  listMixExcludedLines,
  restoreMixLine,
  saveMixPlan,
  saveMixBuses,
  createMixRevision,
  listMixRevisions,
  restoreMixRevision,
  type MixBus,
  type MixBusKey,
  type MixClip,
  type MixPlan,
  type MixTrack,
  type MixPlanInputBus,
} from '../services/mix-plan.js'
import {
  MixSourceError,
  persistMixSource,
} from '../services/mix-source.js'
import { getAbsolutePath } from '../utils/storage.js'
import { renderMixAudio } from '../services/mix-render.js'
import { deliveryEvidenceInput } from '../services/delivery-reviews.js'
import { deliveryStateFingerprint } from '../services/delivery-state.js'
import { evaluateRequiredDialogue } from '../services/mix-plan.js'
import { projectStorageRelative, projectSubdirPath } from '../services/project-storage.js'
import { resolveEditBasisFilm } from '../services/edit-project-service.js'
import {
  SeparationError,
  startEpisodeSeparation,
  getSeparationStatus,
  cancelEpisodeSeparation,
  importEpisodeAudioAsset,
  listEpisodeAssets,
  deleteEpisodeAsset,
  autoCreateStemTracks,
} from '../services/audio-separation.js'
import { AudioUploadError, AUDIO_MAX_BYTES } from '../utils/audio-upload.js'
import { bodyLimit } from 'hono/body-limit'
import { AudioEngineError, type SeparationEngine } from '../services/audio-engine.js'
import {
  cancelSoundscape,
  getSoundscapeStatus,
  isSoundscapeRunning,
  previewSoundscape,
  startSoundscape,
  type SoundscapeDeps,
} from '../services/soundscape.js'
import { SoundscapeError, parseSoundscapeRequest } from '../services/soundscape-compiler.js'
import {
  assertWorkflowActionReady,
  isWorkflowActionBlockedError,
} from '../services/episode-workflow-state.js'

const app = new Hono()

app.onError((error, c) => handleError(c, error, '混音操作失败'))

const SEPARATION_ENGINES: SeparationEngine[] = ['uvr', 'demucs', 'basic']
const PREVIEW_MIN_MS = 500
const PREVIEW_MAX_MS = 30000

function parseId(raw: string | undefined): number | null {
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function findEpisode(episodeId: number) {
  return db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get() ?? null
}

function statusError(c: Context, status: 400 | 404 | 409 | 503, message: string) {
  if (status === 404) return notFound(c, message)
  return c.json({ code: status, message }, status)
}

function handleError(c: Context, error: any, fallback: string) {
  if (isWorkflowActionBlockedError(error)) {
    return c.json({ code: 'WORKFLOW_ACTION_BLOCKED', message: error.message }, 409)
  }
  if (error instanceof AudioEngineError) {
    return c.json({ code: 503, message: error.message, error_code: error.code }, 503)
  }
  if (error instanceof MixSourceError) {
    return c.json({ code: error.code, message: error.message }, error.status)
  }
  if (error instanceof MixPlanError || error instanceof SeparationError) {
    return statusError(c, error.status, error.message)
  }
  if (error instanceof SoundscapeError) {
    return statusError(c, error.status, error.message)
  }
  if (error instanceof Error && error.name === 'MixRenderError') {
    return badRequest(c, error.message)
  }
  return serverError(c, error?.message || fallback)
}

async function assertMixAction(episodeId: number) {
  await assertWorkflowActionReady(episodeId, 'storyboard.mix')
}

function busInput(raw: any): MixPlanInputBus {
  return {
    id: raw?.id,
    key: raw?.key,
    volume: raw?.volume,
    muted: raw?.muted,
    solo: raw?.solo,
    ducking: raw?.ducking,
    duckRatio: raw?.duckRatio !== undefined ? raw.duckRatio : raw?.duck_ratio,
    duckAttackMs: raw?.duckAttackMs !== undefined ? raw.duckAttackMs : raw?.duck_attack_ms,
    duckReleaseMs: raw?.duckReleaseMs !== undefined ? raw.duckReleaseMs : raw?.duck_release_ms,
    lufsTarget: raw?.lufsTarget !== undefined ? raw.lufsTarget : raw?.lufs_target,
    limiterCeiling: raw?.limiterCeiling !== undefined ? raw.limiterCeiling : raw?.limiter_ceiling,
  }
}

function serializeBus(row: ReturnType<typeof ensureDefaultBuses>[number]) {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    volume: row.volume ?? 1,
    muted: Boolean(row.muted),
    solo: Boolean(row.solo),
    ducking: Boolean(row.ducking),
    duckRatio: row.duckRatio ?? 6,
    duckAttackMs: row.duckAttackMs ?? 20,
    duckReleaseMs: row.duckReleaseMs ?? 250,
    lufsTarget: row.lufsTarget ?? null,
    limiterCeiling: row.limiterCeiling ?? null,
  }
}

function mixDir(dramaId: number): string {
  return path.join(projectSubdirPath(dramaId, 'audio'), 'mix')
}

function audioLogicalUrl(dramaId: number, file: string): string {
  const root = projectSubdirPath(dramaId, 'audio')
  const relative = path.relative(root, file).split(path.sep).join('/')
  return projectStorageRelative(dramaId, 'audio', relative)
}

function roundRange(value: unknown): number | null {
  const n = Number(value)
  return Number.isFinite(n) ? Math.round(n) : null
}

function sourceQueryId(c: Context): number | null | undefined {
  const raw = c.req.query('source_film_id')
  if (raw === undefined || raw === '') return undefined
  return parseId(raw) ?? null
}

function planResponse(plan: any, warnings: any[]) {
  return { ...plan, source_film: plan.source ?? null, source_warnings: warnings }
}

app.get('/episodes/:id/mix', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  const episode = findEpisode(episodeId)
  if (!episode) return notFound(c, '集不存在')
  const sourceFilmId = sourceQueryId(c)
  if (sourceFilmId === null) return badRequest(c, '源成片编号无效')
  // 配音/混音的作业对象是拼接成片：剪辑产出（kind=edit）是下游产物，不能作为混音源，
  // 否则会形成「混音→剪辑→混音」的环，还会把已含人声的成片再叠一层配音。
  const basisFilmId = sourceFilmId ? resolveEditBasisFilm(episodeId, sourceFilmId) : sourceFilmId
  try {
    const { plan, warnings } = await compileEpisodePlan(episodeId, episode.dramaId, basisFilmId)
    return success(c, planResponse(plan, warnings))
  } catch (error: any) {
    return handleError(c, error, '读取混音计划失败')
  }
})

app.put('/episodes/:id/mix/source', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  const episode = findEpisode(episodeId)
  if (!episode) return notFound(c, '集不存在')
  await assertMixAction(episodeId)
  const body = await c.req.json().catch(() => ({}))
  const filmId = parseId(String(body.film_id ?? ''))
  if (!filmId) return badRequest(c, '缺少源成片')
  // 同 GET：选择剪辑产出时归一到它的拼接源，混音始终基于拼接成片。
  const basisFilmId = resolveEditBasisFilm(episodeId, filmId)
  try {
    await persistMixSource(episodeId, basisFilmId)
    const { plan, warnings } = await compileMixPlanDetailed(episodeId, episode.dramaId)
    return success(c, planResponse(plan, warnings))
  } catch (error: any) {
    return handleError(c, error, '切换源成片失败')
  }
})

app.put('/episodes/:id/mix', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  const episode = findEpisode(episodeId)
  if (!episode) return notFound(c, '集不存在')
  if (isSoundscapeRunning(episodeId)) {
    return statusError(c, 409, '声音生成中，暂不能保存混音')
  }
  await assertMixAction(episodeId)
  const body = await c.req.json().catch(() => ({}))
  try {
    let plan: MixPlan
    try {
      plan = await saveMixPlan(episodeId, episode.dramaId, {
        buses: Array.isArray(body.buses) ? body.buses.map(busInput) : undefined,
        tracks: Array.isArray(body.tracks) ? body.tracks : undefined,
        clips: Array.isArray(body.clips) ? body.clips : undefined,
        virtualTracks: Array.isArray(body.virtualTracks) ? body.virtualTracks : undefined,
      })
    } catch (error) {
      // 保存已落库后才会编译返回值；集内无任何可用成片时降级为无源计划
      if (error instanceof MixSourceError && error.status === 400 && error.code === 'MIX_SOURCE_MISSING') {
        plan = await compilePlanWithoutSource(episodeId, episode.dramaId)
      } else {
        throw error
      }
    }
    return success(c, plan)
  } catch (error: any) {
    return handleError(c, error, '保存混音计划失败')
  }
})

app.get('/episodes/:id/mix/buses', (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  if (!findEpisode(episodeId)) return notFound(c, '集不存在')
  try {
    return success(c, { items: ensureDefaultBuses(episodeId).map(serializeBus) })
  } catch (error: any) {
    return handleError(c, error, '读取总线失败')
  }
})

app.put('/episodes/:id/mix/buses', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  if (!findEpisode(episodeId)) return notFound(c, '集不存在')
  await assertMixAction(episodeId)
  const body = await c.req.json().catch(() => ({}))
  try {
    const buses = Array.isArray(body) ? body : Array.isArray(body.buses) ? body.buses : null
    if (!buses) return badRequest(c, '缺少总线列表')
    return success(c, { items: saveMixBuses(episodeId, buses.map(busInput)).map(serializeBus) })
  } catch (error: any) {
    return handleError(c, error, '保存总线失败')
  }
})

app.get('/episodes/:id/mix/revisions', (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  try {
    return success(c, { items: listMixRevisions(episodeId) })
  } catch (error: any) {
    return handleError(c, error, '读取混音版本失败')
  }
})

app.post('/episodes/:id/mix/revisions', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  await assertMixAction(episodeId)
  const body = await c.req.json().catch(() => ({}))
  try {
    return success(c, await createMixRevision(episodeId, body.note))
  } catch (error: any) {
    return handleError(c, error, '保存混音版本失败')
  }
})

app.post('/episodes/:id/mix/revisions/:revisionId/restore', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  const revisionId = parseId(c.req.param('revisionId'))
  if (!episodeId) return badRequest(c, '集编号无效')
  if (!revisionId) return badRequest(c, '版本编号无效')
  await assertMixAction(episodeId)
  try {
    return success(c, restoreMixRevision(episodeId, revisionId))
  } catch (error: any) {
    return handleError(c, error, '恢复混音版本失败')
  }
})

app.get('/episodes/:id/mix/lines/excluded', (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  if (!findEpisode(episodeId)) return notFound(c, '集不存在')
  try {
    return success(c, { items: listMixExcludedLines(episodeId) })
  } catch (error: any) {
    return handleError(c, error, '读取已移除台词失败')
  }
})

app.delete('/episodes/:id/mix/lines/:lineId', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  const lineId = parseId(c.req.param('lineId'))
  if (!episodeId) return badRequest(c, '集编号无效')
  if (!lineId) return badRequest(c, '台词编号无效')
  const episode = findEpisode(episodeId)
  if (!episode) return notFound(c, '集不存在')
  await assertMixAction(episodeId)
  try {
    const items = excludeMixLine(episodeId, lineId)
    const { plan, warnings } = await compileEpisodePlan(episodeId, episode.dramaId)
    return success(c, { items, plan: planResponse(plan, warnings) })
  } catch (error: any) {
    return handleError(c, error, '移除台词失败')
  }
})

app.post('/episodes/:id/mix/lines/:lineId/restore', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  const lineId = parseId(c.req.param('lineId'))
  if (!episodeId) return badRequest(c, '集编号无效')
  if (!lineId) return badRequest(c, '台词编号无效')
  const episode = findEpisode(episodeId)
  if (!episode) return notFound(c, '集不存在')
  await assertMixAction(episodeId)
  try {
    const items = restoreMixLine(episodeId, lineId)
    const { plan, warnings } = await compileEpisodePlan(episodeId, episode.dramaId)
    return success(c, { items, plan: planResponse(plan, warnings) })
  } catch (error: any) {
    return handleError(c, error, '恢复台词失败')
  }
})

app.post('/episodes/:id/mix/preview', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  const episode = findEpisode(episodeId)
  if (!episode) return notFound(c, '集不存在')
  await assertMixAction(episodeId)
  const body = await c.req.json().catch(() => ({}))
  try {
    const { plan } = await compileEpisodePlan(episodeId, episode.dramaId)
    if (plan.durationMs <= 0) throw new MixPlanError('本集还没有可用的音频片段，无法试听')
    const start = Math.max(0, Math.min(plan.durationMs - 1, roundRange(body.start_ms ?? body.startMs) ?? 0))
    const rawEnd = roundRange(body.end_ms ?? body.endMs)
    let end = rawEnd == null ? Math.min(plan.durationMs, start + 15000) : rawEnd
    end = Math.max(start, Math.min(plan.durationMs, end))
    if (end - start < PREVIEW_MIN_MS) {
      return badRequest(c, `试听范围太短，至少 ${PREVIEW_MIN_MS}ms`)
    }
    if (end - start > PREVIEW_MAX_MS) end = start + PREVIEW_MAX_MS

    const reviewInputHash = deliveryEvidenceInput(episodeId).inputHash
    const planHash = `${hashMixPlan(plan)}-${reviewInputHash}`
    const dir = mixDir(episode.dramaId)
    const outputPath = path.join(dir, `preview-${planHash.slice(0, 12)}-${reviewInputHash.slice(0, 16)}-${start}-${end}.wav`)
    const cached = fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0
    if (!cached) {
      await renderMixAudio(plan, { outputPath, format: 'wav', startMs: start, endMs: end })
    }
    if (deliveryEvidenceInput(episodeId).inputHash !== reviewInputHash) {
      fs.rmSync(outputPath, { force: true })
      throw new MixPlanError('试听期间输入已变化，请重新生成当前片段', 409)
    }
    return success(c, {
      url: audioLogicalUrl(episode.dramaId, outputPath),
      startMs: start,
      endMs: end,
      durationMs: end - start,
      planHash,
      reviewInputHash,
      cached,
    })
  } catch (error: any) {
    return handleError(c, error, '生成试听失败')
  }
})

app.post('/episodes/:id/mix/render', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  const episode = findEpisode(episodeId)
  if (!episode) return notFound(c, '集不存在')
  await assertMixAction(episodeId)
  const body = await c.req.json().catch(() => ({}))
  const format = body.format === undefined ? 'm4a' : String(body.format)
  if (format !== 'wav' && format !== 'm4a') return badRequest(c, '导出格式仅支持 wav 或 m4a')
  try {
    const { plan } = await compileEpisodePlan(episodeId, episode.dramaId)
    if (plan.durationMs <= 0) throw new MixPlanError('本集还没有可用的音频片段，无法导出')
      const dialogue = await evaluateRequiredDialogue(plan)
      if (!dialogue.ok) throw new MixPlanError('必需对白尚未完整进入混音', 409)
      const expectedInput = deliveryStateFingerprint(episodeId)
    const outputPath = path.join(mixDir(episode.dramaId), `mix-${episodeId}-${Date.now()}.${format}`)
    const result = await renderMixAudio(plan, { outputPath, format })
      if (expectedInput !== deliveryStateFingerprint(episodeId)) {
        fs.rmSync(outputPath, { force: true })
        throw new MixPlanError('混音期间输入已变化，请重新导出', 409)
      }
    return success(c, {
      url: audioLogicalUrl(episode.dramaId, outputPath),
      outputPath: result.outputPath,
      format,
      durationMs: result.durationMs,
      planHash: hashMixPlan(plan),
    })
  } catch (error: any) {
    return handleError(c, error, '混音导出失败')
  }
})

app.post('/episodes/:id/audio/separate', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  const episode = findEpisode(episodeId)
  if (!episode) return notFound(c, '集不存在')
  await assertMixAction(episodeId)
  const body = await c.req.json().catch(() => ({}))
  const engine = body.engine === undefined ? undefined : String(body.engine)
  if (engine !== undefined && !SEPARATION_ENGINES.includes(engine as SeparationEngine)) {
    return badRequest(c, '分离引擎无效')
  }
  try {
    return success(c, await startEpisodeSeparation(episodeId, episode.dramaId, {
      engine: engine as SeparationEngine | undefined,
      model: body.model ? String(body.model) : undefined,
      diarization: Boolean(body.diarization),
      force: Boolean(body.force),
    }))
  } catch (error: any) {
    return handleError(c, error, '创建分离任务失败')
  }
})

app.get('/episodes/:id/audio/separate/status', (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  try {
    return success(c, getSeparationStatus(episodeId))
  } catch (error: any) {
    return handleError(c, error, '读取分离状态失败')
  }
})

app.post('/episodes/:id/audio/separate/cancel', (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  try {
    return success(c, { cancelled: cancelEpisodeSeparation(episodeId) })
  } catch (error: any) {
    return handleError(c, error, '取消分离任务失败')
  }
})

app.get('/episodes/:id/audio/assets', (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  try {
    return success(c, { items: listEpisodeAssets(episodeId) })
  } catch (error: any) {
    return handleError(c, error, '读取音频素材失败')
  }
})

app.post('/episodes/:id/audio/assets/import', bodyLimit({
  maxSize: AUDIO_MAX_BYTES + 64 * 1024,
  onError: (c) => badRequest(c, '音频文件大小不能超过 20MB'),
}), async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '集编号无效')
  if (!findEpisode(episodeId)) return notFound(c, '集不存在')
  await assertMixAction(episodeId)
  const body = await c.req.parseBody()
  try {
    return success(c, { asset: await importEpisodeAudioAsset(episodeId, body.file) })
  } catch (error: any) {
    if (error instanceof AudioUploadError) return badRequest(c, error.message)
    return handleError(c, error, '导入音频素材失败')
  }
})

app.delete('/episodes/:id/audio/assets/:assetId', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  const assetId = parseId(c.req.param('assetId'))
  if (!episodeId) return badRequest(c, '集编号无效')
  if (!assetId) return badRequest(c, '素材编号无效')
  await assertMixAction(episodeId)
  try {
    return success(c, { deleted: deleteEpisodeAsset(episodeId, assetId) })
  } catch (error: any) {
    return handleError(c, error, '删除音频素材失败')
  }
})

app.get('/episodes/:id/audio/assets/:assetId/download', (c) => {
  const episodeId = parseId(c.req.param('id'))
  const assetId = parseId(c.req.param('assetId'))
  if (!episodeId) return badRequest(c, '集编号无效')
  if (!assetId) return badRequest(c, '素材编号无效')
  const asset = listEpisodeAssets(episodeId).find(item => item.id === assetId)
  if (!asset?.url || asset.status !== 'ready') return notFound(c, '音频素材不存在或尚未生成')
  let file: string
  try {
    file = getAbsolutePath(asset.url)
  } catch {
    return notFound(c, '音频素材文件不存在')
  }
  if (!fs.existsSync(file)) return notFound(c, '音频素材文件不存在')
  let meta: Record<string, any> = {}
  try { meta = JSON.parse(asset.metadataJson || '{}') } catch {}
  const ext = path.extname(file).toLowerCase() || '.wav'
  const mime = ext === '.mp3'
    ? 'audio/mpeg'
    : ext === '.flac'
      ? 'audio/flac'
      : ext === '.ogg'
        ? 'audio/ogg'
        : ext === '.m4a' || ext === '.aac'
          ? 'audio/mp4'
          : 'audio/wav'
  const categoryLabel = meta.source === 'sound-plan'
    ? ({ ambience: '环境声', sfx: '音效', bgm: 'BGM' } as Record<string, string>)[String(meta.category || '')] || '声音'
    : '音频素材'
  const range = meta.fromShotNumber && meta.toShotNumber
    ? `-${meta.fromShotNumber}-${meta.toShotNumber}`
    : ''
  const baseName = `声音设计-${categoryLabel}${range}`.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
  const filename = `${baseName || `audio-${asset.id}`}${ext}`
  const asciiName = `sound-design-${asset.id}${ext}`
  return c.body(new Uint8Array(fs.readFileSync(file)), 200, {
    'Content-Type': mime,
    'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  })
})

app.post('/episodes/:id/audio/assets/:assetId/tracks', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  const assetId = parseId(c.req.param('assetId'))
  if (!episodeId) return badRequest(c, '集编号无效')
  if (!assetId) return badRequest(c, '素材编号无效')
  await assertMixAction(episodeId)
  try {
    const asset = listEpisodeAssets(episodeId).find((item) => item.id === assetId)
    if (!asset) return notFound(c, '音频素材不存在')
    return success(c, autoCreateStemTracks(episodeId, [assetId]))
  } catch (error: any) {
    return handleError(c, error, '自动建轨失败')
  }
})

export function createSoundscapeRoutes(deps: SoundscapeDeps = {}) {
  const routes = new Hono()
  routes.onError((error, c) => handleError(c, error, '声音设计操作失败'))

  routes.post('/episodes/:id/audio/soundscape/preview', async (c) => {
    const episodeId = parseId(c.req.param('id'))
    if (!episodeId) return badRequest(c, '集编号无效')
    const episode = findEpisode(episodeId)
    if (!episode) return notFound(c, '集不存在')
    await assertMixAction(episodeId)
    const body = await c.req.json().catch(() => ({}))
    try {
      const request = parseSoundscapeRequest(body)
      const result = await previewSoundscape(episodeId, episode.dramaId, request, deps)
      return success(c, {
        mode: result.plan.mode,
        items: result.plan.items,
        warnings: result.plan.warnings,
        counts: result.plan.counts,
        estimatedSeconds: result.plan.estimatedSeconds,
        degraded: result.plan.degraded,
        model: result.model,
        workflowHash: result.workflowHash,
        normalizeLoudness: result.normalizeLoudness,
      })
    } catch (error: any) {
      return handleError(c, error, '预览声音生成失败')
    }
  })

  routes.post('/episodes/:id/audio/soundscape', async (c) => {
    const episodeId = parseId(c.req.param('id'))
    if (!episodeId) return badRequest(c, '集编号无效')
    const episode = findEpisode(episodeId)
    if (!episode) return notFound(c, '集不存在')
    await assertMixAction(episodeId)
    const body = await c.req.json().catch(() => ({}))
    try {
      const request = parseSoundscapeRequest(body)
      const started = await startSoundscape(episodeId, episode.dramaId, request, deps)
      return success(c, started)
    } catch (error: any) {
      return handleError(c, error, '启动声音生成失败')
    }
  })

  routes.get('/episodes/:id/audio/soundscape/status', (c) => {
    const episodeId = parseId(c.req.param('id'))
    if (!episodeId) return badRequest(c, '集编号无效')
    try {
      return success(c, getSoundscapeStatus(episodeId))
    } catch (error: any) {
      return handleError(c, error, '读取声音生成状态失败')
    }
  })

  routes.post('/episodes/:id/audio/soundscape/cancel', (c) => {
    const episodeId = parseId(c.req.param('id'))
    if (!episodeId) return badRequest(c, '集编号无效')
    try {
      if (!cancelSoundscape(episodeId)) {
        return statusError(c, 409, '当前没有运行中的声音生成任务')
      }
      return success(c, { status: 'cancelled' })
    } catch (error: any) {
      return handleError(c, error, '取消声音生成失败')
    }
  })

  return routes
}

app.route('/', createSoundscapeRoutes())

export default app
