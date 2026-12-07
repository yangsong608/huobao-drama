<template>
  <div class="ed-workbench">
    <EditTopBar
      :state="topState"
      :episode-label="episodeLabel"
      :save-status="saveStatus"
      :dirty="dirty"
      :can-undo="canUndo"
      :can-redo="canRedo"
      :can-edit="canEdit"
      :legacy="Boolean(topState.legacy_project)"
      :rough-cut-busy="roughCutBusy"
      :subtitle-busy="subtitleBusy"
      @back="$emit('back')"
      @undo="undo"
      @redo="redo"
      @save="saveImmediately"
      @discard="discardDraft"
      @open-revisions="openRevisions"
      @rough-cut="runRoughCut"
      @suggest-subtitles="runSubtitleSuggest"
      @open-export="openExportDialog"
      @shortcuts="openShortcuts"
      @toggle-media="onToggleMedia"
      @toggle-inspector="onToggleInspector"
      @toggle-subtitles="onToggleSubtitles"
    />

    <div v-if="saveStatus === 'error'" class="ed-banner is-error">
      <span>{{ saveError || t('edit.saveFailed') }}</span>
      <button type="button" @click="saveImmediately">{{ t('edit.saveRetry') }}</button>
    </div>
    <div v-if="recovery && canEdit" class="ed-banner is-warning">
      <span>{{ t('edit.recoveryHint', { time: formatWhen(recovery.savedAt) }) }}</span>
      <button type="button" @click="useRecovery">{{ t('edit.recoveryAccept') }}</button>
      <button class="is-muted" type="button" @click="dismissRecovery">{{ t('edit.recoveryDismiss') }}</button>
    </div>
    <div v-if="timelineMessage" class="ed-banner is-info">
      <span>{{ timelineMessage }}</span>
      <button class="is-muted" type="button" @click="clearMessage">×</button>
    </div>

    <!-- 抽屉遮罩：仅窄屏抽屉打开时出现，点击关闭；不销毁预览与时间线 -->
    <div v-if="isCompact && drawer" class="ed-mobile-drawer-mask" @click="closeDrawer"></div>

    <div
      class="ed-main"
      :class="{
        'is-empty': !plan.clips.length,
        'is-media-open': mediaOpen,
        'is-drawer-media': mediaDrawerOpen,
        'is-inspector-hidden': inspectorHidden,
      }"
    >
      <EditSidebar
        class="ed-media-slot"
        :films="films"
        :loading="filmsLoading"
        :current-film-id="currentFilmId"
        :active-film-id="activeFilmId"
        :can-edit="canEdit"
        :drawer="mediaDrawerOpen"
        @close="closeDrawer"
        @open="switchFilm"
        @refresh="loadFilms"
        @rename="renameFilm"
        @remove="removeFilm"
        @set-current="setCurrentFilm"
        @open-mix="openFilmInMix"
        @open-exports="openExports"
        @new-concat="goNewConcat"
      />

      <section class="ed-stage">
        <EditEmptyState
          v-if="!plan.clips.length"
          :readonly="!canEdit"
          :rough-cut-available="topState.rough_cut_available"
          :busy="actionBusy"
          @rough-cut="runRoughCut"
          @back="$emit('back')"
        />
        <template v-else>
          <EditPreview
            ref="previewRef"
            :src="previewSrc"
            :poster="poster"
            :plan="plan"
            :active-clip-id="previewClipId"
            :clip-key="clipKey"
            :source-ms="sourceMs"
            :current-ms="currentMs"
            :duration-ms="layout.duration_ms"
            :fps="plan.project.fps"
            :playing="playing"
            :audio-mode="audioMode"
            :audio-banner="audioBanner"
            :playback-rate="playbackRate"
            :preview-speed="previewSpeed"
            :clip-filter="previewFilterCss"
            :clip-transform="previewTransformCss"
            :volume="previewVolume"
            :layout="layout"
            :selected-cue-id="selectedCueId"
            :selected-overlay-id="selectedOverlayId"
            :show-safe-area="showSafeArea"
            @toggle="togglePlayback"
            @seek="seek"
            @step="stepFrame"
            @ended="onClipEnded"
            @error="onPreviewError"
            @select-cue="selectCue"
            @select-overlay="selectOverlay"
            @speed-set="setPreviewSpeed"
          />
          <EditTimeline
            ref="timelineRef"
            :plan="plan"
            :layout="layout"
            :current-ms="currentMs"
            :selected-clip-id="selectedClipId"
            :selected-cue-id="selectedCueId"
            :selected-overlay-id="selectedOverlayId"
            :readonly="!canEdit"
            :audio-mode="audioMode === 'mix' ? 'video' : audioMode"
            :show-subtitles="showSubtitles"
            :episode-id="state.episode_id"
            @seek="seek"
            @select-clip="selectClip"
            @select-cue="selectCue"
            @select-overlay="selectOverlay"
            @move-overlay="moveOverlayTo"
            @trim-overlay="trimOverlayTo"
            @remove-overlay="removeOverlayById"
            @overlay-insert="onOverlayInsert"
            @move-clip="moveClipTo"
            @trim-clip="trimClip"
            @split-clip="splitAt"
            @move-cue="moveCueTo"
            @remove-transition="removeTransitionById"
            @open-transition-picker="openTransitionPickerAt"
            @frame-op="onFrameOp"
            @cue-op="onCueOp"
            @toggle-subtitles="showSubtitles = !showSubtitles"
            @fit-view="fitView"
            @open-subtitles="onOpenSubtitles"
            @remove-clip="removeClipById"
            @duplicate-clip="duplicateClipById"
            @add-marker="addMarkerAt"
            @delete-marker="deleteMarkerById"
            @close-gaps="closeAllGaps"
            @clip-volume="setClipVolumeById"
          />
        </template>
      </section>

      <EditClipInspector
        v-if="plan.clips.length"
        :class="{ 'is-landscape': isLandscape }"
        :plan="plan"
        :layout="layout"
        :clip-id="selectedClipId"
        :placement="selectedPlacement"
        :state="inspectorState"
        :current-ms="currentMs"
        :readonly="!canEdit"
        :cue="selectedCue"
        :overlay="selectedOverlay"
        :drawer="inspectorDrawerOpen"
        @close="closeDrawer"
        @trim-start="trimSelectedStart"
        @trim-end="trimSelectedEnd"
        @speed="setSelectedSpeed"
        @gap="setSelectedGap"
        @fades="setSelectedFades"
        @split="splitAt"
        @remove="removeSelected"
        @cue-update="updateSelectedCue"
        @cue-apply-all="applyAllAppearance"
        @cue-set-default="setDefaultAppearance"
        @cue-delete="deleteSelectedCue"
        @cue-split="splitSelectedCue"
        @cue-merge-next="mergeSelectedCueNext"
        @cue-align-start="alignCueStart"
        @cue-align-end="alignCueEnd"
        @cue-follow="toggleCueFollow"
        @transition-set="setSelectedTransition"
        @transition-remove="removeSelectedTransition"
        @open-transition-picker="openTransitionPickerAt"
        @transform-set="setSelectedTransform"
        @filter-set="setSelectedFilter"
        @volume-set="setSelectedVolume"
        @audio-fades="setSelectedAudioFades"
        @project-audio-fades="setProjectFades"
        @pitch-set="setSelectedPitch"
        @effect-set="setSelectedAudioEffect"
        @overlay-time="setSelectedOverlayTime"
        @overlay-align-start="alignOverlayStart"
        @overlay-align-end="alignOverlayEnd"
        @overlay-transform="setSelectedOverlayTransform"
        @overlay-opacity="setSelectedOverlayOpacity"
        @overlay-fades="setSelectedOverlayFades"
        @overlay-text="setSelectedOverlayText"
        @overlay-remove="removeSelectedOverlay"
      />
    </div>

    <!-- 字幕覆盖层渲染在 EditPreview 内部（EditSubtitleOverlay），此处只负责状态与安全区开关 -->
    <EditSubtitleList
      :open="isCompact ? subtitlesDrawerOpen : subtitlesOpen"
      :cues="plan.subtitles"
      :selected-cue-id="selectedCueId"
      @close="closeSubtitleList"
      @select="selectCueFromList"
      @add="addCueAtPlayheadCmd"
    />

    <EditRevisionsDrawer
      :open="revisionsOpen"
      :revisions="revisions"
      :loading="revisionsLoading"
      :draft-dirty="dirty"
      :can-edit="canEdit"
      @close="revisionsOpen = false"
      @refresh="loadRevisions"
      @create="createRevision"
      @restore="restoreSelectedRevision"
    />

    <EditConflictDialog
      :conflict="conflict"
      :loading="conflictBusy"
      @reload="reloadFromConflict"
      @overwrite="overwriteConflict"
      @copy="copyConflict"
    />

    <!-- 素材插入选择器：图片与视频都从素材库挑选，插入点由打开时的播放头决定 -->
    <EditImagePicker
      :open="imagePickerOpen"
      :episode-id="Number(props.state.episode_id)"
      :project-id="stateProjectId"
      @close="imagePickerOpen = false; pendingOverlayKind = ''"
      @insert="insertImage"
    />
    <EditVideoPicker
      :open="videoPickerOpen"
      :episode-id="Number(props.state.episode_id)"
      :project-id="stateProjectId"
      @close="videoPickerOpen = false; pendingOverlayKind = ''"
      @insert="insertVideo"
    />

    <!-- 转场库：分类卡片 + 悬停演示 + 时长档；目标交界在打开时确定，blocked 时仅展示原因 -->
    <EditTransitionPicker
      :open="transitionPickerOpen"
      :current-type="transitionPickerCurrent?.type ?? ''"
      :duration-ms="transitionPickerCurrent?.durationMs ?? DEFAULT_TRANSITION_MS"
      :blocked="transitionPickerBlocked"
      @close="transitionPickerOpen = false"
      @apply="applyPickedTransition"
    />

    <!-- 剪辑导出确认：只读展示降级清单，导出以保存后的服务端计划为准 -->
    <EditExportDialog
      :open="exportOpen"
      :episode-id="Number(props.state.episode_id)"
      :project-id="stateProjectId"
      :version="version"
      :plan="plan"
      :can-edit="canEdit"
      @close="exportOpen = false"
      @started="onExportStarted"
      @exported="onExported"
    />

    <div v-if="shortcutsOpen" class="ed-modal-mask" @click.self="closeShortcuts">
      <section
        ref="shortcutsDialog"
        class="ed-shortcuts"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-shortcuts-title"
        @keydown="onShortcutsKeydown"
      >
        <header>
          <b id="edit-shortcuts-title">{{ t('edit.shortcutsTitle') }}</b>
          <button ref="shortcutsClose" type="button" :aria-label="t('common.close')" @click="closeShortcuts">×</button>
        </header>
        <dl>
          <div><dt>Space</dt><dd>{{ t('edit.shortcutPlay') }}</dd></div>
          <div><dt>← / →</dt><dd>{{ t('edit.shortcutStep') }}</dd></div>
          <div><dt>⌘/Ctrl+Z</dt><dd>{{ t('edit.shortcutUndo') }}</dd></div>
          <div><dt>⌘/Ctrl+S</dt><dd>{{ t('edit.shortcutSave') }}</dd></div>
          <div><dt>S</dt><dd>{{ t('edit.shortcutSplit') }}</dd></div>
          <div><dt>Delete</dt><dd>{{ t('edit.shortcutDelete') }}</dd></div>
          <div><dt>Home / End</dt><dd>{{ t('edit.shortcutHomeEnd') }}</dd></div>
          <div><dt>Esc</dt><dd>{{ t('edit.shortcutEscape') }}</dd></div>
        </dl>
      </section>
    </div>
  </div>
