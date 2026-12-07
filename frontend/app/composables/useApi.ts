import { getClientId } from './useClientId'
import { assertClientWritable } from './useReadonly'

export const API_BASE = '/api/v1'
const BASE = API_BASE
let interactionSessionId = ''

function getInteractionSessionId(): string {
  if (typeof window === 'undefined') return ''
  if (interactionSessionId) return interactionSessionId
  const key = 'huobao.interaction.session'
  interactionSessionId = window.sessionStorage.getItem(key) || crypto.randomUUID()
  window.sessionStorage.setItem(key, interactionSessionId)
  return interactionSessionId
}

/** 远程 401/只读 403 统一派发模块级事件；是否跳转由 remote 插件按角色决定 */
function notifyRemoteHttpError(status: number, errorCode: string | undefined, path: string): void {
  if (typeof window === 'undefined') return
  if (status === 401) {
    window.dispatchEvent(new CustomEvent('huobao:remote-unauthorized', { detail: { path } }))
  } else if (status === 403 && errorCode === 'REMOTE_READONLY') {
    window.dispatchEvent(new CustomEvent('huobao:remote-readonly', { detail: { path } }))
  }
}

/** 写成功通知实时同步：即使服务端事件 source 是设备 id，本页也能忽略自己的写事件 */
function notifyLocalWrite(method: string, path: string): void {
  if (typeof window === 'undefined') return
  const normalized = method.toUpperCase()
  if (normalized === 'GET' || normalized === 'HEAD' || normalized === 'OPTIONS') return
  window.dispatchEvent(new CustomEvent('huobao:api-write', { detail: { method: normalized, path } }))
}

function clientHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const interactionSource = typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent)
    ? 'desktop'
    : 'web'
  return {
    ...extra,
    'X-Client-Id': getClientId(),
    'X-Huobao-Interaction-Source': interactionSource,
    'X-Huobao-Interaction-Session': getInteractionSessionId(),
  }
}

async function req<T = any>(method: string, path: string, body?: any): Promise<T> {
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') assertClientWritable(path)
  const opts: RequestInit = { method, headers: clientHeaders({ 'Content-Type': 'application/json' }) }
  if (body) opts.body = JSON.stringify(body)

  const start = performance.now()
  console.log(`%c[API] %c${method} %c${path}`, 'color:#888', 'color:#4fc3f7;font-weight:bold', 'color:#ccc', body || '')

  try {
    const resp = await fetch(`${BASE}${path}`, opts)
    const json = await resp.json()
    const ms = Math.round(performance.now() - start)

    if (!resp.ok || (json.code && json.code >= 400)) {
      console.log(`%c[API] %c${method} ${path} %c${resp.status} %c${ms}ms`, 'color:#888', 'color:#ef5350', 'color:#ef5350;font-weight:bold', 'color:#888', json.message || '')
      const error = new Error(json.message || `${resp.status}`) as Error & {
        status?: number
        code?: string
        errorCode?: string
        data?: any
      }
      error.status = resp.status || json.code
      error.code = json.code
      error.errorCode = typeof json.error_code === 'string' ? json.error_code : undefined
      error.data = json.data
      notifyRemoteHttpError(error.status || 0, error.errorCode, path)
      throw error
    }

    console.log(`%c[API] %c${method} ${path} %c${resp.status} %c${ms}ms`, 'color:#888', 'color:#66bb6a', 'color:#66bb6a;font-weight:bold', 'color:#888')
    notifyLocalWrite(method, path)
    return Object.prototype.hasOwnProperty.call(json, 'data') ? json.data : json
  } catch (err: any) {
    if (!err.message?.match(/^\d{3}$/)) {
      const ms = Math.round(performance.now() - start)
      console.log(`%c[API] %c${method} ${path} %cERROR %c${ms}ms`, 'color:#888', 'color:#ef5350', 'color:#ef5350;font-weight:bold', 'color:#888', err.message)
    }
    // 网络级失败（断网/DNS/连接重置）通知 PWA 提示层复测健康；错误对象、状态码与重试行为不变
    if (
      typeof window !== 'undefined'
      && (err instanceof TypeError || /Failed to fetch|Load failed|NetworkError|network/.test(err?.message || ''))
    ) {
      window.dispatchEvent(new CustomEvent('huobao:network-error'))
    }
    throw err
  }
}

export const api = {
  get: <T = any>(p: string) => req<T>('GET', p),
  post: <T = any>(p: string, b?: any) => req<T>('POST', p, b),
  put: <T = any>(p: string, b?: any) => req<T>('PUT', p, b),
  patch: <T = any>(p: string, b?: any) => req<T>('PATCH', p, b),
  del: <T = any>(p: string) => req<T>('DELETE', p),
}

export const dramaAPI = {
  list: () => api.get<{ items: any[] }>('/dramas'),
  get: (id: number) => api.get(`/dramas/${id}`),
  create: (data: any) => api.post('/dramas', data),
  update: (id: number, data: any) => api.put(`/dramas/${id}`, data),
  del: (id: number) => api.del(`/dramas/${id}`),
  storage: (id: number) => api.get(`/dramas/${id}/storage`),
  setStorage: (id: number, storageDir: string | null) => api.put(`/dramas/${id}/storage`, { storage_dir: storageDir }),
  // 剧本风格档位：preset 传 'none' 显式关闭，传具体预设 id 启用
  scriptStylePresets: () => api.get<{
    max_subs: number
    main_styles: Array<{ id: string; label: string; emotion: string; tone: string; register: string; density: string; conflict_shape: string; pacing: string; ending_style: string; hook_beats: number; max_chars_per_line: number; chars_per_second: number; unit_seconds: number | null; fallback: string }>
    sub_styles: Array<{ id: string; label: string; flavor: string; constraints: string[] }>
  }>('/dramas/script-style-presets'),
  setScriptStyle: (id: number, main: string | null, subs: string[] = []) => api.put<{ main: string | null; subs: string[]; resolved_main: string | null; resolved_subs: string[]; inferred: boolean }>(`/dramas/${id}/script-style`, { main, subs }),
}

export const episodeAPI = {
  get: (id: number) => api.get(`/episodes/${id}`),
  workflowState: (id: number) => api.get(`/episodes/${id}/workflow-state`),
  dialogueSheet: (id: number) => api.get(`/episodes/${id}/dialogue-sheet`),
  recoverWorkflow: (id: number, actionId: string) => api.post(`/episodes/${id}/workflow-recovery`, { action_id: actionId }),
  productionFlow: (id: number) => api.get(`/episodes/${id}/production-flow`),
  create: (data: any) => api.post('/episodes', data),
  update: (id: number, data: any) => api.put(`/episodes/${id}`, data),
  del: (id: number) => api.del(`/episodes/${id}`),
  rework: (id: number) => api.post(`/episodes/${id}/rework`),
  characters: (id: number) => api.get(`/episodes/${id}/characters`),
  // scope=all：返回全剧场景/道具并带 in_episode 标记（资产制作页直接展示全剧共享资产）
  scenes: (id: number, opts?: { scope?: 'all' }) => api.get(`/episodes/${id}/scenes${opts?.scope === 'all' ? '?scope=all' : ''}`),
  props: (id: number, opts?: { scope?: 'all' }) => api.get(`/episodes/${id}/props${opts?.scope === 'all' ? '?scope=all' : ''}`),
  storyboards: (id: number) => api.get(`/episodes/${id}/storyboards`),
  scriptSegments: (id: number) => api.get(`/episodes/${id}/script-segments`),
  updateScriptSegment: (id: number, key: string, content: string, baseVersion: number) =>
    api.put(`/episodes/${id}/script-segments/${encodeURIComponent(key)}`, { content, base_version: baseVersion }),
  pipelineStatus: (id: number) => api.get(`/episodes/${id}/pipeline-status`),
  extract: (id: number, target: string, model?: string, configId?: number, segmentKey?: string) =>
    api.post(`/episodes/${id}/extract`, {
      target,
      model: model || undefined,
      config_id: configId || undefined,
      segment_key: segmentKey || undefined,
    }),
  extractStatus: (id: number, segmentKey?: string) =>
    api.get(`/episodes/${id}/extract-status${segmentKey ? `?segment_key=${encodeURIComponent(segmentKey)}` : ''}`),
  generateVideoPrompts: (id: number, model?: string, configId?: number, storyboardIds?: number[]) => api.post(`/episodes/${id}/generate-video-prompts`, { model: model || undefined, config_id: configId || undefined, storyboard_ids: storyboardIds?.length ? storyboardIds : undefined }),
  videoPromptsStatus: (id: number) => api.get(`/episodes/${id}/video-prompts-status`),
  // 后端持久批量视频：并发 1-5，返回最新批次进度
  startVideoBatch: (id: number, payload: {
    concurrency: number
    items: Array<{ storyboard_id: number; request: Record<string, any> }>
  }) => api.post(`/episodes/${id}/video-batch`, payload),
  videoBatchStatus: (id: number) => api.get(`/episodes/${id}/video-batch`),
  stopVideoBatch: (id: number) => api.post(`/episodes/${id}/video-batch/stop`),
  comfyWorkflow: (id: number, configId?: number) => api.get(`/episodes/${id}/comfyui/workflow${configId ? `?config_id=${configId}` : ''}`),
  comfyUiSession: (id: number, configId?: number) => api.get(`/episodes/${id}/comfyui/ui-session${configId ? `?config_id=${configId}` : ''}`),
  comfyRun: (id: number, opts?: { configId?: number; forceNew?: boolean }) => api.post(`/episodes/${id}/comfyui/run`, { config_id: opts?.configId, force_new: opts?.forceNew === true }),
}

// V3 落镜任务：只消费已由导演合审的分镜计划与同版声音计划。
export const storyboardPipelineAPI = {
  createRun: (payload: {
    episode_id: number
    drama_id: number
    plan_id: number
    plan_version?: number
    message?: string
    segment_key?: string
  }) => api.post('/pipelines/runs', payload),
  latestRun: (episodeId: number) => api.get(`/pipelines/runs/latest/${episodeId}`),
  run: (runId: number) => api.get(`/pipelines/runs/${runId}`),
  trace: (runId: number) => api.get(`/pipelines/runs/${runId}/trace`),
}

export const frameAssetAPI = {
  list: (episodeId: number) => api.get(`/episodes/${episodeId}/frame-assets`),
  extractLast: (storyboardId: number) => api.post(`/storyboards/${storyboardId}/frame-assets/last`),
  registerGenerated: (storyboardId: number, taskId: number) => api.post(`/storyboards/${storyboardId}/frame-assets/generated`, { task_id: taskId }),
  setFirstFrame: (storyboardId: number, assetId: number | null, expectedFirstFrame: string | null, expectedRevision: number) =>
    api.post(`/storyboards/${storyboardId}/first-frame`, { asset_id: assetId, expected_first_frame: expectedFirstFrame, expected_revision: expectedRevision }),
  del: (episodeId: number, assetId: number) => api.del(`/episodes/${episodeId}/frame-assets/${assetId}`),
}

