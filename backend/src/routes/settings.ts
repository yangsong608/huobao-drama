/**
 * 应用设置路由 — 全局配置的读写入口（AI 内容语言 / 引导漫游 / 配音默认值）
 */
import { Hono } from 'hono'
import {
  getContentLanguage,
  setContentLanguage,
  getToursSeen,
  setToursSeen,
  getDubbingDefaults,
  setDubbingDefaults,
  getNovelSettings,
  setNovelSettings,
  NovelSettingsValidationError,
  getMediaSettings,
  setMediaSettings,
  getStoryboardAuditPolicy,
  setStoryboardAuditPolicy,
  getDshBridgeEnabled,
  setDshBridgeEnabled,
  isH3TranslationEnabled,
  setH3TranslationEnabled,
  CONTENT_LANGUAGES,
  type ContentLanguage,
} from '../services/app-settings.js'
import { getFfmpegStatus } from '../utils/ffmpeg.js'
import { MediaPathValidationError } from '../utils/media-paths.js'
import { readDshBridgeDescriptor } from '../services/dsh-bridge.js'
import { success, badRequest } from '../utils/response.js'

const app = new Hono()

// GET /dsh-bridge — DSH 文本桥状态（不回传桥接令牌）
app.get('/dsh-bridge', async (c) => {
  const descriptor = readDshBridgeDescriptor()
  let health: unknown = null
  let error: string | null = null
  if (descriptor) {
    try {
      const response = await fetch(`${descriptor.bridgeBaseUrl}/health`, {
        headers: { authorization: `Bearer ${descriptor.token}` },
        signal: AbortSignal.timeout(2_000),
      })
      if (response.ok) health = await response.json()
      else error = `HTTP ${response.status}`
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause)
    }
  }
  return success(c, {
    enabled: getDshBridgeEnabled(),
    envEnabled: process.env.DSH_BRIDGE_ENABLE === '1'
      || (typeof process.env.DSH_BRIDGE_URL === 'string' && process.env.DSH_BRIDGE_URL.trim() !== ''),
    descriptorPresent: descriptor !== null,
    bridgeBaseUrl: descriptor?.bridgeBaseUrl,
    pluginVersion: descriptor?.pluginVersion,
    dshVersion: descriptor?.dshVersion,
    health,
    error,
  })
})

// PUT /dsh-bridge — 文本 AI 是否交给 DSH 桥（body: { enabled: boolean }）
app.put('/dsh-bridge', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || typeof body.enabled !== 'boolean') {
    return badRequest(c, 'enabled 必须是布尔值')
  }
  return success(c, { enabled: setDshBridgeEnabled(body.enabled) })
})

// GET /content-language — 当前 AI 内容语言
app.get('/content-language', async (c) => {
  return success(c, { language: await getContentLanguage() })
})

// PUT /content-language — 设置 AI 内容语言（body: { language: 'zh'|'en'|'ja'|'ko' }）
app.put('/content-language', async (c) => {
  const body = await c.req.json().catch(() => null)
  const language = body?.language
  if (!(CONTENT_LANGUAGES as readonly string[]).includes(language)) {
    return badRequest(c, `language 必须是 ${CONTENT_LANGUAGES.join(' / ')} 之一`)
  }
  const saved = await setContentLanguage(language as ContentLanguage)
  return success(c, { language: saved })
})

// GET /h3-translation — 本地 H3 视觉提示词英文化开关
app.get('/h3-translation', (c) => success(c, { enabled: isH3TranslationEnabled() }))

// PUT /h3-translation — 开关英文化；台词仍由编译器保留在 <d>[Chinese] 标签内
app.put('/h3-translation', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body.enabled !== 'boolean') return badRequest(c, 'enabled 必须是布尔值')
  return success(c, { enabled: setH3TranslationEnabled(body.enabled) })
})

// GET /tours-seen — 已看过的引导漫游 id 列表
app.get('/tours-seen', async (c) => {
  return success(c, { seen: await getToursSeen() })
})

// PUT /tours-seen — 写入已看过的引导漫游 id 列表（body: { seen: string[] }）
app.put('/tours-seen', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!Array.isArray(body?.seen) || !body.seen.every((v: unknown) => typeof v === 'string')) {
    return badRequest(c, 'seen 必须是字符串数组')
  }
  return success(c, { seen: await setToursSeen(body.seen) })
})

// GET /dubbing — 配音默认值（字幕/混音/音色/新建剧集偏好）
app.get('/dubbing', async (c) => {
  return success(c, { defaults: await getDubbingDefaults() })
})

// PUT /dubbing — 部分更新配音默认值，非法值自动钳制
app.put('/dubbing', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return badRequest(c, '请求体必须是对象')
  }
  return success(c, { defaults: await setDubbingDefaults(body) })
})

// GET /storyboard-audit — 分镜动作检验策略（检查开关/阈值/语义窗口/自动修复）
app.get('/storyboard-audit', async (c) => {
  return success(c, { policy: getStoryboardAuditPolicy() })
})

// PUT /storyboard-audit — 部分更新策略，非法值自动钳制
app.put('/storyboard-audit', async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return badRequest(c, '请求体必须是对象')
  }
  return success(c, { policy: setStoryboardAuditPolicy(body) })
})

async function mediaPayload() {
  return { settings: getMediaSettings(), status: await getFfmpegStatus() }
}

// GET /media — FFmpeg 目录设置与当前解析/探测状态
app.get('/media', async (c) => {
  return success(c, await mediaPayload())
})

// PUT /media — 保存目录（空字符串 = 自动）；无效目录仍落库，由 status 明确报告不可用
app.put('/media', async (c) => {
  const body = await c.req.json().catch(() => null)
  try {
    setMediaSettings(body)
  } catch (error) {
    if (error instanceof MediaPathValidationError) return badRequest(c, error.message)
    throw error
  }
  return success(c, await mediaPayload())
})

// GET /novel — 小说生成设置（flat novel.* 键；不含任何 API Key）
app.get('/novel', (c) => {
  return success(c, { settings: getNovelSettings() })
})

// PUT /novel — 部分更新；数值钳制、非法 stageModels 返回 400
app.put('/novel', async (c) => {
  const body = await c.req.json().catch(() => null)
  try {
    return success(c, { settings: setNovelSettings(body) })
  } catch (error) {
    if (error instanceof NovelSettingsValidationError) return badRequest(c, error.message)
    throw error
  }
})

export default app
