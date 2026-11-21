/**
 * 分镜页第四步声音计划域：只读时间线展示、单条/批量 cue 生成轮询、试听、下载与加入音轨。
 *
 * - 从 episode.vue 抽出（计划点 8）：函数体平移 + 依赖显式入参，不重命名、不改时序、不改 API 调用顺序。
 * - 只读依赖经参数注入：epId、splitJob / splitRunning（只读）、applySplitJob / startSplitPolling
 *   （写操作仍在主文件的拆分域，此处仅以句柄调用），composable 内不写任何页面共享状态。
 * - 轮询自包含：pollSoundPlanGeneration 以 soundPlanPollToken 代际令牌失活旧轮询；
 *   新增 onUnmounted 清理（停轮询 + 停试听音频），不影响正常路径的 API 调用序列。
 */
import { computed, onUnmounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { storyboardAPI, soundPlanAPI, pipelineChainAPI } from './useApi'
import { toastError } from './useToast'

export function useSoundPlan({
  epId,
  splitJob,
  splitRunning,
  applySplitJob,
  startSplitPolling,
  sleep,
}) {
  const { t } = useI18n()

  const soundPlanPanel = ref({
    open: false,
    loading: false,
    plan: null,
    cues: [],
    audioConfigReady: false,
    warnings: [],
  })
  const soundPromptDrafts = reactive({})
  const soundPreviewCueId = ref(null)
  const soundPlanAttachingCueId = ref(null)
  const soundPlanJob = ref(null)
  const soundPlanPollToken = ref(0)
  let soundPreviewAudio = null
  const soundRerunBusy = ref(false)
  const soundPlanBusy = computed(() => soundPlanJob.value?.status === 'running'
    || (soundPlanPanel.value.cues || []).some(cue => cue.generation_status === 'running'))
  const soundPlanMissingCues = computed(() => (soundPlanPanel.value.cues || [])
    .filter(cue => cue.kind !== 'silence' && !cue.asset && cue.can_generate))
  const soundPlanDoneCount = computed(() => Number(soundPlanJob.value?.counts?.done || 0))
  const soundPlanTotalCount = computed(() => Number(soundPlanJob.value?.counts?.total || soundPlanMissingCues.value.length || 0))
  const soundTracks = [
    { kind: 'bgm' },
    { kind: 'ambience' },
    { kind: 'crowd' },
    { kind: 'sfx' },
    { kind: 'silence' },
  ]
  const soundPlanUnits = computed(() => {
    const groups = new Map()
    for (const cue of soundPlanPanel.value.cues || []) {
      const key = cue.unit_key || 'default'
      const group = groups.get(key) || { key, label: cue.unit_label || key, from: cue.from_shot_number, to: cue.to_shot_number, cues: [] }
      group.from = Math.min(group.from ?? cue.from_shot_number, cue.from_shot_number)
      group.to = Math.max(group.to ?? cue.to_shot_number, cue.to_shot_number)
      group.cues.push(cue)
      groups.set(key, group)
    }
    return [...groups.values()]
  })
  function soundCueStatusLabel(cue) {
    if (cue.kind === 'silence') return t('episode.soundPanel.statusSilence')
    if (cue.generation_status === 'running') return t('episode.soundPanel.statusGenerating')
    if (cue.generation_status === 'failed') return t('episode.soundPanel.statusFailed')
    if (cue.asset || cue.generation_status === 'ready') return t('episode.soundPanel.statusReady')
    return t('episode.soundPanel.statusIdle')
  }
  function formatSoundTime(ms) {
    const total = Math.max(0, Math.round(Number(ms || 0) / 1000))
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
  }
  function formatSoundCueTime(cue) {
    return `${formatSoundTime(cue.start_ms)}–${formatSoundTime(cue.end_ms)}`
  }
  function soundTimeSourceLabel(source) {
    return source === 'timeline'
      ? t('episode.soundPanel.actualTime')
      : t('episode.soundPanel.plannedTime')
  }
  function applySoundPlanStatus(status) {
    soundPlanJob.value = status
    if (!Array.isArray(status?.cues)) return
    const byId = new Map(status.cues.map(item => [item.id, item]))
    soundPlanPanel.value.cues = (soundPlanPanel.value.cues || []).map(cue => {
      const row = byId.get(cue.id)
      if (!row) return cue
      return {
        ...cue,
        generation_status: row.generation_status,
        generation_error: row.generation_error || '',
        asset_id: row.asset_id ?? cue.asset?.id ?? null,
      }
    })
  }
  async function loadSoundPlanData() {
    const result = await storyboardAPI.soundPlan(epId.value)
    soundPlanPanel.value.plan = result?.plan || null
    soundPlanPanel.value.cues = result?.cues || []
    soundPlanPanel.value.audioConfigReady = Boolean(result?.audio_config_ready)
    soundPlanPanel.value.warnings = result?.warnings || []
    const cueIds = new Set((result?.cues || []).map(cue => cue.id))
    for (const key of Object.keys(soundPromptDrafts)) {
      if (!cueIds.has(Number(key))) delete soundPromptDrafts[key]
    }
    for (const cue of result?.cues || []) {
      if (soundPromptDrafts[cue.id] === undefined) soundPromptDrafts[cue.id] = ''
    }
  }
  async function openSoundPlan() {
    soundPlanPanel.value.open = true
    soundPlanPanel.value.loading = true
    stopSoundCuePreview()
    try {
      await loadSoundPlanData()
      const status = await soundPlanAPI.status(epId.value)
      if (status?.status === 'running') {
        applySoundPlanStatus(status)
        void pollSoundPlanGeneration()
      } else {
        soundPlanJob.value = null
      }
    } catch (e) {
      toastError(e)
    } finally {
      soundPlanPanel.value.loading = false
    }
  }
  function closeSoundPlan() {
    soundPlanPanel.value.open = false
    soundPlanPollToken.value += 1
    stopSoundCuePreview()
  }
  async function pollSoundPlanGeneration() {
    const token = ++soundPlanPollToken.value
    for (let i = 0; i < 600; i += 1) {
      await sleep(3000)
      if (token !== soundPlanPollToken.value || !soundPlanPanel.value.open) return
      try {
        const status = await soundPlanAPI.status(epId.value)
        applySoundPlanStatus(status)
        if (status?.status !== 'running') {
          await loadSoundPlanData().catch(() => {})
          soundPlanJob.value = null
          if (status?.status === 'completed') toast.success(t('episode.soundPanel.generateDone'))
          else if (status?.status === 'failed') toast.error(status?.error || t('episode.soundPanel.generateFailed'))
          else if (status?.status === 'cancelled') toast.info(t('episode.soundPanel.generateCancelled'))
          return
        }
      } catch {}
    }
  }
  function soundPlanPromptPayload(cueIds) {
    const prompts = {}
    for (const cueId of cueIds) {
      const value = String(soundPromptDrafts[cueId] || '').trim()
      if (value) prompts[cueId] = value
    }
    return Object.keys(prompts).length ? prompts : undefined
  }
  async function generateSoundCues(cueIds, overwrite) {
    const ids = [...new Set(cueIds)].filter(id => soundPlanPanel.value.cues.some(cue => cue.id === id))
    if (!ids.length) return
    if (!soundPlanPanel.value.audioConfigReady) {
      toast.error(t('episode.soundPanel.needAudioConfig'))
      return
    }
    if (soundPlanBusy.value) {
      toast.info(t('episode.soundPanel.generateRunning'))
      return
    }
    try {
      const result = await soundPlanAPI.generate(epId.value, {
        cue_ids: ids,
        overwrite: Boolean(overwrite),
        prompts: soundPlanPromptPayload(ids),
      })
      const selected = new Set(ids)
      soundPlanPanel.value.cues = soundPlanPanel.value.cues.map(cue => selected.has(cue.id)
        ? { ...cue, generation_status: 'running', generation_error: '' }
        : cue)
      soundPlanJob.value = {
        jobId: result?.jobId ?? null,
        status: 'running',
        progress: 0,
        counts: { total: ids.length, done: 0, failed: 0, reused: 0, generated: 0 },
      }
      toast.success(t('episode.soundPanel.generateStarted'))
      void pollSoundPlanGeneration()
    } catch (e) {
      toastError(e, { fallback: 'episode.soundPanel.generateFailed' })
    }
  }
  function generateSoundCue(cue) {
    return generateSoundCues([cue.id], Boolean(cue.asset))
  }
  function generateAllSoundCues() {
    const ids = soundPlanMissingCues.value.map(cue => cue.id)
    if (!ids.length) {
      toast.info(t('episode.soundPanel.generateNoneMissing'))
      return
    }
    return generateSoundCues(ids, false)
  }
  async function cancelSoundPlanGeneration() {
    try {
      await soundPlanAPI.cancel(epId.value)
      soundPlanPollToken.value += 1
      soundPlanJob.value = null
      await loadSoundPlanData()
      toast.info(t('episode.soundPanel.generateCancelled'))
    } catch (e) {
      toastError(e)
    }
  }
  function stopSoundCuePreview() {
    if (soundPreviewAudio) {
      soundPreviewAudio.pause()
      soundPreviewAudio.src = ''
      soundPreviewAudio = null
    }
    soundPreviewCueId.value = null
  }
  function toggleSoundCuePreview(cue) {
    if (!cue?.asset?.url) return
    if (soundPreviewCueId.value === cue.id) {
      stopSoundCuePreview()
      return
    }
    stopSoundCuePreview()
    const url = /^(https?:|blob:|data:|\/)/i.test(cue.asset.url) ? cue.asset.url : `/${cue.asset.url}`
    const audio = new Audio(url)
    soundPreviewAudio = audio
    soundPreviewCueId.value = cue.id
    audio.onended = () => {
      if (soundPreviewAudio === audio) stopSoundCuePreview()
    }
    audio.play().catch(() => {
      stopSoundCuePreview()
      toast.error(t('episode.soundPanel.previewFailed'))
    })
  }
  function downloadSoundCue(cue) {
    if (!cue?.asset?.id) return
    const anchor = document.createElement('a')
    anchor.href = soundPlanAPI.downloadUrl(epId.value, cue.asset.id)
    anchor.download = ''
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
  }
  async function attachSoundCueToMix(cue) {
    if (!cue?.can_attach) {
      toast.error(t('episode.soundPanel.needMerge'))
      return
    }
    soundPlanAttachingCueId.value = cue.id
    try {
      await soundPlanAPI.attach(epId.value, cue.id, { replace_existing: Boolean(cue.attached) })
      cue.attached = true
      toast.success(t('episode.soundPanel.attachDone'))
    } catch (e) {
      toastError(e)
    } finally {
      soundPlanAttachingCueId.value = null
    }
  }
  async function rerunSoundDesign() {
    const job = splitJob.value
    if (!job?.id || soundRerunBusy.value || splitRunning.value) return
    if (!window.confirm(t('episode.soundPanel.rerunConfirm'))) return
    soundRerunBusy.value = true
    try {
      const result = await pipelineChainAPI.rerunSound(job.id)
      if (result?.job) applySplitJob(result.job)
      closeSoundPlan()
      toast.success(t('episode.soundPanel.rerunStarted'))
      if (splitRunning.value) startSplitPolling()
    } catch (e) {
      toastError(e, { fallback: 'episode.soundPanel.rerunFailed' })
    } finally {
      soundRerunBusy.value = false
    }
  }

  onUnmounted(() => {
    soundPlanPollToken.value += 1
    stopSoundCuePreview()
  })

  return {
    // 状态
    soundPlanPanel,
    soundPromptDrafts,
    soundPreviewCueId,
    soundPlanAttachingCueId,
    soundPlanJob,
    soundRerunBusy,
    // 派生
    soundPlanBusy,
    soundPlanMissingCues,
    soundPlanDoneCount,
    soundPlanTotalCount,
    soundTracks,
    soundPlanUnits,
    // 动作
    soundCueStatusLabel,
    formatSoundCueTime,
    soundTimeSourceLabel,
    openSoundPlan,
    closeSoundPlan,
    generateSoundCue,
    generateAllSoundCues,
    cancelSoundPlanGeneration,
    toggleSoundCuePreview,
    downloadSoundCue,
    attachSoundCueToMix,
    rerunSoundDesign,
  }
}
