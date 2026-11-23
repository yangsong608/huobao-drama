import { Hono } from 'hono'
import { badRequest, created, notFound, success } from '../utils/response.js'
import {
  getV2ConfigSnapshot,
  setActiveV2CoveragePreset,
  setStoryboardPlanEngine,
  setStoryboardV2ProductionEnabled,
  setV2ReviewChecklist,
} from '../services/storyboard-v2-config.js'
import { renderV2PlanMarkdown } from '../services/storyboard-v2-markdown.js'
import {
  confirmV2Plan,
  createV2Plan,
  getLatestV2Plan,
  getV2Plan,
} from '../services/storyboard-v2-store.js'
import {
  confirmPlanDocument,
  createPlanDocumentForEpisode,
  getLatestPlanDocument,
  getPlanDocument,
  renderPlanDocumentMarkdown,
} from '../services/storyboard-plan-document.js'
import { applyPlanDocument } from '../services/storyboard-plan-apply.js'
import {
  approveDirectorPlan,
  applyDirectorPlanPatch,
  createDirectorPlan,
  deriveD1SceneBeatIds,
  getDirectorPlan,
  getLatestDirectorPlan,
  listDirectorPlans,
  restoreDirectorPlan,
  reviseDirectorPlan,
  type DirectorPlanStage,
} from '../services/director-plan.js'
import { captureDirectorPlanContextForEpisode } from '../services/director-plan-context.js'
import { repairDirectorPlanWithAI } from '../services/director-plan-repair.js'
import {
  createLegacyDirectorDraft,
  getLegacyDirectorStatus,
} from '../services/director-legacy-migration.js'
import {
  approveDirectorSketch,
  createDirectorSketches,
  getDirectorSketch,
  listDirectorSketches,
  rejectDirectorSketch,
} from '../services/director-sketch.js'

const app = new Hono()

function parseId(raw: string): number | null {
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function parseStage(raw: unknown): DirectorPlanStage | null {
  return raw === 'preproduction' || raw === 'production' ? raw : null
}

app.post('/director-plans', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(c, '请求体必须是对象')
  const episodeId = Number((body as any).episode_id ?? (body as any).episodeId)
  const stage = parseStage((body as any).stage)
  const plan = (body as any).plan
  if (!Number.isSafeInteger(episodeId) || episodeId <= 0) return badRequest(c, '剧集编号无效')
  if (!stage) return badRequest(c, 'stage 必须是 preproduction 或 production')
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return badRequest(c, 'plan 必须是对象')
  try {
    const context = await captureDirectorPlanContextForEpisode(episodeId)
    const sourceKind = (body as any).source_kind ?? (body as any).sourceKind
    if (sourceKind != null && sourceKind !== 'raw_content' && sourceKind !== 'formatted_script') {
      return badRequest(c, 'source_kind 无效')
    }
    const sourcePlanId = Number((body as any).source_plan_id ?? (body as any).sourcePlanId)
    const saved = await createDirectorPlan({
      episodeId,
      stage,
      plan,
      sourceKind: sourceKind || undefined,
      sourcePlanId: Number.isSafeInteger(sourcePlanId) && sourcePlanId > 0 ? sourcePlanId : undefined,
      createdBy: String((body as any).created_by ?? (body as any).createdBy ?? 'local-operator'),
      context,
    })
    return created(c, saved)
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '创建导演计划失败')
  }
})

app.get('/director-plans/latest/:episodeId', (c) => {
  const episodeId = parseId(c.req.param('episodeId'))
  if (!episodeId) return badRequest(c, '剧集编号无效')
  const rawStage = c.req.query('stage')
  if (rawStage && !parseStage(rawStage)) return badRequest(c, 'stage 必须是 preproduction 或 production')
  const plan = getLatestDirectorPlan(episodeId, rawStage ? parseStage(rawStage)! : undefined)
  if (!plan) return notFound(c, '该集还没有导演计划')
  return success(c, plan)
})

