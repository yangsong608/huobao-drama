import { db, schema } from '../db/index.js'
import { getConfigById, isOfficialProvider } from './ai.js'
import { textModelSupportsVision } from './model-capabilities.js'
import { profileState, saveProfileDraft, publishProfileWithValidation, alignProfileTools } from './crew-profiles.js'

let pending: Promise<Awaited<ReturnType<typeof initialize>>> | undefined

async function initialize() {
  const { publishedCrewProfileTypes } = await import('../agents/crew-runtime.js')
  const { captureCrewPackage, validateCrewPackageModels } = await import('../agents/crew-package.js')
  const { agentToolNames } = await import('../agents/index.js')
  const rows = db.select().from(schema.aiServiceConfigs).all()
    .filter(row => row.isActive && isOfficialProvider(row.serviceType, row.provider))
    .sort((a, b) => (b.priority || 0) - (a.priority || 0) || a.id - b.id)
  const available = []
  for (const row of rows) {
    try {
      const config = await getConfigById(row.id)
      if (config?.model.trim() && config.baseUrl.trim()) available.push(config)
    } catch { /* A malformed saved config must not prevent other defaults. */ }
  }
  const text = available.find(config => config.serviceType === 'text')
  const vision = available.find(config => config.serviceType === 'text' && textModelSupportsVision(config.provider, config.model, true))
  const image = available.find(config => config.serviceType === 'image')
  const result: Array<{ type: string; status: string; versionId?: number; reason?: string }> = []
  for (const type of publishedCrewProfileTypes) {
    const state = profileState(type)
    if (state.head?.versionId) {
      const upgraded = alignProfileTools(type, agentToolNames(type))
      result.push({ type, status: upgraded ? 'tools_upgraded' : 'preserved', versionId: profileState(type).head!.versionId })
      continue
    }
    if (state.draft) {
      result.push({ type, status: 'draft_preserved', reason: '已有用户草稿，保留编辑及发布决定' })
      continue
    }
    const professional = type === 'photography' || type === 'script_supervisor'
    if (!text || (professional && !vision) || (type === 'photography' && !image)) {
      result.push({ type, status: 'waiting_configuration', reason: !text ? '缺少已启用文本服务'
        : !vision ? '缺少已确认支持视觉的文本服务' : '缺少已启用图片服务' })
      continue
    }
    try {
      const content = await captureCrewPackage(type)
      // The configured default service selects the initial model, not a stale template override.
      content.model = ''
      content.modelBindings = { textConfigId: text.id!, visionConfigId: professional ? vision!.id! : null,
        imageConfigId: type === 'photography' ? image!.id! : null }
      await validateCrewPackageModels(content)
      // Capture can await file IO; never replace a concurrent edit or publication.
      const latest = profileState(type)
      if (latest.draft || latest.head) { result.push({ type, status: 'concurrent_edit_preserved' }); continue }
      const draft = saveProfileDraft(content, 0)
      const published = await publishProfileWithValidation(type, draft.revision, 0, validateCrewPackageModels)
      result.push({ type, status: 'published', versionId: published.versionId })
    } catch {
      result.push({ type, status: 'configuration_failed', reason: '默认工作包校验或发布失败，已有内容保留' })
    }
  }
  return result
}

/** Shared by startup and service-configuration saves; initialization never calls a provider. */
export function ensureCrewProfilesPublished() {
  if (!pending) pending = initialize().finally(() => { pending = undefined })
  return pending
}