</template>

<script setup>
import { toRaw } from 'vue'
import { useI18n } from 'vue-i18n'
import EditTopBar from '~/components/edit/EditTopBar.vue'
import EditPreview from '~/components/edit/EditPreview.vue'
import EditSidebar from '~/components/edit/EditSidebar.vue'
import EditTimeline from '~/components/edit/EditTimeline.vue'
import EditClipInspector from '~/components/edit/EditClipInspector.vue'
import EditSubtitleList from '~/components/edit/EditSubtitleList.vue'
import EditEmptyState from '~/components/edit/EditEmptyState.vue'
import EditRevisionsDrawer from '~/components/edit/EditRevisionsDrawer.vue'
import EditConflictDialog from '~/components/edit/EditConflictDialog.vue'
import EditImagePicker from '~/components/edit/EditImagePicker.vue'
import EditVideoPicker from '~/components/edit/EditVideoPicker.vue'
import EditTransitionPicker from '~/components/edit/EditTransitionPicker.vue'
import EditExportDialog from '~/components/edit/EditExportDialog.vue'
import { editAPI, filmAPI } from '~/composables/useApi'
import { DEFAULT_TRANSITION_MS } from '~/utils/edit-transition-types'
import { useEditClock } from '~/composables/useEditClock'
import { useEditPlan } from '~/composables/useEditPlan'
import { useViewport } from '~/composables/useViewport'
import { useOverlayHistory } from '~/composables/useOverlayHistory'
import { isDrawerOpen, nextDrawer } from '~/utils/edit-panel'
import {
  addCueAtPlayhead,
  applyAppearanceToAll,
  addMarker,
  closeGaps,
  createCommandId,
  deleteCue,
  deleteMarker,
  duplicateClip,
  mergeCueWithNext,
  moveClip,
  moveCue,
  removeClip,
  removeTransition,
  setClipAudioEffect,
  setClipAudioFades,
  setClipFades,
  setClipFilter,
  setClipGap,
  setClipPitch,
  setClipSpeed,
  setClipVolume,
  setCueAppearance,
  setCueFollow,
  setCueText,
  setCueTime,
  setProjectAudioFades,
  setSubtitleProjectDefaults,
  setTransform,
  setTransition,
  splitClip,
  splitCueAt,
  trimClipEnd,
  trimClipStart,
} from '~/utils/edit-commands'
import { insertImageClip, insertVideoClip, rippleDeleteFrame } from '~/utils/edit-frame-commands'
import {
  createImageOverlay,
  createTextOverlay,
  createVideoOverlay,
  moveOverlay,
  removeOverlay,
  setOverlayFades,
  setOverlayOpacity,
  setOverlayText,
  setOverlayTransform,
  trimOverlay,
} from '~/utils/edit-overlay-commands'
import { cssFilterFor, cssTransformFor } from '~/utils/edit-filter-presets'
import { activeClipIndex, sourceTimeAt } from '~/utils/edit-layout'
import { framesToMs, msToFrames } from '~/utils/edit-timecode'
import { mediaUrl } from '~/utils/edit-plan'

const props = defineProps({
  state: { type: Object, required: true },
  episodeLabel: { type: String, default: '' },
})
const emit = defineEmits(['back', 'open-film'])
const route = useRoute()
const { t } = useI18n()

// props.state 是页面 ref 解包后的深层代理，useEditPlan 内部 structuredClone 会抛 DataCloneError，
// 因此初始快照走 toRaw；模板仍读 props.state 保持响应性。
const {
  plan,
  layout,
  hashes,
  version,
  dirty,
  canEdit,
  saveStatus,
  saveError,
  conflict,
  recovery,
  issues,
  canUndo,
  canRedo,
  applyCommand,
  applyExternalPlan,
  undo,
  redo,
  saveNow,
  reload,
  discard,
  createVersion,
  restoreRevision,
  resolveConflict,
  acceptRecovery,
  dismissRecovery,
  retrySave,
} = useEditPlan(toRaw(props.state))

// 左侧成片列表：一次性拉取，操作后刷新；currentFilmId 用于禁用删除当前成片。
const films = ref([])
const filmsLoading = ref(false)
const currentFilmId = computed(() => Number(films.value.find((f) => f.is_current)?.id)
  || Number(topState.value?.films?.find((f) => f.is_current)?.id)
  || Number(topState.value?.project?.source_merge_id) || 0)
const activeFilmId = computed(() => Number(topState.value?.project?.source_merge_id) || 0)

async function loadFilms() {
  filmsLoading.value = true
  try {
    films.value = (await filmAPI.list(props.state.episode_id)).films ?? []
  } catch {
    films.value = []
  } finally {
    filmsLoading.value = false
  }
}

async function switchFilm(film) {
  if (Number(film?.id) === activeFilmId.value) return
  if (dirty.value) {
    await saveNow()
    if (saveStatus.value === 'error' || saveStatus.value === 'conflict') {
      timelineMessage.value = t('edit.saveBeforeSwitch')
      return
    }
  }
  emit('open-film', film.id)
}