app.get('/director-plans', (c) => {
  const episodeId = parseId(c.req.query('episode_id') || '')
  if (!episodeId) return badRequest(c, 'episode_id 无效')
  const rawStage = c.req.query('stage')
  if (rawStage && !parseStage(rawStage)) return badRequest(c, 'stage 必须是 preproduction 或 production')
  return success(c, listDirectorPlans(episodeId, rawStage ? parseStage(rawStage)! : undefined))
})

app.get('/director-plans/legacy-status/:episodeId', (c) => {
  const episodeId = parseId(c.req.param('episodeId'))
  if (!episodeId) return badRequest(c, '剧集编号无效')
  try {
    return success(c, getLegacyDirectorStatus(episodeId))
  } catch (error) {
    return notFound(c, error instanceof Error ? error.message : '剧集不存在')
  }
})

app.post('/director-plans/legacy-draft', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(c, '请求体必须是对象')
  const episodeId = Number((body as any).episode_id ?? (body as any).episodeId)
  const stage = parseStage((body as any).stage)
  if (!Number.isSafeInteger(episodeId) || episodeId <= 0) return badRequest(c, '剧集编号无效')
  if (!stage) return badRequest(c, 'stage 必须是 preproduction 或 production')
  try {
    return created(c, await createLegacyDirectorDraft(episodeId, stage, {
      createdBy: String((body as any).created_by ?? (body as any).createdBy ?? 'legacy-migration'),
      lang: (body as any).lang ? String((body as any).lang) : undefined,
    }))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '旧剧集迁移失败')
  }
})

app.get('/director-plans/:id', (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演计划编号无效')
  const plan = getDirectorPlan(id)
  if (!plan) return notFound(c, '导演计划不存在')
  return success(c, plan)
})

app.post('/director-plans/:id/approve', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演计划编号无效')
  const body = await c.req.json().catch(() => ({}))
  try {
    return success(c, approveDirectorPlan(id, {
      approvedBy: String((body as any)?.approved_by ?? (body as any)?.approvedBy ?? 'local-operator'),
      note: String((body as any)?.note ?? ''),
    }))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '批准导演计划失败')
  }
})

function patchBody(body: any, id: number) {
  const baseHash = String(body?.base_hash ?? body?.baseHash ?? '')
  if (!baseHash) throw new Error('base_hash 必填')
  const allowPaths = Array.isArray(body?.allow_paths)
    ? body.allow_paths.map((item: any) => String(item || '').trim()).filter(Boolean)
    : Array.isArray(body?.allowPaths)
      ? body.allowPaths.map((item: any) => String(item || '').trim()).filter(Boolean)
      : undefined
  return {
    id,
    baseHash,
    allowPaths,
    reason: String(body?.reason ?? ''),
    createdBy: String(body?.created_by ?? body?.createdBy ?? 'local-operator'),
  }
}

app.post('/director-plans/:id/patch', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演计划编号无效')
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(c, '请求体必须是对象')
  try {
    const base = patchBody(body, id)
    return success(c, applyDirectorPlanPatch(id, {
      baseHash: base.baseHash,
      operations: Array.isArray((body as any).operations) ? (body as any).operations : [],
      reason: base.reason,
      scope: base.allowPaths?.length ? { allowPaths: base.allowPaths } : undefined,
      createdBy: base.createdBy,
    }))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '应用导演计划补丁失败')
  }
})

app.post('/director-plans/:id/revise', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演计划编号无效')
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(c, '请求体必须是对象')
  try {
    const base = patchBody(body, id)
    const plan = (body as any).plan
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return badRequest(c, 'plan 必须是对象')
    return success(c, reviseDirectorPlan(id, {
      baseHash: base.baseHash,
      plan,
      reason: base.reason,
      createdBy: base.createdBy,
    }))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '修改导演计划失败')
  }
})

app.get('/director-plans/:id/sketches', (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演计划编号无效')
  return success(c, listDirectorSketches(id))
})