export const editAPI = {
  get: (episodeId: number, projectId?: number) =>
    api.get(`/episodes/${episodeId}/edit${projectId ? `?project_id=${projectId}` : ''}`),
  projects: (episodeId: number) => api.get(`/episodes/${episodeId}/edit/projects`),
  openProject: (episodeId: number, filmId: number) =>
    api.post(`/episodes/${episodeId}/edit/projects`, { film_id: filmId }),
  media: (episodeId: number) => api.get(`/episodes/${episodeId}/edit/media`),
  saveDraft: (episodeId: number, body: {
    base_version: number
    plan: unknown
    force?: boolean
    project_id?: number
  }) => api.put(`/episodes/${episodeId}/edit/draft`, body),
  discardDraft: (episodeId: number, projectId?: number) =>
    api.del(`/episodes/${episodeId}/edit/draft${projectId ? `?project_id=${projectId}` : ''}`),
  revisions: (episodeId: number, projectId?: number) =>
    api.get(`/episodes/${episodeId}/edit/revisions${projectId ? `?project_id=${projectId}` : ''}`),
  revision: (episodeId: number, revisionId: number, projectId?: number) =>
    api.get(`/episodes/${episodeId}/edit/revisions/${revisionId}${projectId ? `?project_id=${projectId}` : ''}`),
  createRevision: (episodeId: number, body: {
    base_version: number
    note?: string
    plan?: unknown
    update_draft?: boolean
    project_id?: number
  }) => api.post(`/episodes/${episodeId}/edit/revisions`, body),
  restoreRevision: (episodeId: number, revisionId: number, body: { base_version: number; project_id?: number }) =>
    api.post(`/episodes/${episodeId}/edit/revisions/${revisionId}/restore`, body),
  roughCut: (episodeId: number, body: {
    mode: 'replace' | 'append'
    plan: unknown
    create_revision?: boolean
    base_version?: number
    project_id?: number
  }) => api.post(`/episodes/${episodeId}/edit/rough-cut`, body),
  suggestSubtitles: (episodeId: number, body: {
    mode: 'fill' | 'replace'
    plan: unknown
    project_id?: number
  }) => api.post(`/episodes/${episodeId}/edit/subtitles/suggest`, body),
  // 帧操作（Task 19）：抽帧 body 为 { project_id?, clip_id, offset_ms }，返回 { url, width, height, fingerprint }
  extractFrame(episodeId: number, body: {
    project_id?: number
    clip_id: string
    offset_ms: number
  }) {
    return api.post(`/episodes/${episodeId}/edit/frames`, body)
  },
  // 图片素材上传（Task 19，multipart 走既有 uploadForm 封装），返回 { url, width, height, fingerprint }
  uploadImage(episodeId: number, file: File, options?: UploadOptions) {
    return uploadForm(`/episodes/${episodeId}/edit/assets/images`, file, {}, options)
  },
  // 视频素材上传：后端落入项目 edit/assets 并返回可直接插入时间线的 source
  uploadVideo(episodeId: number, file: File, options?: UploadOptions) {
    return uploadForm<{ url: string; source: any }>(`/episodes/${episodeId}/edit/assets/videos`, file, {}, options)
  },
  // 剪辑导出（Task 21）：返回 { export_id }；状态行字段与后端 getEditExportStatus 同构
  render(episodeId: number, body: {
    project_id?: number
    preset: 'vertical-hd' | 'horizontal-hd' | 'vertical-high'
    subtitle_mode: 'burn' | 'soft' | 'none'
    set_current?: boolean
    base_version: number
  }) {
    return api.post<{ export_id: number; draft_version: number }>(`/episodes/${episodeId}/edit/render`, body)
  },
  renderStatus(episodeId: number, exportId: number) {
    return api.get(`/episodes/${episodeId}/edit/render/${exportId}`)
  },
  renderCancel(episodeId: number, exportId: number) {
    return api.post(`/episodes/${episodeId}/edit/render/${exportId}/cancel`, {})
  },
  // 时间线音频轨波形：按片段源地址查询 4 级 peaks（后端复用全局 peaks 缓存）
  audioPeaks(episodeId: number, url: string) {
    return api.get(`/episodes/${episodeId}/edit/audio-peaks?url=${encodeURIComponent(url)}`)
  },
}

// 全自动流水线：改写 → 提取 → 资产生图 → 分镜 → 视频提示词 → 视频
export const automationAPI = {
  status: (episodeId: number) => api.get(`/episodes/${episodeId}/automation`),
  start: (episodeId: number, opts?: { model?: string; configId?: number }) =>
    api.post(`/episodes/${episodeId}/automation`, { model: opts?.model || undefined, config_id: opts?.configId || undefined }),
  stop: (episodeId: number) => api.post(`/episodes/${episodeId}/automation/stop`),
}

// 流水线任务规则（设置页「流程规则」）
export const pipelineRuleAPI = {
  list: () => api.get('/pipeline-rules'),
  save: (key: string, rule: string) => api.put(`/pipeline-rules/${key}`, { rule }),
  reset: (key: string) => api.post(`/pipeline-rules/${key}/reset`),
}

// V3 分镜计划：只读准则、计划对生产、只读预览与 Markdown 导出
export const storyboardV2API = {
  guidance: () => api.get('/storyboard-v2/coverage-presets'),
  reviewChecklist: () => api.get('/storyboard-v2/review-checklist'),
  createPlan: (episodeId: number, data: Record<string, any> = {}) =>
    api.post('/storyboard-v2/plans', { episode_id: episodeId, ...data }),
  latestPlan: (episodeId: number) =>
    api.get(`/storyboard-v2/plans/latest/${episodeId}`),
  plan: (id: number) => api.get(`/storyboard-v2/plans/${id}`),
  markdown: (id: number) => api.get(`/storyboard-v2/plans/${id}/markdown`),
  revisePlan: (id: number, data: Record<string, any>) =>
    api.post(`/storyboard-v2/plans/${id}/revise`, data),
  generateProfessionals: (planId: number) =>
    api.post(`/storyboard-v2/plans/${planId}/professionals`, {}),
  professionals: (planId: number) =>
    api.get(`/storyboard-v2/plans/${planId}/professionals`),
  generateSoundPlan: (planId: number) =>
    api.post(`/storyboard-v2/plans/${planId}/sound-plan/ai`, {}),
  soundPlan: (planId: number) =>
    api.get(`/storyboard-v2/plans/${planId}/sound-plan`),
  approvePair: (planId: number, planVersion: number) =>
    api.post('/storyboard-v2/plan-pairs/approve', {
      plan_id: planId,
      plan_version: planVersion,
    }),
}

export const directorPlanAPI = {
  // 生成走正式命令入口：服务端负责保存、审核、采用，并在模型未交付时兜底，
  // 不再让前端用通用 chat 通道判断「有没有调用保存工具」。
  generate: (episodeId: number, stage: 'preproduction' | 'production', data: { model?: string; config_id?: number; force?: boolean } = {}) =>
    api.post(`/episodes/${episodeId}/director-auto`, { stage, ...data }),
  // 段级拍摄方案：导演 AI 写空间/调度/切换序列，摄影 AI 补机位。
  // 不传 segments 时处理本集全部剧本段；只传一段就是「先把这一段做好」。
  segments: (episodeId: number, segments?: string[]) =>
    api.post(`/episodes/${episodeId}/director-segment`, segments?.length ? { segments } : {}),
  latest: (episodeId: number, stage: 'preproduction' | 'production') =>
    api.get(`/storyboard-v2/director-plans/latest/${episodeId}?stage=${stage}`),
  legacyStatus: (episodeId: number) =>
    api.get(`/storyboard-v2/director-plans/legacy-status/${episodeId}`),
  createLegacyDraft: (episodeId: number, stage: 'preproduction' | 'production') =>
    api.post('/storyboard-v2/director-plans/legacy-draft', { episode_id: episodeId, stage }),
  list: (episodeId: number, stage?: 'preproduction' | 'production') =>
    api.get(`/storyboard-v2/director-plans?episode_id=${episodeId}${stage ? `&stage=${stage}` : ''}`),
  get: (id: number) => api.get(`/storyboard-v2/director-plans/${id}`),
  approve: (id: number, data: { approved_by?: string; note?: string } = {}) =>
    api.post(`/storyboard-v2/director-plans/${id}/approve`, data),
  deriveSceneBeats: (id: number, createdBy = 'local-operator') =>
    api.post(`/storyboard-v2/director-plans/${id}/derive-scene-beats`, { created_by: createdBy }),
  patch: (id: number, data: { base_hash: string; operations: any[]; reason?: string; allow_paths?: string[] }) =>
    api.post(`/storyboard-v2/director-plans/${id}/patch`, data),
  revise: (id: number, data: { base_hash: string; plan: any; reason?: string }) =>
    api.post(`/storyboard-v2/director-plans/${id}/revise`, data),
  repair: (id: number, data: { requirement: string; base_hash?: string; allow_paths?: string[]; model?: string; config_id?: number }) =>
    api.post(`/storyboard-v2/director-plans/${id}/repair`, data),
  restore: (id: number, data: { reason?: string } = {}) =>
    api.post(`/storyboard-v2/director-plans/${id}/restore`, data),
  sketches: (id: number) => api.get(`/storyboard-v2/director-plans/${id}/sketches`),
  createSketches: (id: number, data: { director_shot_ids?: string[]; config_id?: number; model?: string; size?: string; reference_images?: string[] }) =>
    api.post(`/storyboard-v2/director-plans/${id}/sketches`, data),
  sketch: (id: number) => api.get(`/storyboard-v2/director-sketches/${id}`),
}

export const storyboardAPI = {
  generationGate: (id: number) => api.get(`/storyboards/${id}/generation-gate`),
  prepareGeneration: (id: number, data: any = {}) => api.post(`/storyboards/${id}/generation-prepare`, data),
  prepareOpeningFrame: (id: number) => api.get<any>(`/storyboards/${id}/opening-frame`),
  preflight: (id: number) => api.get(`/storyboards/${id}/preflight`),
  runPreflight: (id: number, data: any = {}) => api.post(`/storyboards/${id}/preflight`, data),
  acceptance: (id: number) => api.get(`/storyboards/${id}/acceptance`),
  runAcceptance: (id: number, data: any = {}) => api.post(`/storyboards/${id}/acceptance`, data),
  reviewAcceptanceAudio: (id: number, data: any) => api.post(`/storyboards/${id}/acceptance/audio-review`, data),
  syncContracts: (episodeId: number) => api.post('/storyboards/contracts/sync', { episode_id: episodeId }),
  updateTags: (id: number, tags: string[]) => api.post(`/storyboards/${id}/tags`, { tags }),
  manualEdit: (id: number, data: { video_prompt?: string; duration?: number; reason?: string }) =>
    api.post(`/storyboards/${id}/manual-edit`, data),
  selectVideo: (id: number, taskId: number) => api.post(`/storyboards/${id}/select-video`, { task_id: taskId }),
  // 参考素材覆盖：在「参考素材」区直接改引用（换资产包变体 / 钉图），不重生成计划
  referenceOverrides: (id: number) =>
    api.get<{ storyboard_id: number; overrides: ReferenceOverrides; resolved: ResolvedReferenceEntry[] }>(`/storyboards/${id}/reference-overrides`),
  saveReferenceOverrides: (id: number, overrides: ReferenceOverrides) =>
    api.put<{ storyboard_id: number; overrides: ReferenceOverrides; resolved: ResolvedReferenceEntry[] }>(`/storyboards/${id}/reference-overrides`, overrides),
  soundPlan: (episodeId: number, soundPlanId?: number) =>
    api.get(`/storyboards/sound-plan/${episodeId}${soundPlanId ? `?sound_plan_id=${soundPlanId}` : ''}`),
}

