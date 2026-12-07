// 计划点9（2026-11）：episode.vue 视频生成域下沉为独立 composable。
// 范围：视频双模式配置选择、集分辨率 / 原生音频 / 声音设计开关、模型能力（分辨率档位 / Wan3 / 本地 H3 /
// 参考图上限）、生成参数组装（buildVideoGenerationParams 逐行平移）、生成门禁（时长下限 6s + 门禁接口）、
// 单镜（genVid / pollVideoGeneration）与批量（批次轮询 / 确认 / 停止）生成入口、失败恢复链路
// （recoverTask 幂等语义不变）、正式视频提示修订生成（单镜 + 批量）。
// 契约（沿用计划点8）：genTasks / pendingVideoIds / failedVideoMessages 三件套单点维护于 useTaskCenter，
// 经参数注入共享（此处只写引用，不重新定义）；sbs / selectedSb 只读；
// refresh / watchAsyncResult 等跨域依赖以函数句柄注入；
// 函数体自页面原样搬移、不重命名、不改时序；videoBatchPoll 沿用 useVisibilityPolling
//（以 '~/composables/...' 别名引入，其内部 onBeforeUnmount 在组件卸载时自动 stop）。
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { useVisibilityPolling } from '~/composables/useVisibilityPolling'
import { episodeAPI, storyboardAPI, taskAPI } from './useApi'
import { toastError, mapError, MODERATION_RE } from './useToast'
import { trace, traceError } from './useClientTrace'
import { episodeResolutionKey, isLocalH3Config, videoResolutionKey, videoResolutionOptions, videoResolutionProvider, videoResolutionVendor } from '~/utils/video-resolution'
import { videoMaxDuration, videoModelCapabilities } from '~/utils/model-capabilities'