async function renameFilm(film, title) {
  try {
    await filmAPI.rename(film.id, title)
    await loadFilms()
  } catch (cause) {
    timelineMessage.value = cause instanceof Error ? cause.message : t('edit.openFailed')
  }
}

async function removeFilm(film) {
  try {
    await filmAPI.remove(film.id)
    await loadFilms()
  } catch (cause) {
    timelineMessage.value = cause instanceof Error ? cause.message : t('edit.openFailed')
  }
}

async function setCurrentFilm(film) {
  try {
    await filmAPI.setCurrent(props.state.episode_id, film.id)
    await loadFilms()
  } catch (cause) {
    timelineMessage.value = cause instanceof Error ? cause.message : t('edit.openFailed')
  }
}

// 成片在混音工作台打开：配音/混音路由与剪辑页同级，直接回剧集页带参数。
function openFilmInMix(film) {
  navigateTo({
    path: route.path.replace(/\/edit$/, ''),
    query: { panel: 'dubbing', step: '3', film: String(film.id) },
  })
}

// 回剧集页拼接导出条，新建拼接成片 / 查看导出记录（episode 页 export 阶段 = 成片列表 + 导出记录）。
function goEpisodeExports() {
  navigateTo({ path: route.path.replace(/\/edit$/, ''), query: { panel: 'export' } })
}
const goNewConcat = goEpisodeExports
const openExports = goEpisodeExports

const previewRef = ref(null)
const timelineRef = ref(null)
const currentMs = ref(0)
const playing = ref(false)
const selection = ref(null)
const mediaOpen = ref(true)
const shortcutsOpen = ref(false)
const shortcutsDialog = ref(null)
const shortcutsClose = ref(null)
const shortcutsReturnFocus = ref(null)
watch(shortcutsOpen, async (open) => {
  await nextTick()
  if (open) {
    shortcutsClose.value?.focus()
    return
  }
  const canRestore = shortcutsReturnFocus.value?.isConnected
    && shortcutsReturnFocus.value.getClientRects().length
  const target = canRestore
    ? shortcutsReturnFocus.value
    : isCompact.value ? document.querySelector('.ed-more-btn') : document.querySelector('.ed-icon-shortcuts')
  target?.focus()
})
const timelineMessage = ref('')
const roughCutBusy = ref(false)
const subtitleBusy = ref(false)
const revisionsOpen = ref(false)
const revisions = ref([])
const revisionsLoading = ref(false)
const revisionBusy = ref(false)
const conflictBusy = ref(false)
// 素材插入 UI：图片/视频选择器与导出确认弹窗。
const imagePickerOpen = ref(false)
const videoPickerOpen = ref(false)
const pendingInsertAt = ref(null)
// 选择器复用：同一弹窗既服务主轨插入也服务叠加轨插入（「必须一套」），pendingOverlayKind 区分落点
const pendingOverlayKind = ref('')
const exportOpen = ref(false)
// 转场库弹窗：打开时锁定交界；交界不成立（无相邻段/有间隙）时仅展示原因
const transitionPickerOpen = ref(false)
const transitionPickerBoundary = ref(null)
const transitionPickerBlocked = ref('')
const stateProjectId = computed(() => Number(props.state.project?.id) || 0)

// 服务端派生字段（台词放置、素材告警、音频、混音状态、初剪可用性）只读：
// 编辑动作后在后台刷新，避免检查器/顶栏长期显示页面加载时的旧值。
const derived = ref({
  line_placements: props.state.line_placements ?? [],
  media_warnings: props.state.media_warnings ?? [],
  audio: props.state.audio,
  mix_status: props.state.mix_status,
  rough_cut_available: Boolean(props.state.rough_cut_available),
})
const topState = computed(() => ({ ...props.state, ...derived.value }))

let rafId = 0
let lastTick = 0
let messageTimer = 0
let derivedTimer = 0
let derivedSeq = 0

const selectedClipId = computed(() => (
  selection.value?.type === 'clip' ? selection.value.id : ''
))
const selectedCueId = computed(() => (
  selection.value?.type === 'cue' ? selection.value.id : ''
))
const selectedCue = computed(() => (
  plan.value.subtitles.find((cue) => cue.id === selectedCueId.value) ?? null
))
const selectedOverlayId = computed(() => (
  selection.value?.type === 'overlay' ? selection.value.id : ''
))
const selectedOverlay = computed(() => (
  plan.value.overlays?.find((overlay) => overlay.id === selectedOverlayId.value) ?? null
))
const showSafeArea = ref(false)
const subtitlesOpen = ref(false)

// ---- 窄屏抽屉（媒体 / 检查器 / 字幕）：三者互斥，历史层只有一层 ----
const { isTablet, isCompact, orientation } = useViewport()
const isLandscape = computed(() => orientation.value === 'landscape')
const drawer = ref(null)
const inspectorCollapsed = ref(false)
const mediaDrawerOpen = computed(() => isCompact.value && isDrawerOpen(drawer.value, 'media'))
const inspectorDrawerOpen = computed(() => isCompact.value && isDrawerOpen(drawer.value, 'inspector'))
const subtitlesDrawerOpen = computed(() => isCompact.value && isDrawerOpen(drawer.value, 'subtitles'))
// 检查器 901–1180 可折叠；≤900 交给抽屉；≥1181 保持常显
const inspectorHidden = computed(() => isTablet.value && !isCompact.value && inspectorCollapsed.value)

const drawerOverlay = useOverlayHistory(closeDrawer)

function closeDrawer() {
  drawer.value = null
  drawerOverlay.close()
}

function toggleDrawer(name) {
  const wasOpen = drawer.value !== null
  const next = nextDrawer(drawer.value, name)
  drawer.value = next
  if (next === null) drawerOverlay.close()
  else if (!wasOpen) drawerOverlay.open()
}

// 时间线「打开字幕」语义：同抽屉已开时保持不动，不误关
function openDrawer(name) {
  const wasOpen = drawer.value !== null
  drawer.value = name
  if (!wasOpen) drawerOverlay.open()
}

// 顶栏三个抽屉开关：≤900 用互斥抽屉；901–1180 沿用原行为/折叠；≥1181 不变
function onToggleMedia() {
  if (isCompact.value) toggleDrawer('media')
  else mediaOpen.value = !mediaOpen.value
}

function onToggleInspector() {
  if (isCompact.value) {
    toggleDrawer('inspector')
    return
  }
  if (isTablet.value) inspectorCollapsed.value = !inspectorCollapsed.value
}

function onToggleSubtitles() {
  if (isCompact.value) toggleDrawer('subtitles')
  else subtitlesOpen.value = !subtitlesOpen.value
}

function onOpenSubtitles() {
  if (isCompact.value) openDrawer('subtitles')
  else subtitlesOpen.value = true
}

function closeSubtitleList() {
  if (isCompact.value) closeDrawer()
  else subtitlesOpen.value = false
}

// 回到宽屏时清掉抽屉态与历史层，避免遗留已失效的返回标记
watch(isCompact, (compact) => {
  if (!compact && drawer.value !== null) closeDrawer()
})
// 字幕轨显示状态：默认显示，工具栏「字幕 ▾ → 显示/隐藏字幕轨」切换（与 EditTimeline 的 prop 默认一致）
const showSubtitles = ref(true)
const actionBusy = computed(() => roughCutBusy.value || subtitleBusy.value)
// 音频模式基于服务端 state.audio（§6.9）：mix=混音成片音轨 / video=源原声参考 / none=静音预览
const audioMode = computed(() => {
  const mode = String(derived.value.audio?.mode || '')
  return mode === 'mix' || mode === 'video' ? mode : 'none'
})
// 回退横幅：混音过期回放原声 / 完全无音轨，其余（含混音对齐）不提示
const audioBanner = computed(() => {
  const audio = derived.value.audio
  if (audio?.mode === 'video' && audio.reference_only) return t('edit.audioBannerStale')
  if (audio?.mode === 'none') return t('edit.audioBannerNone')
  return ''
})

// 播放时钟（§6.9）：mode='mix' 时 WebAudio 音频是主时钟，视频每帧对齐（漂移 >120ms 才 seek）；
// mode='video'/'none' 保持视频即时钟，不走 WebAudio。
const clock = useEditClock({
  audioUrl: () => mediaUrl(derived.value.audio?.url || ''),
  playing: () => playing.value,
})