export type AssetKind = 'character' | 'scene' | 'prop'

export interface AssetVariant {
  id: number
  asset_kind: AssetKind
  asset_id: number
  label: string
  attributes: Record<string, string>
  image_url: string
  local_path: string | null
  is_primary: boolean
  sort_order: number
  source_kind: string | null
  created_at: string
  updated_at: string
}

export interface PinnedReference {
  kind: AssetKind | 'custom'
  asset_id?: number | null
  variant_id?: number | null
  url: string
  name?: string
}

export interface ReferenceOverrides {
  variants: Record<string, number>
  pinned: PinnedReference[]
  replacements?: Record<string, { kind: AssetKind; asset_id: number }>
}

export interface ResolvedReferenceEntry {
  index: number
  name: string
  url: string
  role: string
  asset_kind: AssetKind | null
  asset_id: number | null
  original_asset_kind?: AssetKind | null
  original_asset_id?: number | null
  variant_id: number | null
  variant_label: string | null
  fallback_reason: string | null
}

/** 资产包：同一主体的不同年龄 / 穿着 / 状态。 */
export const assetVariantAPI = {
  list: (kind: AssetKind, id: number) =>
    api.get<{ asset_kind: AssetKind; asset_id: number; asset_name: string; primary_image_url: string; variants: AssetVariant[] }>(`/asset-variants/${kind}/${id}`),
  create: (kind: AssetKind, id: number, data: { label: string; image_url: string; attributes?: Record<string, string>; local_path?: string; source_kind?: string }) =>
    api.post<AssetVariant>(`/asset-variants/${kind}/${id}`, data),
  update: (kind: AssetKind, id: number, variantId: number, data: { label?: string; image_url?: string; attributes?: Record<string, string> | null; sort_order?: number }) =>
    api.put<AssetVariant>(`/asset-variants/${kind}/${id}/${variantId}`, data),
  promote: (kind: AssetKind, id: number, variantId: number) =>
    api.post<{ variant: AssetVariant; primary_image_url: string }>(`/asset-variants/${kind}/${id}/${variantId}/promote`, {}),
  remove: (kind: AssetKind, id: number, variantId: number) =>
    api.del<{ id: number; deleted: boolean }>(`/asset-variants/${kind}/${id}/${variantId}`),
}

/** 资产包（身份容器）：资产页面专用，管理同一身份下多个资产；拍摄/分镜不读。 */
export interface AssetPackageMember {
  id: number
  package_id: number
  asset_kind: AssetKind
  asset_id: number
  is_primary: boolean
  sort_order: number
  name: string
  image_url: string
  final_prompt: string
  asset_state: string | null
  role: string
  type: string
  description: string
}
export interface AssetPackage {
  id: number
  drama_id: number
  asset_kind: AssetKind
  name: string
  identity_key: string | null
  canonical_name: string | null
  sort_order: number
  primary_image_url: string
  member_count: number
  members: AssetPackageMember[]
}
export const assetPackageAPI = {
  list: (dramaId: number, kind?: AssetKind) =>
    api.get<{ drama_id: number; packages: AssetPackage[] }>(`/asset-packages?drama_id=${dramaId}${kind ? `&kind=${kind}` : ''}`),
  detail: (id: number) => api.get<AssetPackage>(`/asset-packages/${id}`),
  create: (data: Record<string, unknown>) => api.post<AssetPackage>('/asset-packages', data),
  addMember: (id: number, data: Record<string, unknown>) => api.post<AssetPackage>(`/asset-packages/${id}/members`, data),
  update: (id: number, data: Record<string, unknown>) => api.put<AssetPackage>(`/asset-packages/${id}`, data),
  updateMember: (id: number, memberId: number, data: Record<string, unknown>) => api.put<AssetPackage>(`/asset-packages/${id}/members/${memberId}`, data),
  removeMember: (id: number, memberId: number) => api.del<{ id: number; deleted: boolean }>(`/asset-packages/${id}/members/${memberId}`),
  remove: (id: number) => api.del<{ id: number; deleted: boolean }>(`/asset-packages/${id}`),
}

export const soundPlanAPI = {
  retire: (episodeId: number, cueId: number, data: { expected_plan_id: number; reason: string }) =>
    api.post(`/episodes/${episodeId}/sound-plan/cues/${cueId}/retire`, data),
  generate: (episodeId: number, data: {
    cue_ids: number[]
    overwrite?: boolean
    config_id?: number
    prompts?: Record<number, string>
    negatives?: Record<number, string>
  }) => api.post(`/episodes/${episodeId}/sound-plan/generate`, data),
  status: (episodeId: number) => api.get(`/episodes/${episodeId}/sound-plan/status`),
  cancel: (episodeId: number) => api.post(`/episodes/${episodeId}/sound-plan/cancel`, {}),
  attach: (episodeId: number, cueId: number, data: { track_id?: number; replace_existing?: boolean } = {}) =>
    api.post(`/episodes/${episodeId}/sound-plan/cues/${cueId}/attach`, data),
  downloadUrl: (episodeId: number, assetId: number) =>
    `${API_BASE}/episodes/${episodeId}/audio/assets/${assetId}/download`,
}

export const characterAPI = {
  uploadVoice: (id: number, file: File) => uploadReq<CharacterVoice>(`/characters/${id}/voice`, file),
  removeVoice: (id: number) => api.del<CharacterVoice>(`/characters/${id}/voice`),
  create: (data: any) => api.post('/characters', data),
  update: (id: number, data: any) => api.put(`/characters/${id}`, data),
  del: (id: number) => api.del(`/characters/${id}`),
  generatePrompt: (id: number, episodeId: number, force = false, textModel?: string, textConfigId?: number) => api.post(`/characters/${id}/generate-prompt`, { episode_id: episodeId, force, text_model: textModel || undefined, text_config_id: textConfigId || undefined }),
  generateImage: (id: number, episodeId: number, model?: string, configId?: number, textModel?: string, textConfigId?: number, referenceImages?: string[]) => api.post(`/characters/${id}/generate-image`, { episode_id: episodeId, model: model || undefined, config_id: configId || undefined, text_model: textModel || undefined, text_config_id: textConfigId || undefined, reference_images: referenceImages?.length ? referenceImages : undefined }),
  generateModel3d: (id: number, force = false) => api.post(`/characters/${id}/model-3d`, { force }),
  batchImages: (ids: number[], episodeId: number, model?: string, configId?: number, textModel?: string, textConfigId?: number) => api.post('/characters/batch-generate-images', { character_ids: ids, episode_id: episodeId, model: model || undefined, config_id: configId || undefined, text_model: textModel || undefined, text_config_id: textConfigId || undefined }),
}

export interface CharacterVoice {
  voice_audio_url: string | null
  voice_audio_name: string | null
}

/** V2 音色档案（character_voices 一行） */
export interface VoiceProfile {
  id: number
  dramaId: number
  characterId: number | null
  scope: 'character' | 'narrator'
  name: string
  source: 'design' | 'clone' | 'upload' | 'preset'
  voicePrompt: string | null
  designInstruct: string | null
  sampleUrl: string | null
  sampleText: string | null
  externalVoiceId: string | null
  status: 'draft' | 'pending_model' | 'generating' | 'ready' | 'failed'
  isActive: boolean
  error?: string | null
  speed?: number | null
  emotion?: string | null
  gender?: string | null
  ageRange?: string | null
  pitch?: string | null
  language?: string | null
  seed?: number | null
  createdAt?: string
  updatedAt?: string
}

export interface VoiceSample {
  id: number
  voiceId: number
  dramaId: number
  kind: 'audition' | 'speech' | 'clone_test'
  text: string
  textSource: 'default' | 'custom' | 'line'
  seed: number | null
  provider: string | null
  model: string | null
  paramsJson: string | null
  audioUrl: string | null
  durationMs: number | null
  hash: string | null
  status: 'generating' | 'ready' | 'failed'
  error?: string | null
  createdAt: string
}

export interface VoiceAuditionMeta {
  items: VoiceSample[]
  text: string
  text_source: 'default' | 'custom' | 'line'
  seed: number | null
  max_chars: number
  max_speech_chars: number
  channel: { provider: string | null; model: string | null }
}

export interface TtsCapabilities {
  provider: string
  model: string | null
  voicePrompt: boolean
  designInstruct: boolean
  emotion: boolean
  speed: boolean
  seed: boolean
  refAudio: boolean
  maxInputChars: number
  maxAuditionChars: number
  maxSpeechChars: number
  ignored: string[]
  note: string | null
}

export interface VoiceProfileList {
  character_id: number
  character_name: string
  active_voice_id: number | null
  voices: VoiceProfile[]
}

export const voiceProfileAPI = {
  list: (dramaId: number) => api.get<{ characters: VoiceProfileList[]; narrator: VoiceProfile[] }>(`/voices?drama_id=${dramaId}`),
  character: (id: number) => api.get<VoiceProfileList>(`/characters/${id}/voice-profile`),
  generate: (id: number, opts?: { force?: boolean; episode_id?: number; model?: string; config_id?: number }) =>
    api.post<{ profile: any; voice: VoiceProfile | null }>(`/characters/${id}/voice-profile`, opts || {}),
  update: (id: number, data: Record<string, any>) => api.put<VoiceProfile>(`/characters/${id}/voice-profile`, data),
  updateById: (voiceId: number, data: Record<string, any>) => api.put<VoiceProfile>(`/voices/${voiceId}`, data),
  sampleById: (voiceId: number, body: { text?: string; seed?: number } = {}) =>
    api.post<{ sample_url: string; duration_ms: number }>(`/voices/${voiceId}/sample`, body),
  activateById: (voiceId: number, characterId?: number) =>
    api.post(`/voices/${voiceId}/activate`, characterId ? { character_id: characterId } : {}),
  removeById: (voiceId: number) => api.del<{ deleted: boolean }>(`/voices/${voiceId}`),
  activate: (characterId: number, voiceId: number) =>
    api.post(`/characters/${characterId}/voice-profile/activate`, { voice_id: voiceId }),
  deactivate: (id: number) => api.del(`/characters/${id}/voice-profile`),
  sample: (characterId: number, body: { text?: string; voice_id?: number; seed?: number }) =>
    api.post<{ sample_url: string; duration_ms: number }>(`/characters/${characterId}/voice-sample`, body),
  clone: (characterId: number, file: File, opts: { refText?: string; xVectorOnly?: boolean } = {}) =>
    uploadForm<VoiceProfile>(`/characters/${characterId}/voice-clone`, file, {
      consent_confirmed: '1',
      ...(opts.refText ? { ref_text: opts.refText } : {}),
      ...(opts.xVectorOnly ? { x_vector_only: 'true' } : {}),
    }),
  sync: (characterId: number, voiceId: number) =>
    api.post<{ voice_audio_url: string }>(`/characters/${characterId}/voice-sync`, { voice_id: voiceId }),
  auditions: (voiceId: number, episodeId?: number | null) =>
    api.get<VoiceAuditionMeta>(`/voices/${voiceId}/auditions${episodeId ? `?episode_id=${episodeId}` : ''}`),
  generateAudition: (voiceId: number, body: { text?: string; seed?: number | null; text_source?: string; episode_id?: number | null; set_sample?: boolean }) =>
    api.post<{ sample: VoiceSample; text: string; text_source: string; seed: number; truncated: boolean; cached: boolean }>(`/voices/${voiceId}/auditions`, body),
  setSample: (voiceId: number, sampleId: number) =>
    api.post<VoiceProfile>(`/voices/${voiceId}/auditions/${sampleId}/set-sample`, {}),
  removeSample: (voiceId: number, sampleId: number) =>
    api.del<{ deleted: boolean }>(`/voices/${voiceId}/auditions/${sampleId}`),
  speech: (voiceId: number, body: { text: string; seed?: number | null; params?: Record<string, any> }) =>
    api.post<{ sample: VoiceSample; text: string; seed: number; cached: boolean }>(`/voices/${voiceId}/speech`, body),
  applyLines: (voiceId: number, body: { episode_id: number; line_ids: number[] }) =>
    api.post<{ updated: number }>(`/voices/${voiceId}/apply-lines`, body),
  design: (voiceId: number, body: { episode_id?: number | null; model?: string; config_id?: number } = {}) =>
    api.post<VoiceProfile>(`/voices/${voiceId}/design`, body),
  capabilities: () => api.get<TtsCapabilities>('/tts/capabilities'),
  cloneTo: (voiceId: number, target: { character_id?: number; scope?: 'character' | 'narrator'; activate?: boolean; name?: string }) =>
    api.post<VoiceProfile>(`/voices/${voiceId}/clone`, target),
  narrator: {
    get: (dramaId: number) => api.get<VoiceProfile | null>(`/voices/narrator?drama_id=${dramaId}`),
    generate: (dramaId: number, force = false) => api.post<VoiceProfile>('/voices/narrator', { drama_id: dramaId, force }),
    bind: (dramaId: number, voiceId: number | null) => api.put('/voices/narrator', { drama_id: dramaId, voice_id: voiceId }),
    sample: (dramaId: number, text?: string) => api.post<{ sample_url: string; duration_ms: number }>('/voices/narrator/sample', { drama_id: dramaId, text }),
  },
}

