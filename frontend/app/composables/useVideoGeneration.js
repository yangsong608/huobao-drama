// 计划点9（2026-11）：episode.vue 视频生成域下沉为独立 composable。
// 范围：视频双模式配置选择、集分辨率 / 原生音频 / 声音设计开关、模型能力（分辨率档位 / Wan3 / 本地 H3 /
// 参考图上限）、生成参数组装（buildVideoGenerationParams 逐行平移）、生成门禁（时长下限 6s + 门禁接口）、
// 单镜（genVid / pollVideoGeneration）与批量（批次轮询 / 确认 / 停止）生成入口、失败恢复链路
// （recoverTask 幂等语义不变）、视频提示词生成（单镜 + 批量）。
// 契约（沿用计划点8）：genTasks / pendingVideoIds / failedVideoMessages 三件套单点维护于 useTaskCenter，
// 经参数注入共享（此处只写引用，不重新定义）；sbs / selectedSb 只读；对分镜字段的写仍走注入的 updateField
// 队列；refresh / ensureAutoFrameAssets / watchAsyncResult 等跨域依赖以函数句柄注入；
// 函数体自页面原样搬移、不重命名、不改时序；videoBatchPoll 沿用 useVisibilityPolling
//（以 '~/composables/...' 别名引入，其内部 onBeforeUnmount 在组件卸载时自动 stop）。
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { useVisibilityPolling } from '~/composables/useVisibilityPolling'
import { api, episodeAPI, storyboardAPI, taskAPI } from './useApi'
import { toastError, mapError, MODERATION_RE } from './useToast'
import { episodeResolutionKey, isLocalH3Config, videoResolutionKey, videoResolutionOptions, videoResolutionProvider, videoResolutionVendor } from '~/utils/video-resolution'
import { videoMaxDuration, videoModelCapabilities } from '~/utils/model-capabilities'

