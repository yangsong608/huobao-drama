// 计划点8（2026-11）：episode.vue 任务中心域下沉为独立 composable。
// genTasks / pendingVideoIds / failedVideoMessages 三件套在此单点维护（页面视频域经返回值共享，
// 页面不再有第二份声明）。只读契约：sbs 作为只读入参；
// refresh / hasVid / loadTransitions / genTaskTargetLabel 以函数句柄注入——其中 genTaskTargetLabel
// 依赖主文件后置的 transitionBoundaries（TDZ），按契约留在主文件。
// 轮询沿用 useVisibilityPolling（以 '~/composables/...' 别名引入，保持护航测试对迁移点的唯一来源断言），
// 其内部 onBeforeUnmount 会在组件卸载时自动 stop，页面无需额外清理。
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { useVisibilityPolling } from '~/composables/useVisibilityPolling'
import { taskAPI } from './useApi'
import { toastError } from './useToast'

export function useTaskCenter({
  epId, sbs,
  refresh, hasVid, loadTransitions, genTaskTargetLabel,
}) {
  const { t } = useI18n()

  const pendingVideoIds = ref([])
  const failedVideoMessages = ref({})
  // 任务列表面板：顶栏按钮触发的右侧抽屉,按集聚合 sys_task + video_merges
  const genTasks = ref([])
  const genMerges = ref([])
  const taskDrawer = ref(false)
  const taskCenterData = ref(null)
  const taskCenterTab = ref('all')
  const clearTasks = ref({ open: false, loading: false })

  function openTaskDrawer() {
    taskDrawer.value = true
    loadGenTasks()
    // 过渡任务没有分镜号，需要断点列表把 transition_id 还原成「S01 尾 → S02 首」
    void loadTransitions()
  }
  function closeTaskDrawer() {
    taskDrawer.value = false
  }

  async function loadGenTasks() {
    if (!epId.value) return
    try {
      const data = await taskAPI.taskCenter(epId.value)
      taskCenterData.value = data
      genTasks.value = data?.tasks || []
      genMerges.value = data?.merges || []

      // 生成中/失败状态只存在内存里,页面刷新后丢失;从 sys_task 记录按分镜恢复,
      // 否则已失败的镜头刷新后会退化成"待生成"
      const videoTasks = genTasks.value.filter(t => t.type === 'video' && t.storyboard_id)
      // 每个分镜只取最新一条任务(created_at 降序、id 兜底),旧任务不干预当前状态
      const latestBySb = new Map()
      for (const t of videoTasks) {
        const prev = latestBySb.get(t.storyboard_id)
        if (!prev
          || String(t.created_at || '') > String(prev.created_at || '')
          || (String(t.created_at || '') === String(prev.created_at || '') && t.id > prev.id)) {
          latestBySb.set(t.storyboard_id, t)
        }
      }
      // pending/failed 全量重建而非与现有值并集——否则刷新恢复的"生成中"在任务失败后
      // 永不消退(videoTaskState 中 pending 优先于 failed,重试按钮还被禁用)
      const pending = new Set()
      const failed = {}
      for (const [sbId, t] of latestBySb) {
        // 分镜已有视频(失败后重试成功)时不再报历史错误
        if (hasVid(sbs.value.find(s => s.id === sbId))) continue
        if (t.status === 'processing') pending.add(sbId)
        else if (t.status === 'failed') failed[sbId] = t.error_msg || 'Task failed'
      }
      // 刚点击提交、任务记录尚未加载出来的本地状态保留,避免状态闪退
      for (const id of pendingVideoIds.value) if (!latestBySb.has(id)) pending.add(id)
      for (const id of Object.keys(failedVideoMessages.value)) {
        if (!latestBySb.has(Number(id))) failed[id] = failedVideoMessages.value[id]
      }
      pendingVideoIds.value = [...pending]
      failedVideoMessages.value = failed
    } catch { /* 静默失败,不打断其他刷新 */ }
  }

  function stopGenTasksPolling() {
    genTasksPoll.stop()
  }

  const genTaskActiveCount = computed(() =>
    genTasks.value.filter(t => t.status === 'processing' || (['crew_photography', 'crew_visual_review'].includes(t.stage) && t.status === 'queued')).length +
    genMerges.value.filter(m => m.status === 'processing' || m.status === 'pending').length
  )
  const genTaskDoneCount = computed(() =>
    genTasks.value.filter(t => t.status === 'completed').length +
    genMerges.value.filter(m => m.status === 'completed').length
  )
  const genTaskFailedCount = computed(() =>
    genTasks.value.filter(t => t.status === 'failed').length +
    genMerges.value.filter(m => m.status === 'failed').length
  )
  // 顶栏角标以任务中心全量活跃计数为准（生成/语音/混音/流水线/导出）
  const taskCenterActiveCount = computed(() => {
    const total = taskCenterData.value?.counts?.total_active
    if (typeof total === 'number') return total
    return genTaskActiveCount.value
  })
  const taskCenterDoneCount = computed(() => taskCenterRows.value.filter(row => row.statusClass === 'done').length)
  const taskCenterFailedCount = computed(() => taskCenterRows.value.filter(row => row.statusClass === 'failed').length)
  // 清空范围只含 sys_task 的已完成/失败记录；成片版本与进行中任务保留
  const genTaskClearableCount = computed(() =>
    genTasks.value.filter(t => t.stage !== 'tts.submission_unknown' && (t.status === 'completed' || t.status === 'failed')).length
  )

  async function confirmClearGenTasks() {
    if (!epId.value || clearTasks.value.loading) return
    clearTasks.value.loading = true
    try {
      const result = await taskAPI.clearByEpisode(epId.value)
      clearTasks.value.open = false
      failedVideoMessages.value = {}
      await loadGenTasks()
      toast.success(t('episode.tasks.cleared', { n: result?.deleted ?? 0 }))
    } catch (err) {
      toastError(err)
    } finally {
      clearTasks.value.loading = false
    }
  }

  // 整集 ComfyUI 任务的 params 带 comfyTimeline；用于任务抽屉识别与重复提交提示
  function isEpisodeComfyTask(task) {
    const raw = task?.params
    if (!raw) return false
    try { return !!JSON.parse(raw).comfyTimeline } catch { return false }
  }

  // 统一行结构：sys_task（image/video/text/audio）+ merge + 任务中心四类来源
  const genTaskRows = computed(() => {
    const taskRows = genTasks.value.map(t => ({
      key: `task-${t.id}`,
      kind: t.type || 'other', // image | video | text | audio
      category: 'tasks',
      id: t.id,
      ttsUnknown: t.type === 'audio' && t.stage === 'tts.submission_unknown',
      updatedAt: t.updated_at || '',
      targetLabel: genTaskTargetLabel(t),
      provider: t.provider || '',
      model: t.model || '',
      providerLabel: t.provider ? `${t.provider}${t.model ? ' · ' + t.model : ''}` : (t.model || ''),
      status: t.status || 'processing',
      statusClass: genTaskStateClass(t.status),
      statusLabel: genTaskStatusLabel(t.status),
      errorMsg: t.error_msg || '',
      storyboardId: t.storyboard_id,
      transitionId: t.transition_id || null,
      recoverable: t.type === 'video' && t.status === 'failed' && t.error_code !== 'generation_failed' && !!(t.task_id || t.result_url),
      previewUrl: t.local_path || t.result_url || '',
      previewType: t.type === 'video' ? 'video' : t.type === 'image' ? 'image' : 'none',
      detail: '',
      prompt: t.prompt || '',
      createdAt: t.created_at || '',
      completedAt: t.completed_at || '',
    }))
    const mergeRows = genMerges.value.map(m => ({
      key: `merge-${m.id}`,
      kind: 'merge',
      category: 'tasks',
      id: m.id,
      targetLabel: t('episode.tasks.fullMerge'),
      provider: m.provider || 'ffmpeg',
      model: m.model || '',
      providerLabel: `${m.provider || 'ffmpeg'}${m.model ? ' · ' + m.model : ''}`,
      status: m.status || 'pending',
      statusClass: genTaskStateClass(m.status),
      statusLabel: genTaskStatusLabel(m.status),
      errorMsg: m.error_msg || '',
      storyboardId: null,
      transitionId: null,
      recoverable: false,
      previewUrl: m.merged_url || '',
      previewType: 'video',
      detail: '',
      prompt: '',
      createdAt: m.created_at || '',
      completedAt: m.completed_at || '',
    }))
    return [...taskRows, ...mergeRows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
  })

  function taskCenterStateClass(status) {
    if (status === 'completed' || status === 'ready' || status === 'done' || status === 'succeeded') return 'done'
    if (status === 'failed' || status === 'cancelled') return 'failed'
    return 'pending'
  }

  function taskCenterStatusLabel(kind, status) {
    if (kind === 'voice') {
      if (status === 'ready') return t('episode.tasks.voiceReady')
      if (status === 'failed') return t('episode.status.failed')
      return t('episode.status.generating')
    }
    if (status === 'pending' || status === 'queued') return t('episode.tasks.statusQueued')
    if (status === 'running' || status === 'processing' || status === 'generating') return t('episode.tasks.statusRunning')
    if (status === 'completed' || status === 'ready' || status === 'done' || status === 'succeeded') return t('episode.status.done')
    if (status === 'cancelled') return t('episode.tasks.statusCancelled')
    if (status === 'failed') return t('episode.status.failed')
    return status || t('episode.status.generating')
  }

  function previewTypeForUrl(url) {
    const clean = String(url || '').split('?')[0].toLowerCase()
    if (!clean) return 'none'
    if (/\.(mp4|mov|webm|mkv)$/.test(clean)) return 'video'
    if (/\.(mp3|wav|m4a|aac|ogg|flac)$/.test(clean)) return 'audio'
    return 'none'
  }

  const voiceTaskRows = computed(() =>
    (taskCenterData.value?.voices?.items || []).map(item => ({
      key: `voice-${item.id}`,
      kind: 'voice',
      category: 'voices',
      id: item.id,
      targetLabel: item.line_no != null
        ? t('episode.tasks.voiceLine', { n: item.line_no })
        : (item.speaker_name || t('episode.tasks.kindVoice')),
      provider: item.provider || '',
      model: item.model || '',
      providerLabel: [item.speaker_name, item.take_no ? t('episode.tasks.takeN', { n: item.take_no }) : '', item.provider].filter(Boolean).join(' · '),
      status: item.status,
      statusClass: taskCenterStateClass(item.status),
      statusLabel: taskCenterStatusLabel('voice', item.status),
      errorMsg: item.error || '',
      storyboardId: null,
      transitionId: null,
      recoverable: false,
      previewUrl: item.audio_url || '',
      previewType: 'audio',
      detail: item.text || '',
      createdAt: item.created_at || '',
      completedAt: '',
    })),
  )

  const audioTaskRows = computed(() => {
    const audio = taskCenterData.value?.audio
    if (!audio) return []
    const rows = []
    if (audio.dubbing_status) {
      const activeTake = (taskCenterData.value?.voices?.items || []).find(item => item.status === 'generating')
      rows.push({
        key: 'audio-dub-session',
        kind: 'audio',
        category: 'audio',
        id: 'dub',
        targetLabel: t('episode.tasks.dubSession'),
        provider: '',
        model: '',
        providerLabel: audio.dub_progress ? `${audio.dub_progress}%` : '',
        status: audio.dubbing_status,
        statusClass: taskCenterStateClass(audio.dubbing_status),
        statusLabel: taskCenterStatusLabel('audio', audio.dubbing_status),
        errorMsg: '',
        storyboardId: null,
        transitionId: null,
        recoverable: false,
        previewUrl: '',
        previewType: 'none',
        detail: audio.dub_note || '',
        createdAt: activeTake?.created_at || '',
        completedAt: '',
      })
    }
    for (const job of audio.jobs || []) {
      rows.push({
        key: `audio-${job.id}`,
        kind: 'audio',
        category: 'audio',
        id: job.id,
        targetLabel: job.kind === 'soundscape'
          ? t('episode.tasks.jobSoundscape')
          : job.kind === 'separate' ? t('episode.tasks.jobSeparate') : t('episode.tasks.kindAudio'),
        provider: '',
        model: '',
        providerLabel: job.progress ? `${job.progress}%` : '',
        status: job.status,
        statusClass: taskCenterStateClass(job.status),
        statusLabel: taskCenterStatusLabel('audio', job.status),
        errorMsg: job.error || '',
        storyboardId: null,
        transitionId: null,
        recoverable: false,
        previewUrl: '',
        previewType: 'none',
        detail: job.step || '',
        createdAt: job.created_at || '',
        completedAt: job.finished_at || '',
      })
    }
    return rows
  })

  const pipelineTaskRows = computed(() => {
    const pipeline = taskCenterData.value?.pipeline
    if (!pipeline) return []
    const rows = []
    if (pipeline.enabled || pipeline.automation_status) {
      const latestJob = (pipeline.jobs || [])[0]
      const status = pipeline.automation_status || 'queued'
      rows.push({
        key: 'pipeline-automation',
        kind: 'pipeline',
        category: 'pipeline',
        id: 'auto',
        targetLabel: t('episode.tasks.pipelineAuto'),
        provider: '',
        model: '',
        providerLabel: [pipeline.automation_stage, pipeline.automation_progress ? `${pipeline.automation_progress}%` : ''].filter(Boolean).join(' · '),
        status,
        statusClass: taskCenterStateClass(status),
        statusLabel: taskCenterStatusLabel('pipeline', status),
        errorMsg: pipeline.automation_error || '',
        storyboardId: null,
        transitionId: null,
        recoverable: false,
        previewUrl: '',
        previewType: 'none',
        detail: pipeline.automation_note || '',
        createdAt: latestJob?.created_at || '',
        completedAt: '',
      })
    }
    for (const job of pipeline.jobs || []) {
      rows.push({
        key: `pipeline-${job.id}`,
        kind: 'pipeline',
        category: 'pipeline',
        id: job.id,
        targetLabel: t('episode.tasks.pipelineJob', { kind: job.kind || t('episode.tasks.kindOther') }),
        provider: '',
        model: '',
        providerLabel: job.progress ? `${job.progress}%` : '',
        status: job.status,
        statusClass: taskCenterStateClass(job.status),
        statusLabel: taskCenterStatusLabel('pipeline', job.status),
        errorMsg: job.error || '',
        storyboardId: null,
        transitionId: null,
        recoverable: false,
        previewUrl: '',
        previewType: 'none',
        detail: job.note || '',
        createdAt: job.created_at || '',
        completedAt: job.finished_at || '',
      })
    }
    return rows
  })

  const exportTaskRows = computed(() =>
    (taskCenterData.value?.exports || []).map(item => ({
      key: `export-${item.id}`,
      kind: 'export',
      category: 'exports',
      id: item.id,
      targetLabel: t('episode.tasks.exportJob'),
      provider: '',
      model: '',
      providerLabel: [item.kind, item.preset].filter(Boolean).join(' · '),
      status: item.status,
      statusClass: taskCenterStateClass(item.status),
      statusLabel: taskCenterStatusLabel('export', item.status),
      errorMsg: item.error || '',
      storyboardId: null,
      transitionId: null,
      recoverable: false,
      previewUrl: item.output_url || '',
      previewType: previewTypeForUrl(item.output_url),
      detail: item.file_name || '',
      createdAt: item.created_at || '',
      completedAt: item.finished_at || '',
    })),
  )

  const taskCenterRows = computed(() => [
    ...genTaskRows.value,
    ...voiceTaskRows.value,
    ...audioTaskRows.value,
    ...pipelineTaskRows.value,
    ...exportTaskRows.value,
  ].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')))

  const visibleTaskCenterRows = computed(() => {
    if (taskCenterTab.value === 'all') return taskCenterRows.value
    return taskCenterRows.value.filter(row => row.category === taskCenterTab.value)
  })

  const taskCenterTabs = computed(() => {
    const counts = taskCenterData.value?.counts || {}
    return [
      { key: 'all', label: t('episode.tasks.tabAll'), count: taskCenterRows.value.length, active: taskCenterActiveCount.value },
      { key: 'tasks', label: t('episode.tasks.tabTasks'), count: genTaskRows.value.length, active: (counts.tasks_active || 0) + (counts.merges_active || 0) },
      { key: 'voices', label: t('episode.tasks.tabVoices'), count: voiceTaskRows.value.length, active: counts.voices_active || 0 },
      { key: 'audio', label: t('episode.tasks.tabAudio'), count: audioTaskRows.value.length, active: counts.audio_active || 0 },
      { key: 'pipeline', label: t('episode.tasks.tabPipeline'), count: pipelineTaskRows.value.length, active: counts.pipeline_active || 0 },
      { key: 'exports', label: t('episode.tasks.tabExports'), count: exportTaskRows.value.length, active: counts.exports_active || 0 },
    ]
  })

  function genTaskKindLabel(kind, transitionId = null) {
    if (transitionId) return t('episode.tasks.transitionKind')
    if (kind === 'storyboard_audit') return t('episode.tasks.runStoryboardAudit')
    if (kind === 'image') return t('common.serviceType.image')
    if (kind === 'video') return t('common.serviceType.video')
    if (kind === 'audio') return t('episode.tasks.kindAudio')
    if (kind === 'text') return t('episode.tasks.kindText')
    if (kind === 'merge') return t('episode.tasks.mergeKind')
    if (kind === 'voice') return t('episode.tasks.kindVoice')
    if (kind === 'pipeline') return t('episode.tasks.kindPipeline')
    if (kind === 'export') return t('episode.tasks.kindExport')
    return t('episode.tasks.kindOther')
  }

  function genTaskStatusLabel(status) {
    if (status === 'completed' || status === 'ready' || status === 'done' || status === 'succeeded') return t('episode.status.done')
    if (status === 'cancelled') return t('episode.tasks.statusCancelled')
    if (status === 'failed') return t('episode.status.failed')
    if (status === 'pending' || status === 'queued') return t('episode.tasks.statusQueued')
    if (status === 'running' || status === 'processing' || status === 'generating') return t('episode.tasks.statusRunning')
    return status || t('episode.status.generating')
  }

  // 映射到现有 video-task-status 的样式类:is-done / is-pending / is-failed
  function genTaskStateClass(status) {
    if (status === 'completed' || status === 'ready' || status === 'done' || status === 'succeeded') return 'done'
    if (status === 'failed' || status === 'cancelled') return 'failed'
    if (status === 'queued') return 'pending'
    return 'pending'
  }

  // local_path 为站内相对路径补 '/',远端 result_url 原样使用
  function genTaskPreviewSrc(url) {
    if (!url) return ''
    return /^https?:\/\//.test(url) ? url : '/' + url
  }

  function genTaskDuration(row) {
    if (!row.createdAt || !row.completedAt) return ''
    const ms = new Date(row.completedAt).getTime() - new Date(row.createdAt).getTime()
    if (!Number.isFinite(ms) || ms < 0) return ''
    return ms >= 60000 ? `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s` : `${Math.round(ms / 1000)}s`
  }

  // 后端任务在刷新/重启后仍可能运行，工作台持续同步，不依赖抽屉是否打开。
  // 轮询自身负责隐藏暂停 / 恢复补刷 / 不并发，这里只按活跃任务数启停。
  const genTasksPoll = useVisibilityPolling(() => refresh(), 4000)
  watch(taskCenterActiveCount, active => {
    stopGenTasksPolling()
    if (active > 0) genTasksPoll.start()
  })

  return {
    // 状态（genTasks / pendingVideoIds / failedVideoMessages 三件套单点在此）
    genTasks, pendingVideoIds, failedVideoMessages, genMerges,
    taskDrawer, taskCenterData, taskCenterTab, clearTasks,
    // 计算属性
    genTaskActiveCount, genTaskDoneCount, genTaskFailedCount,
    taskCenterActiveCount, taskCenterDoneCount, taskCenterFailedCount, genTaskClearableCount,
    genTaskRows, taskCenterRows, visibleTaskCenterRows, taskCenterTabs,
    // 动作与工具
    openTaskDrawer, closeTaskDrawer, loadGenTasks, confirmClearGenTasks, isEpisodeComfyTask,
    genTaskKindLabel, genTaskStatusLabel, genTaskStateClass, genTaskPreviewSrc, genTaskDuration,
  }
}