export interface UploadOptions {
  signal?: AbortSignal
  onProgress?: (percent: number) => void
}

/**
 * 上传进度/取消（平板）：只有传入 options 时才用 XHR；
 * 未传 options 时继续走 fetch 路径，仅追加 X-Client-Id 头。
 */
function uploadFormXhr<T>(url: string, fd: FormData, options: UploadOptions): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    try {
      assertClientWritable(url)
    } catch (error) {
      reject(error)
      return
    }
    const xhr = new XMLHttpRequest()
    let settled = false
    const signal = options.signal

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort)
    }
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const done = (value: T) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }
    function onAbort() {
      xhr.abort()
    }

    xhr.open('POST', url)
    xhr.setRequestHeader('X-Client-Id', getClientId())
    xhr.upload.onprogress = (event) => {
      if (!options.onProgress) return
      const total = event.lengthComputable ? event.total : 0
      const percent = total > 0 ? Math.round((event.loaded / total) * 100) : 0
      options.onProgress(Math.min(100, Math.max(0, percent)))
    }
    xhr.onabort = () => fail(new DOMException('Aborted', 'AbortError'))
    xhr.onerror = () => fail(new Error('network error'))
    xhr.onload = () => {
      let json: any = null
      try {
        json = JSON.parse(xhr.responseText)
      } catch {
        json = null
      }
      if (xhr.status < 200 || xhr.status >= 300 || !json || (json.code && json.code >= 400)) {
        const error = new Error(json?.message || `${xhr.status}`) as Error & {
          status?: number
          code?: string
          errorCode?: string
          data?: any
        }
        error.status = xhr.status || json?.code
        error.code = json?.code
        error.errorCode = typeof json?.error_code === 'string' ? json.error_code : undefined
        error.data = json?.data
        notifyRemoteHttpError(error.status || 0, error.errorCode, url)
        fail(error)
        return
      }
      done((json.data ?? json) as T)
      notifyLocalWrite('POST', url)
    }

    if (signal) {
      if (signal.aborted) {
        fail(new DOMException('Aborted', 'AbortError'))
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    xhr.send(fd)
  })
}

async function uploadForm<T = any>(
  path: string,
  file: File,
  fields: Record<string, string> = {},
  options?: UploadOptions,
): Promise<T> {
  assertClientWritable(path)
  const fd = new FormData()
  fd.append('file', file)
  for (const [key, value] of Object.entries(fields)) fd.append(key, value)
  if (options) return uploadFormXhr<T>(`${BASE}${path}`, fd, options)
  const resp = await fetch(`${BASE}${path}`, { method: 'POST', body: fd, headers: clientHeaders() })
  const json = await resp.json()
  if (!resp.ok || (json.code && json.code >= 400)) {
    const errorCode = typeof json.error_code === 'string' ? json.error_code : undefined
    const status = resp.status || json.code
    notifyRemoteHttpError(status, errorCode, path)
    const error = new Error(json.message || `${resp.status}`) as Error & {
      status?: number
      code?: string
      errorCode?: string
      data?: any
    }
    error.status = status
    error.code = json.code
    error.errorCode = errorCode
    error.data = json.data
    throw error
  }
  notifyLocalWrite('POST', path)
  return json.data ?? json
}

export interface StoryboardLine {
  id: number
  storyboardId: number | null
  storyboardNumber?: number | null
  lineNo: number
  speakerType: 'dialogue' | 'narration' | 'inner'
  speakerName: string | null
  characterId: number | null
  characterName?: string | null
  text: string
  subtitleText?: string | null
  speakText?: string | null
  speed: number | null
  direction?: string | null
  anchorType?: 'shot' | 'absolute'
  sortOrder?: number
  originKey?: string | null
  textRevision?: number
  audioStale?: boolean
  voiceLocked?: boolean
  activeTakeId?: number | null
  deletedAt?: string | null
  status: 'pending' | 'ready' | 'failed' | string
  plannedStartMs?: number | null
  overflowMs: number | null
  needsReview: boolean
  stale: boolean
  locked: boolean
  audioUrl: string | null
  audioDurationMs: number | null
  voiceId?: number | null
  error?: string | null
}

export interface ContextLine {
  speaker: string
  text: string
  emotion: string | null
}

export interface LineContext {
  episodeId: number
  lineId: number
  mode: 'off' | 'light' | 'deep'
  scene: {
    storyboardId: number | null
    shotNumber: number | null
    shotSummary: string | null
    durationMs: number | null
  }
  previous: ContextLine[]
  current: ContextLine & { direction: string | null }
  next: ContextLine[]
  arc: string | null
  pronunciation: Record<string, string>
}

export interface PerformanceParams {
  emotion: string | null
  speed: number
  instruct: string | null
  pause_hints: { after: string; ms: number }[]
  pronunciation: Record<string, string>
  notes: string | null
}

export interface LineTake {
  id: number
  lineId: number
  takeNo: number
  text: string
  speakText: string | null
  textRevision: number | null
  voiceId: number | null
  voiceFingerprint: string | null
  provider: string | null
  model: string | null
  configId: number | null
  params: Record<string, any>
  seed: number | null
  ignored: string[]
  contextMode: 'off' | 'light' | 'deep'
  context: LineContext | null
  contextHash: string | null
  audioUrl: string | null
  durationMs: number | null
  hash: string | null
  status: 'generating' | 'ready' | 'failed' | string
  error: string | null
  isActive: boolean
  createdAt: string
}

export interface LineContextPreview {
  context: LineContext
  params: PerformanceParams
  source: 'light' | 'deep' | 'fallback' | string
  error?: string
  capability: TtsCapabilities
  ignored: string[]
}

export interface TakeBatchJob {
  id: string
  episodeId: number
  status: 'running' | 'done' | 'failed' | 'cancelled'
  total: number
  done: number
  ok: number
  failed: number
  skipped: number
  currentLineId: number | null
  errors: { lineId: number; message: string }[]
  cancelRequested: boolean
  startedAt: string
  finishedAt: string | null
}

export interface TakeStatus {
  total: number
  ready: number
  pending: number
  failed: number
  stale: number
  takes: number
  candidateReady: number
  candidatePending: number
  candidateLineIds: number[]
  adoptedLineIds: number[]
}

export interface TakeGenerateResult {
  take: LineTake
  line: StoryboardLine
  cached: boolean
  context: LineContext
  params: PerformanceParams
  source: string
}

export type MergeKind = 'added' | 'updated' | 'removed' | 'kept' | 'tombstoned'

export interface MergeItem {
  kind: MergeKind
  lineId: number | null
  text: string
  previousText: string | null
  speakerType: string
  speakerName: string | null
  characterId: number | null
  originKey: string
  lineNo: number
  order: number
  plannedStartMs: number | null
  plannedEndMs: number | null
  needsReview: boolean
  stale: boolean
}

export interface MergeGroup {
  storyboardId: number
  storyboardNumber: number
  skipped: boolean
  sourceHash: string
  added: MergeItem[]
  updated: MergeItem[]
  removed: MergeItem[]
  kept: MergeItem[]
  tombstoned: MergeItem[]
}

export interface MergePlan {
  extractionId: string
  episodeId: number
  createdAt: string
  groups: MergeGroup[]
  summary: {
    added: number
    updated: number
    removed: number
    kept: number
    tombstoned: number
    skipped: number
  }
}

export interface MergeDecision {
  storyboardId: number
  kind: MergeKind
  lineId?: number | null
  text?: string
  action: 'apply' | 'skip'
}

export interface MergeResult {
  inserted: number
  updated: number
  removed: number
  kept: number
  tombstoned: number
  skipped: number
}

export interface TimelineCue {
  lineId: number
  shotId: number | null
  startMs: number
  endMs: number
  subtitleStartMs: number
  subtitleEndMs: number
  text: string
  speaker: string
  kind: 'dialogue' | 'narration' | 'inner'
  speed: number
  overflowMs: number
  overlap: boolean
  trimmed: boolean
  audioDurationMs: number
  audioUrl: string | null
}

export interface TimelineResult {
  cues: TimelineCue[]
  totalDurationMs: number
  maxOverflowMs: number
  overlapCount: number
  atempoCount: number
  trimmedCount: number
  skippedLineIds: number[]
}

export interface DubbingDefaults {
  subtitleMode: 'soft' | 'burn' | 'none'
  subtitleFontSize: number | null
  subtitleMargin: number | null
  narratorPrefix: boolean
  originalAudio: 'duck' | 'keep' | 'mute'
  duckingRatio: number
  targetLufs: number
  bgmVolume: number
  autoPromptVoices: boolean
  autoPreviewVoices: boolean
  voiceLanguage: '' | 'zh' | 'en' | 'ja' | 'ko'
  voiceSpeed: number
  autoDubForNewEpisodes: boolean
  videoAudioModeForNewEpisodes: 'auto' | 'native' | 'ambient' | 'silent'
}

export type NovelStageKey = 'architecture' | 'blueprint' | 'chapter' | 'finalize' | 'enrich' | 'compass'

export interface NovelSettings {
  textConfigId: number | null
  stageModels: Partial<Record<NovelStageKey, number>>
  temperature: number
  maxTokens: number
  timeout: number
  autosaveMs: number
  importTargetWords: number
  importIncludeDraft: boolean
  importAutoExtract: boolean
  defaultAspectRatio: '16:9' | '9:16'
  promptVersion: string
}

export type FfmpegSource = 'custom' | 'env' | 'static' | 'path' | 'none'

