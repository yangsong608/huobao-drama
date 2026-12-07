import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { crewPackageSchema } from './crew-profiles.js'
import { validateCrewPackage } from '../agents/crew-package.js'
import { workspaceFiles, workspaceFileSchema, validateWorkspaceFiles, beginWorkspaceRestore, recoverWorkspaceRestore } from './settings-workspace.js'

// Explicit portable preferences only: never restore project pins, credentials or host paths.
const portableKeys = new Set(['content_language', 'h3.translation_enabled', 'dubbing.enabled',
  'dubbing.defaults', 'edit_workspace', 'queue.enabled', 'queue.maxConcurrent',
  'storyboard_audit.policy', 'storyboard_v2.coverage_preset', 'storyboard_v2.review_checklist',
  'storyboard_v2.production_enabled', 'storyboard.plan_engine',
  ...['textConfigId', 'stageModels', 'temperature', 'maxTokens', 'timeout', 'autosaveMs', 'importTargetWords', 'importIncludeDraft', 'importAutoExtract', 'defaultAspectRatio', 'promptVersion', 'writingStyles', 'defaultWritingStyleKey'].map(key => `novel.${key}`)])
const allowedKey = (key: string) => portableKeys.has(key) || /^pipeline\.rule\.[\w.-]+$/.test(key)
const snapshotSchema = z.object({ format: z.literal('huobao-settings'), version: z.literal(1),
  preferences: z.array(z.object({ key: z.string().refine(allowedKey, '不可恢复的设置键'), value: z.string().max(200000) }).strict()).max(1000),
  crewDrafts: z.array(crewPackageSchema).max(30),
  modelIdentities: z.array(z.object({ id: z.number().int().positive(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict()).max(100).optional(),
  workspaceFiles: z.array(workspaceFileSchema).max(3000).optional(),
  serviceProfiles: z.array(z.object({ serviceType: z.enum(['text', 'image', 'video', 'audio', 'audio-gen', 'video-swap']), name: z.string().min(1).max(200),
    provider: z.string().nullable(), baseUrl: z.string().url().refine(value => { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash }, '服务地址不得包含凭据或查询参数'), model: z.string().nullable(),
    endpoint: z.string().nullable().optional(), queryEndpoint: z.string().nullable().optional(), priority: z.number().int().optional(),
    settings: z.record(z.string(), z.union([z.string().max(1000), z.number().finite(), z.boolean()])).optional() }).strict()).max(100).optional(),
}).strict()

const portableServiceOptions = new Set(['temperature', 'maxTokens', 'timeout', 'format', 'sampleRate', 'resourceId', 'defaultVoiceId', 'maxNewTokens', 'language', 'seed', 'emotion', 'resolution', 'aspectRatio', 'duration'])
function serviceOptions(raw: string | null) {
  let parsed: Record<string, unknown> = {}
  try { parsed = JSON.parse(raw || '{}') } catch {}
  return Object.fromEntries(Object.entries(parsed || {}).filter(([key, value]) => portableServiceOptions.has(key) && ['number', 'boolean', 'string'].includes(typeof value)))
}
function portableEndpoint(value: string | null) {
  if (!value) return value
  if (value.includes('?') || value.includes('#') || value.includes('@')) return null
  return value
}
function profileHash(profile: { baseUrl: string; endpoint?: string | null; queryEndpoint?: string | null; priority?: number; settings?: unknown }) {
  return hash({ ...profile, baseUrl: new URL(profile.baseUrl).toString(), endpoint: profile.endpoint || null,
    queryEndpoint: profile.queryEndpoint || null, priority: profile.priority || 0, settings: profile.settings || {} })
}

recoverWorkspaceRestore(id => !!db.select().from(schema.appSettings).where(eq(schema.appSettings.key, `settings.restore.commit.${id}`)).get())

function modelIdentities() {
  return db.select().from(schema.aiServiceConfigs).all().map(config => ({ id: config.id,
    fingerprint: hash({ serviceType: config.serviceType, provider: config.provider, baseUrl: config.baseUrl,
      model: config.model, endpoint: config.endpoint, queryEndpoint: config.queryEndpoint, settings: config.settings,
      active: config.isActive }),
  })).sort((a, b) => a.id - b.id)
}

function currentState() {
  return {
    preferences: db.select().from(schema.appSettings).all().filter(row => allowedKey(row.key))
      .map(({ key, value }) => ({ key, value })).sort((a, b) => a.key.localeCompare(b.key)),
    crewDrafts: db.select().from(schema.crewProfileDrafts).all()
      .map(({ agentType, revision, contentJson }) => ({ agentType, revision, contentJson })).sort((a, b) => a.agentType.localeCompare(b.agentType)),
    modelIdentities: modelIdentities(),
    workspaceFiles: workspaceFiles(),
    serviceProfiles: db.select().from(schema.aiServiceConfigs).all().map(({ serviceType, name, provider, baseUrl, model, endpoint, queryEndpoint, priority, settings }) => ({ serviceType, name, provider, baseUrl, model,
      endpoint: portableEndpoint(endpoint), queryEndpoint: portableEndpoint(queryEndpoint), priority: priority || 0, settings: serviceOptions(settings) })),
  }
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function exportSettingsSnapshot() {
  const state = currentState()
  validateWorkspaceFiles(state.workspaceFiles)
  const serviceProfiles = state.serviceProfiles.map(profile => { const url = new URL(profile.baseUrl); url.username = ''; url.password = ''; url.search = ''; url.hash = ''; return { ...profile, baseUrl: url.toString() } })
  const snapshot = { format: 'huobao-settings', version: 1, preferences: state.preferences,
    crewDrafts: state.crewDrafts.map(row => crewPackageSchema.parse(JSON.parse(row.contentJson))),
    modelIdentities: state.modelIdentities, workspaceFiles: state.workspaceFiles, serviceProfiles }
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 5 * 1024 * 1024 - 4096) throw new Error('设置快照超过5 MB，请先精简工作区文档后导出')
  return snapshot
}

function parseSnapshot(raw: unknown) {
  const data = snapshotSchema.parse(raw)
  if (new Set(data.preferences.map(row => row.key)).size !== data.preferences.length
    || new Set(data.crewDrafts.map(row => row.agentType)).size !== data.crewDrafts.length
    || new Set(data.modelIdentities?.map(row => row.id)).size !== (data.modelIdentities?.length || 0)) throw new Error('备份包含重复设置或岗位')
  for (const content of data.crewDrafts) validateCrewPackage(content)
  validateWorkspaceFiles(data.workspaceFiles || [])
  for (const profile of data.serviceProfiles || []) {
    if (profile.endpoint !== portableEndpoint(profile.endpoint || null) && profile.endpoint !== undefined
      || profile.queryEndpoint !== portableEndpoint(profile.queryEndpoint || null) && profile.queryEndpoint !== undefined) throw new Error('模型接口地址包含不可移植参数')
    if (profile.settings && Object.keys(profile.settings).some(key => !portableServiceOptions.has(key))) throw new Error('模型设置包含非可移植字段，请重新配置工作流及鉴权')
  }
  for (const { key, value } of data.preferences) {
    if (key === 'content_language' && !['zh', 'en', 'ja', 'ko'].includes(value)) throw new Error('内容语言无效')
    if (['h3.translation_enabled', 'dubbing.enabled', 'queue.enabled', 'storyboard_v2.production_enabled'].includes(key)
      && !['0', '1', 'true', 'false'].includes(value)) throw new Error('开关值无效')
    if (key === 'queue.maxConcurrent' && !['1', '2', '3', '4'].includes(value)) throw new Error('并发数无效')
    if (key === 'edit_workspace' && !['off', 'readonly', 'on'].includes(value)) throw new Error('剪辑模式无效')
    if (key === 'storyboard.plan_engine' && !['v2', 'v3'].includes(value)) throw new Error('分镜引擎无效')
    if (['dubbing.defaults', 'storyboard_audit.policy'].includes(key)) {
      const parsed = JSON.parse(value)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('设置必须为对象')
    }
    if (key === 'storyboard_v2.review_checklist' && !z.array(z.string()).safeParse(JSON.parse(value)).success) throw new Error('检查清单无效')
    if (key.startsWith('novel.')) {
      const field = key.slice(6)
      if (['stageModels', 'writingStyles'].includes(field)) JSON.parse(value)
      if (['temperature', 'maxTokens', 'timeout', 'autosaveMs', 'importTargetWords'].includes(field) && !Number.isFinite(Number(value))) throw new Error('小说数值设置无效')
      if (field === 'textConfigId' && value !== '' && (!Number.isSafeInteger(Number(value)) || Number(value) <= 0)) throw new Error('小说模型编号无效')
      if (field === 'stageModels' && !z.record(z.string(), z.number().int().positive()).safeParse(JSON.parse(value)).success) throw new Error('小说阶段模型无效')
      if (field === 'defaultAspectRatio' && !['16:9', '9:16'].includes(value)) throw new Error('小说画幅无效')
      if (['importIncludeDraft', 'importAutoExtract'].includes(field) && !['0', '1'].includes(value)) throw new Error('小说开关无效')
    }
  }
  return data
}

function resolvedPreferences(snapshot: z.infer<typeof snapshotSchema>, state: ReturnType<typeof currentState>) {
  const matches = (id: number) => snapshot.modelIdentities?.some(source => source.id === id && state.modelIdentities.some(target => target.id === id && target.fingerprint === source.fingerprint))
  return snapshot.preferences.map(row => {
    if (row.key === 'novel.textConfigId' && row.value && !matches(Number(row.value))) return { ...row, value: '' }
    if (row.key === 'novel.stageModels') return { ...row, value: JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(row.value)).filter(([, id]) => matches(Number(id))))) }
    return row
  })
}

