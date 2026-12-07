import assert from 'node:assert/strict'
await import('../20261128-P07v/v3-drift-runtime.mts')
const { captureCrewPackage, validateCrewPackageModels } = await import('../../../../../backend/src/agents/crew-package.js')
const profiles = await import('../../../../../backend/src/services/crew-profiles.js')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const config = db.select().from(schema.aiServiceConfigs).all().find(row => row.serviceType === 'text' && row.isActive)!
const content = await captureCrewPackage('script_rewriter')
content.modelBindings!.textConfigId = config.id
const draft = profiles.saveProfileDraft(content, 0)
const first = await profiles.publishProfileWithValidation('script_rewriter', draft.revision, 0, validateCrewPackageModels)
content.locales.zh.base += '\nP07zb new version'
profiles.saveProfileDraft(content, 1)
console.log(JSON.stringify({ mode: 'writer-profile-ui-drift-ready', first, nextDraft: 2 }))