export interface FfmpegBinaryStatus {
  path: string | null
  source: FfmpegSource
  available: boolean
  version: string | null
}

export interface FfmpegStatus {
  ffmpegDir: string
  ffmpeg: FfmpegBinaryStatus
  ffprobe: FfmpegBinaryStatus
}

export interface MediaSettingsPayload {
  settings: { ffmpegDir: string }
  status: FfmpegStatus
}

export type AudioTrackKind = 'ambience' | 'sfx' | 'bgm' | 'voice' | 'custom'

export interface EpisodeAudioClip {
  id: number
  trackId: number
  episodeId: number
  startMs: number
  endMs: number
  sourceStartMs: number
  fadeInMs: number
  fadeOutMs: number
  sourceUrl: string | null
  audioUrl: string | null
  text: string | null
  voiceId: number | null
  lineId: number | null
  status: string
  error: string | null
}

export interface EpisodeAudioTrack {
  id: number
  episodeId: number
  dramaId: number
  kind: AudioTrackKind
  name: string
  volume: number
  muted: boolean
  solo: boolean
  ducking: boolean
  loop: boolean
  sortOrder: number
  clips: EpisodeAudioClip[]
}

/* ---------- V3 · 阶段 4：原声分离与混音计划 ---------- */

export type MixBusKey = 'dialogue' | 'original' | 'sfx' | 'bgm' | 'master'

export interface MixBus {
  id: number
  key: MixBusKey
  name: string
  volume: number
  muted: boolean
  solo: boolean
  effectiveMuted: boolean
  ducking: boolean
  duckRatio: number
  duckAttackMs: number
  duckReleaseMs: number
  lufsTarget: number | null
  limiterCeiling: number | null
}

export interface MixClip {
  id: number | null
  assetId: number | null
  takeId: number | null
  lineId: number | null
  soundCueId: number | null
  name: string | null
  startMs: number
  endMs: number
  sourceStartMs: number
  gainDb: number
  pan: number
  fadeInMs: number
  fadeOutMs: number
  fadeCurve: string
  loop: boolean
  muted: boolean
  locked: boolean
  audioUrl: string | null
  usable: boolean
  reason: string | null
}

export interface MixTrack {
  id: number | null
  role: string
  name: string
  busId: MixBusKey
  virtual: boolean
  volume: number
  pan: number
  muted: boolean
  solo: boolean
  effectiveMuted: boolean
  ducking: boolean
  locked: boolean
  hidden: boolean
  loop: boolean
  color: string | null
  height: number
  sortOrder: number
  origin: string | null
  stemAssetId: number | null
  clips: MixClip[]
}

export interface MixPlan {
  version: 1
  episodeId: number
  durationMs: number
  sampleRate: number
  buses: MixBus[]
  tracks: MixTrack[]
  master: { lufs: number; truePeak: number; limiter: string }
}

/** 混音源成片快照（与后端 MixPlanSource 镜像，Task 7 mix-source.ts） */
export interface MixSourceSnapshot {
  filmId: number
  kind: 'concat' | 'mix' | 'edit' | 'import'
  url: string
  durationMs: number
  hasAudio: boolean
  containsDialogue: boolean
  containsBgm: boolean
}

export interface MixSourceWarning {
  code: string
  message: string
}

/** 混音计划响应携带的源成片与警告（GET /mix、PUT /mix/source） */
export type MixPlanWithSource = MixPlan & {
  source_film: MixSourceSnapshot | null
  source_warnings: MixSourceWarning[]
}

/** 从混音移除的台词（虚拟对白轨不再生成对应片段） */
export interface MixExcludedLine {
  lineId: number
  lineNo: number
  text: string
  speaker: string
  lineDeleted: boolean
}

export type SoundscapeCategory = 'ambience' | 'sfx' | 'crowd' | 'bgm'
export type SoundscapeMode = 'scenes' | 'episode-bed' | 'assets-only'
export type SoundscapeCrowdMode = 'walla' | 'lines'

export interface SoundscapeOverride {
  itemId: string
  prompt?: string
  negativePrompt?: string
  seconds?: number
}

export interface SoundscapeRequest {
  mode: SoundscapeMode
  categories: SoundscapeCategory[]
  crowdMode: SoundscapeCrowdMode
  sceneIds?: number[]
  overwrite?: boolean
  overrides?: SoundscapeOverride[]
  categoryHints?: Partial<Record<SoundscapeCategory, string>>
  configId?: number
}

export interface SoundscapeItem {
  itemId: string
  category: SoundscapeCategory
  source: 'generate' | 'lines'
  sceneId: number | null
  storyboardId: number | null
  startMs: number
  endMs: number
  seconds: number
  loop: boolean
  prompt: string
  negativePrompt: string | null
  degraded: boolean
  cached: boolean
}

export interface SoundscapePreview {
  mode: SoundscapeMode
  items: SoundscapeItem[]
  warnings: string[]
  counts: { total: number; generate: number; lines: number; cached: number }
  estimatedSeconds: number
  degraded: boolean
  model: string
  workflowHash: string
  normalizeLoudness: boolean
}

export interface SoundscapeStatus {
  jobId: number | null
  status: 'idle' | 'running' | 'completed' | 'failed' | 'cancelled'
  progress: number
  step: string | null
  error: string | null
  counts: { total: number; done: number; failed: number; reused: number; clips: number }
  warnings: string[]
  startedAt: string | null
  finishedAt: string | null
}

export interface SoundscapeStart {
  jobId: number
  status: 'running'
}

export interface EpisodeAudioAsset {
  id: number
  episodeId: number
  dramaId: number
  kind: string
  sourceHash: string | null
  url: string | null
  durationMs: number | null
  sampleRate: number | null
  channels: number | null
  engine: string | null
  model: string | null
  modelLicense: string | null
  confidence: number | null
  status: string | null
  error: string | null
  metadataJson: string | null
  createdAt: string
  deletedAt: string | null
}

export interface SeparationStatus {
  jobId: number | null
  status: 'idle' | 'running' | 'done' | 'failed' | 'cancelled'
  progress: number
  step: string | null
  error: string | null
  engine: string | null
  startedAt: string | null
  finishedAt: string | null
}

export interface SeparationStart {
  jobId: number | null
  status: 'running' | 'done'
  reused: boolean
}

export interface MixRevision {
  id: number
  episodeId: number
  revisionNo: number
  planJson: string
  planHash: string | null
  note: string | null
  isCurrent: boolean
  createdAt: string
}

export interface PeaksPayload {
  assetId?: number
  takeId?: number
  sampleId?: number
  sampleRate: number
  durationMs: number
  levels: { spp: number; peaks: [number, number][] }[]
}

export interface MixPreviewResult {
  url: string
  startMs: number
  endMs: number
  durationMs: number
  planHash: string
  cached: boolean
}

export interface MixRenderResult {
  url: string
  outputPath: string
  format: 'wav' | 'm4a'
  durationMs: number
  planHash: string
}

/** 多轨混音（V3 · C）：环境声/音效/语音轨 + 时间段试听 */
export const audioTrackAPI = {
  list: (episodeId: number) => api.get<{ items: EpisodeAudioTrack[] }>(`/episodes/${episodeId}/audio/tracks`),
  create: (episodeId: number, data: { kind: AudioTrackKind; name?: string; volume?: number; muted?: boolean; solo?: boolean; ducking?: boolean; loop?: boolean }) =>
    api.post<EpisodeAudioTrack>(`/episodes/${episodeId}/audio/tracks`, data),
  update: (episodeId: number, trackId: number, data: Partial<Pick<EpisodeAudioTrack, 'kind' | 'name' | 'volume' | 'muted' | 'solo' | 'ducking' | 'loop' | 'sortOrder'>>) =>
    api.put<EpisodeAudioTrack>(`/episodes/${episodeId}/audio/tracks/${trackId}`, data),
  remove: (episodeId: number, trackId: number) => api.del(`/episodes/${episodeId}/audio/tracks/${trackId}`),
  addClip: (episodeId: number, trackId: number, data: { audio_url: string; start_ms: number; end_ms: number; source_start_ms?: number; fade_in_ms?: number; fade_out_ms?: number; text?: string }) =>
    api.post<EpisodeAudioClip>(`/episodes/${episodeId}/audio/tracks/${trackId}/clips`, data),
  updateClip: (episodeId: number, clipId: number, data: { audio_url?: string; start_ms?: number; end_ms?: number; source_start_ms?: number; fade_in_ms?: number; fade_out_ms?: number; text?: string }) =>
    api.put<EpisodeAudioClip>(`/episodes/${episodeId}/audio/clips/${clipId}`, data),
  removeClip: (episodeId: number, clipId: number) => api.del(`/episodes/${episodeId}/audio/clips/${clipId}`),
  voiceClip: (episodeId: number, data: { text: string; voice_id?: string | number | null; character_id?: number | null; start_ms: number; duration_ms?: number | null; line_id?: number | null }) =>
    api.post<{ track: EpisodeAudioTrack; clip: EpisodeAudioClip; cached: boolean }>(`/episodes/${episodeId}/audio/voice-clips`, data),
  preview: (episodeId: number, data: { start_ms: number; end_ms: number; bgm_url?: string | null; bgm_volume?: number; original_audio?: 'keep' | 'duck' | 'mute'; target_lufs?: number; ducking_ratio?: number }) =>
    api.post<{ url: string; startMs: number; endMs: number; durationMs: number; hasBgm: boolean; trackCount: number; soloActive: boolean }>(`/episodes/${episodeId}/audio/preview`, data),
  summary: (episodeId: number) => api.get<{ count: number; solo_active: boolean; signature: string; tracks: { id: number; kind: string; name: string; volume: number; muted: boolean; clips: number }[] }>(`/episodes/${episodeId}/audio/summary`),
}

