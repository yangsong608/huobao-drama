/**
 * 分镜页 ComfyUI 整集工作流域：工作流预览、令牌门控 iframe 监控、整集提交与轮询。
 *
 * - 从 episode.vue 抽出（计划点 8）：函数体平移 + 依赖显式入参，不重命名、不改时序、不改 API 调用顺序。
 * - 只读依赖经参数注入（sbs / selectedVideoConfig / videoConfigs / videoModel / genTasks / episode 等），
 *   composable 内不写任何页面共享状态；模式切换（changeEpisodeVideoMode，含 episode 字段与模型回写）
 *   仍留在主文件。
 * - 轮询清理语义不变：沿用原有的 onBeforeUnmount 内 comfyPollSeq++ 使旧轮询失活。
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { navigateTo } from '#imports'
import { episodeAPI, taskAPI } from './useApi'
import { toastError } from './useToast'

export function useComfyEpisode({
  epId,
  episode,
  sbs,
  isComfyVideoMode,
  selectedVideoConfig,
  videoConfigs,
  videoModelOptions,
  videoModel,
  findModelOption,
  genTasks,
  isEpisodeComfyTask,
  loadGenTasks,
  refresh,
  sleep,
  requireWorkflowAction,
}) {
  const { t } = useI18n()

  const comfyPreview = ref(null)
  const comfyPreviewLoading = ref(false)
  const comfyPreviewError = ref('')
  const comfyRunning = ref(false)
  const comfyUiUrl = ref('')
  const comfyUiLoading = ref(false)
  const comfyUiError = ref('')
  const comfyUiExpiresAt = ref(null)
  const comfyUiGateway = ref(false)
  const comfyUiFrameKey = ref(0)
  let comfyUiRequestSeq = 0
  let comfyPollSeq = 0

  const comfyConfigName = computed(() => {
    const id = Number(comfyPreview.value?.config?.id || selectedVideoConfig.value?.id || 0)
    return videoConfigs.value.find(config => config.id === id)?.name || 'ComfyUI'
  })
  const comfyPendingTaskId = computed(() => {
    const task = genTasks.value.find(t => t.type === 'video' && t.status === 'processing' && isEpisodeComfyTask(t))
    return task?.id || null
  })

  const comfyPreviewConfigId = computed(() => {
    const selected = findModelOption(videoModelOptions.value, videoModel.value)
    return selected?.configId || (isComfyVideoMode.value ? Number(episode.value?.comfyui_config_id) || undefined : undefined)
  })

  async function loadComfyPreview(configId) {
    if (!epId.value || !isComfyVideoMode.value) return
    comfyPreviewLoading.value = true
    comfyPreviewError.value = ''
    try {
      comfyPreview.value = await episodeAPI.comfyWorkflow(epId.value, configId || comfyPreviewConfigId.value)
    } catch (e) {
      comfyPreview.value = null
      comfyPreviewError.value = e.message || t('episode.comfy.previewFailed')
    } finally {
      comfyPreviewLoading.value = false
    }
  }

  async function loadComfyUiSession(configId) {
    if (!epId.value || !isComfyVideoMode.value) return
    const seq = ++comfyUiRequestSeq
    comfyUiLoading.value = true
    comfyUiError.value = ''
    try {
      const res = await episodeAPI.comfyUiSession(epId.value, configId || comfyPreviewConfigId.value)
      if (seq !== comfyUiRequestSeq) return
      const url = String(res?.url || '').trim()
      if (!url) throw new Error(t('episode.comfy.monitorFailed'))
      comfyUiUrl.value = url
      comfyUiExpiresAt.value = Number(res?.expiresAt || res?.expires_at) || null
      comfyUiGateway.value = res?.gateway === true
      comfyUiFrameKey.value++
    } catch (e) {
      if (seq !== comfyUiRequestSeq) return
      comfyUiUrl.value = ''
      comfyUiExpiresAt.value = null
      comfyUiError.value = e.message || t('episode.comfy.monitorFailed')
    } finally {
      if (seq === comfyUiRequestSeq) comfyUiLoading.value = false
    }
  }

  function resetComfyUiSession() {
    comfyUiRequestSeq++
    comfyUiUrl.value = ''
    comfyUiError.value = ''
    comfyUiLoading.value = false
    comfyUiExpiresAt.value = null
    comfyUiGateway.value = false
  }

  async function reloadComfyUi() {
    await loadComfyUiSession()
  }

  function openComfyUI() {
    if (!comfyUiUrl.value) {
      void loadComfyUiSession()
      return
    }
    window.open(comfyUiUrl.value, '_blank', 'noopener,noreferrer')
  }

  function goComfySettings() {
    navigateTo({ path: '/settings', query: { tab: 'ai' } })
  }

  async function runComfyEpisode() {
    if (!requireWorkflowAction('storyboard', 'storyboard.videos')) return
    if (comfyRunning.value || !epId.value) return
    const segments = comfyPreview.value?.timeline?.segments?.length || sbs.value.length
    if (!window.confirm(t('episode.comfy.runConfirm', { n: segments }))) return
    comfyRunning.value = true
    try {
      const res = await episodeAPI.comfyRun(epId.value, { configId: comfyPreviewConfigId.value })
      toast.success(t('episode.comfy.runStarted', { n: res?.segmentCount ?? segments }))
      await loadGenTasks()
      void pollComfyEpisode(res?.taskId)
    } catch (e) {
      toastError(e, { fallback: 'episode.comfy.runFailed' })
    } finally {
      comfyRunning.value = false
    }
  }

  async function pollComfyEpisode(taskId) {
    if (!taskId) return
    const seq = ++comfyPollSeq
    const episodeId = epId.value
    for (let i = 0; i < 300; i++) {
      await sleep(4000)
      if (seq !== comfyPollSeq || episodeId !== epId.value) return
      try {
        const res = await taskAPI.get(taskId)
        if (seq !== comfyPollSeq || episodeId !== epId.value) return
        if (res?.status === 'completed') {
          toast.success(t('episode.comfy.runDone'))
          await refresh()
          return
        }
        if (res?.status === 'failed') {
          toastError(res?.error_msg || res?.errorMsg, { fallback: 'episode.comfy.runFailed' })
          await loadGenTasks()
          return
        }
      } catch { /* 下一轮继续 */ }
    }
    if (seq !== comfyPollSeq || episodeId !== epId.value) return
    await loadGenTasks()
  }

  onBeforeUnmount(() => {
    comfyPollSeq++
  })

  return {
    // 状态
    comfyPreview,
    comfyPreviewLoading,
    comfyPreviewError,
    comfyRunning,
    comfyUiUrl,
    comfyUiLoading,
    comfyUiError,
    comfyUiExpiresAt,
    comfyUiGateway,
    comfyUiFrameKey,
    // 派生
    comfyConfigName,
    comfyPendingTaskId,
    comfyPreviewConfigId,
    // 动作
    loadComfyPreview,
    loadComfyUiSession,
    resetComfyUiSession,
    reloadComfyUi,
    openComfyUI,
    goComfySettings,
    runComfyEpisode,
    pollComfyEpisode,
  }
}
