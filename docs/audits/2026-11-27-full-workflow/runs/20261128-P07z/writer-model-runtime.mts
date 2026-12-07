import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
await import('../20261128-P07y/writer-runtime.mts')
const { eq } = createRequire(new URL('../../../../../backend/package.json', import.meta.url))('drizzle-orm')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { agentRegistry } = await import('../../../../../backend/src/agents/index.js')
const { buildAgentRequestContext } = await import('../../../../../backend/src/agents/context.js')
const config = db.select().from(schema.aiServiceConfigs).all().find(row => row.serviceType === 'text' && row.isActive)!
const context = buildAgentRequestContext({ dramaId: 1, episodeId: 1 })
const agent = agentRegistry.script_rewriter
const before = (await agent.getModel({ requestContext: context }) as any).modelId
db.update(schema.aiServiceConfigs).set({ model: '["p07z-next-request-model"]' }).where(eq(schema.aiServiceConfigs.id, config.id)).run()
assert.equal((await agent.getModel({ requestContext: context }) as any).modelId, before)
assert.equal((await agent.getModel({ requestContext: buildAgentRequestContext({ dramaId: 1, episodeId: 1 }) }) as any).modelId, 'p07z-next-request-model')
db.update(schema.aiServiceConfigs).set({ isActive: 0 }).where(eq(schema.aiServiceConfigs.id, config.id)).run()
assert.equal((await agent.getModel({ requestContext: context }) as any).modelId, before)
await assert.rejects(agent.getModel({ requestContext: buildAgentRequestContext({ dramaId: 1, episodeId: 1 }) }), /不可用/)
db.update(schema.aiServiceConfigs).set({ model: config.model, isActive: 1 }).where(eq(schema.aiServiceConfigs.id, config.id)).run()
console.log(JSON.stringify({ mode: 'writer-model-request-snapshot', before, sameRequestStable: true, futureRequestChanged: true,
  disabledNewRequestBlocked: true, configRestored: true, supplierCalls: 0 }))