/** 原声分离、素材、波形与 MixPlan（V3 · 阶段 4） */
export const mixAPI = {
  separate: (
    episodeId: number,
    data: { engine?: 'uvr' | 'demucs' | 'basic'; model?: string; diarization?: boolean; force?: boolean } = {},
  ) => api.post<SeparationStart>(`/episodes/${episodeId}/audio/separate`, data),
  separationStatus: (episodeId: number) =>
    api.get<SeparationStatus>(`/episodes/${episodeId}/audio/separate/status`),
  cancelSeparation: (episodeId: number) =>
    api.post<{ cancelled: boolean }>(`/episodes/${episodeId}/audio/separate/cancel`),
  assets: (episodeId: number) =>
    api.get<{ items: EpisodeAudioAsset[] }>(`/episodes/${episodeId}/audio/assets`),
  importAudioAsset: (episodeId: number, file: File) =>
    uploadForm<{ asset: EpisodeAudioAsset }>(`/episodes/${episodeId}/audio/assets/import`, file),
  removeAsset: (episodeId: number, assetId: number) =>
    api.del<{ deleted: boolean }>(`/episodes/${episodeId}/audio/assets/${assetId}`),
  autoTracks: (episodeId: number, assetId: number) =>
    api.post<{ tracks: EpisodeAudioTrack[]; clips: EpisodeAudioClip[] }>(`/episodes/${episodeId}/audio/assets/${assetId}/tracks`),
  getPlan: (episodeId: number) => api.get<MixPlan>(`/episodes/${episodeId}/mix`),
  /** GET /mix 支持 ?source_film_id= 预览指定源成片（不写持久化），响应带 source_film / source_warnings */
  plan: (episodeId: number, sourceFilmId?: number | null) =>
    api.get<MixPlan & {
      source_film: MixSourceSnapshot | null
      source_warnings: MixSourceWarning[]
    }>(`/episodes/${episodeId}/mix${sourceFilmId ? `?source_film_id=${sourceFilmId}` : ''}`),
  setSource: (episodeId: number, filmId: number) =>
    api.put<MixPlan & {
      source_film: MixSourceSnapshot | null
      source_warnings: MixSourceWarning[]
    }>(`/episodes/${episodeId}/mix/source`, { film_id: filmId }),
  savePlan: (
    episodeId: number,
    data: {
      buses?: Partial<MixBus>[]
      tracks?: any[]
      clips?: any[]
      virtualTracks?: Array<{
        role: string
        volume?: number
        pan?: number
        muted?: boolean
        solo?: boolean
        loop?: boolean
      }>
    },
  ) => api.put<MixPlan>(`/episodes/${episodeId}/mix`, data),
  buses: (episodeId: number) =>
    api.get<{ items: MixBus[] }>(`/episodes/${episodeId}/mix/buses`),
  saveBuses: (episodeId: number, buses: Partial<MixBus>[]) =>
    api.put<{ items: MixBus[] }>(`/episodes/${episodeId}/mix/buses`, { buses }),
  revisions: (episodeId: number) =>
    api.get<{ items: MixRevision[] }>(`/episodes/${episodeId}/mix/revisions`),
  saveRevision: (episodeId: number, note?: string) =>
    api.post<MixRevision>(`/episodes/${episodeId}/mix/revisions`, { note }),
  restoreRevision: (episodeId: number, revisionId: number) =>
    api.post<{ revision: MixRevision; plan: MixPlan }>(`/episodes/${episodeId}/mix/revisions/${revisionId}/restore`),
  excludedLines: (episodeId: number) =>
    api.get<{ items: MixExcludedLine[] }>(`/episodes/${episodeId}/mix/lines/excluded`),
  excludeLine: (episodeId: number, lineId: number) =>
    api.del<{ items: MixExcludedLine[]; plan: MixPlan }>(`/episodes/${episodeId}/mix/lines/${lineId}`),
  restoreLine: (episodeId: number, lineId: number) =>
    api.post<{ items: MixExcludedLine[]; plan: MixPlan }>(`/episodes/${episodeId}/mix/lines/${lineId}/restore`),
  preview: (episodeId: number, data: { start_ms: number; end_ms: number }) =>
    api.post<MixPreviewResult>(`/episodes/${episodeId}/mix/preview`, data),
  render: (episodeId: number, data: { format?: 'wav' | 'm4a' } = {}) =>
    api.post<MixRenderResult>(`/episodes/${episodeId}/mix/render`, data),
  previewSoundscape: (episodeId: number, data: SoundscapeRequest) =>
    api.post<SoundscapePreview>(`/episodes/${episodeId}/audio/soundscape/preview`, data),
  startSoundscape: (episodeId: number, data: SoundscapeRequest) =>
    api.post<SoundscapeStart>(`/episodes/${episodeId}/audio/soundscape`, data),
  soundscapeStatus: (episodeId: number) =>
    api.get<SoundscapeStatus>(`/episodes/${episodeId}/audio/soundscape/status`),
  cancelSoundscape: (episodeId: number) =>
    api.post<{ status: 'cancelled' }>(`/episodes/${episodeId}/audio/soundscape/cancel`),
  peaks: (episodeId: number, source: { assetId?: number; takeId?: number; sampleId?: number }) => {
    const query = source.assetId ? `asset_id=${source.assetId}`
      : source.takeId ? `take_id=${source.takeId}`
        : source.sampleId ? `sample_id=${source.sampleId}`
          : ''
    if (!query) throw new Error('波形来源缺失')
    return api.get<PeaksPayload>(`/episodes/${episodeId}/audio/peaks?${query}`)
  },
}

export type ExportKind = 'mix' | 'video' | 'stems'
export type ExportSubtitleMode = 'soft' | 'burn' | 'none' | 'copy'
export type ExportStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'

export interface ExportRecord {
  id: number
  episodeId: number
  kind: ExportKind
  preset: string | null
  paramsJson: string | null
  planRevisionId: number | null
  planHash: string | null
  sourceVideoHash: string | null
  subtitleHash: string | null
  status: ExportStatus | null
  progress: number | null
  error: string | null
  outputUrl: string | null
  durationMs: number | null
  sizeBytes: number | null
  lufs: number | null
  truePeak: number | null
  lra: number | null
  isCurrent: boolean | null
  createdAt: string
  finishedAt: string | null
  deletedAt: string | null
}

export interface ExportCheckItem {
  ok: boolean
  message: string
}

export interface ExportChecks {
  episodeId: number
  lines: ExportCheckItem & { total: number; ready: number }
  video: ExportCheckItem & { durationMs: number; clips: number }
  mix: ExportCheckItem & { durationMs: number; trackCount: number; planHash: string | null }
  subtitles: ExportCheckItem & { count: number }
  ffmpeg: ExportCheckItem
  disk: ExportCheckItem & { freeBytes: number | null; requiredBytes: number }
  mixReady: boolean
  videoReady: boolean
  stemsReady: boolean
}

/** 导出（V3 · 阶段 5）：检查、启动、记录、取消/重试/当前/删除 */
export const exportAPI = {
  checks: (episodeId: number) => api.get<ExportChecks>(`/episodes/${episodeId}/export-checks`),
  start: (
    episodeId: number,
    data: { kind?: ExportKind; preset?: string; subtitle_mode?: ExportSubtitleMode; source_film_id?: number; title?: string; set_current?: boolean } = {},
  ) => api.post<{ record: ExportRecord; reused: boolean }>(`/episodes/${episodeId}/exports`, data),
  list: (episodeId: number) => api.get<{ items: ExportRecord[] }>(`/episodes/${episodeId}/exports`),
  lineage: (episodeId: number) => api.get<any>(`/episodes/${episodeId}/delivery-lineage`),
  get: (id: number) => api.get<ExportRecord>(`/exports/${id}`),
  cancel: (id: number) => api.post<ExportRecord>(`/exports/${id}/cancel`),
  retry: (id: number) => api.post<ExportRecord>(`/exports/${id}/retry`),
  setCurrent: (id: number, episodeId?: number) =>
    api.post<ExportRecord>(`/exports/${id}/current`, episodeId ? { episode_id: episodeId } : {}),
  remove: (id: number) => api.del<ExportRecord>(`/exports/${id}`),
}

/** 成片（Film Hub · Phase B）：列表/详情/设当前/删除/重命名/投影重试 */
export interface FilmSummary {
  id: number
  title: string
  kind: 'concat' | 'mix' | 'edit' | 'import'
  origin: string
  url: string
  subtitle_url: string | null
  duration_ms: number
  duration_unknown: boolean
  created_at: string
  is_current: boolean
  source_merge_id: number | null
  export_id: number | null
  edit_revision_id: number | null
  mix_revision_id: number | null
  edit_project_id: number | null
}

export interface FilmListResult {
  episode_id: number
  current_film_id: number | null
  films: FilmSummary[]
}

export const filmAPI = {
  list(episodeId: number, limit = 50) {
    return api.get<FilmListResult>(`/episodes/${episodeId}/films?limit=${limit}`)
  },
  get(filmId: number) {
    return api.get<FilmSummary>(`/films/${filmId}`)
  },
  setCurrent(episodeId: number, filmId: number) {
    return api.post(`/episodes/${episodeId}/films/${filmId}/current`)
  },
  remove(filmId: number) {
    return api.del(`/films/${filmId}`)
  },
  rename(filmId: number, title: string) {
    return api.patch(`/films/${filmId}`, { title })
  },
  projectExport(episodeId: number, exportId: number) {
    return api.post<{ film_id: number }>(`/episodes/${episodeId}/exports/${exportId}/project-film`)
  },
}

export const dubbingAPI = {
  lines: (episodeId: number) => api.get<{ items: StoryboardLine[] }>(`/episodes/${episodeId}/lines`),
  extract: (episodeId: number, force = false) => api.post(`/episodes/${episodeId}/lines/extract?force=${force ? 1 : 0}`),
  extractPreview: (episodeId: number, options: { force?: boolean; storyboardIds?: number[] } = {}) =>
    api.post<MergePlan>(`/episodes/${episodeId}/lines/extract/preview`, {
      force: Boolean(options.force),
      ...(options.storyboardIds?.length ? { storyboard_ids: options.storyboardIds } : {}),
    }),
  extractApply: (episodeId: number, extractionId: string, decisions: MergeDecision[] = []) =>
    api.post<MergeResult>(`/episodes/${episodeId}/lines/extract/apply`, { extraction_id: extractionId, decisions }),
  lineStatus: (episodeId: number) => api.get(`/episodes/${episodeId}/lines/status`),
  addLine: (episodeId: number, data: {
    text: string
    speaker_type?: string
    character_id?: number | null
    speaker_name?: string | null
    direction?: string | null
    anchor: { type: 'shot' | 'absolute'; storyboard_id?: number | null; start_ms?: number; after_line_id?: number | null }
  }) => api.post<StoryboardLine>(`/episodes/${episodeId}/lines`, data),
  reorderLines: (episodeId: number, ids: number[]) => api.post<{ updated: number }>(`/episodes/${episodeId}/lines/reorder`, { ids }),
  bindSpeaker: (episodeId: number, data: { speaker_name: string; character_id?: number | null }) =>
    api.post<{ character_id: number; bound: number }>(`/episodes/${episodeId}/lines/bind-speaker`, data),
  resetVoices: (episodeId: number, characterId?: number | null) =>
    api.post<{ cleared: number }>(`/episodes/${episodeId}/lines/reset-voices`, characterId ? { character_id: characterId } : {}),
  detachSpeaker: (episodeId: number, characterId: number) =>
    api.post<{ mode: 'unbound' | 'deleted'; character_id: number; cleared_lines: number }>(`/episodes/${episodeId}/lines/detach-speaker`, { character_id: characterId }),
  restoreLine: (lineId: number) => api.post<StoryboardLine>(`/lines/${lineId}/restore`),
  updateLine: (lineId: number, data: Record<string, any>) => api.put(`/lines/${lineId}`, data),
  deleteLine: (lineId: number) => api.del(`/lines/${lineId}`),
  subtitles: (episodeId: number, format: 'srt' | 'ass' = 'srt') => api.post<{ url: string; cues: number }>(`/episodes/${episodeId}/subtitles`, { format }),
  timeline: (episodeId: number) => api.get<TimelineResult>(`/episodes/${episodeId}/timeline`),
  status: () => api.get<{ enabled: boolean }>('/dubbing/status'),
  setEnabled: (enabled: boolean) => api.put('/dubbing/enabled', { enabled }),
}

export interface TakeOverrides {
  emotion?: string | null
  speed?: number | null
  instruct?: string | null
  pause_hints?: { after: string; ms: number }[]
  pronunciation?: Record<string, string>
  notes?: string | null
  seed?: number | null
  note?: string | null
  language?: string | null
}

