/**
 * 轻量视觉模型调用（非 Agent 场景）
 *
 * 用于 L2 视觉预检 / L3 生成后验收：一次问答 + 多张图，返回 JSON。
 * 兼容 OpenAI 兼容 /chat/completions 与 Gemini 原生 generateContent。
 */
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { startAiTaskRun, patchAiTaskRun, failAiTaskRun } from './ai-task-runs.js'
import { getConfigById, getTextProviderBaseUrl, type AIConfig } from './ai.js'
import { db, schema } from '../db/index.js'
import { eq } from 'drizzle-orm'
import { getAbsolutePath, parseDataUrl, readImageAsCompressedDataUrl, fetchImageAsCompressedDataUrl } from '../utils/storage.js'
import { joinProviderUrl } from './adapters/url.js'
import { extractJson } from './text-call.js'
import { textModelSupportsVision } from './model-capabilities.js'
import { configuredCrewModel } from './crew-model.js'

export interface VisionImage {
  label: string
  dataUrl: string
}

export interface VisionCallOptions {
  system: string
  prompt: string
  images: VisionImage[]
  configId?: number
  model?: string
  maxTokens?: number
  temperature?: number
  timeoutMs?: number
  singleRequest?: boolean
  dramaId?: number
  episodeId?: number
}

export interface VisionCallResult<T> {
  data: T
  provider: string
  model: string
}

const DEFAULT_TIMEOUT_MS = 180_000

export class VisionSubmissionUnknown extends Error {}

async function submitVision(url: string, init: RequestInit): Promise<Response> {
  try {
    const response = await fetch(url, init)
    if (response.status >= 500) throw new VisionSubmissionUnknown(`视觉模型调用失败，提交结果待核对（HTTP ${response.status}）`)
    return response
  } catch (error) {
    if (error instanceof VisionSubmissionUnknown) throw error
    throw new VisionSubmissionUnknown('视觉模型连接中断或超时，提交结果待核对', { cause: error })
  }
}

async function readVisionResponse(response: Response): Promise<string> {
  try { return await response.text() }
  catch (error) { throw new VisionSubmissionUnknown('视觉模型响应中断，提交结果待核对', { cause: error }) }
}

export async function resolveVisionConfig(configId?: number, model?: string): Promise<AIConfig> {
  if (configId) {
    const picked = await getConfigById(configId)
    if (!picked || picked.serviceType !== 'text') throw new Error('指定的视觉模型配置不存在、未启用或不是文本服务')
    const chosen = configuredCrewModel(picked, model)
    if (!textModelSupportsVision(picked.provider, chosen)) throw new Error(`模型 ${chosen} 不支持图片理解，请选择视觉模型`)
    return { ...picked, model: chosen }
  }
  const rows = (await db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.serviceType, 'text')))
    .filter(row => row.isActive)
    .sort((a, b) => (b.priority || 0) - (a.priority || 0))
  for (const row of rows) {
    let models: string[] = []
    try { models = JSON.parse(row.model || '[]') } catch { continue }
    if (!Array.isArray(models)) continue
    const chosen = model
      ? models.find(candidate => candidate === model && textModelSupportsVision(row.provider, candidate))
      : typeof models[0] === 'string' && textModelSupportsVision(row.provider, models[0]) ? models[0] : undefined
    if (!chosen) continue
    const config = await getConfigById(row.id)
    if (config) return { ...config, model: chosen }
  }
  throw new Error(model ? `未找到已启用且支持图片理解的模型 ${model}` : '未配置可用的视觉模型，请在设置中启用支持图片理解的模型')
}

function isGemini(baseUrl: string, provider: string): boolean {
  return provider.toLowerCase() === 'gemini' || /generativelanguage\.googleapis\.com/.test(baseUrl)
}

async function callOpenAiCompatible(config: AIConfig, model: string, options: VisionCallOptions): Promise<string> {
  const base = getTextProviderBaseUrl(config)
  const url = joinProviderUrl(base, '', '/chat/completions')
  const content: any[] = [{ type: 'text', text: `${options.system}\n\n${options.prompt}` }]
  for (const image of options.images) {
    content.push({ type: 'text', text: image.label })
    content.push({ type: 'image_url', image_url: { url: image.dataUrl } })
  }
  const payload = {
    model,
    messages: [{ role: 'user', content }],
    temperature: options.temperature ?? 0.2,
    max_tokens: options.maxTokens ?? 4096,
    stream: false,
  }
  let resp = await submitVision(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  })
  let text = await readVisionResponse(resp)
  if (!options.singleRequest && !resp.ok && /max_tokens.*not supported|unsupported parameter.*max_tokens/i.test(text)) {
    const { max_tokens: maxTokens, ...compatiblePayload } = payload
    resp = await submitVision(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({ ...compatiblePayload, max_completion_tokens: maxTokens }),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    })
    text = await readVisionResponse(resp)
  }
  if (!resp.ok) throw upstreamError(resp.status, text)
  let json: any
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('视觉模型返回了非 JSON 响应，请检查模型是否支持 OpenAI 兼容的 chat/completions')
  }
  const message = json?.choices?.[0]?.message?.content
  if (typeof message === 'string' && message.trim()) return message
  if (Array.isArray(message)) {
    const joined = message.map((part: any) => (typeof part === 'string' ? part : part?.text || '')).join('')
    if (joined.trim()) return joined
  }
  if (json?.choices?.[0]?.finish_reason === 'length') throw new Error('视觉模型输出被截断，请重试或改用非思考模型')
  throw new Error('视觉模型没有返回文本内容')
}

