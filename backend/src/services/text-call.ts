/**
 * 轻量文本模型调用（非 Agent 场景）
 *
 * Agent 走 Mastra；音色提示词、AI 摘要这类「一次问答」不需要工具循环，
 * 直接调 OpenAI 兼容 /chat/completions（Gemini 走 generateContent），
 * 少一层 Agent 开销，也便于单测与失败重试。
 */
import { getConfigById, getTextConfig, getTextProviderBaseUrl } from './ai.js'
import { joinProviderUrl } from './adapters/url.js'
import { callDshBridgeText, isDshBridgeEnabled, readDshBridgeDescriptor } from './dsh-bridge.js'
import { createHash } from 'node:crypto'
import { startAiTaskRun, patchAiTaskRun, failAiTaskRun } from './ai-task-runs.js'

export interface TextCallOptions {
  system?: string
  prompt: string
  model?: string
  configId?: number
  maxTokens?: number
  temperature?: number
  timeoutMs?: number
  responseFormat?: 'json' | 'text'
  /** DSH 桥角色；未设置时用 generic。桥不可用/未开启时忽略。 */
  role?: string
  fetchImpl?: typeof fetch
  dramaId?: number
  episodeId?: number
}

export interface TextCallResult {
  text: string
  provider: string
  model: string
}

function isGemini(baseUrl: string, provider: string): boolean {
  return provider.toLowerCase() === 'gemini' || /generativelanguage\.googleapis\.com/.test(baseUrl)
}

function chatUrl(baseUrl: string): string {
  // 配置里可能已带 /v1 或 /api/v3，joinProviderUrl 会去重
  const prefix = /\/api\/v3\/?$/.test(baseUrl) ? '' : '/v1'
  return joinProviderUrl(baseUrl, prefix, '/chat/completions')
}

/** 调用一次文本模型；返回纯文本 */
export async function callText(options: TextCallOptions): Promise<TextCallResult> {
  const taskId = startAiTaskRun({ type: 'text', stage: 'text.call', dramaId: options.dramaId, episodeId: options.episodeId,
    params: { role: options.role || 'generic', configId: options.configId ?? null,
      inputHash: createHash('sha256').update(JSON.stringify({ system: options.system || '', prompt: options.prompt,
        model: options.model, maxTokens: options.maxTokens, temperature: options.temperature,
        responseFormat: options.responseFormat })).digest('hex'), completionMeaning: 'provider_response_only' } })
  try {
    const result = await executeText(options, taskId)
    patchAiTaskRun(taskId, { status: 'completed', provider: result.provider, model: result.model })
    return result
  } catch (error) {
    failAiTaskRun(taskId, error instanceof Error ? error.message : String(error))
    throw error
  }
}

