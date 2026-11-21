// 计划点9（2026-11）：episode.vue AI 过渡域下沉为独立 composable（创建/详情/合并全链）。
// 范围：自定义过渡创建弹层（转场/空镜/场景/文字）、过渡断点状态与轮询、详情弹层提示词编辑
//（analyze/save/regenerate，transitionTextModelPayload 组装逐行平移）、出入帧槽位与追加参考图上传、
// 合并弹窗与拼接（doMerge + mergePoll，刷新后经注入句柄衔接主文件 refresh）。
// 契约（沿用计划点8）：sbs 只读；refresh / hasVid / closeMergeDialog / openPreviewShot / pickFile 等跨域
// 依赖以函数句柄注入（其中 chatModelOverride / chatConfigId 保持主文件单一来源注入，页面所有 Chat Agent
// 调用共用同一注入点）；函数体自页面原样搬移、不重命名、不改时序；
// transitionPoll / mergePoll 沿用 useVisibilityPolling（其内部 onBeforeUnmount 组件卸载自动 stop）。
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { useVisibilityPolling } from '~/composables/useVisibilityPolling'
import { mergeAPI, transitionAPI, uploadAPI } from './useApi'
import { toastError } from './useToast'

export function useEpisodeTransitions({
  epId, dramaId, episodeNumber, sbs, panel, refresh, hasVid, bindableScenes,
  exportSelectedReadyIds, activeMerge,
  mergeDialogHistory, closeMergeDialog, loadExportMerges, closeActiveMerge,
  openPreviewShot, ensureOnline, pickFile, pickFiles,
  chatModelOverride, chatConfigId,
}) {
  const { t } = useI18n()

  // ===== 自定义过渡镜头：转场 / 空镜 / 场景 / 文字视频 =====
  const TRANSITION_CUSTOM_DURATIONS = [2, 2.5, 3, 3.5, 4, 4.5, 5]
  const FADE_STYLE_VALUES = ['dissolve', 'dip-black', 'dip-white', 'wipe-left', 'slide-left', 'circle-open']
  const transitionCreate = ref({
    open: false,
    kind: 'empty',
    style: 'dissolve',
    duration: 3,
    prompt: '',
    sceneId: null,
    title: '',
    subtitle: '',
    fromId: 0,
    toId: 0,
    pairKey: '',
    submitting: false,
  })
  const transitionCreateKindOptions = computed(() => [
    { value: 'fade', label: t('episode.audit.transition.kind.fade') },
    { value: 'empty', label: t('episode.audit.transition.kind.empty') },
    { value: 'scene', label: t('episode.audit.transition.kind.scene') },
    { value: 'text', label: t('episode.audit.transition.kind.text') },
  ])
  const fadeStyleOptions = computed(() =>
    FADE_STYLE_VALUES.map(value => ({ value, label: t(`episode.audit.transition.fadeStyle.${value}`) })))
  const transitionCreateScenes = computed(() => bindableScenes.value.map(scene => ({
    id: scene.id,
    label: `${scene.location || scene.name || ''}${scene.time ? ` · ${scene.time}` : ''}`,
  })))
  const transitionCreatePairs = computed(() => {
    const ordered = [...sbs.value].sort((a, b) =>
      storyboardNumberOf(a) - storyboardNumberOf(b) || a.id - b.id)
    const pairs = []
    for (let i = 1; i < ordered.length; i++) {
      const from = ordered[i - 1]
      const to = ordered[i]
      pairs.push({
        key: `${from.id}-${to.id}`,
        fromId: from.id,
        toId: to.id,
        label: `S${storyboardNumberOf(from) || '?'} → S${storyboardNumberOf(to) || '?'}`,
      })
    }
    return pairs
  })
  function transitionKindOf(boundary) {
    const kind = String(boundary?.kind || 'ai')
    return ['empty', 'scene', 'text', 'fade'].includes(kind) ? kind : 'ai'
  }
  function fadeStyleLabel(style) {
    const key = String(style || '')
    return t(`episode.audit.transition.fadeStyle.${FADE_STYLE_VALUES.includes(key) ? key : 'dissolve'}`)
  }
  function transitionKindLabel(boundary) {
    const kind = transitionKindOf(boundary)
    const label = t(`episode.audit.transition.kind.${kind}`)
    return kind === 'fade' ? `${label} · ${fadeStyleLabel(boundary?.style)}` : label
  }
  function openTransitionCreate(boundary = null) {
    const fromId = Number(boundary?.from_storyboard_id ?? boundary?.fromStoryboardId ?? 0) || 0
    const toId = Number(boundary?.to_storyboard_id ?? boundary?.toStoryboardId ?? 0) || 0
    const hasBoundary = fromId > 0 && toId > 0
    const pair = transitionCreatePairs.value.find(item => item.fromId === fromId && item.toId === toId)
    transitionCreate.value = {
      open: true,
      kind: 'empty',
      style: 'dissolve',
      duration: 3,
      prompt: '',
      sceneId: null,
      title: '',
      subtitle: '',
      fromId: hasBoundary ? fromId : 0,
      toId: hasBoundary ? toId : 0,
      pairKey: hasBoundary ? (pair?.key || `${fromId}-${toId}`) : (transitionCreatePairs.value[0]?.key || ''),
      submitting: false,
    }
  }
  function openTransitionCreateForBoundary(boundary) {
    openTransitionCreate(boundary)
  }
  function transitionCreatePairLabel() {
    const from = sbs.value.find(sb => sb.id === transitionCreate.value.fromId)
    const to = sbs.value.find(sb => sb.id === transitionCreate.value.toId)
    if (!from || !to) return ''
    return `S${storyboardNumberOf(from) || '?'} → S${storyboardNumberOf(to) || '?'}`
  }
  function closeTransitionCreate() {
    transitionCreate.value = { ...transitionCreate.value, open: false, submitting: false }
  }
  async function transitionCreateSubmit() {
    if (transitionCreate.value.submitting) return
    let fromId = Number(transitionCreate.value.fromId)
    let toId = Number(transitionCreate.value.toId)
    if (!fromId || !toId) {
      const pair = transitionCreatePairs.value.find(item => item.key === transitionCreate.value.pairKey)
      fromId = Number(pair?.fromId) || 0
      toId = Number(pair?.toId) || 0
    }
    if (!fromId || !toId) {
      toast.error(t('episode.audit.transition.noBoundary'))
      return
    }
    const kind = transitionCreate.value.kind
    const sceneId = Number(transitionCreate.value.sceneId) || 0
    if (kind === 'scene' && !sceneId) {
      toast.error(t('episode.audit.transition.sceneRequired'))
      return
    }
    if (kind === 'text' && !transitionCreate.value.title.trim()) {
      toast.error(t('episode.audit.transition.needText'))
      return
    }
    if (kind !== 'text' && kind !== 'fade' && !transitionCreate.value.prompt.trim()) {
      toast.error(t('episode.audit.transition.needPrompt'))
      return
    }
    transitionCreate.value.submitting = true
    const payload = {
      from_storyboard_id: fromId,
      to_storyboard_id: toId,
      kind,
      duration: transitionCreate.value.duration,
    }
    if (kind !== 'text' && kind !== 'fade') payload.prompt = transitionCreate.value.prompt.trim()
    if (kind === 'fade') payload.style = transitionCreate.value.style
    if (sceneId) payload.scene_id = sceneId
    if (kind === 'text') {
      payload.text_content = transitionCreate.value.title.trim()
      payload.text_subtitle = transitionCreate.value.subtitle.trim()
    }
    try {
      await transitionAPI.createCustom(epId.value, payload)
      toast.success(t('episode.audit.transition.submitted'))
      closeTransitionCreate()
      await loadTransitions()
    } catch (e) {
      transitionCreate.value.submitting = false
      toastError(e, { fallback: 'episode.audit.transition.failed' })
    }
  }
  function editTransitionCustom(boundary) {
    openTransitionCreate(boundary)
    const kind = transitionKindOf(boundary)
    if (kind !== 'ai') transitionCreate.value.kind = kind
    transitionCreate.value.style = FADE_STYLE_VALUES.includes(String(boundary?.style || ''))
      ? boundary.style
      : 'dissolve'
    transitionCreate.value.duration = Number(boundary?.duration_requested ?? boundary?.durationRequested) || 3
    transitionCreate.value.prompt = String(boundary?.prompt || '')
    transitionCreate.value.title = String(boundary?.text_content ?? boundary?.textContent ?? '')
    transitionCreate.value.subtitle = String(boundary?.text_subtitle ?? boundary?.textSubtitle ?? '')
    transitionCreate.value.sceneId = Number(boundary?.scene_id ?? boundary?.sceneId) || null
    closeTransitionDetail()
  }
  /** 详情页切换过渡方式：AI 过渡也能改成转场/空镜/场景/文字，复用新建弹窗 */
  function switchTransitionKind(boundary, kind) {
    if (!boundary) return
    openTransitionCreate(boundary)
    transitionCreate.value.kind = kind
    closeTransitionDetail()
  }

  const transitionDetail = ref({ open: false, id: null }) // 过渡镜头详情弹窗
  const transitionDelete = ref({ open: false, loading: false, id: null })
  const transitionState = ref({ loading: false, boundaries: [], provider: null })
  const transitionPreparing = ref(false)
  const transitionPromptOpen = ref({})
  const transitionPromptDrafts = ref({})
  const transitionPromptBusy = ref({})
  const transitionPromptDirty = ref({})
  const transitionPromptAnalyzed = ref({})
  let transitionSeq = 0
  let transitionRequestSeq = 0

  // ===== 拼接前命名弹窗（含 AI 过渡开关与断点勾选）与拼接状态卡 =====
  const mergeData = ref(null)
  const mergeDialog = ref({
    open: false,
    ids: [],
    title: '',
    useAiTransitions: false,
    useAiTransitionsTouched: false,
    selectedBoundaries: [],
    boundariesTouched: false,
    duration: 3,
    audioMode: 'ambient',
  })

  function storyboardTransitionKind(sb) {
    const kind = String(sb?.transition_kind || sb?.transitionKind || '')
    return ['empty', 'scene', 'text'].includes(kind) ? kind : ''
  }
  function storyboardTransitionLabel(sb) {
    const kind = storyboardTransitionKind(sb)
    if (!kind) return ''
    return `${t('episode.audit.transition.badge')} · ${t(`episode.audit.transition.kind.${kind}`)}`
  }

  function mergeDownloadName(m) {
    const base = String(m?.title || '').replace(/[\\/:*?"<>|]+/g, '_').trim()
    return `${base || t('episode.export.untitled')}.mp4`
  }
  const transitionBoundaries = computed(() => transitionState.value.boundaries || [])
  function summarizeTransitionBoundaries(boundaries) {
    const summary = {
      total: boundaries.length, ready: 0, missing: 0, pending: 0, processing: 0, failed: 0, skipped: 0,
    }
    for (const item of boundaries) {
      if (item.status === 'completed' && !item.stale && item.video_url) summary.ready++
      else if (item.status === 'skipped') summary.skipped++
      else if (item.status === 'failed') summary.failed++
      else if (item.status === 'processing') summary.processing++
      else if (item.status === 'pending') summary.pending++
      else summary.missing++
    }
    return summary
  }
  const transitionBoundaryIndex = computed(() => {
    const index = new Map()
    for (const boundary of transitionBoundaries.value) {
      index.set(transitionPromptKey(boundary), boundary)
    }
    return index
  })
  function storyboardNumberOf(sb) {
    const value = Number(sb?.storyboard_number ?? sb?.storyboardNumber)
    return Number.isFinite(value) && value > 0 ? value : 0
  }
  function transitionBoundaryForPair(fromId, toId) {
    const existing = transitionBoundaryIndex.value.get(`${fromId}-${toId}`)
    if (existing) return existing
    const from = sbs.value.find(sb => sb.id === fromId)
    const to = sbs.value.find(sb => sb.id === toId)
    return {
      id: null,
      index: 0,
      from_storyboard_id: fromId,
      to_storyboard_id: toId,
      from_number: storyboardNumberOf(from) || '?',
      to_number: storyboardNumberOf(to) || '?',
      status: 'missing',
      enabled: true,
      stale: false,
      supported: transitionSupported.value,
      prompt: null,
      prompt_source: null,
      video_url: null,
      first_frame_url: null,
      last_frame_url: null,
      first_frame_upload_url: null,
      last_frame_upload_url: null,
      reference_image_urls: [],
      duration_requested: null,
      duration_effective: null,
      duration_actual: null,
      audio_mode: null,
      provider: null,
      model: null,
      sys_task_id: null,
      error_msg: null,
      completed_at: null,
    }
  }
  /** 按勾选镜头的相邻顺序取断点；跨镜勾选时也要能对齐历史片段。 */
  function transitionBoundariesFor(ids) {
    const wanted = new Set(ids || [])
    const ordered = sbs.value
      .filter(sb => wanted.has(sb.id) && hasVid(sb))
      .sort((a, b) => storyboardNumberOf(a) - storyboardNumberOf(b) || a.id - b.id)
    const boundaries = []
    for (let i = 1; i < ordered.length; i++) {
      boundaries.push(transitionBoundaryForPair(ordered[i - 1].id, ordered[i].id))
    }
    return boundaries
  }
  const exportTransitionBoundaries = computed(() => transitionBoundariesFor(exportSelectedReadyIds.value))
  const transitionSummary = computed(() => summarizeTransitionBoundaries(exportTransitionBoundaries.value))
  const allTransitionSummary = computed(() => summarizeTransitionBoundaries(transitionBoundaries.value))
  const transitionProvider = computed(() => transitionState.value.provider)
  const transitionBusy = computed(() =>
    (allTransitionSummary.value.pending || 0) + (allTransitionSummary.value.processing || 0) > 0)
  const transitionSupported = computed(() => transitionProvider.value?.first_last_frame === true)
  const mergeDialogBoundaries = computed(() => transitionBoundariesFor(mergeDialog.value.ids))
  const mergeDialogReadyCount = computed(() =>
    mergeDialogBoundaries.value.filter(b => b.status === 'completed' && !b.stale).length)
  const mergeDialogSelectedCount = computed(() => selectedBoundaryPayload().length)
  const transitionCards = computed(() =>
    transitionBoundaries.value
      .filter(b => b.id != null)
      .sort((a, b) => (Number(a.from_number) || 0) - (Number(b.from_number) || 0)
        || (Number(a.to_number) || 0) - (Number(b.to_number) || 0)))
  const transitionDetailBoundary = computed(() => {
    if (!transitionDetail.value.open) return null
    return transitionBoundaries.value.find(b => b.id === transitionDetail.value.id) || null
  })
  const transitionDeleteBoundary = computed(() =>
    transitionBoundaries.value.find(b => b.id === transitionDelete.value.id) || null)
  const transitionDeletePair = computed(() =>
    transitionDeleteBoundary.value ? transitionPairLabel(transitionDeleteBoundary.value) : '')

  function transitionPairLabel(boundary) {
    return t('episode.export.aiTransition.pair', {
      from: boundary?.from_number ?? '?',
      to: boundary?.to_number ?? '?',
    })
  }
  function transitionStatusLabel(boundary) {
    if (boundary?.status === 'completed' && boundary?.stale) return t('episode.export.aiTransition.status.stale')
    return t(`episode.export.aiTransition.status.${boundary?.status || 'missing'}`)
  }
  function transitionStatusClass(boundary) {
    if (boundary?.status === 'completed' && !boundary?.stale) return 'ok'
    if (boundary?.stale || boundary?.status === 'failed') return 'failed'
    if (boundary?.status === 'processing' || boundary?.status === 'pending') return 'pending'
    return 'idle'
  }
  function isMergeBoundarySelected(boundary) {
    return mergeDialog.value.selectedBoundaries.includes(transitionPromptKey(boundary))
  }
  function toggleMergeBoundary(boundary) {
    const key = transitionPromptKey(boundary)
    const selected = new Set(mergeDialog.value.selectedBoundaries)
    if (selected.has(key)) selected.delete(key)
    else selected.add(key)
    mergeDialog.value = {
      ...mergeDialog.value,
      selectedBoundaries: [...selected],
      boundariesTouched: true,
    }
  }
  function selectedBoundaryPayload() {
    if (!mergeDialog.value.open) return []
    return mergeDialogBoundaries.value
      .filter(item => isMergeBoundarySelected(item))
      .map(item => ({
        from_storyboard_id: item.from_storyboard_id,
        to_storyboard_id: item.to_storyboard_id,
      }))
  }
  function openTransitionDetail(boundary) {
    if (!boundary?.id) return
    transitionDetail.value = { open: true, id: boundary.id }
    const key = transitionPromptKey(boundary)
    if (!(key in transitionPromptDrafts.value) || !transitionPromptDirty.value[key]) {
      transitionPromptDrafts.value = {
        ...transitionPromptDrafts.value,
        [key]: String(boundary.prompt || ''),
      }
    }
  }
  function closeTransitionDetail() {
    transitionDetail.value = { open: false, id: null }
  }
  function askDeleteTransition(boundary) {
    if (!boundary?.id) return
    transitionDelete.value = { open: true, loading: false, id: boundary.id }
  }
  async function confirmDeleteTransition() {
    const id = transitionDelete.value.id
    if (!id) return
    transitionDelete.value = { ...transitionDelete.value, loading: true }
    try {
      await transitionAPI.del(id)
      toast.success(t('episode.export.aiTransition.deleted'))
      transitionDelete.value = { open: false, loading: false, id: null }
      if (transitionDetail.value.id === id) closeTransitionDetail()
      await loadTransitions()
    } catch (e) {
      toastError(e, { fallback: 'episode.export.aiTransition.deleteFailed' })
      transitionDelete.value = { ...transitionDelete.value, loading: false }
    }
  }
  function openTransitionPreview(boundary) {
    if (!boundary?.video_url) return
    openPreviewShot({
      id: `transition-${boundary.id}`,
      video_url: boundary.video_url,
      duration: Number(boundary.duration_actual) || null,
      previewLabel: t('episode.export.aiTransition.previewTitle', {
        from: boundary.from_number,
        to: boundary.to_number,
      }),
      downloadName: `transition-S${boundary.from_number}-S${boundary.to_number}.mp4`,
    })
  }
  function transitionDurationLabel(boundary) {
    const actual = Number(boundary?.duration_actual)
    if (Number.isFinite(actual) && actual > 0) return `${actual.toFixed(2)}s`
    const effective = Number(boundary?.duration_effective)
    if (Number.isFinite(effective) && effective > 0) {
      return t('episode.export.aiTransition.effectiveDuration', { dur: effective })
    }
    return ''
  }
  // 转场任务同步：3s 一轮；seq 失效（页面切走 / 重新加载）时自停，错误下一轮继续
  const transitionPoll = useVisibilityPolling(async () => {
    if (transitionSeq !== transitionRequestSeq) { stopTransitionPolling(); return }
    try {
      const data = await transitionAPI.list(epId.value)
      if (transitionSeq !== transitionRequestSeq) return
      applyTransitionData(data)
      if (!transitionBusy.value) stopTransitionPolling()
    } catch { /* 下一轮继续 */ }
  }, 3000)
  function stopTransitionPolling() {
    transitionPoll.stop()
  }
  function applyTransitionData(data) {
    transitionState.value = {
      loading: false,
      boundaries: data?.boundaries || [],
      provider: data?.provider || null,
    }
    syncTransitionPromptDrafts()
  }
  async function loadTransitions() {
    if (!epId.value) return
    const seq = ++transitionRequestSeq
    try {
      const data = await transitionAPI.list(epId.value)
      if (seq !== transitionRequestSeq) return
      applyTransitionData(data)
      scheduleTransitionPoll(seq)
    } catch (e) {
      if (seq !== transitionRequestSeq) return
      transitionState.value = { ...transitionState.value, loading: false }
      toastError(e, { fallback: 'episode.export.aiTransition.loadFailed' })
    }
  }
  function scheduleTransitionPoll(seq) {
    transitionSeq = seq
    stopTransitionPolling()
    if (!transitionBusy.value) return
    // 离开导出页后旧轮询不再复活
    if (panel.value !== 'export') return
    transitionPoll.start()
  }
  function transitionTargetCount(ids, boundaries = null) {
    const selected = boundaries
      ? new Set(boundaries.map(item => `${item.from_storyboard_id}-${item.to_storyboard_id}`))
      : null
    return transitionBoundariesFor(ids).filter(b =>
      (!selected || selected.has(transitionPromptKey(b)))
      && (b.status === 'missing' || b.status === 'failed' || (b.status === 'completed' && b.stale)))
      .length
  }
  async function prepareTransitionsFor(ids, options = {}) {
    if (transitionPreparing.value || !epId.value) return
    if (!transitionSupported.value) {
      toast.error(t('episode.export.aiTransition.unsupported'))
      return
    }
    const boundaries = Array.isArray(options.boundaries) ? options.boundaries : null
    if (boundaries && boundaries.length === 0) {
      toast.warning(t('episode.export.aiTransition.needBoundary'))
      return
    }
    const targets = transitionTargetCount(ids, boundaries)
    if (targets > 0 && !window.confirm(t('episode.export.aiTransition.costHint', { n: targets }))) return
    transitionPreparing.value = true
    try {
      const result = await transitionAPI.prepare(epId.value, {
        storyboard_ids: ids,
        mode: 'missing',
        duration: options.duration || 3,
        audio_mode: options.audioMode || 'ambient',
        ...(boundaries ? { boundaries } : {}),
        ...transitionTextModelPayload(),
      })
      await loadTransitions()
      const failedCount = Number(result?.failed || 0)
      const createdCount = Number(result?.created || 0)
      if (failedCount > 0) {
        const message = String(result?.failures?.[0]?.message || t('episode.export.aiTransition.actionFailed'))
        if (createdCount === 0) toast.error(message)
        else toast.warning(t('episode.export.aiTransition.partialFailed', { n: failedCount, message }))
      } else {
        toast.success(t('episode.export.aiTransition.prepared'))
      }
    } catch (e) {
      toastError(e, { fallback: 'episode.export.aiTransition.actionFailed' })
    } finally {
      transitionPreparing.value = false
    }
  }
  async function generateMissingTransitions() {
    const ids = mergeDialog.value.open ? mergeDialog.value.ids : exportSelectedReadyIds.value
    const boundaries = mergeDialog.value.open ? selectedBoundaryPayload() : null
    await prepareTransitionsFor(ids, {
      duration: mergeDialog.value.duration,
      audioMode: mergeDialog.value.audioMode,
      boundaries,
    })
  }
  async function retryTransitionItem(boundary) {
    if (!boundary?.id || transitionPreparing.value) return
    transitionPreparing.value = true
    try {
      await transitionAPI.retry(boundary.id, transitionTextModelPayload())
      toast.success(t('episode.export.aiTransition.retried'))
      await loadTransitions()
    } catch (e) {
      toastError(e, { fallback: 'episode.export.aiTransition.actionFailed' })
    } finally {
      transitionPreparing.value = false
    }
  }
  async function skipTransitionItem(boundary) {
    if (!boundary?.id || transitionPreparing.value) return
    transitionPreparing.value = true
    try {
      await transitionAPI.skip(boundary.id)
      toast.success(t('episode.export.aiTransition.skippedToast'))
      await loadTransitions()
    } catch (e) {
      toastError(e, { fallback: 'episode.export.aiTransition.actionFailed' })
    } finally {
      transitionPreparing.value = false
    }
  }
  function transitionPromptKey(boundary) {
    return `${boundary?.from_storyboard_id}-${boundary?.to_storyboard_id}`
  }
  function toggleTransitionPrompt(boundary) {
    const key = transitionPromptKey(boundary)
    if (transitionPromptOpen.value[key]) {
      transitionPromptOpen.value = { ...transitionPromptOpen.value, [key]: false }
      return
    }
    if (!(key in transitionPromptDrafts.value) || !transitionPromptDirty.value[key]) {
      transitionPromptDrafts.value = {
        ...transitionPromptDrafts.value,
        [key]: String(boundary?.prompt || ''),
      }
    }
    transitionPromptOpen.value = { ...transitionPromptOpen.value, [key]: true }
  }
  function syncTransitionPromptDrafts() {
    const next = { ...transitionPromptDrafts.value }
    const detailKey = transitionDetailBoundary.value
      ? transitionPromptKey(transitionDetailBoundary.value)
      : ''
    for (const boundary of transitionBoundaries.value) {
      const key = transitionPromptKey(boundary)
      if ((transitionPromptOpen.value[key] || key === detailKey) && !transitionPromptDirty.value[key]) {
        next[key] = String(boundary?.prompt || '')
      }
    }
    transitionPromptDrafts.value = next
  }
  function markTransitionPromptDirty(boundary) {
    const key = transitionPromptKey(boundary)
    transitionPromptDirty.value = { ...transitionPromptDirty.value, [key]: true }
    if (transitionPromptAnalyzed.value[key]) {
      const next = { ...transitionPromptAnalyzed.value }
      delete next[key]
      transitionPromptAnalyzed.value = next
    }
  }
  function markTransitionPromptClean(boundary) {
    const key = transitionPromptKey(boundary)
    const dirty = { ...transitionPromptDirty.value }
    delete dirty[key]
    transitionPromptDirty.value = dirty
    const analyzed = { ...transitionPromptAnalyzed.value }
    delete analyzed[key]
    transitionPromptAnalyzed.value = analyzed
  }
  function transitionPromptEffectiveSource(boundary) {
    const key = transitionPromptKey(boundary)
    if (key && transitionPromptAnalyzed.value[key]) return 'ai'
    return boundary?.prompt_source || null
  }
  function transitionPromptSourceLabel(boundary) {
    const source = transitionPromptEffectiveSource(boundary)
    if (source === 'ai' || source === 'fallback' || source === 'manual') {
      return t(`episode.export.aiTransition.prompt.source.${source}`)
    }
    return t('episode.export.aiTransition.prompt.source.none')
  }
  function transitionPromptSourceClass(boundary) {
    return `source-${transitionPromptEffectiveSource(boundary) || 'none'}`
  }
  function transitionTextModelPayload() {
    const configId = chatConfigId()
    const model = chatModelOverride()
    return {
      ...(configId ? { text_config_id: configId } : {}),
      ...(model ? { text_model: model } : {}),
    }
  }
  function setTransitionPromptBusy(key, value) {
    transitionPromptBusy.value = { ...transitionPromptBusy.value, [key]: value }
  }
  function transitionPromptDraftOf(boundary) {
    return String(transitionPromptDrafts.value[transitionPromptKey(boundary)] ?? '').trim()
  }
  async function analyzeTransitionItem(boundary) {
    const key = transitionPromptKey(boundary)
    if (!boundary?.id || transitionPromptBusy.value[key]) return
    const draftAtStart = transitionPromptDraftOf(boundary)
    setTransitionPromptBusy(key, true)
    try {
      const result = await transitionAPI.analyze(boundary.id, transitionTextModelPayload())
      if (transitionPromptDraftOf(boundary) !== draftAtStart) {
        toast.warning(t('episode.export.aiTransition.prompt.draftKept'))
        return
      }
      transitionPromptDrafts.value = { ...transitionPromptDrafts.value, [key]: String(result?.prompt || '') }
      transitionPromptDirty.value = { ...transitionPromptDirty.value, [key]: true }
      transitionPromptAnalyzed.value = { ...transitionPromptAnalyzed.value, [key]: true }
      toast.success(t('episode.export.aiTransition.prompt.analyzeDone'))
    } catch (e) {
      toastError(e, { fallback: 'episode.export.aiTransition.actionFailed' })
    } finally {
      setTransitionPromptBusy(key, false)
    }
  }
  async function saveTransitionPromptItem(boundary) {
    const key = transitionPromptKey(boundary)
    if (!boundary?.id || transitionPromptBusy.value[key]) return
    const prompt = transitionPromptDraftOf(boundary)
    if (!prompt) {
      toast.error(t('episode.export.aiTransition.prompt.empty'))
      return
    }
    setTransitionPromptBusy(key, true)
    try {
      await transitionAPI.savePrompt(boundary.id, prompt)
      if (transitionPromptDraftOf(boundary) === prompt) markTransitionPromptClean(boundary)
      toast.success(t('episode.export.aiTransition.prompt.saved'))
      await loadTransitions()
    } catch (e) {
      toastError(e, { fallback: 'episode.export.aiTransition.actionFailed' })
    } finally {
      setTransitionPromptBusy(key, false)
    }
  }
  async function regenerateTransitionWithPrompt(boundary) {
    const key = transitionPromptKey(boundary)
    if (!boundary?.id || transitionPromptBusy.value[key]) return
    const prompt = transitionPromptDraftOf(boundary)
    if (!prompt) {
      toast.error(t('episode.export.aiTransition.prompt.empty'))
      return
    }
    setTransitionPromptBusy(key, true)
    try {
      await transitionAPI.retry(boundary.id, { prompt, ...transitionTextModelPayload() })
      if (transitionPromptDraftOf(boundary) === prompt) markTransitionPromptClean(boundary)
      toast.success(t('episode.export.aiTransition.retried'))
      await loadTransitions()
    } catch (e) {
      toastError(e, { fallback: 'episode.export.aiTransition.actionFailed' })
    } finally {
      setTransitionPromptBusy(key, false)
    }
  }

  // ===== 过渡参考图：出入帧槽位上传 + 追加参考图列表 =====
  const transitionRefBusy = ref({})
  function setTransitionRefBusy(key, busy) {
    const next = { ...transitionRefBusy.value }
    if (busy) next[key] = true
    else delete next[key]
    transitionRefBusy.value = next
  }
  function transitionUploadedFrameUrl(boundary, slot) {
    const url = slot === 'first' ? boundary?.first_frame_upload_url : boundary?.last_frame_upload_url
    return String(url || '').trim() || null
  }
  function transitionDetailEffectiveFrameUrl(boundary, slot) {
    const uploaded = transitionUploadedFrameUrl(boundary, slot)
    if (uploaded) return uploaded
    const url = slot === 'first' ? boundary?.first_frame_url : boundary?.last_frame_url
    return String(url || '').trim() || null
  }
  function transitionReferenceUrls(boundary) {
    const list = Array.isArray(boundary?.reference_image_urls) ? boundary.reference_image_urls : []
    return list.filter(u => String(u || '').trim())
  }
  function transitionReferenceLimit() {
    const value = Number(transitionState.value.provider?.reference_images_max)
    return Number.isFinite(value) && value > 0 ? value : 0
  }
  function transitionReferenceAllowed() {
    return transitionState.value.provider?.reference_images_allowed === true
  }
  function transitionRefCountLabel(b) {
    const n = transitionReferenceUrls(b).length
    return n > 0 ? t('episode.export.aiTransition.refsBadge', { n }) : ''
  }
  async function saveTransitionReferences(boundary, payload) {
    if (!boundary?.id) return false
    try {
      await transitionAPI.saveReferenceImages(boundary.id, payload)
      await loadTransitions()
      return true
    } catch (e) {
      toastError(e, { fallback: 'episode.export.aiTransition.actionFailed' })
      return false
    }
  }
  function uploadTransitionSlotImage(boundary, slot) {
    if (!boundary?.id) return
    pickFile('image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp', async (file) => {
      const key = `slot:${slot}:${boundary.id}`
      if (transitionRefBusy.value[key]) return
      setTransitionRefBusy(key, true)
      try {
        const res = await uploadAPI.image(file, dramaId)
        const field = slot === 'first' ? 'first_frame_upload_url' : 'last_frame_upload_url'
        const ok = await saveTransitionReferences(boundary, { [field]: res.path })
        if (ok) toast.success(t('episode.export.aiTransition.slotUpdated'))
      } catch (e) {
        toastError(e)
      } finally {
        setTransitionRefBusy(key, false)
      }
    })
  }
  async function resetTransitionSlot(boundary, slot) {
    const key = `slot:${slot}:${boundary?.id}`
    if (!boundary?.id || transitionRefBusy.value[key]) return
    setTransitionRefBusy(key, true)
    try {
      const field = slot === 'first' ? 'first_frame_upload_url' : 'last_frame_upload_url'
      const ok = await saveTransitionReferences(boundary, { [field]: null })
      if (ok) toast.success(t('episode.export.aiTransition.slotRestored'))
    } finally {
      setTransitionRefBusy(key, false)
    }
  }
  function addTransitionReferences(boundary) {
    if (!boundary?.id) return
    const existing = transitionReferenceUrls(boundary)
    const limit = transitionReferenceLimit()
    const room = limit > 0 ? limit - existing.length : 0
    if (room <= 0) {
      toast.info(t('episode.export.aiTransition.refsLimit', { n: limit }))
      return
    }
    pickFiles('image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp', async (files) => {
      const key = `refs:${boundary.id}`
      if (transitionRefBusy.value[key]) return
      setTransitionRefBusy(key, true)
      try {
        const uploaded = []
        for (const file of files.slice(0, room)) {
          try {
            const res = await uploadAPI.image(file, dramaId)
            uploaded.push(res.path)
          } catch (error) {
            toastError(error)
          }
        }
        if (!uploaded.length) return
        const ok = await saveTransitionReferences(boundary, { reference_image_urls: [...existing, ...uploaded] })
        if (ok) toast.success(t('episode.export.aiTransition.refsDone'))
      } finally {
        setTransitionRefBusy(key, false)
      }
    })
  }
  async function removeTransitionReference(boundary, index) {
    const key = `refs:${boundary?.id}`
    if (!boundary?.id || transitionRefBusy.value[key]) return
    setTransitionRefBusy(key, true)
    try {
      const next = transitionReferenceUrls(boundary).filter((_, i) => i !== index)
      const ok = await saveTransitionReferences(boundary, { reference_image_urls: next })
      if (ok) toast.success(t('episode.export.aiTransition.refsRemoved'))
    } finally {
      setTransitionRefBusy(key, false)
    }
  }

  function openMergeDialog() {
    if (!exportSelectedReadyIds.value.length) {
      toast.error(t('episode.export.selectFirst'))
      return
    }
    const ids = [...exportSelectedReadyIds.value]
    mergeDialog.value = {
      open: true,
      ids,
      title: t('episode.export.defaultTitle', { n: episodeNumber }),
      useAiTransitions: transitionSummary.value.ready > 0,
      useAiTransitionsTouched: false,
      selectedBoundaries: transitionBoundariesFor(ids).map(transitionPromptKey),
      boundariesTouched: false,
      duration: 3,
      audioMode: 'ambient',
    }
    void loadTransitions().then(() => {
      if (!mergeDialog.value.boundariesTouched) {
        mergeDialog.value.selectedBoundaries = mergeDialogBoundaries.value.map(transitionPromptKey)
      }
      if (mergeDialog.value.useAiTransitionsTouched) return
      mergeDialog.value.useAiTransitions = transitionSupported.value && mergeDialogReadyCount.value > 0
    })
    mergeDialogHistory.open()
  }
  function confirmMerge() {
    const ids = [...mergeDialog.value.ids]
    const title = mergeDialog.value.title.trim()
    const useAiTransitions = mergeDialog.value.useAiTransitions && transitionSupported.value
    closeMergeDialog()
    void doMerge(ids, title, useAiTransitions)
  }
  // 合并轮询收敛到一处：doMerge 与 refresh 共用，组件卸载 / 页面隐藏时停止
  const mergePoll = useVisibilityPolling(async () => {
    try { mergeData.value = await mergeAPI.status(epId.value) } catch { /* 网络抖动继续轮询 */ }
    // 请求返回时轮询已被停掉（卸载 / 被刷新取代）：不再 toast、不再改状态卡
    if (!mergePoll.isRunning()) return
    if (mergeData.value?.status === 'completed' || mergeData.value?.status === 'failed') {
      stopMergePolling()
      if (mergeData.value.status === 'completed') {
        toast.success(t('episode.export.mergeDone'))
        loadExportMerges()
      } else {
        toastError(mergeData.value?.error_msg || mergeData.value?.errorMsg, { fallback: 'episode.export.mergeFailed' })
      }
    }
  }, 3000)
  function stopMergePolling() {
    mergePoll.stop()
  }
  function startMergePolling() {
    stopMergePolling()
    mergePoll.start()
  }
  async function doMerge(ids, title, useAiTransitions = false) {
    if (!ensureOnline()) return
    const storyboardIds = Array.isArray(ids) ? ids : undefined
    if (storyboardIds && !storyboardIds.length) {
      toast.error(t('episode.export.selectFirst'))
      return
    }
    let res = null
    try {
      res = await mergeAPI.merge(epId.value, storyboardIds, title, useAiTransitions)
      toast.success(t('episode.export.mergingToast'))
    } catch (e) {
      toastError(e, { fallback: 'episode.export.mergeFailed' })
      return
    }
    // 乐观写入状态：状态卡常驻展示，不依赖 toast；后端未提供百分比，仅不确定进度
    mergeData.value = { ...(mergeData.value || {}), id: res?.merge_id, status: 'processing', title }
    startMergePolling()
  }
  async function deleteMerge(m) {
    if (!m?.id) return
    if (!window.confirm(t('episode.export.deleteConfirm', { title: m.title || t('episode.export.untitled') }))) return
    try {
      await mergeAPI.del(m.id)
      if (activeMerge.value?.id === m.id) closeActiveMerge()
      toast.success(t('episode.export.deleted'))
      await loadExportMerges()
    } catch (e) {
      toastError(e, { fallback: 'episode.export.deleteFailed' })
    }
  }

  // 导出页进入时加载过渡断点、离开时失效旧轮询（原页面 watch(panel) 原样平移）
  watch(panel, (current) => {
    if (current !== 'export') {
      transitionRequestSeq++
      stopTransitionPolling()
      return
    }
    void loadTransitions()
  }, { immediate: true })

  return {
    // 状态
    transitionCreate, transitionDetail, transitionDelete, transitionState, transitionPreparing,
    transitionPromptOpen, transitionPromptDrafts, transitionPromptBusy, transitionPromptDirty,
    transitionPromptAnalyzed, transitionRefBusy, mergeData, mergeDialog,
    TRANSITION_CUSTOM_DURATIONS,
    // 过渡创建弹层
    transitionCreateKindOptions, fadeStyleOptions, transitionCreateScenes, transitionCreatePairs,
    transitionKindOf, fadeStyleLabel, transitionKindLabel,
    openTransitionCreate, openTransitionCreateForBoundary, transitionCreatePairLabel,
    closeTransitionCreate, transitionCreateSubmit, editTransitionCustom, switchTransitionKind,
    storyboardTransitionKind, storyboardTransitionLabel,
    // 断点与汇总
    transitionBoundaries, summarizeTransitionBoundaries, transitionBoundaryForPair, transitionBoundariesFor,
    exportTransitionBoundaries, transitionSummary, allTransitionSummary, transitionProvider,
    transitionBusy, transitionSupported, storyboardNumberOf,
    // 详情弹层
    transitionCards, transitionDetailBoundary, transitionDeleteBoundary, transitionDeletePair,
    transitionPairLabel, transitionStatusLabel, transitionStatusClass,
    isMergeBoundarySelected, toggleMergeBoundary, selectedBoundaryPayload,
    openTransitionDetail, closeTransitionDetail, askDeleteTransition, confirmDeleteTransition,
    openTransitionPreview, transitionDurationLabel,
    // 轮询与批量准备
    stopTransitionPolling, loadTransitions, transitionTargetCount, prepareTransitionsFor,
    generateMissingTransitions, retryTransitionItem, skipTransitionItem,
    // 提示词编辑
    transitionPromptKey, toggleTransitionPrompt, syncTransitionPromptDrafts,
    markTransitionPromptDirty, markTransitionPromptClean,
    transitionPromptEffectiveSource, transitionPromptSourceLabel, transitionPromptSourceClass,
    transitionTextModelPayload, transitionPromptDraftOf,
    analyzeTransitionItem, saveTransitionPromptItem, regenerateTransitionWithPrompt,
    // 参考图
    transitionUploadedFrameUrl, transitionDetailEffectiveFrameUrl, transitionReferenceUrls,
    transitionReferenceLimit, transitionReferenceAllowed, transitionRefCountLabel,
    saveTransitionReferences, uploadTransitionSlotImage, resetTransitionSlot,
    addTransitionReferences, removeTransitionReference,
    // 合并
    mergeDialogBoundaries, mergeDialogReadyCount, mergeDialogSelectedCount,
    openMergeDialog, confirmMerge, doMerge, deleteMerge, mergeDownloadName,
    startMergePolling, stopMergePolling,
  }
}