export function useVideoGeneration({
  epId, dramaId, sbs, selectedSb, episode, drama, videoConfigs, videoModel, dubbingEnabled,
  genTasks, pendingVideoIds, failedVideoMessages, loadGenTasks,
  refresh, hasVid, toggleVideoSelectMode, videoSelectMode, selectedVideoSbIds,
  chatModelOverride, chatConfigId, collectModelOptions, bareModelName, ownerConfigId,
  configModels, findModelOption,
  // 这三个是页面侧注入的提示词/参考图解析器；给空实现兜底，
  // 注入漏了只会退化成「没有参考图/没有提示词」的明确报错，不会再抛 is not defined。
  getPromptReferenceEntries = () => [],
  getPromptReferencedFrameEntries = () => [],
  finalGenerationPrompt = sb => String(sb?.video_prompt || ''),
  watchAsyncResult, sleep,
  requireWorkflowAction, workflowActionEnabled, workflowActionReason,
  // 「先重拉工作流状态再判定」的版本：视频/提示词这类后端随时可能已放行的动作用它，
  // 否则缓存里的过期 running 状态会让用户一直点不动（ep14 第 2 镜）。
  requireWorkflowActionFresh = requireWorkflowAction,
  // 正在出片的镜（后端按镜判定占用）：批量只跳过这些镜，不因为一镜在跑挡住整批。
  busyVideoShots = () => [],
}) {
  const { t } = useI18n()

  // ===== 视频制作双模式：原生逐镜头 / ComfyUI 整集工作流 =====
  const episodeVideoMode = computed(() =>
    (episode.value?.video_mode || episode.value?.videoMode) === 'comfyui' ? 'comfyui' : 'native')
  const isComfyVideoMode = computed(() => episodeVideoMode.value === 'comfyui')
  const isComfyConfig = cfg => String(cfg?.provider || '').toLowerCase() === 'comfyui'
  const comfyConfigs = computed(() => videoConfigs.value.filter(isComfyConfig))
  const nativeVideoConfigs = computed(() => videoConfigs.value.filter(cfg => !isComfyConfig(cfg)))
  const videoModelConfigs = computed(() => isComfyVideoMode.value ? comfyConfigs.value : nativeVideoConfigs.value)
  const lockedVideoConfigId = computed(() => isComfyVideoMode.value
    ? (episode.value?.comfyui_config_id || episode.value?.comfyuiConfigId || null)
    : (episode.value?.video_config_id || episode.value?.videoConfigId || null))
  // 集视频分辨率：顶栏直接修改（持久化 episodes.resolution，生成任务按此值锁定）。
  // 档位与显示统一走 utils/video-resolution（项目详情页的「新建集 / 集卡片」共用同一套口径），
  // 避免同一条集在项目页显示 720p、在制作页显示 768P。
  const resolutionProvider = computed(() => videoResolutionProvider(selectedVideoConfig.value?.provider))
  // 分辨率档位按当前选中的视频模型生成（Seedance 2.0 mini/fast 最高 720p、H3-Highspeed 仅 768P）
  const resolutionModel = computed(() => {
    const explicit = bareModelName(videoModel.value)
    if (explicit) return explicit
    return configModels(selectedVideoConfig.value)[0] || ''
  })
  const resolutionOptions = computed(() => videoResolutionOptions(
    resolutionProvider.value,
    episode.value?.resolution,
    t,
    resolutionModel.value,
    videoCapabilityOpts.value,
  ).map(option => ({ key: option.value, model: option.label })))
  const episodeResolution = computed({
    get: () => {
      // 兼容历史写法（1080P / 2K / 768P 等）统一归到内部三档
      const v = episodeResolutionKey(episode.value?.resolution)
      return resolutionOptions.value.some(o => o.key === v) ? v : resolutionOptions.value[0]?.key || '720p'
    },
    set: (val) => { void changeEpisodeResolution(val) },
  })
  async function changeEpisodeResolution(val) {
    if (!episode.value || val === videoResolutionKey(episode.value.resolution)) return
    const prev = episode.value.resolution
    episode.value.resolution = val
    const label = resolutionOptions.value.find(o => o.key === val)?.model || val
    try {
      await episodeAPI.update(epId.value, { resolution: val })
      toast.success(t('episode.vid.resolutionSwitched', { label }))
    } catch (e) {
      episode.value.resolution = prev
      toastError(e)
    }
  }
  // 视频原生音频：auto/native 生成时保留模型音频，ambient 只留环境声，silent 静音便于后期 TTS。
  const videoAudioModeOptions = computed(() => [
    { key: 'auto', model: t('settings.dubbing.videoAudioAuto') },
    { key: 'native', model: t('settings.dubbing.videoAudioNative') },
    { key: 'ambient', model: t('settings.dubbing.videoAudioAmbient') },
    { key: 'silent', model: t('settings.dubbing.videoAudioSilent') },
  ])
  const episodeVideoAudioMode = computed({
    get: () => episode.value?.video_audio_mode || episode.value?.videoAudioMode || 'auto',
    set: (val) => { void changeEpisodeVideoAudioMode(val) },
  })
  // 保持 auto/native 的生成行为不变；开启配音且会生成原生对白时，提示可能与配音重叠
  const showNativeAudioDubbingHint = computed(() =>
    dubbingEnabled.value && ['auto', 'native'].includes(episodeVideoAudioMode.value),
  )
  async function changeEpisodeVideoAudioMode(val) {
    const prev = episodeVideoAudioMode.value
    if (!episode.value || val === prev) return
    episode.value.video_audio_mode = val
    const label = videoAudioModeOptions.value.find(o => o.key === val)?.model || val
    try {
      await episodeAPI.update(epId.value, { video_audio_mode: val })
      toast.success(t('episode.topbar.videoAudioSwitched', { mode: label }))
    } catch (e) {
      episode.value.video_audio_mode = prev
      toastError(e)
    }
  }
  // 画面比例在创建项目时固定，视频生成统一使用
  const dramaAspectRatio = computed(() => drama.value?.aspect_ratio || drama.value?.aspectRatio || '16:9')

  // 生成可选模型列表：配置中的模型数组（首位为配置默认）；API 可能返回数组或 JSON 字符串
  const videoModelOptions = computed(() => collectModelOptions(videoModelConfigs.value))
  // 未显式选择时展示集锁定配置的首个模型，而不是全部配置里优先级最高的那个
  const defaultVideoModelLabel = computed(() => {
    const locked = videoModelConfigs.value.find(c => c.id === Number(lockedVideoConfigId.value) && c.is_active)
    const model = configModels(locked)[0] || videoModelOptions.value[0]?.model || ''
    return t('episode.model.defaultWith', { model })
  })
  const selectedVideoConfig = computed(() => {
    const selected = findModelOption(videoModelOptions.value, videoModel.value)
    if (selected) return videoModelConfigs.value.find(config => config.id === selected.configId)
    const locked = videoModelConfigs.value.find(config => config.id === lockedVideoConfigId.value && config.is_active)
    if (locked) return locked
    return [...videoModelConfigs.value]
      .filter(config => config.is_active)
      .sort((a, b) => (b.priority || 0) - (a.priority || 0))[0]
  })
  // 本地 H3 / 自建网关可渲染 480P；云端同模型仍只认 768P/2K
  const videoLocalShim = computed(() => isLocalH3Config(selectedVideoConfig.value))
  const videoCapabilityOpts = computed(() => ({ localShim: videoLocalShim.value }))
  const isWan3Video = computed(() => selectedVideoConfig.value?.provider === 'aliyun'
    || bareModelName(videoModel.value).startsWith('wan3.0-video'))
  // 本地 H3 的 fl2v 链路把首帧当作 Picture 1；参考图必须从 Picture 2 起编号。
  const isLocalH3Video = computed(() => Boolean(videoLocalShim.value)
    && (selectedVideoConfig.value?.provider === 'minimax'
      || bareModelName(videoModel.value).startsWith('MiniMax-H3')))

  // 切换视频模型后旧分辨率可能超出新模型能力（如 H3 的 1080p → H3-Highspeed 仅 768P）：
  // 自动降到新模型支持的档位并持久化，避免提交任务时才被适配器拒绝。
  // 只监听模型与集加载，不监听 resolution 本身，用户手动改档位不会被回弹。
  watch([resolutionProvider, resolutionModel, () => episode.value?.id], () => {
    if (!episode.value) return
    const tier = videoResolutionKey(episode.value.resolution)
    const capability = videoModelCapabilities(resolutionProvider.value, resolutionModel.value, videoCapabilityOpts.value)
    if (tier && capability.resolutions.includes(tier)) return
    const fallback = capability.resolutions.includes('720p')
      ? '720p'
      : capability.resolutions[capability.resolutions.length - 1]
    if (fallback) void changeEpisodeResolution(fallback)
  })

  // 参考图上限（Wan 3.0 官方 10 张，其他模型 9 张），绑定素材收集与 @名字 映射统一读取
  const refImageLimit = computed(() => isWan3Video.value ? 10 : 9)

  // 本次生成的生效配置（模型/分辨率/时长），用于右侧小结与批量确认弹窗
  const effectiveVideoModelLabel = computed(() => resolutionModel.value)
  const episodeResolutionLabel = computed(() =>
    resolutionOptions.value.find(o => o.key === episodeResolution.value)?.model || episodeResolution.value)
  // 短档位标签（480p / 768P / 2K 等厂商原生档位），用于底部生效配置小结
  const episodeResolutionShort = computed(() =>
    videoResolutionVendor(resolutionProvider.value, episodeResolution.value, resolutionModel.value, videoCapabilityOpts.value))
  const effectiveVideoDuration = computed(() => Number(selectedSb.value?.duration || 10))
  // 本地 H3 24GB：720p 最多 8 秒，480p 最多 15 秒；云端按各自模型上限
  const videoDurationMax = computed(() => Math.max(2, videoMaxDuration(
    resolutionProvider.value,
    resolutionModel.value,
    episodeResolution.value,
    videoCapabilityOpts.value,
  )))
  const videoDurationOverLimit = computed(() => effectiveVideoDuration.value > videoDurationMax.value)
  const batchVideoTotalDuration = computed(() =>
    batchVideoConfirm.value.targets.reduce((sum, sb) => sum + (Number(sb.duration) || 5), 0))

  // ===== 失败恢复链路（幂等语义不变）：任务状态判定 + 诊断复制 + 任务级恢复 =====
  function isPendingVideo(id) {
    return pendingVideoIds.value.includes(id)
  }

  /** 可生成视频的前提：该镜有审定的最终提示词（修订号 + 指纹） */
  function hasApprovedPrompt(sb) {
    return Number(sb?.video_prompt_revision) > 0 && Boolean(String(sb?.video_prompt_hash || '').trim())
  }

  function videoFailMessage(id) {
    return failedVideoMessages.value[id] || ''
  }

  // 内容审核类失败（真人/敏感内容，如火山的 OutputVideoSensitiveContentDetected）：
  // 各厂商审核尺度不同，给出切换模型重试的引导
  function videoModerationHint(msg) {
    return MODERATION_RE.test(String(msg || '')) ? t('episode.vid.moderationHint') : ''
  }

  function videoTaskState(sb) {
    if (hasVid(sb)) return 'done'
    if (isPendingVideo(sb?.id)) return 'pending'
    if (videoFailMessage(sb?.id)) return 'failed'
    return 'ready'
  }

  function latestVideoTask(id) {
    return genTasks.value.filter(task => task.type === 'video' && task.storyboard_id === id)
      .sort((a, b) => b.id - a.id)[0]
  }
  const recoverableVideoCount = computed(() => sbs.value.filter(sb => canRecoverVideo(sb.id)).length)
  function canRecoverVideo(id) {
    const task = latestVideoTask(id)
    return !!task && task.status === 'failed' && task.error_code !== 'generation_failed'
      && !!(task.task_id || task.result_url)
  }
  function videoAwaitingDelivery(sb) {
    const task = latestVideoTask(sb?.id)
    return !!task && (!!task.result_url || task.error_code === 'delivery_failed' || task.stage === 'transferring')
  }
  function videoErrorLabel(id, error) {
    const task = latestVideoTask(id)
    if (task?.error_code === 'delivery_failed' || (task?.result_url && task?.status === 'failed')) return t('episode.recovery.downloadFailed')
    if (task?.error_code === 'submission_unknown') return t('episode.recovery.unknownSubmission')
    return mapError(error)
  }
  async function copyVideoDiagnostics(id) {
    const task = latestVideoTask(id)
    if (task) await copyTaskDiagnostics(task.id)
  }
  async function copyTaskDiagnostics(taskId) {
    try {
      const info = await taskAPI.diagnostics(taskId)
      await navigator.clipboard.writeText(JSON.stringify(info, null, 2))
      toast.success(t('episode.recovery.copied'))
    } catch (error) { toastError(error) }
  }
  async function recoverVideo(sb) {
    if (!(await requireWorkflowActionFresh('storyboard', 'storyboard.videos'))) return
    const task = latestVideoTask(sb.id)
    if (!task) return
    return recoverTask(task.id, sb.id)
  }
  async function recoverTask(taskId, storyboardId) {
    if (isPendingVideo(storyboardId)) return
    if (storyboardId) pendingVideoIds.value.push(storyboardId)
    try {
      await taskAPI.recover(taskId)
      delete failedVideoMessages.value[storyboardId]
      await refresh()
      pollVideoGeneration(taskId, storyboardId)
    } catch (error) {
      pendingVideoIds.value = pendingVideoIds.value.filter(id => id !== storyboardId)
      toastError(error)
    }
  }

  function videoTaskStatusLabel(sb) {
    const state = videoTaskState(sb)
    if (state === 'done') return t('episode.status.done')
    if (state === 'pending') {
      const stage = latestVideoTask(sb.id)?.stage
      return stage === 'downloading' ? t('episode.recovery.downloading')
        : stage === 'transferring' ? t('episode.recovery.transferring') : t('episode.status.generating')
    }
    if (state === 'failed' && latestVideoTask(sb?.id)?.result_url) return t('episode.recovery.localDownloadFailed')
    if (state === 'failed') return t('episode.status.failed')
    return t('episode.status.todo')
  }

  function videoTaskActionLabel(sb) {
    if (canRecoverVideo(sb?.id)) return t('episode.recovery.restore')
    if (latestVideoTask(sb?.id)?.status === 'failed') return t('episode.recovery.newGeneration')
    const state = videoTaskState(sb)
    if (state === 'done') return t('episode.asset.regen')
    if (state === 'pending') return t('episode.asset.generating')
    return t('episode.asset.generate')
  }

  // ===== 批量视频弹窗与批次状态 =====
  const batchVideoConfirm = ref({ open: false, targets: [] })
  // 批量并发：1-5，默认 1；本地记住，多人协作/限流场景下由用户自己取舍
  const BATCH_CONCURRENCY_KEY = 'huobao.videoBatchConcurrency'
  const batchVideoConcurrency = ref((() => {
    try {
      const stored = Number(localStorage.getItem(BATCH_CONCURRENCY_KEY))
      return Number.isInteger(stored) && stored >= 1 && stored <= 5 ? stored : 1
    } catch {
      return 1
    }
  })())
  watch(batchVideoConcurrency, value => {
    try { localStorage.setItem(BATCH_CONCURRENCY_KEY, String(value)) } catch { /* 隐私模式忽略 */ }
  })
  const videoBatch = ref(null)
  const batchPreparing = ref(false)
  const PREPARE_CONCURRENCY = 2
  const videoBatchPoll = useVisibilityPolling(() => refreshVideoBatch(), 3000)
  const videoBatchActive = computed(() => {
    const batch = videoBatch.value
    return !!batch && (batch.status === 'running' || Number(batch.processing) > 0)
  })
  const videoBatchProgress = computed(() => {
    const batch = videoBatch.value
    const total = Number(batch?.total || 0)
    if (!total) return 0
    const settled = Number(batch.completed || 0) + Number(batch.failed || 0) + Number(batch.stopped || 0)
    return Math.min(100, Math.round((settled / total) * 100))
  })

  function openBatchVideoConfirm(pool) {
    const targets = pool.filter(s => !isPendingVideo(s.id))
    if (!targets.length) { toast.info(t('episode.vid.noneToGenerate')); return }
    batchVideoConfirm.value = { open: true, targets }
  }
  async function batchVideos() {
    const useSelection = videoSelectMode.value && selectedVideoSbIds.value.length
    const basePool = useSelection
      ? sbs.value.filter(s => selectedVideoSbIds.value.includes(s.id))
      : sbs.value.filter(s => !hasVid(s))
    // 占用按镜：正在出片的镜不重复入队，其余镜照常提交（ep15 第二镜被整段锁死）。
    const busy = new Set(busyVideoShots().map(Number))
    const busyCount = basePool.filter(s => busy.has(Number(s.id))).length
    const pool = basePool.filter(s => !busy.has(Number(s.id)))
    if (busyCount > 0) toast.info(t('episode.vid.skipBusyShots', { n: busyCount }))
    if (!pool.length) {
      if (busyCount > 0) toast.info(t('episode.vid.allShotsBusy'))
      else toast.info(t('episode.vid.noneToGenerate'))
      return
    }
    const readyCount = pool.filter(s => hasApprovedPrompt(s)).length
    trace('video.batch', '点击批量生成', {
      pool: pool.length,
      busySkipped: busyCount,
      selected: useSelection,
      ready: readyCount,
      noPrompt: pool.length - readyCount,
      actionEnabled: workflowActionEnabled ? workflowActionEnabled('storyboard', 'storyboard.videos') : null,
    })
    if (!(await requireWorkflowActionFresh('storyboard', 'storyboard.videos'))) {
      trace('video.batch', '被流程门禁拦下，未发起', { reason: workflowActionReason ? workflowActionReason('storyboard', 'storyboard.videos') : '' })
      return
    }
    // 视频必须基于该镜已审定的提示词。缺提示词的镜头不再让用户自己跑去补：
    // 池子里一镜可生成都没有时，直接自动生成提示词，完成后自动接着生成视频。
    const ready = pool.filter(s => hasApprovedPrompt(s))
    const missing = pool.filter(s => !hasApprovedPrompt(s))
    if (!ready.length) {
      if (missing.length) { void autoBatchPrompts(missing.length); return }
      toast.info(t('episode.vid.needPromptFirst'))
      return
    }
    if (missing.length > 0) toast.info(t('episode.vid.skippedNoPrompt', { n: missing.length }))
    openBatchVideoConfirm(ready)
  }

  /** 等待本集提示词批量任务结束（轮询到非 running） */
  async function waitPromptBatchSettled(timeoutMs = 900000) {
    const startedAt = Date.now()
    while (Date.now() - startedAt < timeoutMs) {
      await sleep(3000)
      const status = await episodeAPI.videoPromptsStatus(epId.value).catch(() => null)
      if (status && status.status !== 'running') return status
    }
    return null
  }

  /** 批量缺提示词：自动补齐，完成后自动发起视频批量 */
  async function autoBatchPrompts(count) {
    toast.info(t('episode.vid.batchAutoPrompt', { n: count }), { duration: 8000 })
    trace('video.prompt', '批量补齐提示词', { count })
    try {
      const res = await episodeAPI.generateVideoPrompts(epId.value, chatModelOverride(), chatConfigId())
      if (!res?.total && !res?.already_running) {
        toast.info(t('episode.sb.allHavePrompts'))
        await refresh()
        return
      }
      videoPromptBatch.value = { running: true, total: res?.total || 0, completed: 0 }
      pollVideoPromptBatch()
      const status = await waitPromptBatchSettled()
      await refresh()
      if (status && status.status === 'done') {
        const nextReady = sbs.value.filter(s => !hasVid(s) && hasApprovedPrompt(s))
        if (!nextReady.length) {
          toastError(status.error, { fallback: 'episode.vid.batchAutoPromptFail' })
          return
        }
        toast.success(t('episode.vid.promptAutoDone'))
        batchVideos()
        return
      }
      toastError(status?.error, { fallback: 'episode.vid.batchAutoPromptFail' })
    } catch (error) {
      toastError(error, { fallback: 'episode.vid.batchAutoPromptFail' })
    }
  }

  /** 单镜缺提示词：先补该镜提示词，成功后再继续生成视频 */
  async function ensurePromptThenVideo(sb) {
    if (isPendingVideo(sb.id)) { toast.info(t('episode.vid.alreadyPending')); return }
    pendingVideoIds.value.push(sb.id)
    try {
      toast.info(t('episode.vid.autoPrompt'), { duration: 8000 })
      trace('video.prompt', '开始自动补该镜提示词', { id: sb.id })
      const res = await episodeAPI.generateVideoPrompts(epId.value, chatModelOverride(), chatConfigId(), [sb.id])
      trace('video.prompt', '提示词任务已受理', { id: sb.id, total: res?.total, alreadyRunning: res?.already_running })
      if (res?.already_running || res?.total) {
        const status = await waitPromptBatchSettled()
        trace('video.prompt', '提示词任务结束', { id: sb.id, status: status?.status, failed: status?.failed, error: status?.error })
        if (status && status.status !== 'done') {
          toastError(status.error, { fallback: 'episode.vid.promptAutoFailed' })
          return
        }
      }
      await refresh()
      const latest = sbs.value.find(item => item.id === sb.id)
      if (!latest || !hasApprovedPrompt(latest)) {
        trace('video.prompt', '提示词任务结束但该镜仍没有审定稿', { id: sb.id, revision: latest?.video_prompt_revision ?? null })
        toastError(new Error(t('episode.vid.promptRequired')), { fallback: 'episode.vid.promptAutoFailed' })
        return
      }
      pendingVideoIds.value = pendingVideoIds.value.filter(id => id !== sb.id)
      toast.success(t('episode.vid.promptAutoDone'))
      await genVid(latest, { autoPrompt: false })
    } catch (error) {
      traceError('video.prompt', error, { id: sb?.id })
      toastError(error, { fallback: 'episode.vid.promptAutoFailed' })
    } finally {
      pendingVideoIds.value = pendingVideoIds.value.filter(id => id !== sb.id)
    }
  }

  async function retryFailedVideos() {
    await Promise.allSettled(sbs.value.filter(sb => canRecoverVideo(sb.id)).map(recoverVideo))
  }

  // ===== 后端持久批量视频：并发调度 + 进度轮询 =====
  let lastBatchSettled = 0

  function syncBatchPendingIds(items) {
    if (!Array.isArray(items)) return
    const batchIds = new Set(items.map(item => item.storyboard_id))
    const activeIds = items
      .filter(item => item.status === 'submitting' || item.status === 'processing')
      .map(item => item.storyboard_id)
    pendingVideoIds.value = [...pendingVideoIds.value.filter(id => !batchIds.has(id)), ...activeIds]
  }

  async function refreshVideoBatch() {
    const id = episode.value?.id
    if (!id) return
    try {
      const view = await episodeAPI.videoBatchStatus(id)
      if (!view) {
        videoBatch.value = null
        videoBatchPoll.stop()
        return
      }
      const prevStatus = videoBatch.value?.status
      const settled = Number(view.completed || 0) + Number(view.failed || 0) + Number(view.stopped || 0)
      videoBatch.value = view
      syncBatchPendingIds(view.items)
      if (settled > lastBatchSettled) {
        lastBatchSettled = settled
        await refresh()
      }
      if (view.status === 'running' || Number(view.processing) > 0) videoBatchPoll.start()
      else videoBatchPoll.stop()
      if (prevStatus === 'running' && view.status !== 'running') {
        const message = t('episode.vid.batchDone', { completed: view.completed, failed: view.failed })
        if (Number(view.failed) > 0) toast.warning(message)
        else toast.success(message)
      }
    } catch {
      // 轮询失败保持静默，避免网络抖动刷屏
    }
  }

  async function startVideoBatchPolling() {
    lastBatchSettled = 0
    await refreshVideoBatch()
  }

  async function stopBatchVideo() {
    const id = episode.value?.id
    if (!id) return
    try {
      await episodeAPI.stopVideoBatch(id)
      toast.info(t('episode.vid.batchStopped'))
      await refreshVideoBatch()
    } catch (error) {
      toastError(error)
    }
  }

  async function runWithConcurrency(items, limit, worker) {
    const results = new Array(items.length)
    let cursor = 0
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor
        cursor += 1
        results[index] = await worker(items[index], index)
      }
    })
    await Promise.all(runners)
    return results
  }

  async function prepareBatchGates(targets) {
    const v3Targets = targets.filter(isV3Storyboard)
    if (!v3Targets.length) {
      return Promise.all(targets.map(async sb => ({ sb, gate: await fetchGenerationGate(sb) })))
    }
    batchPreparing.value = true
    toast.info(t('episode.vid.prepareStart', { n: v3Targets.length }), { duration: 5000 })
    let done = 0
    try {
      return await runWithConcurrency(targets, PREPARE_CONCURRENCY, async sb => {
        const gate = isV3Storyboard(sb) ? await prepareGenerationGate(sb) : await fetchGenerationGate(sb)
        if (isV3Storyboard(sb)) {
          done += 1
          if (done < v3Targets.length) toast.info(t('episode.vid.prepareProgress', { done, total: v3Targets.length }), { duration: 1800 })
        }
        return { sb, gate }
      })
    } finally {
      batchPreparing.value = false
    }
  }

  async function confirmBatchVideos() {
    if (!(await requireWorkflowActionFresh('storyboard', 'storyboard.videos'))) return
    if (batchPreparing.value) return
    let targets = [...batchVideoConfirm.value.targets]
    if (!targets.length) {
      batchVideoConfirm.value = { open: false, targets: [] }
      return
    }
    if (videoBatch.value?.status === 'running') {
      batchVideoConfirm.value = { open: false, targets: [] }
      toast.info(t('episode.vid.batchAlreadyRunning'))
      void startVideoBatchPolling()
      return
    }
    const failedCount = targets.filter(sb => latestVideoTask(sb.id)?.status === 'failed').length
    if (failedCount && !window.confirm(t('episode.vid.batchFailedConfirm', { n: failedCount }))) return

    // V3 逐镜同步合同并复用/补跑预检；付费视觉调用限制在并发 2，避免批量瞬间打满上游
    const gateResults = await prepareBatchGates(targets)
    const blocked = gateResults.filter(item => item.gate && item.gate.allowed === false)
    if (blocked.length) {
      const reasons = [...new Set(blocked.flatMap(item => (item.gate.blockers || []).map(issue => issue.message)))]
      const blockedIds = new Set(blocked.map(item => Number(item.sb.id)))
      targets = targets.filter(sb => !blockedIds.has(Number(sb.id)))
      toast.warning(`以下镜头未提交：${reasons.slice(0, 4).join('；')}${reasons.length > 4 ? '…' : ''}`, { duration: 9000 })
      if (!targets.length) {
        batchVideoConfirm.value = { open: false, targets: [] }
        return
      }
    }
    const warnings = [...new Set(gateResults
      .flatMap(item => (item.gate?.warnings || []).filter(issue => issue.informational !== true))
      .map(issue => issue.message))]
    if (warnings.length) toast.warning(`生成前提醒：${warnings.slice(0, 4).join('；')}${warnings.length > 4 ? '…' : ''}`, { duration: 7000 })

    batchVideoConfirm.value = { open: false, targets: [] }
    // 逐镜构建请求：单镜不满足条件（缺审定提示词、参考图超限、时长超模型能力）
    // 只跳过该镜并说明镜号，不能让一个坏镜把整批挡住。
    const built = []
    const skipped = []
    for (const sb of targets) {
      try {
        const request = buildVideoGenerationParams(sb)
        if (latestVideoTask(sb.id)?.status === 'failed') request.force_new = true
        built.push({ storyboard_id: sb.id, request })
      } catch (error) {
        const label = sb.storyboard_number ?? sb.storyboardNumber ?? sb.id
        skipped.push(`第 ${label} 镜：${error?.message || '无法准备生成参数'}`)
      }
    }
    if (skipped.length) {
      toast.warning(`以下镜头未提交：${skipped.slice(0, 4).join('；')}${skipped.length > 4 ? '…' : ''}`, { duration: 9000 })
    }
    if (!built.length) return
    try {
      const res = await episodeAPI.startVideoBatch(episode.value.id, {
        concurrency: batchVideoConcurrency.value,
        items: built,
      })
      // 后端按镜兜底过滤：提交后到派发之间刚起跑的镜也会被跳过，这里如实告诉用户。
      if (Array.isArray(res?.skipped) && res.skipped.length) {
        const labels = res.skipped.slice(0, 4).map(id => {
          const sb = sbs.value.find(row => Number(row.id) === Number(id))
          return `第 ${sb?.storyboard_number ?? sb?.storyboardNumber ?? id} 镜`
        })
        toast.warning(t('episode.vid.skippedBusyShots', { list: labels.join('、') }), { duration: 8000 })
      }
      toast.success(t('episode.vid.batchStartedConcurrent', { n: built.length, c: batchVideoConcurrency.value }))
      if (videoSelectMode.value) toggleVideoSelectMode()
      lastBatchSettled = 0
      await refreshVideoBatch()
    } catch (error) {
      toastError(error, { fallback: 'episode.vid.genFailed' })
    }
  }

  // ===== 视频提示词生成（单镜 + 批量） =====
  const videoPromptBatch = ref({ running: false, total: 0, completed: 0 })
  // 单个视频提示词生成：按分镜 ID 跟踪，允许不同分镜并行生成（不走全局 rn 锁）
  const videoPromptGeneratingIds = ref([])
  async function batchVideoPrompts() {
    if (!(await requireWorkflowActionFresh('storyboard', 'storyboard.video_prompts'))) return
    if (videoPromptBatch.value.running || !epId.value) return
    if (!sbs.value.length) { toast.warning(t('episode.sb.breakFirst')); return }
    // 选择模式下有勾选 → 仅补齐所选；否则全量补齐缺失
    const ids = (videoSelectMode.value && selectedVideoSbIds.value.length) ? [...selectedVideoSbIds.value] : undefined
    try {
      const res = await episodeAPI.generateVideoPrompts(epId.value, chatModelOverride(), chatConfigId(), ids)
      if (!res?.total) {
        if (res?.already_running) {
          videoPromptBatch.value = { running: true, total: 0, completed: 0 }
          pollVideoPromptBatch()
        } else toast.info(ids ? t('episode.sb.selectedMissing') : t('episode.sb.allHavePrompts'))
        return
      }
      videoPromptBatch.value = { running: true, total: res.total, completed: 0 }
      toast.info(t('episode.sb.batchStarted', { n: res.total }))
      pollVideoPromptBatch()
    } catch (e) {
      toastError(e)
    }
  }

  function pollVideoPromptBatch(attempts = 240) {
    const tick = async (left) => {
      try {
        const st = await episodeAPI.videoPromptsStatus(epId.value)
        if (st && st.status !== 'running') {
          videoPromptBatch.value = { running: false, total: 0, completed: 0 }
          await refresh()
          if (st.status === 'done') {
            toast.success(st.failed ? t('episode.sb.batchDoneFailed', { n: st.failed }) : t('episode.sb.batchDone'))
          } else {
            toastError(st.error, { fallback: 'episode.sb.batchFailed' })
          }
          return
        }
        if (st) {
          const prev = videoPromptBatch.value.completed
          videoPromptBatch.value = { running: true, total: st.total || 0, completed: st.completed || 0 }
          if ((st.completed || 0) !== prev) await refresh() // 每完成一条刷新，提示词逐步出现
        }
      } catch {}
      if (left > 0) setTimeout(() => tick(left - 1), 2500)
      else videoPromptBatch.value = { running: false, total: 0, completed: 0 }
    }
    setTimeout(() => tick(attempts), 2500)
  }

  // 按需为单个分镜生成正式视频提示修订：只由摄影生产、分镜导演审定。
  async function genVideoPrompt(sb) {
    if (!(await requireWorkflowActionFresh('storyboard', 'storyboard.video_prompts'))) return
    if (!sb || videoPromptGeneratingIds.value.includes(sb.id)) return
    videoPromptGeneratingIds.value.push(sb.id)
    try {
      const res = await episodeAPI.generateVideoPrompts(epId.value, chatModelOverride(), chatConfigId(), [sb.id])
      if (!res?.total) {
        if (res?.already_running) {
          videoPromptBatch.value = { running: true, total: 0, completed: 0 }
          pollVideoPromptBatch()
        } else {
          toast.info(t('episode.sb.promptAlreadyCurrent'))
        }
        return
      }
      videoPromptBatch.value = { running: true, total: res.total, completed: 0 }
      toast.info(t('episode.sb.batchStarted', { n: res.total }))
      pollVideoPromptBatch()
    } catch (e) {
      toastError(e)
    } finally {
      videoPromptGeneratingIds.value = videoPromptGeneratingIds.value.filter(id => id !== sb.id)
    }
  }

  function buildVideoGenerationParams(sb) {
    const promptRevision = Number(sb?.video_prompt_revision)
    const promptHash = String(sb?.video_prompt_hash || '').trim()
    if (!Number.isSafeInteger(promptRevision) || promptRevision <= 0 || !promptHash) {
      throw new Error(t('episode.vid.promptRequired'))
    }
    const audioMode = episodeVideoAudioMode.value
    const explicitFirst = sb.first_frame_image || sb.firstFrameImage || ''
    const lastFrameImage = sb.last_frame_image || sb.lastFrameImage
    const explicitTailNumbers = [...new Set(
      [...String(sb.video_prompt || '').matchAll(/@(?:图片\d+)?镜头(\d+)末帧/g)]
        .map(match => Number(match[1]))
        .filter(Boolean),
    )]
    const resolvedTailNames = new Set(getPromptReferencedFrameEntries(sb).map(entry => entry.name))
    const missingTailNumbers = explicitTailNumbers.filter(number => !resolvedTailNames.has(`镜头${number}末帧`))
    if (missingTailNumbers.length) {
      throw new Error(`视频提示引用了不存在的末帧资产：镜头${missingTailNumbers[0]}；请先生成并选用该末帧，系统不会自动抽取`)
    }
    // 首帧只在显式设置时使用；Wan 3.0 仍不支持首帧+参考图混用。
    const firstFrameImage = isWan3Video.value ? '' : explicitFirst
    const pictureEntries = getPromptReferenceEntries(sb)
    const includedPictureUrls = new Set(pictureEntries.map(entry => entry.url))
    const omittedTail = getPromptReferencedFrameEntries(sb)
      .find(entry => !includedPictureUrls.has(entry.url))
    if (omittedTail) {
      throw new Error(`视频提示显式引用了 ${omittedTail.name}，但参考图已达 ${refImageLimit.value} 张上限；未提交任务`)
    }
    let referenceImages = pictureEntries
      .filter(entry => !(isLocalH3Video.value && firstFrameImage && entry.url === firstFrameImage))
      .map(entry => entry.url)
    const pictureLimit = referenceImages.length + (isLocalH3Video.value && firstFrameImage ? 1 : 0)
    const generationPrompt = finalGenerationPrompt(sb)
    const badPictureRefs = [...generationPrompt.matchAll(/@图片(\d+)/g)]
      .map(match => Number(match[1]))
      .filter(index => index > pictureLimit)
    if (badPictureRefs.length) {
      throw new Error(`最终提示词引用了不存在的参考图 @图片${badPictureRefs[0]}；当前只有 ${pictureLimit} 个图片位（首帧${isLocalH3Video.value && firstFrameImage ? '占 1 位' : '不占位'}）。`)
    }
    const requestedDuration = Number(sb.duration || 10)
    if (requestedDuration > videoDurationMax.value) {
      throw new Error(`当前模型在所选分辨率下最长支持 ${videoDurationMax.value} 秒，本镜为 ${requestedDuration} 秒；请拆分镜头或切换支持更长时长的模型/分辨率。未提交任务。`)
    }
    const duration = Math.max(6, Math.round(Number.isFinite(requestedDuration) ? requestedDuration : 10))
    const params = {
      storyboard_id: sb.id,
      drama_id: dramaId,
      prompt_revision: promptRevision,
      prompt_hash: promptHash,
      duration,
      aspect_ratio: dramaAspectRatio.value,
      generate_audio: audioMode !== 'ambient' && audioMode !== 'silent',
      audio_mode: audioMode === 'ambient' || audioMode === 'silent' ? audioMode : 'native',
      model: bareModelName(videoModel.value) || undefined,
      config_id: ownerConfigId(videoModelOptions.value, videoModel.value),
      reference_image_urls: referenceImages,
    }
    if (firstFrameImage) params.first_frame_url = firstFrameImage
    if (firstFrameImage && lastFrameImage) params.last_frame_url = lastFrameImage
    return params
  }

  async function fetchGenerationGate(sb) {
    try {
      return await storyboardAPI.generationGate(sb.id)
    } catch {
      // V3 分镜依赖服务端门禁；接口不可用时不允许绕过关键检查。
      if (isV3Storyboard(sb)) {
        return {
          allowed: false,
          blockers: [{ message: t('episode.visualCheck.generationGateUnavailable') }],
          warnings: [],
        }
      }
      // 旧后端无法识别门禁接口时，保留 legacy 生成兼容。
      return { allowed: true, blockers: [], warnings: [] }
    }
  }

  function isV3Storyboard(sb) {
    return Boolean(sb) && (String(sb.plan_kind || sb.planKind || '') === 'v3' || Number(sb.plan_id || sb.planId) > 0)
  }

  /** V3 生成前自动准备：同步合同 + 复用/补跑预检；失败按阻断处理，不绕过。 */
  async function prepareGenerationGate(sb) {
    try {
      const result = await storyboardAPI.prepareGeneration(sb.id)
      if (result?.gate) return result.gate
      return {
        allowed: false,
        blockers: [{ message: t('episode.visualCheck.generationGateUnavailable') }],
        warnings: [],
      }
    } catch (error) {
      const detail = error?.data?.message || error?.message || t('episode.visualCheck.generationGateUnavailable')
      return {
        allowed: false,
        blockers: [{ code: 'generation_prepare_failed', message: t('episode.vid.prepareFailed', { reason: detail }) }],
        warnings: [],
      }
    }
  }

  async function ensureGenerationGate(sb, opts = {}) {
    const gate = opts.prepare === false || !isV3Storyboard(sb)
      ? await fetchGenerationGate(sb)
      : await prepareGenerationGate(sb)
    if (gate?.warnings?.length && !opts.silent) {
      // 只提醒需要用户处理的问题；系统已自行处理或下游按规则解析的留痕不打扰用户
      const actionable = gate.warnings.filter(item => item.informational !== true)
      if (actionable.length) {
        toast.warning(`生成前提醒：${actionable.map(item => item.message).join('；')}`, { duration: 7000 })
      }
    }
    if (gate && gate.allowed === false) {
      const reason = (gate.blockers || []).map(item => item.message).join('；') || '存在未修复的审计错误'
      if (!opts.silent) toast.error(`生成已阻断：${reason}`, { duration: 9000 })
      return false
    }
    return true
  }

  async function genVid(sb, opts = {}) {
    if (!sb) {
      trace('video', '点击单镜生成但没有选中镜头')
      return
    }
    trace('video', `点击单镜生成 #${sb.storyboard_number ?? sb.id}`, {
      id: sb.id,
      promptRevision: sb.video_prompt_revision ?? null,
      hasHash: Boolean(String(sb.video_prompt_hash || '').trim()),
      duration: sb.duration,
      resolution: episodeResolution.value,
      model: videoModel.value,
      actionEnabled: workflowActionEnabled ? workflowActionEnabled('storyboard', 'storyboard.videos') : null,
      actionReason: workflowActionReason ? workflowActionReason('storyboard', 'storyboard.videos') : '',
    })
    if (!(await requireWorkflowActionFresh('storyboard', 'storyboard.videos'))) {
      trace('video', '被流程门禁拦下，未发起', { reason: workflowActionReason ? workflowActionReason('storyboard', 'storyboard.videos') : '' })
      return
    }
    if (isPendingVideo(sb.id)) {
      trace('video', '该镜已在生成队列中，忽略重复点击', { id: sb.id })
      if (!opts.silent) toast.info(t('episode.vid.alreadyPending'))
      return
    }
    if (isComfyVideoMode.value) {
      trace('video', '本集是 ComfyUI 模式，走整集工作流而非单镜生成')
      if (!opts.silent) toast.warning(t('episode.comfy.nativeOnly'))
      return
    }
    if (!opts.forceNew && canRecoverVideo(sb.id)) {
      trace('video', '存在可恢复的失败任务，改为继续该任务', { id: sb.id })
      return recoverVideo(sb)
    }
    // 该镜还没有审定的最终提示词：先自动补齐，再接着生成视频，用户只需点这一次
    if (!opts.autoPrompt && !hasApprovedPrompt(sb)) {
      trace('video', '该镜没有已审定的最终提示词，自动补提示词后再生成', { id: sb.id })
      return ensurePromptThenVideo(sb)
    }
    const latest = latestVideoTask(sb.id)
    const forceNew = opts.forceNew || latest?.status === 'failed'
    if (forceNew && !window.confirm(t('episode.recovery.confirmNew'))) return
    pendingVideoIds.value.push(sb.id)
    let submitted = false
    try {
      if (!opts.skipGate) {
        if (isV3Storyboard(sb) && !opts.silent) toast.info(t('episode.vid.prepareStart', { n: 1 }), { duration: 5000 })
        const gateOk = await ensureGenerationGate(sb, opts)
        trace('video', `生成门禁：${gateOk ? '放行' : '阻断'}`, { id: sb.id })
        if (!gateOk) return
      }
      const params = buildVideoGenerationParams(sb)
      trace('video', '生成参数已组装，准备提交', {
        id: sb.id,
        duration: params.duration,
        revision: params.prompt_revision,
        refImages: (params.reference_image_urls || []).length,
        model: params.model,
        configId: params.config_id,
      })
      delete failedVideoMessages.value[sb.id]
      if (!isPendingVideo(sb.id)) pendingVideoIds.value.push(sb.id)
      const generation = await taskAPI.generate({ type: 'video', ...params, force_new: !!forceNew })
      submitted = true
      trace('video', '任务已提交', { id: sb.id, taskId: generation?.id, status: generation?.status })
      if (!opts.silent) toast.success(t('episode.vid.generating'))
      await refresh()
      pollVideoGeneration(generation?.id, sb.id)
    } catch (e) {
      traceError('video', e, { id: sb?.id, step: 'submit' })
      pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== sb.id)
      // 失败原因必须落到镜头上，而不是只在 toast 里闪 5 秒
      const readable = mapError(e, { fallback: 'episode.vid.genFailed' })
      failedVideoMessages.value = {
        ...failedVideoMessages.value,
        [sb.id]: readable,
      }
      toastError(e, { fallback: 'episode.vid.genFailed', duration: 9000 })
    } finally {
      if (!submitted) pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== sb.id)
    }
  }
  async function pollVideoGeneration(generationId, storyboardId) {
    if (!generationId) {
      watchAsyncResult(() => {
        const target = sbs.value.find(s => s.id === storyboardId)
        const done = !!(target?.video_url || target?.videoUrl)
        if (done) pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== storyboardId)
        return done
      }, 60, 4000)
      return
    }
    for (let i = 0; i < 120; i++) {
      await sleep(4000)
      try {
        const res = await taskAPI.get(generationId)
        await refresh()
        if (res?.status === 'completed') {
          pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== storyboardId)
          delete failedVideoMessages.value[storyboardId]
          toast.success(t('episode.vid.genDone'))
          return
        }
        if (res?.status === 'failed') {
          pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== storyboardId)
          const errMsg = res?.error_msg || res?.errorMsg || t('episode.vid.genFailed')
          trace('video', '视频任务失败', { taskId: generationId, id: storyboardId, error: errMsg })
          failedVideoMessages.value = {
            ...failedVideoMessages.value,
            [storyboardId]: errMsg,
          }
          toastError(errMsg, { fallback: 'episode.vid.genFailed' })
          return
        }
      } catch {}
    }
    // 页面等待结束不代表上游失败；后续由任务列表轮询继续跟踪。
    await loadGenTasks()
  }

  return {
    // 状态（genTasks / pendingVideoIds / failedVideoMessages 三件套经参数注入共享，此处只写引用）
    batchVideoConfirm, batchVideoConcurrency, batchPreparing, videoBatch, videoBatchActive, videoBatchProgress,
    videoPromptBatch, videoPromptGeneratingIds,
    // 视频模式 / 配置 / 模型能力
    episodeVideoMode, isComfyVideoMode, isComfyConfig, comfyConfigs, nativeVideoConfigs, videoModelConfigs,
    lockedVideoConfigId, videoModelOptions, defaultVideoModelLabel, selectedVideoConfig,
    videoLocalShim, videoCapabilityOpts, isWan3Video, isLocalH3Video, refImageLimit,
    // 分辨率 / 原生音频 / 声音设计 / 门禁
    resolutionProvider, resolutionModel, resolutionOptions, episodeResolution,
    videoAudioModeOptions, episodeVideoAudioMode, showNativeAudioDubbingHint,
    dramaAspectRatio, effectiveVideoModelLabel, episodeResolutionLabel, episodeResolutionShort,
    effectiveVideoDuration, videoDurationMax, videoDurationOverLimit, batchVideoTotalDuration,
    // 任务状态与恢复
    isPendingVideo, videoFailMessage, videoModerationHint, videoTaskState, latestVideoTask,
    recoverableVideoCount, canRecoverVideo, videoAwaitingDelivery, videoErrorLabel,
    videoTaskStatusLabel, videoTaskActionLabel,
    // 动作
    changeEpisodeResolution, changeEpisodeVideoAudioMode,
    openBatchVideoConfirm, batchVideos, retryFailedVideos,
    refreshVideoBatch, startVideoBatchPolling, stopBatchVideo, confirmBatchVideos,
    batchVideoPrompts, genVideoPrompt, genVid, pollVideoPromptBatch,
    copyVideoDiagnostics, copyTaskDiagnostics, recoverVideo, recoverTask,
  }
}