async function executeText(options: TextCallOptions, taskId: number): Promise<TextCallResult> {
  const { usesPublishedCrewProfile } = await import('../agents/crew-runtime.js')
  const publishedRole = usesPublishedCrewProfile(options.role || '')
  let roleConfig: import('./ai.js').AIConfig | null = null
  if (publishedRole) {
    const { readProjectProfile } = await import('./crew-profiles.js')
    const { configuredCrewModel, crewBindingModel } = await import('./crew-model.js')
    const profile = readProjectProfile(options.role!, options.dramaId)
    if (!profile?.content.modelBindings?.textConfigId) throw new Error('岗位未绑定已启用的文本服务')
    roleConfig = await getConfigById(profile.content.modelBindings.textConfigId)
    if (!roleConfig) throw new Error('岗位文本服务不可用')
    options = { ...options, configId: roleConfig.id, model: configuredCrewModel(roleConfig, crewBindingModel(profile.content, 'text')) }
  }
  if (!publishedRole && options.fetchImpl === undefined && await isDshBridgeEnabled()) {
    const descriptor = readDshBridgeDescriptor()
    if (descriptor === null) {
      if (process.env.DSH_BRIDGE_STRICT === '1') {
        throw new Error('DSH 文本桥已启用，但未找到桥描述文件')
      }
      console.warn('[dsh-bridge] 已启用但未找到桥描述文件，回退原文本 provider')
    } else {
      try {
        return await callDshBridgeText(descriptor, {
          role: options.role ?? 'generic',
          system: options.system,
          prompt: options.prompt,
          maxTokens: options.maxTokens,
          temperature: options.temperature,
          timeoutMs: options.timeoutMs,
        })
      } catch (cause) {
        if (process.env.DSH_BRIDGE_STRICT === '1') throw cause
        console.warn(`[dsh-bridge] 调用失败，回退原文本 provider：${cause instanceof Error ? cause.message : String(cause)}`)
      }
    }
  }

  const config = roleConfig || (options.configId ? await getConfigById(options.configId) : await getTextConfig())
  if (!config) throw new Error('指定文本服务不可用')
  const model = options.model || config.model
  if (!model) throw new Error('文本模型未配置')
  patchAiTaskRun(taskId, { configId: config.id, provider: config.provider, model })
  const baseUrl = getTextProviderBaseUrl(config)
  const fetchImpl = options.fetchImpl ?? fetch

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000)
  try {
    if (isGemini(baseUrl, config.provider)) {
      const url = new URL(joinProviderUrl(baseUrl, '/v1beta', `/models/${model}:generateContent`))
      if (config.apiKey) url.searchParams.set('key', config.apiKey)
      const body = {
        contents: [{ role: 'user', parts: [{ text: [options.system, options.prompt].filter(Boolean).join('\n\n') }] }],
        generationConfig: {
          temperature: options.temperature ?? 0.6,
          maxOutputTokens: options.maxTokens ?? 4096,
          responseMimeType: options.responseFormat === 'text' ? 'text/plain' : 'application/json',
        },
      }
      const resp = await fetchImpl(url.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      if (!resp.ok) throw new Error(`文本模型返回 ${resp.status}：${(await resp.text()).slice(0, 300)}`)
      const json = (await resp.json()) as any
      const text = (json?.candidates?.[0]?.content?.parts || []).map((p: any) => p?.text).filter(Boolean).join('')
      return { text, provider: config.provider, model }
    }

    const messages: { role: string; content: string }[] = []
    if (options.system) messages.push({ role: 'system', content: options.system })
    messages.push({ role: 'user', content: options.prompt })

    const resp = await fetchImpl(chatUrl(baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: options.temperature ?? 0.6,
        max_tokens: options.maxTokens ?? 4096,
        ...(options.responseFormat === 'json' ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: controller.signal,
    })
    if (!resp.ok) throw new Error(`文本模型返回 ${resp.status}：${(await resp.text()).slice(0, 300)}`)
    const json = (await resp.json()) as any
    const choice = json?.choices?.[0]
    const content = choice?.message?.content ?? choice?.text ?? ''
    const text = Array.isArray(content)
      ? content.map((part: any) => typeof part === 'string' ? part : part?.text || '').join('')
      : String(content)
    if (choice?.finish_reason === 'length') throw new Error(`文本模型 ${model} 输出达到长度上限，未取得完整结果；请缩小修复范围或提高输出上限`)
    if (!text.trim()) throw new Error(`文本模型 ${model} 未返回正文（结束原因：${choice?.finish_reason || 'unknown'}）`)
    return { text, provider: config.provider, model }
  } finally {
    clearTimeout(timer)
  }
}

/** 从模型输出里提取 JSON（容忍 ```json 围栏与前后说明文字） */
export function extractJson<T>(text: string): T {
  const raw = (text || '').trim()
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidates = [fenced?.[1], raw].filter((item): item is string => Boolean(item?.trim()))
  let lastError: unknown = null

  for (const candidate of candidates) {
    for (let start = 0; start < candidate.length; start += 1) {
      const openChar = candidate[start]
      if (openChar !== '{' && openChar !== '[') continue
      const closeChar = openChar === '{' ? '}' : ']'
      let depth = 0
      let inString = false
      let escaped = false
      for (let index = start; index < candidate.length; index += 1) {
        const char = candidate[index]
        if (inString) {
          if (escaped) escaped = false
          else if (char === '\\') escaped = true
          else if (char === '"') inString = false
          continue
        }
        if (char === '"') { inString = true; continue }
        if (char === openChar) depth += 1
        else if (char === closeChar) {
          depth -= 1
          if (depth !== 0) continue
          try {
            return JSON.parse(candidate.slice(start, index + 1)) as T
          } catch (error) {
            lastError = error
          }
          break
        }
      }
    }
  }
  if (lastError) throw new Error(`模型返回的 JSON 无法解析：${(lastError as Error)?.message || lastError}`)
  throw new Error('模型返回不含 JSON')
}

/** 调一次模型并解析 JSON；解析失败重试 1 次（设计 5.3） */
export async function callTextJson<T>(options: TextCallOptions): Promise<{ data: T; result: TextCallResult }> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await callText(options)
    try {
      return { data: extractJson<T>(result.text), result }
    } catch (err) {
      lastError = err
    }
  }
  throw new Error(`模型未返回合法 JSON：${(lastError as Error)?.message || lastError}`)
}