export function useVideoGeneration({
  epId, dramaId, sbs, selectedSb, episode, drama, videoConfigs, videoModel, dubbingEnabled,
  genTasks, pendingVideoIds, failedVideoMessages, loadGenTasks,
  refresh, hasVid, updateField, toggleVideoSelectMode, videoSelectMode, selectedVideoSbIds,
  chatModelOverride, chatConfigId, collectModelOptions, bareModelName, ownerConfigId,
  configModels, findModelOption,
  getStoryboardCharacters, getStoryboardProps, getSceneName,
  getPromptReferenceEntries, finalGenerationPrompt,
  ensureAutoFrameAssets, watchAsyncResult, sleep,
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
  // 生成提示词是否带上环境声/群众声设计；只影响生成请求，不改分镜和后期声音计划。
  const INCLUDE_SOUND_DESIGN_KEY = 'huobao:include-sound-design'
  const includeSoundDesign = ref(true)
  try { includeSoundDesign.value = localStorage.getItem(INCLUDE_SOUND_DESIGN_KEY) !== '0' } catch { /* 隐私模式忽略 */ }
  function toggleIncludeSoundDesign(value) {
    includeSoundDesign.value = Boolean(value)
    try { localStorage.setItem(INCLUDE_SOUND_DESIGN_KEY, includeSoundDesign.value ? '1' : '0') } catch { /* 隐私模式忽略 */ }
  }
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
  function batchVideos() {
    // 选择模式且有勾选 → 仅所选（允许重出已完成镜头）；否则全部未完成（待生成+失败）
    const useSelection = videoSelectMode.value && selectedVideoSbIds.value.length
    const pool = useSelection
      ? sbs.value.filter(s => selectedVideoSbIds.value.includes(s.id))
      : sbs.value.filter(s => !hasVid(s))
    openBatchVideoConfirm(pool)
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

  async function confirmBatchVideos() {
    const targets = [...batchVideoConfirm.value.targets]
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

    // 批内后续镜头此刻还没有上一镜视频；末帧抽取与引用注入由后端在每个镜头派发时完成
    const gateResults = await Promise.all(targets.map(async sb => ({ sb, gate: await fetchGenerationGate(sb) })))
    const blocked = gateResults.filter(item => item.gate && item.gate.allowed === false)
    if (blocked.length) {
      const reasons = [...new Set(blocked.flatMap(item => (item.gate.blockers || []).map(issue => issue.message)))]
      toast.error(`不能开始批量生成：${reasons.slice(0, 4).join('；')}${reasons.length > 4 ? '…' : ''}`, { duration: 9000 })
      return
    }
    const warnings = [...new Set(gateResults.flatMap(item => (item.gate?.warnings || []).map(issue => issue.message)))]
    if (warnings.length) toast.warning(`生成前提醒：${warnings.slice(0, 4).join('；')}${warnings.length > 4 ? '…' : ''}`, { duration: 7000 })

    batchVideoConfirm.value = { open: false, targets: [] }
    try {
      await episodeAPI.startVideoBatch(episode.value.id, {
        concurrency: batchVideoConcurrency.value,
        items: targets.map(sb => {
          const request = buildVideoGenerationParams(sb)
          if (latestVideoTask(sb.id)?.status === 'failed') request.force_new = true
          return { storyboard_id: sb.id, request }
        }),
      })
      toast.success(t('episode.vid.batchStartedConcurrent', { n: targets.length, c: batchVideoConcurrency.value }))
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

  // 按需为单个分镜生成视频提示词：由 prompt_generator 读取分镜字段生成并保存到 video_prompt
  async function genVideoPrompt(sb) {
    if (!sb || videoPromptGeneratingIds.value.includes(sb.id)) return
    const idx = sbs.value.indexOf(sb) + 1
    const cfg = selectedVideoConfig.value
    const label = cfg ? `${cfg.name} (${cfg.provider})` : '默认'
    const charNames = getStoryboardCharacters(sb).map(c => c.name).join('、') || '无'
    const propNames = getStoryboardProps(sb).map(p => p.name).join('、') || '无'
    videoPromptGeneratingIds.value.push(sb.id)
    try {
      await api.post(`/agent/prompt_generator/chat`, {
        message: `请为分镜 #${idx}(ID:${sb.id})生成视频提示词(video_prompt)。视频模型:${label},请根据该模型的特性和时长限制生成。

该分镜信息:时长 ${sb.duration || 10}s;场景:${getSceneName(sb) || '未绑定'};角色:${charNames};道具:${propNames}。

请先调用 read_storyboard_context 获取该分镜的画面描述(一个连续镜头的画面与台词/旁白)、氛围及时长,据此生成 video_prompt(按 3 秒分段换行、用 @角色名/@场景名/@道具名 引用参考素材；一个分镜内不切镜,不换景别/角度/对象,相邻分镜之间可换机位但不跨场景),然后调用 update_storyboard 保存到分镜 ID:${sb.id}。只更新 video_prompt 字段,不要改动其他字段,不要重新拆分整集。`,
        drama_id: dramaId,
        episode_id: epId.value,
        model: chatModelOverride() || undefined,
        config_id: chatConfigId() || undefined,
      })
      toast.success(t('episode.sb.promptGenerated', { n: idx }))
      await refresh()
    } catch (e) {
      toastError(e)
    } finally {
      videoPromptGeneratingIds.value = videoPromptGeneratingIds.value.filter(id => id !== sb.id)
    }
  }

  // 分镜时长（视频生成参数区直接编辑并保存到分镜）：
  // 下限 6s，上限按当前模型/分辨率收紧（本地 H3 720p 为 8s），列表/批量/单次生成统一读取该值
  function onVideoDurationChange(e) {
    const sb = selectedSb.value
    if (!sb) return
    const min = 6
    const max = videoDurationMax.value
    let v = Math.round(Number(e.target.value))
    if (!Number.isFinite(v)) v = Number(sb.duration || 10)
    v = Math.min(max, Math.max(min, v))
    e.target.value = v
    updateField(sb, 'duration', v)
  }

  function buildVideoGenerationParams(sb) {
    const audioMode = episodeVideoAudioMode.value
    const explicitFirst = sb.first_frame_image || sb.firstFrameImage || ''
    const lastFrameImage = sb.last_frame_image || sb.lastFrameImage
    // 首帧只在显式设置时使用；Wan 3.0 仍不支持首帧+参考图混用。
    const firstFrameImage = isWan3Video.value ? '' : explicitFirst
    const pictureEntries = getPromptReferenceEntries(sb)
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
    const duration = Math.min(videoDurationMax.value, Math.max(6, Math.round(Number.isFinite(requestedDuration) ? requestedDuration : 10)))
    const params = {
      storyboard_id: sb.id,
      drama_id: dramaId,
      prompt: generationPrompt,
      duration,
      aspect_ratio: dramaAspectRatio.value,
      generate_audio: audioMode !== 'ambient' && audioMode !== 'silent',
      audio_mode: audioMode === 'ambient' || audioMode === 'silent' ? audioMode : 'native',
      include_sound_design: includeSoundDesign.value,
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
      if (Number(sb.plan_id || sb.planId) > 0) {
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

  async function ensureGenerationGate(sb, opts = {}) {
    const gate = await fetchGenerationGate(sb)
    if (gate?.warnings?.length && !opts.silent) {
      toast.warning(`生成前提醒：${gate.warnings.map(item => item.message).join('；')}`, { duration: 7000 })
    }
    if (gate && gate.allowed === false) {
      const reason = (gate.blockers || []).map(item => item.message).join('；') || '存在未修复的审计错误'
      toast.error(`不能生成：${reason}`, { duration: 9000 })
      return false
    }
    return true
  }

  async function genVid(sb, opts = {}) {
    if (!opts.skipGate && !(await ensureGenerationGate(sb, opts))) return
    if (isComfyVideoMode.value) {
      if (!opts.silent) toast.warning(t('episode.comfy.nativeOnly'))
      return
    }
    if (!opts.forceNew && canRecoverVideo(sb.id)) return recoverVideo(sb)
    const latest = latestVideoTask(sb.id)
    const forceNew = opts.forceNew || latest?.status === 'failed'
    if (forceNew && !window.confirm(t('episode.recovery.confirmNew'))) return
    try {
      await ensureAutoFrameAssets([sb])
      const params = buildVideoGenerationParams(sb)
      if (!params.prompt && !params.reference_image_urls.length) {
        toast.error(t('episode.vid.needRefOrPrompt'))
        return
      }
      delete failedVideoMessages.value[sb.id]
      if (!isPendingVideo(sb.id)) pendingVideoIds.value.push(sb.id)
      const generation = await taskAPI.generate({ type: 'video', ...params, force_new: !!forceNew })
      if (!opts.silent) toast.success(t('episode.vid.generating'))
      await refresh()
      pollVideoGeneration(generation?.id, sb.id)
    } catch (e) {
      pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== sb.id)
      failedVideoMessages.value = {
        ...failedVideoMessages.value,
        [sb.id]: e.message || t('episode.vid.genFailed'),
      }
      toastError(e, { fallback: 'episode.vid.genFailed' })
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
    batchVideoConfirm, batchVideoConcurrency, videoBatch, videoBatchActive, videoBatchProgress,
    videoPromptBatch, videoPromptGeneratingIds,
    // 视频模式 / 配置 / 模型能力
    episodeVideoMode, isComfyVideoMode, isComfyConfig, comfyConfigs, nativeVideoConfigs, videoModelConfigs,
    lockedVideoConfigId, videoModelOptions, defaultVideoModelLabel, selectedVideoConfig,
    videoLocalShim, videoCapabilityOpts, isWan3Video, isLocalH3Video, refImageLimit,
    // 分辨率 / 原生音频 / 声音设计 / 门禁
    resolutionProvider, resolutionModel, resolutionOptions, episodeResolution,
    videoAudioModeOptions, episodeVideoAudioMode, includeSoundDesign, showNativeAudioDubbingHint,
    dramaAspectRatio, effectiveVideoModelLabel, episodeResolutionLabel, episodeResolutionShort,
    effectiveVideoDuration, videoDurationMax, videoDurationOverLimit, batchVideoTotalDuration,
    // 任务状态与恢复
    isPendingVideo, videoFailMessage, videoModerationHint, videoTaskState, latestVideoTask,
    recoverableVideoCount, canRecoverVideo, videoAwaitingDelivery, videoErrorLabel,
    videoTaskStatusLabel, videoTaskActionLabel,
    // 动作
    toggleIncludeSoundDesign, changeEpisodeResolution, changeEpisodeVideoAudioMode, onVideoDurationChange,
    openBatchVideoConfirm, batchVideos, retryFailedVideos,
    refreshVideoBatch, startVideoBatchPolling, stopBatchVideo, confirmBatchVideos,
    batchVideoPrompts, genVideoPrompt, genVid,
    copyVideoDiagnostics, copyTaskDiagnostics, recoverVideo, recoverTask,
  }
}
