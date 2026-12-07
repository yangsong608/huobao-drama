import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, badRequest, now } from '../utils/response.js'
import { getStoryboardContract, syncEpisodeContracts, syncStoryboardContract } from '../services/storyboard-contract.js'
import { prepareOpeningFrame, OpeningFrameError } from '../services/storyboard-opening-frame.js'
import { evaluateStoryboardGenerationGate } from '../services/storyboard-generation-gate.js'
import { getPreflightState, runVisualPreflight } from '../services/storyboard-visual-preflight.js'
import { prepareStoryboardForGeneration } from '../services/storyboard-generation-prepare.js'
import { getAcceptanceState, reviewAcceptanceAudio, runAcceptance } from '../services/storyboard-acceptance.js'
import { describeSoundPlan } from '../services/sound-plan-audio.js'
import { getActiveConfig } from '../services/ai.js'
import { parseStoryboardTags, serializeStoryboardTags } from '../services/storyboard-tags.js'
import { latestApprovedVideoPromptOrNull } from '../services/production-contracts.js'
import { manualEditStoryboard } from '../services/storyboard-manual-edit.js'
import {
  parseReferenceOverrides,
  serializeReferenceOverrides,
} from '../services/asset-variants.js'
import {
  resolveStoryboardReferenceEntries,
  validateReferenceOverrides,
} from '../services/storyboard-reference-resolve.js'

const app = new Hono()

const retired = (c: any, message: string) => c.json({
  success: false,
  error: { code: 'GONE', message },
}, 410)

const retiredShotSpecialists = (c: any) => retired(
  c,
  '落镜后的旧专业工单已下线；武指与特效只在 planShotId 阶段生产，并由分镜导演合入唯一计划',
)

app.get('/sound-plan/:episodeId', async (c) => {
  const episodeId = Number(c.req.param('episodeId'))
  if (!episodeId) return badRequest(c, '缺少 episodeId')
  const soundPlanId = c.req.query('sound_plan_id') ? Number(c.req.query('sound_plan_id')) : undefined
  if (soundPlanId !== undefined && (!Number.isInteger(soundPlanId) || soundPlanId <= 0)) {
    return badRequest(c, 'sound_plan_id 无效')
  }
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode) return badRequest(c, '集不存在')
  const audioConfig = await getActiveConfig('audio-gen')
  return success(c, await describeSoundPlan(episodeId, episode.dramaId, {
    audioConfigReady: Boolean(audioConfig && String(audioConfig.provider || '').toLowerCase() === 'comfyui'),
    soundPlanId,
  }))
})

app.get('/:id/generation-gate', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  const storyboard = db.select({ episodeId: schema.storyboards.episodeId })
    .from(schema.storyboards)
    .where(eq(schema.storyboards.id, id))
    .get()
  if (!storyboard) return badRequest(c, '分镜不存在')
  return success(c, await evaluateStoryboardGenerationGate(storyboard.episodeId, id))
})

app.post('/:id/generation-prepare', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  try {
    return success(c, await prepareStoryboardForGeneration(id, {
      configId: body?.config_id ? Number(body.config_id) : undefined,
      model: body?.model ? String(body.model) : undefined,
      runVisualPreflight: body?.run_preflight !== false,
    }))
  } catch (error) {
    return badRequest(c, (error as Error)?.message || '生成前准备失败')
  }
})

app.get('/:id/opening-frame', async (c) => {
  try {
    return success(c, await prepareOpeningFrame(Number(c.req.param('id'))))
  } catch (error) {
    if (error instanceof OpeningFrameError) {
      return c.json({ code: 400, error_code: error.code, message: error.message }, 400)
    }
    throw error
  }
})

app.get('/:id/contract', async (c) => {
  const contract = await getStoryboardContract(Number(c.req.param('id')))
  if (!contract) return badRequest(c, '分镜不存在')
  return success(c, contract)
})

app.post('/:id/contract/sync', async (c) => {
  const id = Number(c.req.param('id'))
  await syncStoryboardContract(id)
  const contract = await getStoryboardContract(id)
  if (!contract) return badRequest(c, '分镜不存在')
  return success(c, contract)
})

