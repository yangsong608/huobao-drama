import { Hono } from 'hono'
import { badRequest, created, notFound, success } from '../utils/response.js'
import { getPlanGuidanceSnapshot } from '../services/storyboard-plan-guidance.js'
import {
  getLatestPlanDocument,
  getPlanDocument,
  renderPlanDocumentMarkdown,
} from '../services/storyboard-plan-document.js'
import { produceCrewStoryboardPlan } from '../services/crew-plan-automation.js'
import {
  approvedPair,
  planPairReviewHistory,
} from '../services/production-contracts.js'
import {
  healedSoundPlanRow,
  latestSoundPlanForStoryboardPlan,
} from '../services/sound-plan-contract.js'
import { produceCrewPlanSpecialists, planSpecialistState } from '../services/crew-specialist-automation.js'
import { produceCrewSoundPlan } from '../services/crew-sound-plan-automation.js'
import { produceCrewPlanPair } from '../services/crew-plan-pair-automation.js'
import { reviseStoryboardPlan } from '../services/storyboard-plan-revision.js'
import {
  approveDirectorPlan,
  applyDirectorPlanPatch,
  createDirectorPlan,
  directorSourceFingerprint,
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
import { workflowGate } from '../utils/workflow-gate.js'

const app = new Hono()

function parseId(raw: string): number | null {
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function parseStage(raw: unknown): DirectorPlanStage | null {
  return raw === 'preproduction' || raw === 'production' ? raw : null
}

function directorAction(stage: DirectorPlanStage, verb: 'generate' | 'repair' | 'approve') {
  return `${stage === 'preproduction' ? 'd0' : 'd1'}.${verb}`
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
  const workflowBlocked = await workflowGate(c, episodeId, directorAction(stage, 'generate'))
  if (workflowBlocked) return workflowBlocked
  try {
    const expectedInputFingerprint = directorSourceFingerprint(episodeId, stage)
    const context = await captureDirectorPlanContextForEpisode(episodeId, 'zh', stage)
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
      expectedInputFingerprint,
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
  const workflowBlocked = await workflowGate(c, episodeId, directorAction(stage, 'generate'))
  if (workflowBlocked) return workflowBlocked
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
  const plan = getDirectorPlan(id)
  if (!plan) return notFound(c, '导演计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, directorAction(plan.stage, 'approve'))
  if (workflowBlocked) return workflowBlocked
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
  const plan = getDirectorPlan(id)
  if (!plan) return notFound(c, '导演计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, directorAction(plan.stage, 'repair'))
  if (workflowBlocked) return workflowBlocked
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
  const plan = getDirectorPlan(id)
  if (!plan) return notFound(c, '导演计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, directorAction(plan.stage, 'repair'))
  if (workflowBlocked) return workflowBlocked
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
  const plan = getDirectorPlan(id)
  if (!plan) return notFound(c, '导演计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, directorAction(plan.stage, 'repair'))
  if (workflowBlocked) return workflowBlocked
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
  const sketch = getDirectorSketch(id)
  if (!sketch) return notFound(c, '导演草图不存在')
  const plan = getDirectorPlan(sketch.plan_id)
  if (!plan) return notFound(c, '导演计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, directorAction(plan.stage, 'repair'))
  if (workflowBlocked) return workflowBlocked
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
  const sketch = getDirectorSketch(id)
  if (!sketch) return notFound(c, '导演草图不存在')
  const plan = getDirectorPlan(sketch.plan_id)
  if (!plan) return notFound(c, '导演计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, directorAction(plan.stage, 'repair'))
  if (workflowBlocked) return workflowBlocked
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
  const plan = getDirectorPlan(id)
  if (!plan) return notFound(c, '导演计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, directorAction(plan.stage, 'repair'))
  if (workflowBlocked) return workflowBlocked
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
  const plan = getDirectorPlan(id)
  if (!plan) return notFound(c, '导演计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, directorAction(plan.stage, 'repair'))
  if (workflowBlocked) return workflowBlocked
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
  const plan = getDirectorPlan(id)
  if (!plan) return notFound(c, '导演计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, directorAction(plan.stage, 'repair'))
  if (workflowBlocked) return workflowBlocked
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
  const workflowBlocked = await workflowGate(c, episodeId, 'storyboard.plan')
  if (workflowBlocked) return workflowBlocked
  try {
    const p1 = (body as any).p1 || {}
    const profile = (body as any).profile || {}
    const result = await produceCrewStoryboardPlan(episodeId, {
      p1: {
        shotTargetSeconds: p1.shot_target_seconds ?? p1.shotTargetSeconds,
        maxShotSeconds: p1.max_shot_seconds ?? p1.maxShotSeconds,
        maxInsertsPerScene: p1.max_inserts_per_scene ?? p1.maxInsertsPerScene,
      },
      p2: (body as any).p2,
      profile: {
        provider: profile.provider,
        model: profile.model,
        resolution: profile.resolution,
        minSeconds: profile.min_seconds ?? profile.minSeconds,
        maxSeconds: profile.max_seconds ?? profile.maxSeconds,
      },
      soundUnits: Array.isArray((body as any).sound_units) ? (body as any).sound_units : undefined,
    })
    return created(c, {
      ...result.view,
      review_approved: result.reviewApproved,
      review_rounds: result.reviewRounds,
    })
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '生成计划失败')
  }
})

app.get('/coverage-presets', (c) => success(c, getPlanGuidanceSnapshot()))

app.put('/plan-engine', c => c.json({
  success: false,
  error: { code: 'GONE', message: 'V2/V3 引擎切换已下线，只保留 V3 计划' },
}, 410))

app.put('/coverage-presets/active', c => c.json({
  success: false,
  error: { code: 'GONE', message: '旧 V2 覆盖预设写入已下线；V3 计划准则为只读常量' },
}, 410))

app.put('/production', c => c.json({
  success: false,
  error: { code: 'GONE', message: '旧 V2 生产开关已下线，只接受已合审的 V3 计划对' },
}, 410))

app.get('/review-checklist', (c) => success(c, getPlanGuidanceSnapshot().review_checklist))

app.put('/review-checklist', c => c.json({
  success: false,
  error: { code: 'GONE', message: '旧 V2 验收清单写入已下线；V3 计划准则由服务端固定' },
}, 410))

app.get('/plans/latest/:episodeId', (c) => {
  const episodeId = parseId(c.req.param('episodeId'))
  if (!episodeId) return badRequest(c, '剧集编号无效')
  const plan = getLatestPlanDocument(episodeId)
  if (!plan) return notFound(c, '该集还没有 V3 五层计划')
  return success(c, plan)
})

app.get('/plans/:id', (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '计划编号无效')
  const plan = getPlanDocument(id)
  if (!plan) return notFound(c, 'V3 计划不存在')
  return success(c, plan)
})

app.get('/plans/:id/markdown', (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '计划编号无效')
  const document = getPlanDocument(id)
  if (!document) return notFound(c, 'V3 计划不存在')
  return success(c, { markdown: renderPlanDocumentMarkdown(document.document) })
})

app.post('/plans/:id/revise', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '计划编号无效')
  const plan = getPlanDocument(id)
  if (!plan) return notFound(c, 'V3 计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, 'storyboard.plan')
  if (workflowBlocked) return workflowBlocked
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(c, '请求体必须是对象')
  try {
    return created(c, await reviseStoryboardPlan(id, body))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '分镜计划修订失败')
  }
})

app.post('/plans/:id/apply', c => c.json({
  success: false,
  error: { code: 'GONE', message: '计划不能直接落镜；请先完成专业逐镜稿和同版声音计划，交导演合审为获批计划对' },
}, 410))

app.post('/plans/:id/confirm', c => c.json({
  success: false,
  error: {
    code: 'GONE',
    message: '单计划确认已下线；分镜计划与同版声音计划必须由导演合审为一对获批版本',
  },
}, 410))

app.post('/plans/:id/sound-plan', c => c.json({
  success: false,
  error: { code: 'GONE', message: '声音计划只能由声音导演 AI 生成并保存，旧请求体直写入口已下线' },
}, 410))

app.post('/plans/:id/sound-plan/ai', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '计划编号无效')
  const plan = getPlanDocument(id)
  if (!plan) return notFound(c, 'V3 计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, 'storyboard.sound_plan')
  if (workflowBlocked) return workflowBlocked
  try {
    return created(c, await produceCrewSoundPlan(plan.episode_id, plan.id, plan.version))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '声音导演生成声音计划失败')
  }
})

app.get('/plans/:id/sound-plan', (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '计划编号无效')
  const plan = getPlanDocument(id)
  if (!plan) return notFound(c, 'V3 计划不存在')
  const sound = latestSoundPlanForStoryboardPlan(plan.id, plan.version)
  if (!sound) return notFound(c, '该版分镜计划还没有同版声音计划')
  return success(c, {
    sound_plan: healedSoundPlanRow(sound),
    pair_review: approvedPair(plan.id, plan.version),
    pair_reviews: planPairReviewHistory(plan.id, plan.version),
  })
})

app.post('/plans/:id/professionals', async (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '计划编号无效')
  const plan = getPlanDocument(id)
  if (!plan) return notFound(c, 'V3 计划不存在')
  const workflowBlocked = await workflowGate(c, plan.episode_id, 'storyboard.specialists')
  if (workflowBlocked) return workflowBlocked
  try {
    return success(c, await produceCrewPlanSpecialists(plan.episode_id, plan.id, plan.version))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '专业岗位生产失败')
  }
})

app.get('/plans/:id/professionals', (c) => {
  const id = parseId(c.req.param('id'))
  if (!id) return badRequest(c, '计划编号无效')
  const plan = getPlanDocument(id)
  if (!plan) return notFound(c, 'V3 计划不存在')
  return success(c, planSpecialistState(plan.id, plan.version))
})

app.post('/plan-pairs/approve', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(c, '请求体必须是对象')
  const planId = Number((body as any).planId ?? (body as any).plan_id)
  const planVersion = Number((body as any).planVersion ?? (body as any).plan_version)
  const plan = Number.isSafeInteger(planId) && planId > 0 ? getPlanDocument(planId) : null
  if (!plan) return notFound(c, 'V3 计划不存在')
  if (!Number.isSafeInteger(planVersion) || planVersion <= 0) return badRequest(c, 'planVersion 无效')
  const workflowBlocked = await workflowGate(c, plan.episode_id, 'storyboard.approve_pair')
  if (workflowBlocked) return workflowBlocked
  try {
    return success(c, await produceCrewPlanPair(plan.episode_id, plan.id, planVersion))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '计划对合审失败')
  }
})

export default app
