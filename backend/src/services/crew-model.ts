import { getConfigById, getTextConfig } from './ai.js'
import { textModelSupportsVision } from './model-capabilities.js'
import { createHash } from 'node:crypto'
import type { AIConfig } from './ai.js'
import type { CrewPackage } from './crew-profiles.js'

export function configuredCrewModel(config: AIConfig, requested?: string): string {
  const model = requested || config.model
  if (!model || !(config.models || [config.model]).includes(model)) throw new Error(`模型 ${model || '(空)'} 不属于 AI 服务 #${config.id}，请在设置中选择已配置模型`)
  return model
}

export function crewBindingModel(content: CrewPackage, slot: 'text' | 'vision' | 'image') {
  return content.modelBindings?.[`${slot}Model`] || (slot === 'text' ? content.model : '') || undefined
}

export function crewModelFingerprint(config: AIConfig, model: string) {
  return createHash('sha256').update(JSON.stringify({ id: config.id, provider: config.provider,
    baseUrl: config.baseUrl, model, temperature: config.temperature ?? null, settings: config.settings ?? {} })).digest('hex')
}

export async function resolveCrewModel(modelName?: string, configId?: number, requiresVision = true) {
  const config = configId ? await getConfigById(configId) : await getTextConfig()
  if (!config || config.serviceType !== 'text') throw new Error('指定文本模型配置不可用')
  const model = configuredCrewModel(config, modelName)
  if (requiresVision && !textModelSupportsVision(config.provider, model, true)) throw new Error(`模型 ${model} 未确认支持图片理解`)
  return { config, model }
}

export async function resolveCrewImageConfig(configId?: number, modelName?: string) {
  if (!configId) throw new Error('摄影工作包未绑定生图配置')
  const config = await getConfigById(configId)
  if (!config || config.serviceType !== 'image') throw new Error('摄影生图配置不可用或类型不匹配')
  if (!config.model.trim()) throw new Error('摄影生图配置未选择模型')
  const model = configuredCrewModel(config, modelName)
  return { config: { ...config, model }, model }
}