app.get('/:id/preflight', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  return success(c, await getPreflightState(id))
})

app.post('/:id/preflight', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  try {
    return success(c, await runVisualPreflight(id, {
      configId: body?.config_id ? Number(body.config_id) : undefined,
      model: body?.model ? String(body.model) : undefined,
    }))
  } catch (error) {
    return badRequest(c, (error as Error)?.message || '视觉预检失败')
  }
})

app.get('/:id/acceptance', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  return success(c, await getAcceptanceState(id))
})

app.post('/:id/acceptance', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  try {
    return success(c, await runAcceptance(id, {
      configId: body?.config_id ? Number(body.config_id) : undefined,
      model: body?.model ? String(body.model) : undefined,
    }))
  } catch (error) {
    return badRequest(c, (error as Error)?.message || '生成后验收失败')
  }
})

app.post('/:id/acceptance/audio-review', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  const cueKey = String(body?.cue_key ?? body?.cueKey ?? '').trim()
  if (!cueKey) return badRequest(c, '需要 cue_key')
  const pick = (snake: string, camel: string) => body?.[snake] ?? body?.[camel]
  try {
    return success(c, await reviewAcceptanceAudio(id, {
      reportId: pick('report_id', 'reportId') ? Number(pick('report_id', 'reportId')) : null,
      cueKey,
      patch: {
        status: pick('status', 'status'),
        speakerStatus: pick('speaker_status', 'speakerStatus'),
        contentStatus: pick('content_status', 'contentStatus'),
        timingStatus: pick('timing_status', 'timingStatus'),
        overlapStatus: pick('overlap_status', 'overlapStatus'),
        note: pick('note', 'note'),
        reviewedBy: pick('reviewed_by', 'reviewedBy'),
      },
    }))
  } catch (error) {
    return badRequest(c, (error as Error)?.message || '音频听审更新失败')
  }
})

app.post('/:id/tags', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  const storyboard = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, id)).get()
  if (!storyboard) return badRequest(c, '分镜不存在')
  const tags = parseStoryboardTags(body.tags)
  db.update(schema.storyboards).set({
    tags: serializeStoryboardTags(tags),
    updatedAt: now(),
  }).where(eq(schema.storyboards.id, id)).run()
  return success(c, { storyboard_id: id, tags })
})

// ─── 参考素材覆盖：在「参考素材」区直接改引用，不需要重生成计划 ───
// GET 返回当前覆盖 + 实际生效的参考图（含变体解析与回退原因），PUT 整体替换覆盖。
app.get('/:id/reference-overrides', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  const storyboard = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, id)).get()
  if (!storyboard) return badRequest(c, '分镜不存在')
  const overrides = parseReferenceOverrides(storyboard.referenceOverrides)
  const resolved = await resolveStoryboardReferenceEntries(id)
  return success(c, {
    storyboard_id: id,
    overrides,
    resolved,
  })
})

app.put('/:id/reference-overrides', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  const storyboard = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, id)).get()
  if (!storyboard) return badRequest(c, '分镜不存在')
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  // 整体替换语义：前端把完整的 variants / replacements / pinned 传上来，避免增量合并产生脏状态。
  const next = parseReferenceOverrides({
    variants: body.variants && typeof body.variants === 'object' && !Array.isArray(body.variants) ? body.variants : {},
    replacements: body.replacements && typeof body.replacements === 'object' && !Array.isArray(body.replacements) ? body.replacements : {},
    pinned: Array.isArray(body.pinned) ? body.pinned : [],
  })
  const rejected = validateReferenceOverrides(next)
  if (rejected.length) return badRequest(c, rejected.join('；'))
  db.update(schema.storyboards).set({
    referenceOverrides: serializeReferenceOverrides(next),
    updatedAt: now(),
  }).where(eq(schema.storyboards.id, id)).run()
  const resolved = await resolveStoryboardReferenceEntries(id)
  return success(c, { storyboard_id: id, overrides: next, resolved })
})