const activeLayoutClip = computed(() => {
  const index = activeClipIndex(layout.value, currentMs.value)
  const item = layout.value.clips[index]
  if (!item) return null
  return currentMs.value >= item.timeline_start_ms && currentMs.value < item.timeline_end_ms
    ? item
    : null
})
const activeClipId = computed(() => activeLayoutClip.value?.clip_id ?? '')
const activeClip = computed(() => (
  plan.value.clips.find((clip) => clip.id === activeClipId.value) ?? null
))
// 播放头停在成片末尾时保留最后一帧，而不是清空预览；编辑语义仍以 activeClip 为准。
const previewClip = computed(() => {
  if (activeClip.value) return activeClip.value
  const end = Math.max(0, Number(layout.value.duration_ms) || 0)
  if (!plan.value.clips.length || end <= 0 || currentMs.value < end) return null
  return plan.value.clips[plan.value.clips.length - 1] ?? null
})
const previewClipId = computed(() => previewClip.value?.id ?? '')
const sourceMs = computed(() => {
  if (activeClip.value) return sourceTimeAt(plan.value, layout.value, currentMs.value)
  return previewClip.value ? Math.max(0, Number(previewClip.value.sourceOutMs) || 0) : 0
})
// 预览倍速与片段变速叠加：实际播放速率夹取到浏览器/导出支持的 0.25–4×
const previewSpeed = ref(1)
const playbackRate = computed(() => {
  const clipSpeed = Number((activeClip.value ?? previewClip.value)?.speed) || 1
  return Math.min(4, Math.max(0.25, clipSpeed * previewSpeed.value))
})
// 预览画面的滤镜/画面调整 CSS 近似与音量（音量预览上限 1，导出上限 2）
const previewFilterCss = computed(() => {
  const clip = previewClip.value
  return clip?.filter && clip.filter.preset !== 'none'
    ? cssFilterFor(clip.filter.preset, clip.filter.intensity)
    : ''
})
const previewTransformCss = computed(() => cssTransformFor(previewClip.value?.transform ?? null))
const previewVolume = computed(() => {
  const volume = Number(previewClip.value?.volume)
  return Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
})
const previewSrc = computed(() => mediaUrl(previewClip.value?.source?.url || ''))
const poster = computed(() => mediaUrl(previewClip.value?.source?.thumbnailUrl || ''))
const clipKey = computed(() => {
  const clip = previewClip.value
  return clip
    ? `${clip.id}:${clip.source?.url || ''}:${clip.sourceInMs}`
    : ''
})

const selectedPlacement = computed(() => {
  if (!selectedClipId.value) return null
  return (derived.value.line_placements ?? []).find(
    (item) => item.clip_id === selectedClipId.value,
  ) ?? null
})

const inspectorState = computed(() => ({
  ...props.state,
  ...derived.value,
  plan: plan.value,
  layout: layout.value,
  hashes: hashes.value,
}))

