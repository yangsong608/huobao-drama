import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, badRequest } from '../utils/response.js'
import { toSnakeCase } from '../utils/transform.js'
import { previewLegacyFrames, migrateLegacyFrames } from '../services/legacy-frame-migration.js'
import {
  deleteEpisodeFrameAsset,
  extractLastFrameAsset,
  registerGeneratedFirstFrameAsset,
  listEpisodeFrameAssets,
  setStoryboardFirstFrame,
  validateGeneratedFirstFrameSource,
  FrameAssetConflict,
} from '../services/storyboard-frame-assets.js'
import {
  assertWorkflowActionReady,
  isWorkflowActionBlockedError,
} from '../services/episode-workflow-state.js'

const app = new Hono()

app.get('/episodes/:id/frame-assets/legacy-preview', c => {
  try { return success(c, previewLegacyFrames(Number(c.req.param('id')))) }
  catch (error) { return badRequest(c, errorMessage(error, '预览历史首帧失败')) }
})
app.post('/episodes/:id/frame-assets/legacy-migrate', async c => {
  try {
    const episodeId = Number(c.req.param('id'))
    await assertWorkflowActionReady(episodeId, 'storyboard.first_frames')
    const body = await c.req.json()
    return success(c, await migrateLegacyFrames(episodeId, body.token))
  } catch (error) {
    if (isWorkflowActionBlockedError(error)) {
      return c.json({ code: 409, error_code: error.code, message: error.message }, 409)
    }
    if (error instanceof FrameAssetConflict) return c.json({ code: 409, error_code: 'FRAME_SOURCE_CHANGED', message: error.message }, 409)
    return badRequest(c, errorMessage(error, '迁移历史首帧失败'))
  }
})

function parseId(value: string): number | null {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

function storyboardEpisodeId(storyboardId: number): number | null {
  const row = db.select({
    episodeId: schema.storyboards.episodeId,
    deletedAt: schema.storyboards.deletedAt,
  })
    .from(schema.storyboards)
    .where(eq(schema.storyboards.id, storyboardId))
    .get()
  return row && !row.deletedAt ? row.episodeId || null : null
}

async function assertStoryboardFrameAction(storyboardId: number) {
  const episodeId = storyboardEpisodeId(storyboardId)
  if (!episodeId) throw new Error('镜头不存在')
  await assertWorkflowActionReady(episodeId, 'storyboard.first_frames')
}

function publicAsset(row: { localPath?: string | null } & Record<string, unknown>) {
  const { localPath: _localPath, ...rest } = row
  return toSnakeCase(rest)
}

// GET /episodes/:id/frame-assets — 本集分镜资产
app.get('/episodes/:id/frame-assets', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  if (!episodeId) return badRequest(c, '剧集 ID 非法')
  const rows = await listEpisodeFrameAssets(episodeId)
  return success(c, rows.map(row => publicAsset(row)))
})

// POST /storyboards/:id/frame-assets/generated — register a completed generated first-frame image
app.post('/storyboards/:id/frame-assets/generated', async (c) => {
  const storyboardId = parseId(c.req.param('id'))
  if (!storyboardId) return badRequest(c, '镜头 ID 非法')
  const body = await c.req.json().catch(() => ({}))
  try {
    validateGeneratedFirstFrameSource(storyboardId, Number(body.task_id))
    await assertStoryboardFrameAction(storyboardId)
    const asset = await registerGeneratedFirstFrameAsset(storyboardId, Number(body.task_id))
    return success(c, { asset: publicAsset(asset) })
  } catch (error) {
    if (isWorkflowActionBlockedError(error)) {
      return c.json({ code: 409, error_code: error.code, message: error.message }, 409)
    }
    if (error instanceof FrameAssetConflict) return c.json({ code: 409, error_code: 'FRAME_SOURCE_CHANGED', message: error.message }, 409)
    return badRequest(c, errorMessage(error, '登记生成首帧失败'))
  }
})

// POST /storyboards/:id/frame-assets/last — 抽末帧作为本集参考图资产（不改写首帧）
app.post('/storyboards/:id/frame-assets/last', async (c) => {
  const storyboardId = parseId(c.req.param('id'))
  if (!storyboardId) return badRequest(c, '镜头 ID 非法')
  try {
    await assertStoryboardFrameAction(storyboardId)
    const result = await extractLastFrameAsset(storyboardId)
    return success(c, { asset: publicAsset(result.asset) })
  } catch (error) {
    if (isWorkflowActionBlockedError(error)) {
      return c.json({ code: 409, error_code: error.code, message: error.message }, 409)
    }
    if (error instanceof FrameAssetConflict) return c.json({ code: 409, error_code: 'FRAME_SOURCE_CHANGED', message: error.message }, 409)
    return badRequest(c, errorMessage(error, '抽取末帧失败'))
  }
})

// POST /storyboards/:id/first-frame — 从本集资产设置/清除首帧
app.post('/storyboards/:id/first-frame', async (c) => {
  const storyboardId = parseId(c.req.param('id'))
  if (!storyboardId) return badRequest(c, '镜头 ID 非法')
  const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
  if (!Object.prototype.hasOwnProperty.call(body ?? {}, 'asset_id')) {
    return badRequest(c, '缺少 asset_id')
  }
  const raw = (body as Record<string, unknown>).asset_id
  const assetId = raw === null ? null : Number(raw)
  if (assetId !== null && (!Number.isSafeInteger(assetId) || assetId <= 0)) {
    return badRequest(c, 'asset_id 非法')
  }
  if (!Object.prototype.hasOwnProperty.call(body, 'expected_first_frame') || (body.expected_first_frame !== null && typeof body.expected_first_frame !== 'string')) return badRequest(c, '缺少 expected_first_frame')
  if (!Number.isSafeInteger(body.expected_revision) || body.expected_revision < 0) return badRequest(c, '缺少 expected_revision')
  try {
    await assertStoryboardFrameAction(storyboardId)
    const result = await setStoryboardFirstFrame(storyboardId, assetId, body.expected_first_frame, body.expected_revision)
    return success(c, { first_frame_image: result.firstFrameImage, first_frame_revision: result.firstFrameRevision })
  } catch (error) {
    if (isWorkflowActionBlockedError(error)) {
      return c.json({ code: 409, error_code: error.code, message: error.message }, 409)
    }
    if (error instanceof FrameAssetConflict) return c.json({ code: 409, error_code: 'FIRST_FRAME_CHANGED', message: error.message }, 409)
    return badRequest(c, errorMessage(error, '设置首帧失败'))
  }
})

// DELETE /episodes/:id/frame-assets/:assetId — 删除资产并清理本集引用
app.delete('/episodes/:id/frame-assets/:assetId', async (c) => {
  const episodeId = parseId(c.req.param('id'))
  const assetId = parseId(c.req.param('assetId'))
  if (!episodeId || !assetId) return badRequest(c, '资产 ID 非法')
  try {
    await assertWorkflowActionReady(episodeId, 'storyboard.first_frames')
    const result = await deleteEpisodeFrameAsset(episodeId, assetId)
    return success(c, { deleted_id: assetId, cleared_storyboards: result.cleared, selections: result.selections })
  } catch (error) {
    if (isWorkflowActionBlockedError(error)) {
      return c.json({ code: 409, error_code: error.code, message: error.message }, 409)
    }
    return badRequest(c, errorMessage(error, '删除分镜资产失败'))
  }
})

export default app
