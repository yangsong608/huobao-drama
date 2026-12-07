import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { captureCrewPackage, validateCrewPackageModels } = await import('../../../../../backend/src/agents/crew-package.js')
const profiles = await import('../../../../../backend/src/services/crew-profiles.js')
const { agentRegistry, selectedCrewProfile } = await import('../../../../../backend/src/agents/index.js')
const { buildAgentRequestContext } = await import('../../../../../backend/src/agents/context.js')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const config = db.select().from(schema.aiServiceConfigs).all().find(row => row.serviceType === 'text' && row.isActive)!
const content = await captureCrewPackage('script_rewriter')
content.modelBindings!.textConfigId = config.id
content.locales.zh.base += '\nP07y 已发布编剧工作包运行依据'
const state = profiles.profileState('script_rewriter')
const draft = profiles.saveProfileDraft(content, state.draft?.revision || 0)
const first = await profiles.publishProfileWithValidation('script_rewriter', draft.revision, state.head?.generation || 0, validateCrewPackageModels)
const rc = buildAgentRequestContext({ dramaId: 1, episodeId: 1, language: 'zh' })
const instructions = await agentRegistry.script_rewriter.getInstructions({ requestContext: rc })
assert.ok(String(instructions).includes('P07y 已发布'))
assert.equal(await agentRegistry.script_rewriter.getWorkspace({ requestContext: rc }), undefined)
content.locales.zh.base += '\nP07y 未发布修改不能进入运行'
profiles.saveProfileDraft(content, draft.revision)
assert.equal(await agentRegistry.script_rewriter.getInstructions({ requestContext: rc }), instructions)
assert.equal(selectedCrewProfile('script_rewriter', rc)!.id, first.versionId)
console.log(JSON.stringify({ mode: 'writer-published-snapshot-no-model-call', first, draftRevision: draft.revision + 1, workspace: false, assertions: 'passed' }))