function formatWhen(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function notify(message) {
  timelineMessage.value = message
  clearTimeout(messageTimer)
  messageTimer = setTimeout(() => {
    timelineMessage.value = ''
  }, 5000)
}

function onPreviewError() {
  if (!previewSrc.value) return
  notify(t('edit.previewFailed'))
}

function clearMessage() {
  clearTimeout(messageTimer)
  timelineMessage.value = ''
}

async function refreshDerived() {
  if (!props.state.episode_id) return
  const seq = ++derivedSeq
  try {
    // 指定工程刷新派生数据，避免后台刷新把其他工程的台词放置/混音状态混进来。
    const fresh = await editAPI.get(props.state.episode_id, props.state.project?.id || undefined)
    if (seq !== derivedSeq) return
    derived.value = {
      line_placements: fresh.line_placements ?? [],
      media_warnings: fresh.media_warnings ?? [],
      audio: fresh.audio ?? props.state.audio,
      mix_status: fresh.mix_status ?? props.state.mix_status,
      rough_cut_available: Boolean(fresh.rough_cut_available),
    }
  } catch {
    // 后台刷新失败保留旧值，不打断编辑，也不进入保存错误状态。
  }
}

function scheduleDerivedRefresh() {
  clearTimeout(derivedTimer)
  derivedTimer = setTimeout(() => { void refreshDerived() }, 400)
}

function clampCurrentTime() {
  const end = Math.max(0, Number(layout.value.duration_ms) || 0)
  if (currentMs.value > end) currentMs.value = end
}

function seek(ms) {
  const end = Math.max(0, Number(layout.value.duration_ms) || 0)
  const value = Math.max(0, Math.min(end, Math.round(Number(ms) || 0)))
  currentMs.value = value
  if (audioMode.value === 'mix') clock.seek(value)
  const index = activeClipIndex(layout.value, value)
  const item = layout.value.clips[index]
  if (item && value >= item.timeline_start_ms && value < item.timeline_end_ms) {
    previewRef.value?.seek(sourceTimeAt(plan.value, layout.value, value))
  }
}

function playFromCurrent() {
  if (!plan.value.clips.length || playing.value) return
  // 单片段从末尾重播时 src/clipKey 不变，不会触发预览重载，必须显式回到片头。
  if (currentMs.value >= Math.max(0, layout.value.duration_ms - 1)) seek(0)
  playing.value = true
  lastTick = 0
  if (audioMode.value === 'mix') void clock.start(currentMs.value)
  cancelAnimationFrame(rafId)
  rafId = requestAnimationFrame(tick)
}

function tick(now) {
  if (!playing.value) return
  if (!lastTick) lastTick = now
  const delta = Math.min(250, Math.max(0, now - lastTick))
  lastTick = now
  const end = Math.max(0, Number(layout.value.duration_ms) || 0)
  // 混音对齐：WebAudio 音频是主时钟；音源结束（running=false）或未就绪时回退视频即时钟
  const clockIsMaster = audioMode.value === 'mix' && clock.mode.value === 'mix' && clock.running.value
  if (clockIsMaster) {
    currentMs.value = Math.min(end, clock.audioMs())
  } else {
    currentMs.value = Math.min(end, currentMs.value + delta)
  }
  clock.syncVideo(
    previewRef.value?.video ?? null,
    (ms) => sourceTimeAt(plan.value, layout.value, ms),
  )
  if (currentMs.value >= end) {
    pausePlayback()
    return
  }
  rafId = requestAnimationFrame(tick)
}

function pausePlayback() {
  playing.value = false
  cancelAnimationFrame(rafId)
  clock.stop()
  previewRef.value?.pause()
  // 暂停后把视频拉回时钟位置，消除 rAF 与视频播放之间的漂移。
  if (activeClip.value) previewRef.value?.seek(sourceMs.value)
}

function togglePlayback() {
  if (playing.value) pausePlayback()
  else playFromCurrent()
}

function stepFrame(direction) {
  pausePlayback()
  const fps = Number(plan.value.project.fps) || 30
  const frame = msToFrames(currentMs.value, fps) + (Number(direction) >= 0 ? 1 : -1)
  seek(framesToMs(Math.max(0, frame), fps))
}

function onClipEnded() {
  const item = activeLayoutClip.value
  if (playing.value && item && currentMs.value < item.timeline_end_ms) {
    currentMs.value = item.timeline_end_ms
  }
}

function selectClip(clipId) {
  selection.value = clipId ? { type: 'clip', id: clipId } : null
}

function selectCue(cueId) {
  selection.value = cueId ? { type: 'cue', id: cueId } : null
}

function selectOverlay(overlayId) {
  selection.value = overlayId ? { type: 'overlay', id: overlayId } : null
  // 选中即把播放头带到窗口起点，预览立刻能看到叠加内容（与字幕选中行为一致）
  const overlay = plan.value.overlays?.find((item) => item.id === overlayId)
  if (overlay) seek(Math.round(overlay.startMs))
}

// 命令工厂必须由 applyCommand 代入 toRaw 计划：Task 9 的命令内部 structuredClone，
// 直接传 plan.value（深层代理）会抛 DataCloneError。
function runCommand(factory, options = {}) {
  if (!canEdit.value) return false
  let result = null
  const ok = applyCommand((value) => {
    result = factory(value)
    return result
  })
  if (!ok) {
    const issue = result?.issues?.find((item) => item.severity === 'error')
    if (issue) notify(issue.message)
    return false
  }
  const warned = result?.issues?.find((item) => item.severity === 'warning')
  if (warned) notify(warned.message)
  if (
    options.selectFocus !== false
    && result.focusClipId
    && selection.value?.type === 'clip'
  ) {
    selection.value = { type: 'clip', id: result.focusClipId }
  }
  clampCurrentTime()
  return true
}

function moveClipTo(payload) {
  const index = plan.value.clips.findIndex((clip) => clip.id === payload.clipId)
  if (index === payload.targetIndex) return
  runCommand((value) => moveClip(value, payload.clipId, payload.targetIndex))
}

function trimClip(payload) {
  const factory = payload.edge === 'start'
    ? (value) => trimClipStart(value, payload.clipId, payload.deltaMs, { ripple: true })
    : (value) => trimClipEnd(value, payload.clipId, payload.deltaMs, { ripple: true })
  runCommand(factory)
}

function moveCueTo(payload) {
  runCommand(
    (value) => moveCue(value, payload.cueId, payload.startMs),
    { selectFocus: false },
  )
}

function splitAt(payload) {
  if (!canEdit.value) return
  const clipId = typeof payload === 'object' && payload ? payload.clipId : selectedClipId.value
  const atMs = typeof payload === 'object' && payload ? payload.atMs : Number(payload)
  if (!clipId || !Number.isFinite(atMs)) return
  const secondId = createCommandId('clp')
  const ok = runCommand((value) => splitClip(value, clipId, atMs, secondId))
  if (ok) selection.value = { type: 'clip', id: secondId }
}

function splitAtPlayhead() {
  if (!canEdit.value) return
  const item = activeLayoutClip.value
  const clip = activeClip.value
  if (!item || !clip) return
  const offset = currentMs.value - item.timeline_start_ms
  // 与 splitClip 的最短片段口径一致（3 秒按帧率折算），避免界面放行后命令拒绝
  const minMs = Math.ceil(3000 / Math.max(1, Number(plan.value.project.fps) || 30))
  if (offset < minMs || item.timeline_end_ms - currentMs.value < minMs) return
  splitAt({ clipId: clip.id, atMs: offset })
}

function removeTransitionById(transitionId) {
  runCommand(
    (value) => removeTransition(value, transitionId),
    { selectFocus: false },
  )
}

function applyTransition(payload) {
  if (!payload?.fromClipId || !payload?.toClipId) return
  runCommand(
    (value) => setTransition(value, payload.fromClipId, payload.toClipId, {
      type: payload.type,
      durationMs: payload.durationMs,
    }),
    { selectFocus: false },
  )
}

function selectedBoundary() {
  const index = plan.value.clips.findIndex((clip) => clip.id === selectedClipId.value)
  if (index < 0) return null
  return { from: plan.value.clips[index], to: plan.value.clips[index + 1] ?? null }
}

// ---- 转场库弹窗（EditTimeline 工具栏/转场块、检查器共用一个入口） ----
function boundaryTransitionAt(boundary) {
  if (!boundary) return null
  return plan.value.transitions.find(
    (item) => item.fromClipId === boundary.fromClipId && item.toClipId === boundary.toClipId,
  ) ?? null
}

const transitionPickerCurrent = computed(() => boundaryTransitionAt(transitionPickerBoundary.value))

function openTransitionPickerAt(payload) {
  if (!canEdit.value) return
  const fromId = payload?.fromClipId || selectedClipId.value || ''
  const index = plan.value.clips.findIndex((clip) => clip.id === fromId)
  const to = index >= 0 ? plan.value.clips[index + 1] ?? null : null
  transitionPickerBoundary.value = fromId && to
    ? { fromClipId: fromId, toClipId: to.id }
    : null
  transitionPickerBlocked.value = !fromId || !to
    ? t('edit.transitionNeedNext')
    : Number(to.gapBeforeMs) > 0
      ? t('edit.transitionGapHint')
      : ''
  transitionPickerOpen.value = true
}

function applyPickedTransition(payload) {
  const boundary = transitionPickerBoundary.value
  if (!boundary || transitionPickerBlocked.value) return
  applyTransition({ fromClipId: boundary.fromClipId, toClipId: boundary.toClipId, ...payload })
  transitionPickerOpen.value = false
}

function setSelectedTransition(payload) {
  const boundary = selectedBoundary()
  if (!boundary?.to) return
  applyTransition({ fromClipId: boundary.from.id, toClipId: boundary.to.id, ...payload })
}

function removeSelectedTransition() {
  const boundary = selectedBoundary()
  if (!boundary?.to) return
  const transition = plan.value.transitions.find(
    (item) => item.fromClipId === boundary.from.id && item.toClipId === boundary.to.id,
  )
  if (transition) removeTransitionById(transition.id)
}

// ---- 时间线帧操作 / 字幕块右键（EditTimeline frame-op / cue-op 事件，spec 6.8） ----
function fpsOfPlan(p) {
  return Number(p?.project?.fps) || 30
}

function onFrameOp({ kind, clipId, atMs }) {
  if (!canEdit.value) return
  if (kind === 'delete-frame') {
    // 帧级涟漪删除；片段过短时命令返回 FRAME_DELETE_TOO_SHORT，runCommand 会把错误原文提示出来
    runCommand((value) => rippleDeleteFrame(value, atMs, fpsOfPlan(value)), { selectFocus: false })
  } else if (kind === 'extend-1s') {
    extendClipByMs(clipId, 1000)
  } else if (kind === 'insert-image' || kind === 'insert-video') {
    // 插入素材：先记住插入点，打开对应选择器，选中后在 insertImage / insertVideo 里落命令
    pendingInsertAt.value = { atMs: Math.round(Number(atMs) || 0) }
    if (kind === 'insert-image') imagePickerOpen.value = true
    else videoPickerOpen.value = true
  }
}

// 图片选择器选中图片：主轨插入在记住的插入点落图片片段；叠加插入在播放头落图片叠加
function insertImage(img) {
  imagePickerOpen.value = false
  if (pendingOverlayKind.value === 'image') {
    pendingOverlayKind.value = ''
    const ok = runCommand(
      (value) => createImageOverlay(
        value,
        overlayAssetSource('image', img),
        Math.round(currentMs.value),
      ),
      { selectFocus: false },
    )
    if (ok) selection.value = { type: 'overlay', id: plan.value.overlays?.at(-1)?.id ?? '' }
    return
  }
  const at = pendingInsertAt.value || { atMs: Math.round(currentMs.value) }
  runCommand((value) => insertImageClip(
    value,
    at.atMs,
    fpsOfPlan(value),
    {
      url: img.url,
      width: img.width,
      height: img.height,
      fingerprint: img.fingerprint,
      label: img.label,
    },
    3000,
  ), { selectFocus: false })
}

// 视频选择器选中视频：主轨插入完整素材（先分割再插入）；叠加插入为静音画中画
function insertVideo(video) {
  videoPickerOpen.value = false
  const source = video?.source
  if (!source) {
    notify(t('edit.actionFailed'))
    return
  }
  if (pendingOverlayKind.value === 'video') {
    pendingOverlayKind.value = ''
    const ok = runCommand(
      (value) => createVideoOverlay(value, source, Math.round(currentMs.value)),
      { selectFocus: false },
    )
    if (ok) selection.value = { type: 'overlay', id: plan.value.overlays?.at(-1)?.id ?? '' }
    return
  }
  const at = pendingInsertAt.value || { atMs: Math.round(currentMs.value) }
  runCommand((value) => insertVideoClip(
    value,
    at.atMs,
    fpsOfPlan(value),
    source,
  ), { selectFocus: false })
}

// 导出完成：刷新左侧成片列表并提示（成片由后端投影进成片中心）
function onExportStarted(draftVersion) {
  if (Number.isSafeInteger(draftVersion)) version.value = draftVersion
}

function onExported() {
  void loadFilms()
  notify(t('edit.exportDone'))
  scheduleDerivedRefresh()
}

function extendClipByMs(clipId, deltaMs) {
  runCommand((value) => trimClipEnd(value, clipId, deltaMs, { ripple: false }))
}

function onCueOp({ kind, cueId }) {
  if (!canEdit.value) return
  if (kind === 'edit') {
    selection.value = { type: 'cue', id: cueId }
  } else if (kind === 'split') {
    runCommand((value) => splitCueAt(value, cueId, Math.round(currentMs.value)), { selectFocus: false })
  } else if (kind === 'merge-next') {
    runCommand((value) => mergeCueWithNext(value, cueId), { selectFocus: false })
  } else if (kind === 'delete') {
    runCommand((value) => deleteCue(value, cueId), { selectFocus: false })
  }
}

// ---- 叠加轨命令（时间线叠加轨 / 检查器 overlay 页 / 画中画菜单） ----
function onOverlayInsert(kind) {
  if (!canEdit.value) return
  if (kind === 'text') {
    const ok = runCommand(
      (value) => createTextOverlay(value, Math.round(currentMs.value), {
        text: t('edit.overlayDefaultText'),
      }),
      { selectFocus: false },
    )
    if (ok) selection.value = { type: 'overlay', id: plan.value.overlays?.at(-1)?.id ?? '' }
    return
  }
  // 视频/图片与主轨插入共用同一个选择器，落点由 pendingOverlayKind 决定
  pendingOverlayKind.value = kind
  if (kind === 'image') imagePickerOpen.value = true
  else videoPickerOpen.value = true
}

function overlayAssetSource(kind, payload) {
  if (kind === 'image') {
    return {
      kind: 'asset',
      id: payload.fingerprint,
      url: payload.url,
      durationMs: 0,
      width: payload.width,
      height: payload.height,
      fps: null,
      hasAudio: false,
      fingerprint: payload.fingerprint,
      label: payload.label,
    }
  }
  return payload.source
}

function moveOverlayTo(payload) {
  runCommand((value) => moveOverlay(value, payload.overlayId, payload.startMs), { selectFocus: false })
}

function trimOverlayTo(payload) {
  runCommand(
    (value) => trimOverlay(value, payload.overlayId, {
      startMs: payload.startMs,
      endMs: payload.endMs,
    }),
    { selectFocus: false },
  )
}

function removeOverlayById(overlayId) {
  if (!overlayId || !canEdit.value) return
  const ok = runCommand((value) => removeOverlay(value, overlayId), { selectFocus: false })
  if (ok && selection.value?.type === 'overlay' && selection.value.id === overlayId) {
    selection.value = null
  }
}

function removeSelectedOverlay() {
  if (!selectedOverlayId.value) return
  removeOverlayById(selectedOverlayId.value)
}

function setSelectedOverlayTime(patch) {
  if (!selectedOverlayId.value) return
  runCommand(
    (value) => trimOverlay(value, selectedOverlayId.value, {
      startMs: Math.round(patch.startMs),
      endMs: Math.round(patch.endMs),
    }),
    { selectFocus: false },
  )
}

function alignOverlayStart() {
  if (!selectedOverlayId.value) return
  runCommand(
    (value) => trimOverlay(value, selectedOverlayId.value, {
      startMs: Math.round(currentMs.value),
      endMs: Math.round(value.overlays.find((item) => item.id === selectedOverlayId.value)?.endMs ?? currentMs.value),
    }),
    { selectFocus: false },
  )
}

function alignOverlayEnd() {
  if (!selectedOverlayId.value) return
  runCommand(
    (value) => trimOverlay(value, selectedOverlayId.value, {
      startMs: Math.round(value.overlays.find((item) => item.id === selectedOverlayId.value)?.startMs ?? 0),
      endMs: Math.round(currentMs.value),
    }),
    { selectFocus: false },
  )
}

function setSelectedOverlayTransform(patch) {
  if (!selectedOverlayId.value) return
  runCommand((value) => setOverlayTransform(value, selectedOverlayId.value, patch), { selectFocus: false })
}

function setSelectedOverlayOpacity(opacity) {
  if (!selectedOverlayId.value) return
  runCommand((value) => setOverlayOpacity(value, selectedOverlayId.value, opacity), { selectFocus: false })
}

function setSelectedOverlayFades(patch) {
  if (!selectedOverlayId.value) return
  runCommand(
    (value) => setOverlayFades(value, selectedOverlayId.value, patch.inMs, patch.outMs),
    { selectFocus: false },
  )
}

function setSelectedOverlayText(patch) {
  if (!selectedOverlayId.value) return
  runCommand((value) => setOverlayText(value, selectedOverlayId.value, patch), { selectFocus: false })
}

function fitView() {
  timelineRef.value?.zoomToFit()
}

function removeClipById(clipId) {
  if (!clipId || !canEdit.value) return
  runCommand((value) => removeClip(value, clipId, { ripple: true }))
}

function duplicateClipById(clipId) {
  if (!clipId || !canEdit.value) return
  const newId = createCommandId('clp')
  const ok = runCommand((value) => duplicateClip(value, clipId, newId))
  if (ok) selection.value = { type: 'clip', id: newId }
}

function addMarkerAt(atMs) {
  if (!canEdit.value) return
  runCommand((value) => addMarker(value, {
    id: createCommandId('mk'),
    atMs: Math.max(0, Math.round(Number(atMs) || 0)),
  }), { selectFocus: false })
}

function deleteMarkerById(markerId) {
  if (!markerId || !canEdit.value) return
  runCommand((value) => deleteMarker(value, markerId), { selectFocus: false })
}

function closeAllGaps() {
  if (!canEdit.value) return
  runCommand((value) => closeGaps(value), { selectFocus: false })
}

function trimSelectedStart(deltaMs) {
  if (!selectedClipId.value) return
  runCommand((value) => trimClipStart(value, selectedClipId.value, deltaMs, { ripple: true }))
}

function trimSelectedEnd(deltaMs) {
  if (!selectedClipId.value) return
  runCommand((value) => trimClipEnd(value, selectedClipId.value, deltaMs, { ripple: true }))
}

function setSelectedSpeed(speed) {
  if (!selectedClipId.value) return
  runCommand((value) => setClipSpeed(value, selectedClipId.value, speed))
}

function setSelectedGap(gapMs) {
  if (!selectedClipId.value) return
  runCommand((value) => setClipGap(value, selectedClipId.value, gapMs))
}

function setSelectedFades(payload) {
  if (!selectedClipId.value) return
  runCommand(
    (value) => setClipFades(value, selectedClipId.value, payload.inMs, payload.outMs),
  )
}

function setPreviewSpeed(rate) {
  previewSpeed.value = Math.min(4, Math.max(0.25, Number(rate) || 1))
}

function setSelectedTransform(payload) {
  if (!selectedClipId.value) return
  runCommand((value) => setTransform(value, selectedClipId.value, payload))
}

function setSelectedFilter(payload) {
  if (!selectedClipId.value) return
  runCommand(
    (value) => setClipFilter(value, selectedClipId.value, payload.preset, payload.intensity),
  )
}

function setSelectedVolume(volume) {
  if (!selectedClipId.value) return
  runCommand((value) => setClipVolume(value, selectedClipId.value, volume))
}

// 时间线右键快捷静音/取消静音：按被点片段定位，不走选中态
function setClipVolumeById(payload) {
  const clipId = payload?.clipId
  if (!clipId) return
  runCommand((value) => setClipVolume(value, clipId, payload.volume))
}

function setSelectedAudioFades(payload) {
  if (!selectedClipId.value) return
  runCommand(
    (value) => setClipAudioFades(value, selectedClipId.value, payload.inMs, payload.outMs),
  )
}

function setProjectFades(payload) {
  runCommand((value) => setProjectAudioFades(value, payload.inMs, payload.outMs))
}

function setSelectedPitch(semitones) {
  if (!selectedClipId.value) return
  runCommand((value) => setClipPitch(value, selectedClipId.value, semitones))
}

function setSelectedAudioEffect(preset) {
  if (!selectedClipId.value) return
  runCommand((value) => setClipAudioEffect(value, selectedClipId.value, preset))
}

function removeSelected(payload = { ripple: true }) {
  if (!selectedClipId.value) return
  runCommand(
    (value) => removeClip(value, selectedClipId.value, { ripple: payload.ripple !== false }),
  )
}

function removeSelection() {
  const current = selection.value
  if (!current) return
  if (current.type === 'cue') {
    const ok = runCommand((value) => deleteCue(value, current.id), { selectFocus: false })
    if (ok) selection.value = null
    return
  }
  if (current.type === 'clip') {
    runCommand((value) => removeClip(value, current.id, { ripple: true }))
    return
  }
  if (current.type === 'overlay') {
    removeOverlayById(current.id)
  }
}

// ---- 字幕命令（检查器 cue 页 / 字幕抽屉） ----
function updateSelectedCue(patch) {
  if (!selectedCueId.value) return
  applyCommand((p) => {
    if (patch.text !== undefined) return setCueText(p, selectedCueId.value, patch.text)
    if (patch.appearance !== undefined) return setCueAppearance(p, selectedCueId.value, patch.appearance)
    return setCueTime(p, selectedCueId.value, patch)
  })
}

function applyAllAppearance(appearance) {
  runCommand((p) => applyAppearanceToAll(p, appearance), { selectFocus: false })
}

function setDefaultAppearance(appearance) {
  runCommand((p) => setSubtitleProjectDefaults(p, { appearance }), { selectFocus: false })
}

function deleteSelectedCue() {
  if (!selectedCueId.value) return
  const ok = runCommand((value) => deleteCue(value, selectedCueId.value), { selectFocus: false })
  if (ok) selection.value = null
}

function splitSelectedCue() {
  if (!selectedCueId.value) return
  runCommand(
    (value) => splitCueAt(value, selectedCueId.value, Math.round(currentMs.value)),
    { selectFocus: false },
  )
}

function mergeSelectedCueNext() {
  if (!selectedCueId.value) return
  runCommand((value) => mergeCueWithNext(value, selectedCueId.value), { selectFocus: false })
}

function alignCueStart() {
  if (!selectedCueId.value) return
  applyCommand((p) => setCueTime(p, selectedCueId.value, {
    startMs: Math.round(currentMs.value),
    endMs: Math.round(p.subtitles.find((cue) => cue.id === selectedCueId.value)?.endMs ?? currentMs.value),
  }))
}

function alignCueEnd() {
  if (!selectedCueId.value) return
  applyCommand((p) => setCueTime(p, selectedCueId.value, {
    startMs: Math.round(p.subtitles.find((cue) => cue.id === selectedCueId.value)?.startMs ?? 0),
    endMs: Math.round(currentMs.value),
  }))
}

function toggleCueFollow(value) {
  if (!selectedCueId.value) return
  runCommand((p) => setCueFollow(p, selectedCueId.value, Boolean(value)), { selectFocus: false })
}

function addCueAtPlayheadCmd() {
  if (!canEdit.value) return
  runCommand((p) => addCueAtPlayhead(p, currentMs.value, p.project), { selectFocus: false })
}

function selectCueFromList(cueId) {
  selectCue(cueId)
  const cue = plan.value.subtitles.find((item) => item.id === cueId)
  seek(cue?.startMs ?? currentMs.value)
}

function handleActionError(cause, fallbackKey) {
  if (cause?.code === 'EDIT_VERSION_CONFLICT') {
    conflict.value = cause.data
    saveStatus.value = 'conflict'
    return
  }
  notify(cause?.message || t(fallbackKey))
}

async function saveImmediately() {
  if (!canEdit.value || conflict.value) return
  if (saveStatus.value === 'error') retrySave()
  await saveNow()
}

async function runRoughCut() {
  if (!canEdit.value || actionBusy.value) return
  if (plan.value.clips.length && !window.confirm(t('edit.roughCutConfirm'))) return
  pausePlayback()
  roughCutBusy.value = true
  try {
    if (plan.value.clips.length) {
      await createVersion(t('edit.roughCutSnapshotNote'))
    } else {
      await saveNow()
    }
    // 冲突未解决时 base_version 已过期，绝不能带着陈旧版本发初剪请求。
    if (conflict.value) return
    const result = await editAPI.roughCut(props.state.episode_id, {
      mode: 'replace',
      plan: toRaw(plan.value),
      create_revision: false,
      base_version: version.value,
    })
    applyExternalPlan(result.plan, result.hashes)
    issues.value = result.issues
    selection.value = null
    currentMs.value = 0
    notify(t('edit.roughCutDone', {
      added: result.applied.added,
      skipped: result.applied.skipped,
    }))
    scheduleDerivedRefresh()
  } catch (cause) {
    handleActionError(cause, 'edit.roughCutFailed')
  } finally {
    roughCutBusy.value = false
  }
}

async function runSubtitleSuggest() {
  if (!canEdit.value || actionBusy.value) return
  subtitleBusy.value = true
  try {
    await saveNow()
    if (conflict.value) return
    const result = await editAPI.suggestSubtitles(props.state.episode_id, {
      mode: 'fill',
      plan: toRaw(plan.value),
    })
    applyExternalPlan(result.plan, result.hashes)
    issues.value = result.issues
    notify(t('edit.subtitleSuggested', {
      added: result.added,
      updated: result.updated,
    }))
    scheduleDerivedRefresh()
  } catch (cause) {
    handleActionError(cause, 'edit.subtitleSuggestFailed')
  } finally {
    subtitleBusy.value = false
  }
}

function openRevisions() {
  // 窄屏下版本抽屉要盖在顶部，先收起三抽屉（含历史层），避免叠层
  if (isCompact.value) closeDrawer()
  revisionsOpen.value = true
}

function openShortcuts() {
  if (isCompact.value) closeDrawer()
  shortcutsReturnFocus.value = document.activeElement
  shortcutsOpen.value = true
}

function closeShortcuts() {
  shortcutsOpen.value = false
}

function onShortcutsKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeShortcuts()
    return
  }
  if (event.key !== 'Tab') return
  event.preventDefault()
  shortcutsClose.value?.focus()
}

