import { db, schema } from '../../../../../backend/src/db/index.js'
import { ensureProfessionalCrewDefaults } from '../../../../../backend/src/agents/crew-seeds.js'
import { captureCrewPackage, validateCrewPackageModels } from '../../../../../backend/src/agents/crew-package.js'
import { profileState, saveProfileDraft, publishProfileWithValidation } from '../../../../../backend/src/services/crew-profiles.js'
import { createOpeningCrewWork } from '../../../../../backend/src/services/crew-work.js'

const ts = new Date().toISOString()
await ensureProfessionalCrewDefaults()
db.insert(schema.aiServiceConfigs).values([
  { serviceType: 'text', provider: 'openai', name: 'isolated-text', baseUrl: 'https://example.invalid', apiKey: 'local-test-only', model: '["gpt-4o"]', priority: 100, createdAt: ts, updatedAt: ts },
  { serviceType: 'image', provider: 'openai', name: 'isolated-image', baseUrl: 'https://example.invalid', apiKey: 'local-test-only', model: '["gpt-image-2"]', priority: 100, createdAt: ts, updatedAt: ts },
]).run()

for (const agentType of ['photography', 'script_supervisor']) {
  const content = await captureCrewPackage(agentType)
  content.modelBindings = { textConfigId: 1, imageConfigId: agentType === 'photography' ? 2 : null, visionConfigId: 1 }
  const state = profileState(agentType)
  const revision = state.draft?.revision || 0
  saveProfileDraft(content, revision)
  await publishProfileWithValidation(agentType, revision + 1, state.head?.generation || 0, validateCrewPackageModels)
}

const drama = db.insert(schema.dramas).values({ title: '隔离工单验证', createdAt: ts, updatedAt: ts }).returning().get()
const episode = db.insert(schema.episodes).values({ dramaId: drama.id, episodeNumber: 1, title: '验证集',
  scriptContent: '场景一：钟表铺 内 日\n人物：无\n△ 老铺内，钟摆静止，窗边光线落在木质柜台上。\n（本地隔离 UI 验证文本，不用于正式内容。）',
  createdAt: ts, updatedAt: ts }).returning().get()
const shot = db.insert(schema.storyboards).values({ episodeId: episode.id, storyboardNumber: 1, location: '钟表铺', actionStart: '钟摆静止',
  negativeConstraints: '不新增人物', contractVersion: 1, createdAt: ts, updatedAt: ts }).returning().get()
const work = await createOpeningCrewWork(shot.id, 'ui-p05n-work-01')
console.log(JSON.stringify({ dramaId: drama.id, episodeId: episode.id, shotId: shot.id, workId: work.id }))
;(db as any).$client.close()