function resolveDraftBindings(snapshot: z.infer<typeof snapshotSchema>, current: ReturnType<typeof currentState>) {
  const resetBindings: Array<{ agentType: string; binding: string; configId: number }> = []
  const crewDrafts = snapshot.crewDrafts.map(content => {
    if (!content.modelBindings) return content
    const modelBindings = { ...content.modelBindings }
    for (const binding of ['textConfigId', 'imageConfigId', 'visionConfigId'] as const) {
      const id = modelBindings[binding]
      if (!id) continue
      const source = snapshot.modelIdentities?.find(row => row.id === id)
      const target = current.modelIdentities.find(row => row.id === id)
      if (!source || !target || source.fingerprint !== target.fingerprint) {
        modelBindings[binding] = null
        resetBindings.push({ agentType: content.agentType, binding, configId: id })
      }
    }
    return { ...content, modelBindings }
  })
  return { crewDrafts, resetBindings }
}

export function previewSettingsRestore(raw: unknown) {
  const snapshot = parseSnapshot(raw)
  return db.transaction(() => {
    const state = currentState()
    const resolved = resolveDraftBindings(snapshot, state)
    const preferences = resolvedPreferences(snapshot, state).filter(row => state.preferences.find(old => old.key === row.key)?.value !== row.value).map(row => row.key)
    const crewDrafts = resolved.crewDrafts.filter(content => state.crewDrafts.find(row => row.agentType === content.agentType)?.contentJson !== JSON.stringify(content)).map(row => row.agentType)
    const files = (snapshot.workspaceFiles || []).filter(file => state.workspaceFiles.find(old => old.path === file.path)?.content !== file.content).map(file => file.path)
    const services = (snapshot.serviceProfiles || []).filter(profile => !state.serviceProfiles.some(old => profileHash(old) === profileHash(profile)))
    const resetPreferences = snapshot.preferences.filter((row, index) => row.value !== resolvedPreferences(snapshot, state)[index].value).map(row => row.key)
    return { expectedState: hash(state), snapshotHash: hash(snapshot), preferences, crewDrafts, workspaceFiles: files, serviceProfiles: services.map(profile => profile.name), resetPreferences, resetBindings: resolved.resetBindings }
  })
}