export const takeAPI = {
  list: (lineId: number) => api.get<{ items: LineTake[] }>(`/lines/${lineId}/takes`),
  generate: (lineId: number, body: {
    context_mode?: 'off' | 'light' | 'deep'
    overrides?: TakeOverrides
    voice_id?: number | null
    force?: boolean
    reuse?: boolean
    activate?: boolean
  } = {}) => api.post<TakeGenerateResult>(`/lines/${lineId}/takes`, body),
  activate: (takeId: number) => api.post<{ take: LineTake; line: StoryboardLine }>(`/takes/${takeId}/activate`),
  adoptReady: (episodeId: number) => api.post<{
    adopted: number
    skipped: number
    failed: number
    errors: Array<{ lineId: number; message: string }>
  }>(`/episodes/${episodeId}/takes/adopt-ready`),
  remove: (takeId: number) => api.del<{ lineId: number; fallbackTakeId: number | null }>(`/takes/${takeId}`),
  previewContext: (lineId: number, body: { mode?: 'off' | 'light' | 'deep'; overrides?: TakeOverrides } = {}) =>
    api.post<LineContextPreview>(`/lines/${lineId}/context/preview`, body),
  batch: (episodeId: number, body: {
    line_ids?: number[] | null
    filter?: 'pending' | 'failed' | 'audio_stale' | 'all'
    context_mode?: 'off' | 'light' | 'deep'
    concurrency?: number
  } = {}) => api.post<{ job_id: string }>(`/episodes/${episodeId}/takes/batch`, body),
  batchStatus: (episodeId: number, jobId: string) =>
    api.get<TakeBatchJob>(`/episodes/${episodeId}/takes/batch/${jobId}`),
  cancelBatch: (episodeId: number, jobId: string) =>
    api.post<TakeBatchJob>(`/episodes/${episodeId}/takes/batch/${jobId}/cancel`),
  status: (episodeId: number) => api.get<TakeStatus>(`/episodes/${episodeId}/takes/status`),
}

/** 宫格图（V2 · M4-2）：一次生成多格，再切分/人工校正 */
export const gridAPI = {
  create: (d: { drama_id: number; episode_id?: number; kind: string; rows: number; cols: number; prompt?: string; targets?: string[]; model?: string; config_id?: number; inset?: number }) =>
    api.post<{ id: number; status: string; taskId: number | null }>('/grid', d),
  get: (id: number) => api.get<{ id: number; imageUrl: string | null; cells: any[]; status: string; taskId: number | null }>(`/grid/${id}`),
  split: (id: number, d: { inset?: number; cells?: any[] } = {}) => api.post<{ cells: { row: number; col: number; url: string }[] }>(`/grid/${id}/split`, d),
  updateCells: (id: number, cells: any[], inset?: number) => api.put(`/grid/${id}/cells`, { cells, inset }),
}

/** 整本剧本导入（V2 · M5-3） */
export const scriptImportAPI = {
  parseText: (dramaId: number, text: string, filename?: string) =>
    api.post<{ import_id: number; existing: boolean; chapter_count: number; chapters: { index: number; title: string; char_count: number }[]; plans: { title: string; char_count: number; chapters: number[] }[]; episode_count: number }>(`/dramas/${dramaId}/script/parse`, { text, filename }),
  parseFile: (dramaId: number, file: File) =>
    uploadForm<{ import_id: number; existing: boolean; chapter_count: number; chapters: { index: number; title: string; char_count: number }[]; plans: { title: string; char_count: number; chapters: number[] }[]; episode_count: number }>(`/dramas/${dramaId}/script/parse`, file),
  commit: (dramaId: number, d: { import_id: number; mode?: 'append' | 'replace'; chapter_indexes?: number[]; auto_pipeline?: boolean; auto_dub?: boolean; target_words?: number }) =>
    api.post<{ episodes: { id: number; episode_number: number; title: string }[]; importId: number; created: number; skipped: number; episode_ids: number[] }>(`/dramas/${dramaId}/script/commit`, d),
}

/** BGM 曲库（V2 · M4-4）：本地文件列表 / 上传 / 删除，单集选择写回 episodes.bgm_url */
export const bgmAPI = {
  list: () => api.get<{ items: { name: string; url: string; size: number; updated_at: string }[]; dir?: string }>('/bgm'),
  upload: (file: File) => uploadForm<{ name: string; url: string }>('/bgm/upload', file),
  remove: (name: string) => api.del(`/bgm/${encodeURIComponent(name)}`),
}

/** 持久化队列（V2 · M5-1/M5-2） */
export const jobsAPI = {
  list: (params: { status?: string; episode_id?: number; limit?: number } = {}) => {
    const q = new URLSearchParams()
    if (params.status) q.set('status', params.status)
    if (params.episode_id) q.set('episode_id', String(params.episode_id))
    if (params.limit) q.set('limit', String(params.limit))
    return api.get<{ items: any[] }>(`/jobs${q.size ? `?${q.toString()}` : ''}`)
  },
  stats: () => api.get<{ queued: number; running: number; done: number; failed: number; enabled: boolean; max_concurrent: number }>('/jobs/stats'),
  settings: () => api.get<{ enabled: boolean; max_concurrent: number }>('/jobs/settings'),
  saveSettings: (d: { enabled?: boolean; max_concurrent?: number }) => api.put('/jobs/settings', d),
  get: (id: number) => api.get(`/jobs/${id}`),
  retry: (id: number) => api.post(`/jobs/${id}/retry`),
  cancel: (id: number) => api.post(`/jobs/${id}/cancel`),
}

export const sceneAPI = {
  create: (data: any) => api.post('/scenes', data),
  update: (id: number, data: any) => api.put(`/scenes/${id}`, data),
  del: (id: number) => api.del(`/scenes/${id}`),
  generatePrompt: (id: number, episodeId: number, force = false, textModel?: string, textConfigId?: number) => api.post(`/scenes/${id}/generate-prompt`, { episode_id: episodeId, force, text_model: textModel || undefined, text_config_id: textConfigId || undefined }),
  generateImage: (id: number, episodeId: number, model?: string, configId?: number, textModel?: string, textConfigId?: number, referenceImages?: string[]) => api.post(`/scenes/${id}/generate-image`, { episode_id: episodeId, model: model || undefined, config_id: configId || undefined, text_model: textModel || undefined, text_config_id: textConfigId || undefined, reference_images: referenceImages?.length ? referenceImages : undefined }),
}

export const propAPI = {
  create: (data: any) => api.post('/props', data),
  update: (id: number, data: any) => api.put(`/props/${id}`, data),
  del: (id: number) => api.del(`/props/${id}`),
  generatePrompt: (id: number, episodeId: number, force = false, textModel?: string, textConfigId?: number) => api.post(`/props/${id}/generate-prompt`, { episode_id: episodeId, force, text_model: textModel || undefined, text_config_id: textConfigId || undefined }),
  generateImage: (id: number, episodeId: number, model?: string, configId?: number, textModel?: string, textConfigId?: number, referenceImages?: string[]) => api.post(`/props/${id}/generate-image`, { episode_id: episodeId, model: model || undefined, config_id: configId || undefined, text_model: textModel || undefined, text_config_id: textConfigId || undefined, reference_images: referenceImages?.length ? referenceImages : undefined }),
}

// 统一生成任务（图片/视频）：POST 带 type 字段，列表按 type 过滤
export const taskAPI = {
  generate: (d: any) => api.post('/tasks', d),
  recover: (id: number) => api.post(`/tasks/${id}/recover`),
  reconcileTts: (id: number, expectedUpdatedAt: string, note: string) => api.post(`/tasks/${id}/tts-reconciliation`, { expected_updated_at: expectedUpdatedAt, note }),
  diagnostics: (id: number) => api.get(`/tasks/${id}/diagnostics`),
  get: (id: number) => api.get(`/tasks/${id}`),
  del: (id: number) => api.del(`/tasks/${id}`),
  list: (params?: { type?: 'image' | 'video'; drama_id?: number; storyboard_id?: number }) => {
    const query = new URLSearchParams()
    if (params?.type) query.set('type', params.type)
    if (params?.drama_id) query.set('drama_id', String(params.drama_id))
    if (params?.storyboard_id) query.set('storyboard_id', String(params.storyboard_id))
    return api.get(`/tasks${query.size ? `?${query.toString()}` : ''}`)
  },
  // 按集聚合生成任务（sys_task + video_merges）
  listByEpisode: (episodeId: number) => api.get<{ tasks: any[]; merges: any[] }>(`/episodes/${episodeId}/generation-tasks`),
  // 任务中心：生成任务 + 语音 Take + 混音作业 + 流水线 + 导出
  taskCenter: (episodeId: number) => api.get<{
    counts: Record<string, number>
    tasks: any[]
    merges: any[]
    voices: { counts: Record<string, number>; items: any[] }
    audio: any
    pipeline: any
    exports: any[]
  }>(`/episodes/${episodeId}/task-center`),
  // 清空本集已完成/失败任务（保留进行中与成片）
  clearByEpisode: (episodeId: number) => api.del<{ deleted: number }>(`/episodes/${episodeId}/generation-tasks`),
}

async function uploadReq<T = any>(path: string, file: File, dramaId?: number): Promise<T> {
  assertClientWritable(path)
  const fd = new FormData()
  fd.append('file', file)
  // 带项目时后端落到 static/projects/<id>/uploads，不带则走全局 uploads
  if (dramaId && Number.isSafeInteger(Number(dramaId))) fd.append('drama_id', String(dramaId))
  console.log(`%c[API] %cPOST %c${path} %c${file.name}`, 'color:#888', 'color:#4fc3f7;font-weight:bold', 'color:#ccc', 'color:#888')
  const resp = await fetch(`${BASE}${path}`, { method: 'POST', body: fd, headers: clientHeaders() })
  const json = await resp.json()
  if (!resp.ok || (json.code && json.code >= 400)) {
    console.log(`%c[API] %cPOST ${path} %c${resp.status}`, 'color:#888', 'color:#ef5350', 'color:#ef5350;font-weight:bold')
    const errorCode = typeof json.error_code === 'string' ? json.error_code : undefined
    const status = resp.status || json.code
    notifyRemoteHttpError(status, errorCode, path)
    const error = new Error(json.message || `${resp.status}`) as Error & {
      status?: number
      code?: string
      errorCode?: string
      data?: any
    }
    error.status = status
    error.code = json.code
    error.errorCode = errorCode
    error.data = json.data
    throw error
  }
  notifyLocalWrite('POST', path)
  return json.data ?? json
}