app.post('/director-plans/:id/sketches', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演计划编号无效')
  const body = await c.req.json().catch(() => ({}))
  try {
    const directorShotIds = Array.isArray((body as any)?.director_shot_ids)
      ? (body as any).director_shot_ids.map((item: any) => String(item || '').trim()).filter(Boolean)
      : undefined
    const referenceImages = Array.isArray((body as any)?.reference_images)
      ? (body as any).reference_images.map((item: any) => String(item || '').trim()).filter(Boolean)
      : undefined
    const result = await createDirectorSketches(id, {
      directorShotIds,
      configId: Number.isSafeInteger(Number((body as any)?.config_id)) ? Number((body as any).config_id) : undefined,
      model: (body as any)?.model ? String((body as any).model) : undefined,
      size: (body as any)?.size ? String((body as any).size) : undefined,
      referenceImages,
      createdBy: String((body as any)?.created_by ?? 'local-operator'),
    })
    return created(c, result)
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '生成导演草图失败')
  }
})

app.get('/director-sketches/:id', (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演草图编号无效')
  const sketch = getDirectorSketch(id)
  if (!sketch) return notFound(c, '导演草图不存在')
  return success(c, sketch)
})

app.post('/director-sketches/:id/approve', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演草图编号无效')
  const body = await c.req.json().catch(() => ({}))
  try {
    return success(c, approveDirectorSketch(id, {
      approvedBy: String((body as any)?.approved_by ?? 'local-operator'),
      note: String((body as any)?.note ?? ''),
    }))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '批准导演草图失败')
  }
})

app.post('/director-sketches/:id/reject', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演草图编号无效')
  const body = await c.req.json().catch(() => ({}))
  try {
    return success(c, rejectDirectorSketch(id, String((body as any)?.note ?? '')))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '拒绝导演草图失败')
  }
})

app.post('/director-plans/:id/derive-scene-beats', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演计划编号无效')
  const body = await c.req.json().catch(() => ({}))
  try {
    return success(c, deriveD1SceneBeatIds(id, {
      createdBy: String((body as any)?.created_by ?? (body as any)?.createdBy ?? 'local-operator'),
    }))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '补全场次 Beat 失败')
  }
})

app.post('/director-plans/:id/restore', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演计划编号无效')
  const body = await c.req.json().catch(() => ({}))
  try {
    return success(c, restoreDirectorPlan(id, {
      createdBy: String((body as any)?.created_by ?? 'local-operator'),
      reason: String((body as any)?.reason ?? ''),
    }))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '恢复导演计划失败')
  }
})

app.post('/director-plans/:id/repair', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '导演计划编号无效')
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(c, '请求体必须是对象')
  const requirement = String((body as any).requirement ?? '').trim()
  if (!requirement) return badRequest(c, 'requirement 必填')
  try {
    const baseHash = String((body as any).base_hash ?? (body as any).baseHash ?? '')
    const allowPaths = Array.isArray((body as any).allow_paths)
      ? (body as any).allow_paths.map((item: any) => String(item || '').trim()).filter(Boolean)
      : undefined
    return success(c, await repairDirectorPlanWithAI(id, {
      requirement,
      baseHash: baseHash || undefined,
      allowPaths,
      model: (body as any).model ? String((body as any).model) : undefined,
      configId: Number.isSafeInteger(Number((body as any).config_id)) ? Number((body as any).config_id) : undefined,
      lang: (body as any).lang ? String((body as any).lang) : undefined,
    }))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : 'AI 修复导演计划失败')
  }
})