export function restoreSettingsSnapshot(raw: unknown, expectedState: string, snapshotHash: string) {
  const snapshot = parseSnapshot(raw)
  let fileRestore: ReturnType<typeof beginWorkspaceRestore> | null = null
  let committed = false
  try {
  const result = db.transaction(tx => {
    if (hash(snapshot) !== snapshotHash || hash(currentState()) !== expectedState) throw new Error('设置或备份已变化，请重新预览')
    const state = currentState()
    const preferences = resolvedPreferences(snapshot, state)
    fileRestore = beginWorkspaceRestore(snapshot.workspaceFiles || [])
    fileRestore.apply()
    const ts = new Date().toISOString()
    for (const row of preferences) {
      const existing = tx.select().from(schema.appSettings).where(eq(schema.appSettings.key, row.key)).get()
      if (existing?.value === row.value) continue
      tx.insert(schema.appSettings).values({ ...row, updatedAt: ts })
        .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: row.value, updatedAt: ts } }).run()
    }
    for (const content of resolveDraftBindings(snapshot, currentState()).crewDrafts) {
      const old = tx.select().from(schema.crewProfileDrafts).where(eq(schema.crewProfileDrafts.agentType, content.agentType)).get()
      const contentJson = JSON.stringify(content)
      if (old?.contentJson === contentJson) continue
      const row = { agentType: content.agentType, revision: (old?.revision || 0) + 1, contentJson, updatedAt: ts }
      tx.insert(schema.crewProfileDrafts).values(row).onConflictDoUpdate({ target: schema.crewProfileDrafts.agentType, set: row }).run()
    }
    for (const profile of snapshot.serviceProfiles || []) {
      if (state.serviceProfiles.some(old => profileHash(old) === profileHash(profile))) continue
      tx.insert(schema.aiServiceConfigs).values({ ...profile, settings: JSON.stringify(profile.settings || {}), apiKey: '', isActive: false, isDefault: false, createdAt: ts, updatedAt: ts }).run()
    }
    tx.insert(schema.appSettings).values({ key: `settings.restore.commit.${fileRestore.id}`, value: JSON.stringify({ at: ts, snapshotHash }), updatedAt: ts }).run()
    return { restored: true }
  }, { behavior: 'immediate' })
  committed = true
  ;(fileRestore as ReturnType<typeof beginWorkspaceRestore> | null)?.finish()
  return result
  } catch (error) {
    if (!committed) (fileRestore as ReturnType<typeof beginWorkspaceRestore> | null)?.rollback()
    throw error
  }
}