app.post('/:id/manual-edit', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest(c, '请求体必须是对象')
  try {
    return success(c, manualEditStoryboard(id, body))
  } catch (error) {
    return badRequest(c, error instanceof Error ? error.message : '人工修订分镜失败')
  }
})

app.post('/:id/select-video', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return badRequest(c, '分镜 id 无效')
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  const taskId = Number(body.task_id)
  if (!Number.isInteger(taskId) || taskId <= 0) return badRequest(c, 'task_id 无效')
  const storyboard = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, id)).get()
  if (!storyboard) return badRequest(c, '分镜不存在')
  const task = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
  if (!task || task.type !== 'video' || task.storyboardId !== id) {
    return badRequest(c, '视频任务不属于当前分镜')
  }
  if (task.status !== 'completed') return badRequest(c, '视频任务尚未完成')
  const localPath = String(task.localPath || '').trim()
  if (!localPath) return badRequest(c, '视频任务没有可用的本地文件')
  const currentPrompt = latestApprovedVideoPromptOrNull(id)
  if (!currentPrompt) return badRequest(c, '该分镜没有当前审定的视频提示，不能选用历史视频')
  let params: Record<string, unknown> = {}
  try {
    params = JSON.parse(String(task.params || '{}'))
  } catch {}
  const taskRevision = Number(params.approvedPromptRevision ?? params.promptRevision)
  const taskHash = String(params.approvedPromptHash ?? params.promptHash ?? '')
  if (taskRevision !== currentPrompt.revision || taskHash !== currentPrompt.promptHash) {
    return badRequest(c, '该视频对应的提示修订已过期，不能覆盖当前审定稿生成的视频')
  }
  db.update(schema.storyboards).set({
    videoUrl: localPath,
    updatedAt: now(),
  }).where(eq(schema.storyboards.id, id)).run()
  return success(c, {
    storyboard_id: id,
    task_id: taskId,
    video_url: localPath,
    prompt_revision: currentPrompt.revision,
    prompt_hash: currentPrompt.promptHash,
  })
})

app.post('/contracts/sync', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body) return badRequest(c, '请求体不是合法 JSON')
  const episodeId = Number(body.episode_id)
  if (!episodeId) return badRequest(c, 'episode_id 必填')
  const count = await syncEpisodeContracts(episodeId)
  return success(c, { episode_id: episodeId, synced: count })
})

app.post('/:id/specialists/approve-needs', retiredShotSpecialists)
app.post('/:id/specialists/:workId/ai-review', retiredShotSpecialists)
app.post('/:id/specialists/:workId/generate', retiredShotSpecialists)
app.get('/:id/specialists', retiredShotSpecialists)
app.post('/:id/specialists', retiredShotSpecialists)
app.post('/:id/specialists/:workId', retiredShotSpecialists)

app.post('/', (c) => retired(c, '手工裸建分镜已下线；分镜只能从获批计划对和稳定计划镜号落镜'))
app.post('/:id/duplicate', (c) => retired(c, '复制裸分镜已下线；请在获批计划中新增稳定计划镜，再执行落镜'))
app.post('/:id/optimize', (c) => retired(c, '旧单镜提示改写入口已下线；请从获批分镜计划建立新的视频提示修订'))
app.post('/:id/optimize-group', (c) => retired(c, '旧动作镜组改写入口已下线；请从获批计划重新生成摄影提示候选'))
app.post('/:id/optimize-undo', (c) => retired(c, '旧优化快照回写已下线；所有视频提示变更必须形成新的正式修订'))
app.put('/:id', (c) => retired(c, '分镜结构直写已下线；请通过分镜导演的计划修订命令形成新版本'))
app.post('/:id/recalc-timing/preview', (c) => retired(c, '旧旁白时长重算入口已下线；时长与提示修订必须从获批计划重新生成'))
app.post('/:id/recalc-timing/apply', (c) => retired(c, '旧旁白时长重算入口已下线；时长与提示修订必须从获批计划重新生成'))
app.delete('/:id', (c) => retired(c, '直接删除分镜已下线；请通过计划映射退役命令保留历史谱系'))

export default app