app.post('/plans', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return badRequest(c, '请求体必须是对象')
  }
  const episodeId = Number((body as any).episode_id ?? (body as any).episodeId)
  if (!Number.isSafeInteger(episodeId) || episodeId <= 0) return badRequest(c, '剧集编号无效')
  const minDuration = (body as any).min_duration ?? (body as any).minDuration
  const maxDuration = (body as any).max_duration ?? (body as any).maxDuration
  const coveragePresetKey = (body as any).coverage_preset_key ?? (body as any).coveragePresetKey
  const planKind = String((body as any).plan_kind ?? (body as any).planKind ?? (body as any).planner ?? 'v2').trim()
  try {
    if (planKind === 'v3') {
      const p1 = (body as any).p1 && typeof (body as any).p1 === 'object' ? (body as any).p1 : {}
      const profile = (body as any).profile && typeof (body as any).profile === 'object' ? (body as any).profile : {}
      return created(c, await createPlanDocumentForEpisode({
        episodeId,
        options: {
          p1: {
            shotTargetSeconds: p1.shot_target_seconds ?? p1.shotTargetSeconds,
            maxShotSeconds: p1.max_shot_seconds ?? p1.maxShotSeconds,
            maxInsertsPerScene: p1.max_inserts_per_scene ?? p1.maxInsertsPerScene,
          },
          p2: (body as any).p2 && typeof (body as any).p2 === 'object' ? (body as any).p2 : undefined,
          profile: {
            provider: profile.provider,
            model: profile.model,
            resolution: profile.resolution,
            minSeconds: profile.min_seconds ?? profile.minSeconds,
            maxSeconds: profile.max_seconds ?? profile.maxSeconds,
          },
          soundUnits: Array.isArray((body as any).sound_units) ? (body as any).sound_units : undefined,
        },
      }))
    }
    return created(c, await createV2Plan({
      episodeId,
      minDuration: minDuration === undefined ? undefined : Number(minDuration),
      maxDuration: maxDuration === undefined ? undefined : Number(maxDuration),
      coveragePresetKey: typeof coveragePresetKey === 'string' ? coveragePresetKey : undefined,
    }))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '生成计划失败')
  }
})

app.get('/coverage-presets', (c) => success(c, getV2ConfigSnapshot()))

app.put('/plan-engine', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object') return badRequest(c, '请求体必须是对象')
  return success(c, { plan_engine: setStoryboardPlanEngine((body as any).engine) })
})

app.put('/coverage-presets/active', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return badRequest(c, '请求体必须是对象')
  }
  try {
    const preset = setActiveV2CoveragePreset((body as any).key)
    return success(c, { preset, ...getV2ConfigSnapshot() })
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '保存覆盖预设失败')
  }
})

app.put('/production', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return badRequest(c, '请求体必须是对象')
  }
  return success(c, { production_enabled: setStoryboardV2ProductionEnabled((body as any).enabled) })
})

app.get('/review-checklist', (c) => success(c, getV2ConfigSnapshot().review_checklist))

app.put('/review-checklist', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return badRequest(c, '请求体必须是对象')
  }
  const enabled = Array.isArray(body) ? body : (body as any).enabled
  if (!Array.isArray(enabled)) return badRequest(c, 'enabled 必须是数组')
  return success(c, setV2ReviewChecklist(enabled))
})

app.get('/plans/latest/:episodeId', (c) => {
  const episodeId = parseId(c.req.param('episodeId'))
  if (!episodeId) return badRequest(c, '剧集编号无效')
  const kind = String(c.req.query('kind') || c.req.query('plan_kind') || 'v2').trim()
  if (kind === 'v3') {
    const plan = getLatestPlanDocument(episodeId)
    if (!plan) return notFound(c, '该集还没有五层计划')
    return success(c, plan)
  }
  const plan = getLatestV2Plan(episodeId)
  if (!plan) return notFound(c, '该集还没有 V2 计划')
  return success(c, plan)
})

app.get('/plans/:id', (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '计划编号无效')
  const plan = getV2Plan(id) || getPlanDocument(id)
  if (!plan) return notFound(c, '计划不存在')
  return success(c, plan)
})

app.get('/plans/:id/markdown', (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '计划编号无效')
  const plan = getV2Plan(id)
  if (plan) return success(c, { markdown: renderV2PlanMarkdown(plan.plan) })
  const document = getPlanDocument(id)
  if (!document) return notFound(c, '计划不存在')
  return success(c, { markdown: renderPlanDocumentMarkdown(document.document) })
})

app.post('/plans/:id/apply', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '计划编号无效')
  const body = await c.req.json().catch(() => ({}))
  try {
    return success(c, applyPlanDocument(id, { replace: (body as any)?.replace !== false }))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '应用计划失败')
  }
})

app.post('/plans/:id/confirm', (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '计划编号无效')
  try {
    if (getV2Plan(id)) return success(c, confirmV2Plan(id))
    if (getPlanDocument(id)) return success(c, confirmPlanDocument(id))
    return notFound(c, '计划不存在')
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '确认计划失败')
  }
})

export default app