function openExportDialog() {
  if (isCompact.value) closeDrawer()
  exportOpen.value = true
}

async function loadRevisions() {
  revisionsLoading.value = true
  try {
    revisions.value = (await editAPI.revisions(
      props.state.episode_id,
      stateProjectId.value || undefined,
    )).items
  } catch (cause) {
    notify(cause?.message || t('edit.versionLoadFailed'))
  } finally {
    revisionsLoading.value = false
  }
}

async function createRevision(note) {
  if (!canEdit.value || revisionBusy.value) return
  revisionBusy.value = true
  try {
    const revision = await createVersion(note || t('edit.versionDefaultNote'))
    if (revision) notify(t('edit.versionCreated'))
    await loadRevisions()
    scheduleDerivedRefresh()
  } catch (cause) {
    handleActionError(cause, 'edit.createRevisionFailed')
  } finally {
    revisionBusy.value = false
  }
}

async function restoreSelectedRevision(revision) {
  if (!canEdit.value || !revision || revisionBusy.value) return
  if (!window.confirm(t('edit.restoreConfirm'))) return
  revisionBusy.value = true
  try {
    // 冲突时 restoreRevision 只标记冲突并正常返回，不能当成功处理。
    await restoreRevision(revision.id)
    if (conflict.value) return
    pausePlayback()
    currentMs.value = 0
    selection.value = null
    revisionsOpen.value = false
    notify(t('edit.versionRestored'))
    scheduleDerivedRefresh()
  } catch (cause) {
    handleActionError(cause, 'edit.restoreFailed')
  } finally {
    revisionBusy.value = false
  }
}

