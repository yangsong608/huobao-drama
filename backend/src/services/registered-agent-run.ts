import { createHash } from 'node:crypto'
import type { RequestContext } from '@mastra/core/request-context'
import {
  failAiTaskRunWithEvidence,
  finishAiTaskRunWithEvidence,
  serializeAiTaskEvidence,
  startAiTaskRun,
} from './ai-task-runs.js'

export async function registeredAgentRun<T>(input: {
  type: string
  stage: string
  requestContext: RequestContext<any>
  messages: unknown
  execute: () => Promise<T>
  modelSlot?: 'text' | 'vision'
}): Promise<T> {
  const { selectedCrewProfile } = await import('../agents/index.js')
  const profile = selectedCrewProfile(input.type, input.requestContext)!
  const { requestCrewModel } = await import('./crew-request-models.js')
  const { configuredCrewModel, crewBindingModel } = await import('./crew-model.js')
  const pinned = input.requestContext.get('crewModelConfig') as import('./ai.js').AIConfig | undefined
  const slot = input.modelSlot || (input.type === 'script_supervisor' && !pinned ? 'vision' : 'text')
  const configId = pinned?.id || profile.content.modelBindings?.[`${slot}ConfigId`]
  const config = pinned || (configId ? requestCrewModel(input.requestContext, configId) : null)
  const model = config ? configuredCrewModel(config, pinned?.model || crewBindingModel(profile.content, slot)) : undefined
  const inputEvidence = serializeAiTaskEvidence(input.messages)
  const taskId = startAiTaskRun({ type: 'text', stage: input.stage,
    configId, provider: config?.provider, model,
    dramaId: input.requestContext.get('dramaId'), episodeId: input.requestContext.get('episodeId') || null,
    prompt: inputEvidence,
    params: { agentType: input.type, profileVersionId: profile.id, profileHash: profile.contentHash,
      tools: profile.content.tools, inputHash: createHash('sha256').update(JSON.stringify(input.messages)).digest('hex'),
      completionMeaning: 'agent_execution_only', inputEvidence } })
  try {
    const result = await input.execute()
    finishAiTaskRunWithEvidence(taskId, { input: input.messages, output: result })
    return result
  } catch (error) {
    failAiTaskRunWithEvidence(taskId, error instanceof Error ? error.message : String(error), {
      input: input.messages,
      output: error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : error,
    })
    throw error
  }
}