async function callGemini(config: AIConfig, model: string, options: VisionCallOptions): Promise<string> {
  const base = getTextProviderBaseUrl(config)
  const modelName = model.replace(/^models\//, '')
  const url = new URL(joinProviderUrl(base, '', `/models/${modelName}:generateContent`))
  url.searchParams.set('key', config.apiKey)
  const parts: any[] = [{ text: `${options.system}\n\n${options.prompt}` }]
  for (const image of options.images) {
    parts.push({ text: image.label })
    const parsed = parseDataUrl(image.dataUrl)
    if (parsed) parts.push({ inline_data: { mime_type: parsed.mimeType, data: parsed.data } })
  }
  const resp = await submitVision(url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: options.temperature ?? 0.2,
        maxOutputTokens: options.maxTokens ?? 4096,
        responseMimeType: 'application/json',
      },
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  })
  const text = await readVisionResponse(resp)
  if (!resp.ok) throw upstreamError(resp.status, text)
  let json: any
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('视觉模型返回了非 JSON 响应，请检查 Gemini 端点配置')
  }
  const output = json?.candidates?.[0]?.content?.parts
    ?.map((part: any) => part?.text || '')
    .join('')
  if (!output) throw new Error(json?.candidates?.[0]?.finishMessage || '视觉模型没有返回文本内容')
  return output
}

function upstreamError(status: number, body: string): Error {
  const snippet = String(body || '').replace(/\s+/g, ' ').slice(0, 260)
  console.warn(`[vision-call] upstream HTTP ${status}: ${snippet}`)
  if (/image|vision|multimodal|image_url|不支持|not support|content type/i.test(snippet)) {
    return new Error('当前文本模型不支持图片理解，请在设置中启用视觉模型')
  }
  if (status === 401 || status === 403) return new Error('视觉模型鉴权失败，请检查 API Key')
  return new Error(`视觉模型调用失败，请检查服务配置（HTTP ${status}）`)
}

/** 调一次视觉模型并解析 JSON；解析失败重试 1 次 */
export async function callVisionJson<T>(options: VisionCallOptions, verifiedConfig?: AIConfig): Promise<VisionCallResult<T>> {
  const config = verifiedConfig || await resolveVisionConfig(options.configId, options.model)
  const model = options.model || config.model
  if (!model) throw new Error('文本模型未配置')
  if (!textModelSupportsVision(config.provider, model)) {
    throw new Error(`当前文本模型 ${model} 不支持图片理解，请在设置中启用视觉模型`)
  }
  const taskId = startAiTaskRun({ type: 'text', stage: 'vision.call', dramaId: options.dramaId, episodeId: options.episodeId,
    provider: config.provider, model, configId: config.id,
    params: { configId: config.id ?? null, imageCount: options.images.length,
      inputHash: createHash('sha256').update(JSON.stringify({ system: options.system, prompt: options.prompt,
        images: options.images, model, maxTokens: options.maxTokens, temperature: options.temperature })).digest('hex'),
      completionMeaning: 'parsed_provider_response_only' } })
  try {
    const result = await executeVision<T>(options, config, model)
    patchAiTaskRun(taskId, { status: 'completed' })
    return result
  } catch (error) {
    if (error instanceof VisionSubmissionUnknown) patchAiTaskRun(taskId, { stage: 'vision.submission_unknown', status: 'failed', errorMsg: error.message })
    else failAiTaskRun(taskId, error instanceof Error ? error.message : String(error))
    throw error
  }
}

async function executeVision<T>(options: VisionCallOptions, config: AIConfig, model: string): Promise<VisionCallResult<T>> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < (options.singleRequest ? 1 : 2); attempt += 1) {
    const text = isGemini(getTextProviderBaseUrl(config), config.provider || '')
      ? await callGemini(config, model, options)
      : await callOpenAiCompatible(config, model, options)
    try {
      return { data: extractJson<T>(text), provider: config.provider, model }
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(`视觉模型未返回合法 JSON：${(lastError as Error)?.message || lastError}`)
}

/** 本地/远程图片 → 压缩 data URL；本地路径必须真实存在 */
export async function loadVisionImages(
  items: Array<{ path: string; label: string }>,
): Promise<VisionImage[]> {
  const result: VisionImage[] = []
  for (const item of items) {
    const raw = String(item.path || '').trim()
    if (!raw) continue
    if (/^https?:\/\//i.test(raw)) {
      try {
        result.push({ label: item.label, dataUrl: await fetchImageAsCompressedDataUrl(raw, { maxWidth: 896, maxHeight: 896, quality: 74 }) })
      } catch {
        // 远程参考图不可达时跳过，不阻断其余图片
      }
      continue
    }
    if (raw.includes('..')) continue
    let absolute = ''
    try { absolute = getAbsolutePath(raw) } catch { continue }
    if (!fs.existsSync(absolute)) continue
    result.push({ label: item.label, dataUrl: await readImageAsCompressedDataUrl(raw, { maxWidth: 896, maxHeight: 896, quality: 74 }) })
  }
  return result
}