async function discardDraft() {
  if (!canEdit.value) return
  if (!window.confirm(t('edit.discardConfirm'))) return
  try {
    await discard()
    pausePlayback()
    currentMs.value = 0
    selection.value = null
    notify(t('edit.discarded'))
    scheduleDerivedRefresh()
  } catch (cause) {
    handleActionError(cause, 'edit.discardFailed')
  }
}

async function reloadFromConflict() {
  conflictBusy.value = true
  try {
    await reload()
    pausePlayback()
    currentMs.value = 0
    selection.value = null
    notify(t('edit.conflictReloaded'))
    scheduleDerivedRefresh()
  } catch (cause) {
    notify(cause?.message || t('edit.conflictLoadFailed'))
  } finally {
    conflictBusy.value = false
  }
}

async function overwriteConflict() {
  conflictBusy.value = true
  try {
    await resolveConflict('overwrite')
    notify(t('edit.conflictOverwritten'))
    scheduleDerivedRefresh()
  } catch (cause) {
    notify(cause?.message || t('edit.conflictLoadFailed'))
  } finally {
    conflictBusy.value = false
  }
}

async function copyConflict() {
  try {
    if (!navigator.clipboard?.writeText) throw new Error(t('edit.conflictCopyFailed'))
    await navigator.clipboard.writeText(JSON.stringify(toRaw(plan.value), null, 2))
  } catch (cause) {
    notify(cause?.message || t('edit.conflictCopyFailed'))
    return
  }
  try {
    await resolveConflict('reload')
    pausePlayback()
    currentMs.value = 0
    selection.value = null
    notify(t('edit.conflictCopied'))
    scheduleDerivedRefresh()
  } catch (cause) {
    notify(cause?.message || t('edit.conflictLoadFailed'))
  }
}