export const uploadAPI = {
  image: (f: File, dramaId?: number) => uploadReq<{ url: string; path: string }>('/upload/image', f, dramaId),
  video: (f: File, dramaId?: number) => uploadReq<{ url: string; path: string }>('/upload/video', f, dramaId),
  audio: (f: File, dramaId?: number) => uploadReq<{ url: string; path: string }>('/upload/audio', f, dramaId),
}
export const mergeAPI = {
  merge: (epId: number, storyboardIds?: number[], title?: string, useAiTransitions = false) => api.post(`/merge/episodes/${epId}/merge`, {
    ...(storyboardIds?.length ? { storyboard_ids: storyboardIds } : {}),
    ...(title?.trim() ? { title: title.trim() } : {}),
    ...(useAiTransitions ? { use_ai_transitions: true } : {}),
  }),
  status: (epId: number) => api.get(`/merge/episodes/${epId}/merge`),
  list: (epId: number) => api.get<any[]>(`/merge/episodes/${epId}/merges`),
  del: (id: number) => api.del(`/merge/merges/${id}`),
}
export const transitionAPI = {
  list: (epId: number, storyboardIds?: number[]) => api.get<any>(`/merge/episodes/${epId}/transitions${
    storyboardIds?.length ? `?storyboard_ids=${storyboardIds.join(',')}` : ''
  }`),
  prepare: (epId: number, payload: Record<string, any>) => api.post<any>(`/merge/episodes/${epId}/transitions/prepare`, payload),
  createCustom: (epId: number, payload: Record<string, any>) => api.post<any>(`/merge/episodes/${epId}/transitions/custom`, payload),
  retry: (id: number, payload: Record<string, any> = {}) => api.post<any>(`/merge/transitions/${id}/retry`, payload),
  analyze: (id: number, payload: Record<string, any> = {}) => api.post<any>(`/merge/transitions/${id}/analyze`, payload),
  savePrompt: (id: number, prompt: string) => api.put<any>(`/merge/transitions/${id}/prompt`, { prompt }),
  saveReferenceImages: (id: number, payload: Record<string, any>) => api.put<any>(`/merge/transitions/${id}/reference-images`, payload),
  skip: (id: number) => api.post<any>(`/merge/transitions/${id}/skip`, {}),
  del: (id: number) => api.del(`/merge/transitions/${id}`),
}
export const aiConfigAPI = {
  list: (t?: string) => api.get(`/ai-configs${t ? `?service_type=${t}` : ''}`),
  create: (d: any) => api.post('/ai-configs', d),
  update: (id: number, d: any) => api.put(`/ai-configs/${id}`, d),
  del: (id: number) => api.del(`/ai-configs/${id}`),
  test: (d: any) => api.post('/ai-configs/test', d),
  comfyWorkflows: (d: { base_url: string; api_key?: string; kind?: string }) =>
    api.post<{ workflows: any[] }>('/ai-configs/comfyui/workflows', d),
}

async function uploadFieldReq<T = any>(path: string, field: string, file: File): Promise<T> {
  assertClientWritable(path)
  const fd = new FormData()
  fd.append(field, file, file.name)
  const resp = await fetch(`${BASE}${path}`, { method: 'POST', body: fd, headers: clientHeaders() })
  const json = await resp.json()
  if (!resp.ok || (json.code && json.code >= 400)) {
    const errorCode = typeof json.error_code === 'string' ? json.error_code : undefined
    const status = resp.status || json.code
    notifyRemoteHttpError(status, errorCode, path)
    const error = new Error(json.message || `${resp.status}`) as Error & {
      status?: number
      code?: string
      errorCode?: string
      data?: any
    }
    error.status = status
    error.code = json.code
    error.errorCode = errorCode
    error.data = json.data
    throw error
  }
  notifyLocalWrite('POST', path)
  return json.data ?? json
}

export const videoAPI = {
  routePreview: (configId?: number | null) =>
    api.get(`/video-projects/route-preview${configId ? `?config_id=${configId}` : ''}`),
  list: (params: { keyword?: string; status?: string; page?: number; page_size?: number } = {}) => {
    const q = new URLSearchParams()
    if (params.keyword) q.set('keyword', params.keyword)
    if (params.status) q.set('status', params.status)
    if (params.page) q.set('page', String(params.page))
    if (params.page_size) q.set('page_size', String(params.page_size))
    return api.get(`/video-projects${q.size ? `?${q.toString()}` : ''}`)
  },
  get: (id: number) => api.get(`/video-projects/${id}`),
  create: (data: { title: string; mode: string; prompt?: string; config_id?: number | null }) =>
    api.post('/video-projects', data),
  update: (id: number, data: Record<string, any>) => api.patch(`/video-projects/${id}`, data),
  del: (id: number) => api.del(`/video-projects/${id}`),
  duplicate: (id: number) => api.post(`/video-projects/${id}/duplicate`),
  uploadSource: (id: number, file: File) => uploadFieldReq(`/video-projects/${id}/source-video`, 'video', file),
  uploadFace: (id: number, file: File) => uploadFieldReq(`/video-projects/${id}/reference-faces`, 'image', file),
  preflight: (id: number) => api.post(`/video-projects/${id}/preflight`, {}),
  analyze: (id: number) => api.post(`/video-projects/${id}/analyze`, {}),
  shots: (id: number, runId?: number) => api.get(`/video-projects/${id}/shots${runId ? `?run_id=${runId}` : ''}`),
  aiAnalysis: (id: number) => api.post(`/video-projects/${id}/ai-analysis`, {}),
  savePrompt: (id: number, payload: Record<string, any>) => api.patch(`/video-projects/${id}/prompt`, payload),
  sceneReference: (id: number, shotId: number) => api.get(`/video-projects/${id}/shots/${shotId}/scene-reference`),
  confirmSceneReference: (id: number, shotId: number, candidatePath: string) =>
    api.patch(`/video-projects/${id}/shots/${shotId}/scene-reference`, { candidate_path: candidatePath }),
  generate: (id: number, runId?: number) => api.post(`/video-projects/${id}/generate`, runId ? { run_id: runId } : {}),
  runs: (id: number) => api.get(`/video-projects/${id}/runs`),
  run: (id: number, runId: number) => api.get(`/video-projects/${id}/runs/${runId}`),
  logs: (id: number, runId: number, afterId = 0, limit = 200) =>
    api.get(`/video-projects/${id}/runs/${runId}/logs?after_id=${afterId}&limit=${limit}`),
  cancel: (id: number, runId: number) => api.post(`/video-projects/${id}/runs/${runId}/cancel`, {}),
  retryChunk: (id: number, chunkId: number) => api.post(`/video-projects/${id}/chunks/${chunkId}/retry`, {}),
}

// lang 缺省/为 zh 时读写基础版（不带 query，保持原请求形态）
const langQ = (lang?: string) => (lang && lang !== 'zh' ? `?lang=${lang}` : '')

export const promptAPI = {
  directory: () => api.get('/crew/directory'),
  list: () => api.get('/prompts'),
  get: (type: string, lang?: string) => api.get(`/prompts/${type}${langQ(lang)}`),
  update: (type: string, d: any, lang?: string) => api.put(`/prompts/${type}${langQ(lang)}`, d),
  reset: (type: string, lang?: string) => api.post(`/prompts/${type}/reset${langQ(lang)}`),
}

export const skillsAPI = {
  list: (lang?: string) => api.get(`/skills${langQ(lang)}`),
  get: (id: string, lang?: string) => api.get(`/skills/${id}${langQ(lang)}`),
  create: (data: { id: string; name: string; description?: string }) => api.post('/skills', data),
  update: (id: string, content: string, lang?: string) => api.put(`/skills/${id}${langQ(lang)}`, { content }),
  del: (id: string) => api.del(`/skills/${id}`),
}

export const knowledgeAPI = {
  list: (lang?: string) => api.get(`/knowledge${langQ(lang)}`),
  get: (id: string, lang?: string) => api.get(`/knowledge/${id}${langQ(lang)}`),
  create: (data: { id: string; name?: string; description?: string; agents?: string[]; required?: boolean; enabled?: boolean; content?: string }) => api.post('/knowledge', data),
  update: (id: string, data: any, lang?: string) => api.put(`/knowledge/${id}${langQ(lang)}`, data),
  setAgents: (id: string, agents: string[]) => api.put(`/knowledge/${id}/agents`, { agents }),
  del: (id: string) => api.del(`/knowledge/${id}`),
}

export const planningAPI = {
  sceneGeography: (sceneId: number) => api.get(`/planning/scenes/${sceneId}/geography`),
  saveSceneGeography: (sceneId: number, data: Record<string, any>) => api.put(`/planning/scenes/${sceneId}/geography`, data),
  coveragePlans: (episodeId: number) => api.get(`/planning/episodes/${episodeId}/coverage-plans`),
  coveragePlan: (episodeId: number, sceneId: number) => api.get(`/planning/episodes/${episodeId}/coverage-plans/${sceneId}`),
  saveCoveragePlan: (episodeId: number, sceneId: number, data: Record<string, any>) =>
    api.put(`/planning/episodes/${episodeId}/coverage-plans/${sceneId}`, data),
  deriveCoveragePlan: (episodeId: number, sceneId: number, data: Record<string, any> = {}) =>
    api.post(`/planning/episodes/${episodeId}/coverage-plans/${sceneId}/derive`, data),
}

export const stylePresetAPI = {
  list: (all = false) => api.get(`/style-presets${all ? '?all=1' : ''}`),
  create: (d: any) => api.post('/style-presets', d),
  update: (id: number, d: any) => api.put(`/style-presets/${id}`, d),
  del: (id: number) => api.del(`/style-presets/${id}`),
  // 从参考图提炼风格：backend 落库并返回 { analysis, preset }
  analyze: (d: { images: string[]; config_id?: number; model?: string; language?: string; name?: string; description?: string; create?: boolean }) =>
    api.post('/style-presets/analyze', d),
}

export const storageAPI = {
  info: () => api.get('/storage'),
}

export const settingsAPI = {
  snapshot: () => api.get('/settings/snapshot'),
  previewRestore: (snapshot: unknown) => api.post('/settings/snapshot/preview', snapshot),
  restoreSnapshot: (snapshot: unknown, expectedState: string, snapshotHash: string) => api.post('/settings/snapshot/restore', { snapshot, expectedState, snapshotHash }),
  contentLanguage: () => api.get<{ language: string }>('/settings/content-language'),
  setContentLanguage: (language: string) => api.put('/settings/content-language', { language }),
  dubbing: () => api.get<{ defaults: DubbingDefaults }>('/settings/dubbing'),
  saveDubbing: (patch: Partial<DubbingDefaults>) => api.put<{ defaults: DubbingDefaults }>('/settings/dubbing', patch),
  novel: () => api.get<{ settings: NovelSettings }>('/settings/novel'),
  saveNovel: (patch: Partial<NovelSettings>) => api.put<{ settings: NovelSettings }>('/settings/novel', patch),
  h3Translation: () => api.get<{ enabled: boolean }>('/settings/h3-translation'),
  saveH3Translation: (enabled: boolean) => api.put<{ enabled: boolean }>('/settings/h3-translation', { enabled }),
  media: () => api.get<MediaSettingsPayload>('/settings/media'),
  saveMedia: (ffmpegDir: string) => api.put<MediaSettingsPayload>('/settings/media', { ffmpegDir }),
}

// MCP 服务：开关、端口、访问 token
export const mcpAPI = {
  status: () => api.get('/mcp'),
  update: (data: { enabled?: boolean; port?: number }) => api.put('/mcp', data),
  rotateToken: () => api.post('/mcp/token'),
}

// DSH 文本桥：设置开关与状态（不回传桥接令牌）
export interface DshBridgeStatus {
  enabled: boolean
  envEnabled: boolean
  descriptorPresent: boolean
  bridgeBaseUrl?: string
  pluginVersion?: string
  dshVersion?: string
  health?: unknown
  error?: string | null
}

export const dshBridgeAPI = {
  status: () => api.get<DshBridgeStatus>('/settings/dsh-bridge'),
  update: (enabled: boolean) => api.put<{ enabled: boolean }>('/settings/dsh-bridge', { enabled }),
}

// 服务器/Docker 部署的版本检查与更新（桌面版走 useDesktopBridge，不用此 API）
export const serverUpdateAPI = {
  state: () => api.get('/server-update/state'),
  check: () => api.post('/server-update/check'),
  apply: () => api.post('/server-update/apply'),
}