function useRecovery() {
  pausePlayback()
  acceptRecovery()
  currentMs.value = 0
}

function isTyping(target) {
  if (!target || typeof target !== 'object') return false
  const tag = String(target.tagName || '').toUpperCase()
  const type = String(target.type || '').toLowerCase()
  if (tag === 'INPUT' && type === 'range') return false
  return target.isContentEditable === true
    || tag === 'INPUT'
    || tag === 'TEXTAREA'
    || tag === 'SELECT'
}

function onKeydown(event) {
  if (event.defaultPrevented) return
  // 抽屉的 Escape 交给 useOverlayHistory 关闭，避免同时清空片段选中
  if (event.key === 'Escape' && drawer.value) return
  if (conflict.value) return
  if (shortcutsOpen.value) {
    if (event.key === 'Escape') {
      event.preventDefault()
      shortcutsOpen.value = false
    }
    return
  }
  if (revisionsOpen.value) {
    if (event.key === 'Escape') {
      event.preventDefault()
      revisionsOpen.value = false
    }
    return
  }
  if (isTyping(event.target)) return

  const target = event.target
  const rangeFocused = Boolean(target)
    && String(target.tagName || '').toUpperCase() === 'INPUT'
    && String(target.type || '').toLowerCase() === 'range'

  const meta = event.metaKey || event.ctrlKey
  const key = String(event.key || '').toLowerCase()

  if (meta && key === 'z') {
    event.preventDefault()
    if (event.shiftKey) redo()
    else undo()
    return
  }
  if (meta && key === 'y') {
    event.preventDefault()
    redo()
    return
  }
  if (meta && key === 's') {
    event.preventDefault()
    void saveImmediately()
    return
  }
  if (meta) return

  if (event.key === ' ' || event.key === 'Spacebar') {
    event.preventDefault()
    togglePlayback()
    return
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (rangeFocused) return
    event.preventDefault()
    const direction = event.key === 'ArrowLeft' ? -1 : 1
    if (event.shiftKey) seek(currentMs.value + direction * 1000)
    else stepFrame(direction)
    return
  }
  if (event.key === 'Home') {
    if (rangeFocused) return
    event.preventDefault()
    seek(0)
    return
  }
  if (event.key === 'End') {
    if (rangeFocused) return
    event.preventDefault()
    seek(layout.value.duration_ms)
    return
  }
  if (key === 's') {
    event.preventDefault()
    splitAtPlayhead()
    return
  }
  if (key === 'd') {
    if (!canEdit.value) return
    event.preventDefault()
    const at = Math.round(currentMs.value)
    runCommand((value) => rippleDeleteFrame(value, at, fpsOfPlan(value)), { selectFocus: false })
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (rangeFocused) return
    event.preventDefault()
    removeSelection()
    return
  }
  if (event.key === 'Escape') {
    selection.value = null
  }
}

watch(plan, (value) => {
  const current = selection.value
  if (!current) return
  if (current.type === 'clip' && !value.clips.some((clip) => clip.id === current.id)) {
    selection.value = null
  }
  if (current.type === 'cue' && !value.subtitles.some((cue) => cue.id === current.id)) {
    selection.value = null
  }
  if (current.type === 'overlay' && !value.overlays?.some((overlay) => overlay.id === current.id)) {
    selection.value = null
  }
})

watch(conflict, (value) => {
  if (value) pausePlayback()
})

watch(sourceMs, (ms) => {
  if (!playing.value) previewRef.value?.seek(ms)
})

// 音轨切换（audio.url 变化）：useEditClock 已停旧时钟并清缓存，播放中时从当前位置重建
watch(() => derived.value.audio?.url, (url, old) => {
  if (url === old) return
  if (playing.value && audioMode.value === 'mix') void clock.start(currentMs.value)
})

watch(saveStatus, (value) => {
  if (value === 'saved') scheduleDerivedRefresh()
})

onMounted(() => {
  void loadFilms()
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  pausePlayback()
  clearTimeout(messageTimer)
  clearTimeout(derivedTimer)
  void saveNow()
})

defineExpose({
  isDirty: () => dirty.value,
  isSaving: () => saveStatus.value === 'saving',
  reload,
})
</script>

<style scoped>
.ed-workbench {
  flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column;
  background: var(--bg-base); color: var(--text-0);
}
.ed-banner {
  flex: 0 0 auto; min-height: 30px; padding: 6px 14px; display: flex; align-items: center;
  gap: 10px; border-bottom: 1px solid var(--border); font-size: 11px;
}
.ed-banner span { flex: 1; min-width: 0; }
.ed-banner button {
  height: 22px; padding: 0 9px; border: 1px solid var(--border); border-radius: 6px;
  background: var(--bg-1); color: var(--text-1); font-size: 10px; cursor: pointer;
}
.ed-banner button.is-muted { color: var(--text-3); }
.ed-banner.is-error { background: color-mix(in srgb, var(--action-danger) 10%, var(--bg-1)); color: var(--action-danger); }
.ed-banner.is-warning { background: color-mix(in srgb, var(--warning) 10%, var(--bg-1)); color: var(--warning); }
.ed-banner.is-info { background: var(--bg-2); color: var(--text-2); }
.ed-main {
  flex: 1; min-width: 0; min-height: 0; display: grid;
  grid-template-columns: 236px minmax(0, 1fr) 300px;
}
.ed-main.is-empty { grid-template-columns: 236px minmax(0, 1fr); }
.ed-media-slot { min-width: 0; min-height: 0; }
.ed-stage {
  min-width: 0; min-height: 0; display: flex; flex-direction: column;
  gap: 12px; padding: 14px 16px 16px;
}
.ed-modal-mask {
  position: fixed; inset: 0; z-index: 65; display: flex; align-items: center;
  justify-content: center; padding: 24px; background: rgba(0, 0, 0, .5);
}
.ed-shortcuts {
  width: 380px; max-width: 100%; display: flex; flex-direction: column; gap: 10px;
  padding: 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--bg-1);
  box-shadow: 0 18px 50px rgba(0, 0, 0, .35);
}
.ed-shortcuts header { display: flex; align-items: center; justify-content: space-between; }
.ed-shortcuts header b { font-size: 13px; }
.ed-shortcuts header button {
  width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent;
  color: var(--text-2); font-size: 18px; cursor: pointer;
}
@media (hover: none) and (pointer: coarse) {
  .ed-shortcuts header button { min-width: 44px; min-height: 44px; }
}
.ed-shortcuts dl { display: flex; flex-direction: column; gap: 7px; margin: 0; }
.ed-shortcuts dl div { display: flex; gap: 12px; font-size: 11px; }
.ed-shortcuts dt { flex: 0 0 92px; color: var(--text-3); font-family: ui-monospace, SFMono-Regular, monospace; }
.ed-shortcuts dd { margin: 0; color: var(--text-1); }
@media (max-width: 1180px) {
  .ed-main { grid-template-columns: 200px minmax(320px, 1fr) 260px; }
  .ed-main.is-empty { grid-template-columns: 200px minmax(320px, 1fr); }
  /* 检查器可折叠：901–1180 收起后变两列 */
  .ed-main.is-inspector-hidden { grid-template-columns: 200px minmax(320px, 1fr); }
  .ed-main.is-inspector-hidden .ed-inspector { display: none; }
}
@media (max-width: 900px) {
  .ed-main, .ed-main.is-empty, .ed-main.is-inspector-hidden { grid-template-columns: minmax(0, 1fr); }
  /* 抽屉遮罩：位于抽屉之下、工作台内容之上；点击关闭 */
  .ed-mobile-drawer-mask { position: fixed; inset: 0; z-index: 55; background: rgba(0, 0, 0, .45); }
  /* 媒体抽屉：左侧全高，宽度 min(320px, 100vw) */
  .ed-main:not(.is-drawer-media) .ed-media-slot { display: none; }
  .ed-main.is-drawer-media .ed-media-slot {
    display: flex; position: fixed; left: 0; top: 0; bottom: 0;
    width: min(320px, 100vw); z-index: 60;
    padding-bottom: env(safe-area-inset-bottom);
    box-shadow: 0 0 30px rgba(0, 0, 0, .45);
  }
  .ed-main.is-inspector-hidden .ed-inspector { display: none; }
}
</style>
