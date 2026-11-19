<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import {
  AlertTriangle, Check, ChevronDown, ChevronUp, Film, Loader2, Pencil, Sparkles, Split, X, Boxes,
} from 'lucide-vue-next'
import { episodeAPI, storyboardAPI } from '~/composables/useApi'
import { toastError } from '~/composables/useToast'
import PromptSectionEditor from '~/components/PromptSectionEditor.vue'

const props = defineProps({
  episodeId: { type: Number, required: true },
  segments: { type: Array, default: () => [] },
  storyboards: { type: Array, default: () => [] },
  unassignedShots: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
  busyKey: { type: String, default: '' },
  splitBusyKey: { type: String, default: '' },
  extractingKey: { type: String, default: '' },
  readonly: { type: Boolean, default: false },
  bindableAssets: { type: Array, default: () => [] },
  videoPendingIds: { type: Array, default: () => [] },
  videoSupported: { type: Boolean, default: true },
})
const emit = defineEmits([
  'rewrite-segment', 'split-segment', 'extract-assets', 'saved', 'open-shot', 'shot-updated', 'editing-change',
  'toggle-shot-asset', 'generate-asset', 'generate-video',
])
const { t } = useI18n()

const DIALOGUE_RE = /^([^：:\n（(]{1,20})\s*(?:[（(]([^）)]*)[）)])?\s*[：:]\s*(?:[（(]([^）)]*)[）)])?\s*(.*)$/
const SIMULTANEOUS_RE = /^(?:同时|与此同时|几乎同时|simultaneously|at the same time|同時に|동시에)\s*[：:，,]?\s*/i
const INNER_OS_RE = /(?:内心\s*OS|内心独白|心声|嘴唇闭合)/i

function parseBody(body) {
  return String(body || '')
    .split(/\n{2,}/)
    .flatMap(block => block.split('\n').map(line => line.trim()).filter(Boolean))
    .map(line => {
      const action = line.match(/^[△▲]\s*(.*)$/)
      if (action) {
        const simultaneous = action[1].match(SIMULTANEOUS_RE)
        const text = (simultaneous ? action[1].slice(simultaneous[0].length) : action[1]).trim()
        return text ? { type: 'action', text, simultaneous: Boolean(simultaneous) } : null
      }
      const match = line.match(DIALOGUE_RE)
      if (match && (match[4] || match[2] || match[3])) {
        const rawCue = (match[2] || match[3] || '').trim()
        const os = INNER_OS_RE.test(rawCue)
        const cue = os
          ? rawCue.replace(INNER_OS_RE, '').replace(/^[，,、\s]+|[，,、\s]+$/g, '').trim()
          : rawCue
        return {
          type: 'dialogue',
          speaker: match[1].trim(),
          cue,
          os,
          text: (match[4] || '').trim(),
        }
      }
      return { type: 'action', text: line, simultaneous: false }
    })
    .filter(Boolean)
}

const selectedKey = ref('')
const selectedShotId = ref(null)
const plainMode = ref(false)
const expanded = ref(false)
const editingKey = ref('')
const draft = ref('')
const savingKey = ref('')
const shotSaving = ref(false)
const promptDuration = ref(10)
let pendingPromptSave = null

const selectedSegment = computed(() => props.segments.find(segment => segment.key === selectedKey.value) || null)
const selectedBlocks = computed(() => parseBody(selectedSegment.value?.body || ''))
const selectedShot = computed(() => {
  const id = Number(selectedShotId.value)
  if (!id) return null
  const full = props.storyboards.find(item => Number(item.id) === id) || null
  const compact = [
    ...(selectedSegment.value?.shots || []),
    ...props.unassignedShots,
  ].find(item => Number(item.storyboard_id) === id) || null
  if (!full && !compact) return null
  return {
    ...(compact || {}),
    ...(full || {}),
    storyboard_id: full?.id ?? compact?.storyboard_id ?? id,
    source_excerpt: compact?.source_excerpt || '',
    validation_status: compact?.validation_status || full?.validation_status || null,
  }
})
const selectedShotLocation = computed(() => {
  const shot = selectedShot.value
  if (!shot) return ''
  return [shot.location, shot.time].filter(Boolean).join(' · ')
})
const selectedShotPromptOptions = computed(() => {
  const shot = selectedShot.value
  if (!shot) return []
  return [
    ...(shot.characters || []).map(character => ({
      label: character.name,
      value: character.name,
      kind: 'character',
      group: t('common.role'),
    })),
    ...(shot.location ? [{
      label: shot.location,
      value: shot.location,
      kind: 'scene',
      group: t('common.scene'),
    }] : []),
    ...(shot.props || []).map(prop => ({
      label: prop.name,
      value: prop.name,
      kind: 'prop',
      group: t('common.prop'),
    })),
  ]
})
const selectedShotCharacters = computed(() => {
  const shot = selectedShot.value
  if (!shot) return ''
  return (shot.characters || [])
    .map(character => character.name)
    .filter(Boolean)
    .join('、')
})
function shotCharacterIds(shot) {
  return shot?.character_ids || shot?.characterIds || []
}
function shotPropIds(shot) {
  return shot?.prop_ids || shot?.propIds || []
}
function isAssetBound(asset) {
  const shot = selectedShot.value
  if (!shot || !asset) return false
  if (asset.kind === 'character') return shotCharacterIds(shot).includes(asset.id)
  if (asset.kind === 'scene') return Number(shot.scene_id || shot.sceneId) === Number(asset.id)
  if (asset.kind === 'prop') return shotPropIds(shot).includes(asset.id)
  return false
}
const selectedShotAssets = computed(() => props.bindableAssets.filter(asset => isAssetBound(asset)))
const assetGroups = computed(() => ([
  { kind: 'character', label: t('common.role'), items: props.bindableAssets.filter(asset => asset.kind === 'character') },
  { kind: 'scene', label: t('common.scene'), items: props.bindableAssets.filter(asset => asset.kind === 'scene') },
  { kind: 'prop', label: t('common.prop'), items: props.bindableAssets.filter(asset => asset.kind === 'prop') },
].filter(group => group.items.length)))
const selectedShotVideoPending = computed(() => {
  const shot = selectedShot.value
  if (!shot) return false
  return props.videoPendingIds.map(Number).includes(Number(shot.id || shot.storyboard_id))
})
const selectedShotVideo = computed(() => mediaUrl(selectedShot.value?.video_url || selectedShot.value?.videoUrl || selectedShot.value?.composed_video_url || selectedShot.value?.composedVideoUrl))
const selectedShotImage = computed(() => mediaUrl(
  selectedShot.value?.composed_image
  || selectedShot.value?.composedImage
  || selectedShot.value?.first_frame_image
  || selectedShot.value?.firstFrameImage
  || selectedShot.value?.thumbnail,
))
const selectedIsLong = computed(() => {
  const segment = selectedSegment.value
  return Number(segment?.chars || 0) > 260 || String(segment?.body || '').split('\n').length > 7
})

watch(() => props.segments, (list) => {
  if (!list.length) {
    selectedKey.value = ''
    selectedShotId.value = null
    return
  }
  if (!list.some(segment => segment.key === selectedKey.value)) selectedKey.value = list[0].key
}, { immediate: true, deep: true })

watch([selectedKey, () => selectedSegment.value?.shots, () => props.unassignedShots], () => {
  const visible = [
    ...(selectedSegment.value?.shots || []),
    ...props.unassignedShots,
  ]
  if (!visible.some(shot => Number(shot.storyboard_id) === Number(selectedShotId.value))) {
    selectedShotId.value = Number(selectedSegment.value?.shots?.[0]?.storyboard_id) || null
  }
}, { immediate: true, deep: true })

watch(selectedKey, () => {
  plainMode.value = false
  expanded.value = false
  if (editingKey.value && editingKey.value !== selectedKey.value) cancelEdit()
})

function mediaUrl(value) {
  const url = String(value || '').trim()
  if (!url) return ''
  if (/^https?:\/\//.test(url) || url.startsWith('/')) return url
  return `/${url}`
}
function selectShot(shot) {
  selectedShotId.value = Number(shot?.storyboard_id ?? shot?.id) || null
}
function toggleShotAsset(asset) {
  const shot = selectedShot.value
  if (props.readonly || !shot || !asset) return
  emit('toggle-shot-asset', { storyboardId: shot.id || shot.storyboard_id, asset })
}
function generateShotAsset(asset) {
  if (props.readonly || !asset || asset.pending) return
  emit('generate-asset', { asset })
}
function generateSelectedShotVideo() {
  const shot = selectedShot.value
  if (props.readonly || !shot || selectedShotVideoPending.value) return
  emit('generate-video', shot)
}
watch(selectedShot, (shot) => {
  promptDuration.value = Number(shot?.duration) || 10
}, { immediate: true })

function updatePromptDuration(value) {
  promptDuration.value = Number(value) || Number(selectedShot.value?.duration) || 10
}

async function persistShotPrompt(shotId, value, duration) {
  shotSaving.value = true
  try {
    const fields = {
      video_prompt: value,
      duration: Number(duration) || 10,
    }
    await storyboardAPI.update(Number(shotId), fields)
    emit('shot-updated', { id: Number(shotId), fields })
  } catch (error) {
    toastError(error)
  } finally {
    shotSaving.value = false
    const next = pendingPromptSave
    pendingPromptSave = null
    if (next) void persistShotPrompt(next.shotId, next.value, next.duration)
  }
}

async function saveShotPrompt(value) {
  const shot = selectedShot.value
  if (!shot?.id || props.readonly) return
  const duration = Number(promptDuration.value) || Number(shot.duration) || 10
  if (shotSaving.value) {
    pendingPromptSave = { shotId: Number(shot.id), value, duration }
    return
  }
  await persistShotPrompt(shot.id, value, duration)
}

const shellEl = ref(null)
const leftWidth = ref(readPaneWidth('left', 280))
const rightWidth = ref(readPaneWidth('right', 400))
const resizing = ref('')
let resizeCleanup = null
const paneKey = `huobao:script-panes:${props.episodeId}`

function readPaneWidth(side, fallback) {
  try {
    const parsed = JSON.parse(localStorage.getItem(`huobao:script-panes:${props.episodeId}`) || '{}')
    const value = Number(parsed?.[side])
    const other = side === 'left' ? 400 : 280
    return Number.isFinite(value) ? clampWidth(side, value, other) : fallback
  } catch {
    return fallback
  }
}
function clampWidth(side, value, otherWidth) {
  const min = side === 'left' ? 220 : 300
  const vw = typeof window === 'undefined' ? 1920 : window.innerWidth
  const shellWidth = shellEl.value?.clientWidth || Math.max(840, vw - 270)
  const centerMin = 380
  const fixedWidth = 52
  const byCenter = shellWidth - fixedWidth - centerMin - otherWidth
  const responsiveMax = side === 'left' ? Math.round(vw * 0.24) : Math.round(vw * 0.38)
  const max = Math.max(min, Math.min(side === 'left' ? 440 : 620, responsiveMax, byCenter))
  return Math.min(max, Math.max(min, value))
}
function persistPaneWidths() {
  try {
    localStorage.setItem(paneKey, JSON.stringify({ left: leftWidth.value, right: rightWidth.value }))
  } catch { /* 隐私模式忽略 */ }
}
function startResize(side, event) {
  if (typeof window !== 'undefined' && window.innerWidth <= 1180) return
  event.preventDefault()
  const startX = event.clientX
  const startLeft = leftWidth.value
  const startRight = rightWidth.value
  const previousUserSelect = document.body.style.userSelect
  document.body.style.userSelect = 'none'
  document.body.style.cursor = 'col-resize' 
  const move = (moveEvent) => {
    const delta = moveEvent.clientX - startX
    if (side === 'left') leftWidth.value = clampWidth('left', startLeft + delta, rightWidth.value)
    else rightWidth.value = clampWidth('right', startRight - delta, leftWidth.value)
  }
  const up = () => {
    resizing.value = ''
    document.body.style.userSelect = previousUserSelect
    document.body.style.cursor = ''
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    resizeCleanup = null
    persistPaneWidths()
  }
  resizeCleanup = up
  resizing.value = side
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}
function fitPaneWidths() {
  leftWidth.value = clampWidth('left', leftWidth.value, rightWidth.value)
  rightWidth.value = clampWidth('right', rightWidth.value, leftWidth.value)
}
function nudgePane(side, delta) {
  if (typeof window !== 'undefined' && window.innerWidth <= 1180) return
  if (side === 'left') leftWidth.value = clampWidth('left', leftWidth.value + delta, rightWidth.value)
  else rightWidth.value = clampWidth('right', rightWidth.value - delta, leftWidth.value)
  persistPaneWidths()
}
const shellStyle = computed(() => ({
  '--script-left-w': `${leftWidth.value}px`,
  '--script-right-w': `${rightWidth.value}px`,
}))

function locationLabel(segment) {
  return [segment.scene_type, segment.location, segment.time].filter(Boolean).join(' · ') || segment.header
}
function shotNumber(shot) {
  return String(shot?.storyboard_number ?? '?').padStart(2, '0')
}
function formatDuration(value) {
  const duration = Number(value || 0)
  if (!Number.isFinite(duration)) return '0'
  return String(Math.round(duration * 10) / 10).replace(/\.0$/, '')
}
function shotState(shot) {
  const status = String(shot?.validation_status || '')
  if (status === 'validated') return 'ok'
  if (status === 'skipped') return 'bad'
  if (status === 'manual') return 'warn'
  return 'idle'
}
function shotStatusLabel(shot) {
  const status = String(shot?.validation_status || '')
  if (status === 'validated') return t('episode.script.shotValidated')
  if (status === 'skipped') return t('episode.script.shotSkipped')
  if (status === 'manual') return t('episode.script.shotManual')
  return t('episode.script.shotPending')
}
function shotTitle(shot) {
  return [
    `#${shotNumber(shot)}`,
    shot.title || shot.description || '',
    `${formatDuration(shot.duration)}s`,
    shotStatusLabel(shot),
    shot.segment_inferred ? t('episode.script.shotInferred') : '',
    shot.source_missing ? t('episode.script.shotSourceMissing') : '',
  ].filter(Boolean).join(' · ')
}

function selectSegment(key) {
  if (key === selectedKey.value) return
  if (editingKey.value && draft.value !== String(selectedSegment.value?.text || '')) {
    if (!window.confirm(t('episode.script.discardSegmentEdit'))) return
  }
  selectedKey.value = key
}
function startEdit() {
  if (props.readonly || props.splitBusyKey || !selectedSegment.value) return
  editingKey.value = selectedSegment.value.key
  draft.value = selectedSegment.value.text
  plainMode.value = false
  emit('editing-change', true)
}
function cancelEdit() {
  const wasEditing = Boolean(editingKey.value)
  editingKey.value = ''
  draft.value = ''
  if (wasEditing) emit('editing-change', false)
}
async function saveEdit() {
  const segment = selectedSegment.value
  if (props.readonly || props.splitBusyKey || savingKey.value || !segment) return
  if (!String(draft.value || '').trim()) {
    toast.warning(t('episode.script.segmentEmptyContent'))
    return
  }
  savingKey.value = segment.key
  try {
    const result = await episodeAPI.updateScriptSegment(props.episodeId, segment.key, draft.value)
    toast.success(t('episode.script.segmentSaved'))
    editingKey.value = ''
    draft.value = ''
    emit('editing-change', false)
    emit('saved', result)
  } catch (error) {
    toastError(error)
  } finally {
    savingKey.value = ''
  }
}
function rewriteSegment() {
  if (props.readonly || props.busy || props.splitBusyKey || editingKey.value || !selectedSegment.value) return
  emit('rewrite-segment', selectedSegment.value)
}
function splitSegment() {
  if (props.readonly || props.busy || props.splitBusyKey || editingKey.value || !selectedSegment.value) return
  emit('split-segment', selectedSegment.value)
}
onMounted(() => {
  fitPaneWidths()
  window.addEventListener('resize', fitPaneWidths)
})
onBeforeUnmount(() => {
  emit('editing-change', false)
  resizeCleanup?.()
  window.removeEventListener('resize', fitPaneWidths)
})

function extractAssets() {
  if (props.readonly || props.busy || props.extractingKey || props.splitBusyKey || editingKey.value || !selectedSegment.value) return
  emit('extract-assets', selectedSegment.value)
}
</script>

<template>
  <div class="script-segment-view">
    <div v-if="!segments.length" class="script-segment-empty">
      <div class="script-segment-empty-title">{{ t('episode.script.noSegmentsTitle') }}</div>
      <div class="script-segment-empty-desc">{{ t('episode.script.noSegmentsDesc') }}</div>
    </div>

    <div v-else ref="shellEl" class="script-segment-shell" :style="shellStyle">
      <aside class="script-segment-list" :aria-label="t('episode.script.segmentList')">
        <div class="script-segment-list-head">
          <span>{{ t('episode.script.segmentList') }}</span>
          <span class="mono">{{ segments.length }}</span>
        </div>
        <button
          v-for="segment in segments"
          :key="segment.key"
          type="button"
          :class="['script-segment-list-card', { active: segment.key === selectedKey, stale: segment.stale }]"
          @click="selectSegment(segment.key)"
        >
          <span class="script-segment-list-top">
            <span class="script-segment-list-key">{{ segment.key }}</span>
            <AlertTriangle v-if="segment.stale" :size="11" class="script-segment-list-warn" />
          </span>
          <span class="script-segment-list-title">{{ locationLabel(segment) }}</span>
          <span class="script-segment-list-meta">
            {{ t('episode.script.segmentShotCount', { n: segment.shot_count || 0 }) }}
            <span class="script-segment-dot">·</span>
            {{ formatDuration(segment.total_duration) }}s
          </span>
        </button>
      </aside>

      <div
        class="script-pane-resizer is-left"
        role="separator"
        aria-orientation="vertical"
        tabindex="0"
        :aria-label="t('episode.script.resizePanes')"
        @pointerdown="startResize('left', $event)"
        @keydown.left.prevent="nudgePane('left', -16)"
        @keydown.right.prevent="nudgePane('left', 16)"
      />

      <section v-if="selectedSegment" class="script-segment-detail">
        <header class="script-segment-detail-head">
          <div class="script-segment-detail-heading">
            <span class="script-segment-key">{{ selectedSegment.key }}</span>
            <div>
              <div class="script-segment-title">{{ locationLabel(selectedSegment) }}</div>
              <div class="script-segment-sub">
                {{ t('episode.script.charCount', { n: selectedSegment.chars }) }}
                <span class="script-segment-dot">·</span>
                {{ t('episode.script.segmentShotCount', { n: selectedSegment.shot_count || 0 }) }}
                <span class="script-segment-dot">·</span>
                {{ formatDuration(selectedSegment.total_duration) }}s
              </div>
            </div>
          </div>
          <div class="script-segment-actions">
            <button
              type="button"
              class="btn btn-sm"
              :disabled="readonly || busy || Boolean(busyKey) || Boolean(splitBusyKey) || Boolean(editingKey)"
              :title="readonly ? t('remote.readonly.notice') : t('episode.script.rewriteSegmentHint')"
              @click="rewriteSegment"
            >
              <Loader2 v-if="busyKey === selectedSegment.key" :size="11" class="animate-spin" />
              <Sparkles v-else :size="11" />
              {{ busyKey === selectedSegment.key ? t('episode.script.rewritingSegment') : t('episode.script.rewriteSegment') }}
            </button>
            <button
              v-if="editingKey !== selectedSegment.key"
              type="button"
              class="btn btn-sm"
              :disabled="readonly || Boolean(busyKey) || Boolean(splitBusyKey)"
              @click="startEdit"
            >
              <Pencil :size="11" />
              {{ t('episode.script.editSegment') }}
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="readonly || busy || Boolean(splitBusyKey) || Boolean(busyKey) || Boolean(editingKey)"
              :title="t('episode.script.splitSegmentHint')"
              @click="splitSegment"
            >
              <Loader2 v-if="splitBusyKey === selectedSegment.key" :size="11" class="animate-spin" />
              <Split v-else :size="11" />
              {{ splitBusyKey === selectedSegment.key ? t('episode.script.splittingSegment') : t('episode.script.splitSegment') }}
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="readonly || busy || Boolean(extractingKey) || Boolean(splitBusyKey) || Boolean(editingKey)"
              :title="t('episode.script.extractAssetsHint')"
              @click="extractAssets"
            >
              <Loader2 v-if="extractingKey === selectedSegment.key" :size="11" class="animate-spin" />
              <Boxes v-else :size="11" />
              {{ extractingKey === selectedSegment.key ? t('episode.script.extractingAssets') : t('episode.script.extractAssets') }}
            </button>
          </div>
        </header>

        <div v-if="selectedSegment.stale" class="script-segment-stale-note">
          <AlertTriangle :size="12" />
          <span>{{ t('episode.script.staleHint') }}</span>
        </div>

        <div class="script-segment-detail-toolbar">
          <div class="script-view-toggle" role="tablist">
            <button type="button" :class="{ active: !plainMode }" @click="plainMode = false">
              {{ t('episode.script.formattedText') }}
            </button>
            <button type="button" :class="{ active: plainMode }" @click="plainMode = true">
              {{ t('episode.script.plainText') }}
            </button>
          </div>
          <span v-if="selectedSegment.stale" class="script-segment-stale-tag">
            <AlertTriangle :size="11" />
            {{ t('episode.script.staleTag') }}
          </span>
        </div>

        <div class="script-segment-detail-body">
          <div v-if="editingKey === selectedSegment.key" class="script-segment-editor">
            <textarea
              v-model="draft"
              class="script-segment-textarea"
              :id="`script-segment-${selectedSegment.key}`"
              :name="`script-segment-${selectedSegment.key}`"
              :aria-label="t('episode.script.segmentPlaceholder')"
              spellcheck="false"
              :placeholder="t('episode.script.segmentPlaceholder')"
            />
            <div class="script-segment-editor-actions">
              <span class="script-segment-editor-hint">{{ t('episode.script.segmentEditHint') }}</span>
              <button type="button" class="btn btn-sm" :disabled="savingKey === selectedSegment.key" @click="cancelEdit">
                <X :size="11" />
                {{ t('common.cancel') }}
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="savingKey === selectedSegment.key || !draft.trim()"
                @click="saveEdit"
              >
                <Loader2 v-if="savingKey === selectedSegment.key" :size="11" class="animate-spin" />
                <Check v-else :size="11" />
                {{ t('episode.script.saveSegment') }}
              </button>
            </div>
          </div>
          <pre v-else-if="plainMode" class="script-segment-plain">{{ selectedSegment.body }}</pre>
          <template v-else>
            <div :class="['script-segment-body', { 'is-collapsed': selectedIsLong && !expanded }]">
              <template v-for="(block, blockIndex) in selectedBlocks" :key="blockIndex">
                <p v-if="block.type === 'action'" :class="['script-segment-action', { 'is-simultaneous': block.simultaneous }]">
                  <span v-if="block.simultaneous" class="script-segment-action-badge">{{ t('episode.script.simultaneous') }}</span>
                  {{ block.text }}
                </p>
                <div v-else :class="['script-segment-dialogue', { 'is-os': block.os }]">
                  <span v-if="block.os" class="script-segment-os-badge">{{ t('episode.script.innerOs') }}</span>
                  <span class="script-segment-speaker">{{ block.speaker }}</span>
                  <span v-if="block.cue" class="script-segment-cue">（{{ block.cue }}）</span>
                  <span class="script-segment-line">{{ block.text }}</span>
                </div>
              </template>
            </div>
            <button v-if="selectedIsLong" type="button" class="script-segment-expand" @click="expanded = !expanded">
              <ChevronUp v-if="expanded" :size="12" />
              <ChevronDown v-else :size="12" />
              {{ expanded ? t('episode.script.collapseSegment') : t('episode.script.expandSegment') }}
            </button>
          </template>
        </div>

        <section class="script-segment-shots">
          <div class="script-segment-shots-head">
            <span class="script-segment-shots-title">
              <Film :size="12" />
              {{ t('episode.script.shotList') }}
            </span>
            <span class="script-segment-shots-hint">{{ t('episode.script.selectShotHint') }}</span>
          </div>
          <div v-if="selectedSegment.shots?.length" class="script-segment-shot-rows">
            <button
              v-for="shot in selectedSegment.shots"
              :key="shot.storyboard_id"
              type="button"
              :class="['script-segment-shot-row', `is-${shotState(shot)}`, { active: Number(shot.storyboard_id) === Number(selectedShotId) }]"
              :title="shotTitle(shot)"
              @click="selectShot(shot)"
            >
              <span class="script-segment-shot-dot" />
              <span class="script-segment-shot-number">#{{ shotNumber(shot) }}</span>
              <span class="script-segment-shot-name">{{ shot.title || shot.description || '—' }}</span>
              <span class="script-segment-shot-duration">{{ formatDuration(shot.duration) }}s</span>
              <span class="script-segment-shot-status">{{ shotStatusLabel(shot) }}</span>
              <AlertTriangle v-if="shot.source_missing || shot.segment_inferred" :size="11" />
            </button>
          </div>
          <div v-else class="script-segment-no-shots">{{ t('episode.script.noSegmentShots') }}</div>
        </section>

        <section class="script-segment-assets">
          <div class="script-asset-head">
            <span class="script-asset-title">
              <Boxes :size="12" />
              {{ t('episode.script.assets') }}
              <em>{{ bindableAssets.length }}</em>
            </span>
            <span class="script-asset-hint">{{ t('episode.script.assetPanelHint') }}</span>
          </div>
          <div v-if="bindableAssets.length" class="script-selected-assets">
            <span class="script-selected-label">{{ t('episode.script.selectedAssets') }}</span>
            <div v-if="selectedShotAssets.length" class="script-selected-chips">
              <button
                v-for="asset in selectedShotAssets"
                :key="asset.key"
                type="button"
                class="script-asset-chip"
                :title="t('episode.script.removeAsset')"
                :disabled="readonly"
                @click="toggleShotAsset(asset)"
              >
                <img v-if="asset.thumb" :src="asset.thumb" alt="" loading="lazy" />
                <span v-else class="script-asset-chip-initial">{{ String(asset.name || '?').slice(0, 1) }}</span>
                <span>{{ asset.name }}</span>
                <X :size="9" />
              </button>
            </div>
            <span v-else class="script-selected-empty">{{ t('episode.script.noSelectedAssets') }}</span>
          </div>
          <div v-else class="script-asset-empty">{{ t('episode.script.noAssets') }}</div>
          <div v-if="bindableAssets.length" class="script-asset-groups">
            <div v-for="group in assetGroups" :key="group.kind" class="script-asset-group">
              <div class="script-asset-group-head">
                <span>{{ group.label }}</span>
                <em>{{ group.items.length }}</em>
              </div>
              <div class="script-asset-rows">
                <div
                  v-for="asset in group.items"
                  :key="asset.key"
                  :class="['script-asset-row', { selected: isAssetBound(asset) }]"
                >
                  <button type="button" class="script-asset-main" :disabled="readonly" @click="toggleShotAsset(asset)">
                    <span class="script-asset-check"><Check v-if="isAssetBound(asset)" :size="9" /></span>
                    <span class="script-asset-thumb">
                      <img v-if="asset.thumb" :src="asset.thumb" alt="" loading="lazy" />
                      <span v-else>{{ String(asset.name || '?').slice(0, 1) }}</span>
                    </span>
                    <span class="script-asset-info">
                      <b :title="asset.name">{{ asset.name }}</b>
                      <small>{{ asset.ready ? t('episode.asset.ready') : t('episode.asset.todo') }}</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm script-asset-generate"
                    :disabled="readonly || asset.pending"
                    :title="asset.ready ? t('episode.asset.regen') : t('episode.asset.generate')"
                    @click.stop="generateShotAsset(asset)"
                  >
                    <Loader2 v-if="asset.pending" :size="10" class="animate-spin" />
                    <Sparkles v-else :size="10" />
                    {{ asset.pending
                      ? t('episode.asset.generating')
                      : asset.ready ? t('episode.asset.regen') : t('episode.asset.generate') }}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </section>

      <div
        class="script-pane-resizer is-right"
        role="separator"
        aria-orientation="vertical"
        tabindex="0"
        :aria-label="t('episode.script.resizePanes')"
        @pointerdown="startResize('right', $event)"
        @keydown.left.prevent="nudgePane('right', -16)"
        @keydown.right.prevent="nudgePane('right', 16)"
      />

      <aside class="script-shot-inspector" :aria-label="t('episode.script.shotInspector')">
        <template v-if="selectedShot">
          <header class="script-shot-inspector-head">
            <div class="script-shot-inspector-title">
              <span class="script-segment-shot-number">#{{ shotNumber(selectedShot) }}</span>
              <span class="script-shot-inspector-name">{{ selectedShot.title || selectedShot.description || '—' }}</span>
            </div>
            <div class="script-shot-inspector-actions">
              <button
                v-if="videoSupported"
                type="button"
                class="btn btn-primary btn-sm script-shot-video-generate"
                :disabled="readonly || selectedShotVideoPending"
                :title="t('episode.script.generateVideoHint')"
                @click="generateSelectedShotVideo"
              >
                <Loader2 v-if="selectedShotVideoPending" :size="11" class="animate-spin" />
                <Film v-else :size="11" />
                {{ selectedShotVideoPending
                  ? t('episode.vid.generating')
                  : selectedShotVideo ? t('episode.vid.regenerateVideo') : t('episode.vid.generateVideo') }}
              </button>
              <button type="button" class="btn btn-sm" @click="emit('open-shot', selectedShot)">
                {{ t('episode.script.openInProduction') }}
              </button>
            </div>
          </header>
          <div class="script-shot-preview">
            <video
              v-if="selectedShotVideo"
              :src="selectedShotVideo"
              :poster="selectedShotImage || undefined"
              controls
              preload="metadata"
              playsinline
            />
            <img v-else-if="selectedShotImage" :src="selectedShotImage" :alt="selectedShot.title || ''" />
            <div v-else class="script-shot-preview-empty">{{ t('episode.script.shotNoPreview') }}</div>
          </div>
          <div class="script-shot-inspector-body">
            <div class="script-shot-inspector-meta">
              <span>{{ formatDuration(selectedShot.duration) }}s</span>
              <span class="script-segment-dot">·</span>
              <span>{{ shotStatusLabel(selectedShot) }}</span>
              <template v-if="selectedShotLocation">
                <span class="script-segment-dot">·</span>
                <span>{{ selectedShotLocation }}</span>
              </template>
            </div>
            <section class="script-shot-inspector-section">
              <h4>{{ t('episode.script.shotDescription') }}</h4>
              <p>{{ selectedShot.description || '—' }}</p>
            </section>
            <section v-if="selectedShotCharacters" class="script-shot-inspector-section">
              <h4>{{ t('episode.script.shotCharacters') }}</h4>
              <p>{{ selectedShotCharacters }}</p>
            </section>
            <section v-if="selectedShot.source_excerpt" class="script-shot-inspector-section">
              <h4>{{ t('episode.script.shotSource') }}</h4>
              <p>{{ selectedShot.source_excerpt }}</p>
            </section>
            <section class="script-shot-inspector-section script-shot-prompt-section">
              <PromptSectionEditor
                v-if="!readonly"
                :key="selectedShot.id || selectedShot.storyboard_id"
                :model-value="selectedShot.video_prompt || selectedShot.videoPrompt || ''"
                :options="selectedShotPromptOptions"
                :duration="Number(selectedShot.duration) || 10"
                @commit="saveShotPrompt"
                @duration="updatePromptDuration"
              />
              <template v-else>
                <h4>{{ t('episode.script.shotVideoPrompt') }}</h4>
                <pre>{{ selectedShot.video_prompt || selectedShot.videoPrompt }}</pre>
              </template>
            </section>
          </div>
        </template>
        <div v-else class="script-shot-inspector-empty">{{ t('episode.script.shotInspectorEmpty') }}</div>
      </aside>
    </div>

    <section v-if="unassignedShots.length" class="script-segment-unassigned">
      <div class="script-segment-shots-head">
        <span class="script-segment-shots-title">{{ t('episode.script.unassignedShots') }}</span>
        <span class="script-segment-shots-hint">{{ t('episode.script.unassignedHint') }}</span>
      </div>
      <div class="script-segment-shot-list">
        <button
          v-for="shot in unassignedShots"
          :key="shot.storyboard_id"
          type="button"
          :class="['script-segment-shot', `is-${shotState(shot)}`, { active: Number(shot.storyboard_id) === Number(selectedShotId) }]"
          :title="shotTitle(shot)"
          @click="selectShot(shot)"
        >
          <span class="script-segment-shot-dot" />
          <span class="script-segment-shot-number">#{{ shotNumber(shot) }}</span>
          <span class="script-segment-shot-duration">{{ formatDuration(shot.duration) }}s</span>
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.script-segment-view {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 14px 18px 18px;
  background: var(--bg-input);
}
.script-segment-shell {
  flex: 1;
  width: 100%;
  height: auto;
  min-height: 0;
  margin: 0 auto;
  display: grid;
  grid-template-columns: var(--script-left-w, 280px) 6px minmax(0, 1fr) 6px var(--script-right-w, 400px);
  gap: 10px;
}
.script-segment-list { grid-column: 1; }
.script-segment-detail { grid-column: 3; }
.script-shot-inspector { grid-column: 5; }
.script-pane-resizer {
  grid-row: 1;
  align-self: stretch;
  position: relative;
  width: 6px;
  min-height: 80px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  cursor: col-resize;
  touch-action: none;
}
.script-pane-resizer::after {
  content: '';
  position: absolute;
  top: 12%;
  bottom: 12%;
  left: 2px;
  width: 2px;
  border-radius: 999px;
  background: var(--border);
  transition: background 0.15s, box-shadow 0.15s;
}
.script-pane-resizer:hover::after,
.script-pane-resizer:focus-visible::after {
  background: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 22%, transparent);
}
.script-pane-resizer.is-left { grid-column: 2; }
.script-pane-resizer.is-right { grid-column: 4; }
.script-segment-list {
  min-height: 0;
  overflow-y: auto;
  padding: 2px 4px 12px 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.script-segment-list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 6px 6px;
  color: var(--text-3);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.script-segment-list-card {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 9px 10px;
  border: 1px solid var(--border);
  border-left: 3px solid transparent;
  border-radius: 8px;
  background: var(--surface-raised);
  color: var(--text-1);
  text-align: left;
  cursor: pointer;
}
.script-segment-list-card:hover { border-color: color-mix(in srgb, var(--accent) 38%, var(--border)); }
.script-segment-list-card.active {
  border-color: var(--accent);
  border-left-color: var(--accent);
  background: color-mix(in srgb, var(--accent-bg) 42%, var(--surface-raised));
}
.script-segment-list-card.stale { border-left-color: var(--warning, #d97706); }
.script-segment-list-top { display: flex; align-items: center; width: 100%; gap: 6px; }
.script-segment-list-key {
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 800;
  color: var(--accent-text);
}
.script-segment-list-warn { margin-left: auto; color: var(--warning, #b45309); }
.script-segment-list-title {
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 600;
}
.script-segment-list-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-3);
}
.script-segment-detail {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-raised);
  box-shadow: var(--shadow-sm);
}
.script-segment-detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--surface-raised) 82%, var(--bg-1));
}
.script-segment-detail-heading { display: flex; align-items: center; gap: 10px; min-width: 0; }
.script-segment-key {
  flex-shrink: 0;
  min-width: 46px;
  height: 30px;
  padding: 0 9px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-bg);
  color: var(--accent-text);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.04em;
}
.script-segment-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-0);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.script-segment-sub {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--text-3);
}
.script-segment-dot { opacity: 0.5; }
.script-segment-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.script-segment-stale-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--warning, #d97706) 14%, transparent);
  color: var(--warning, #b45309);
  font-size: 10.5px;
  font-weight: 700;
}
.script-segment-stale-note {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--warning, #d97706) 26%, var(--border));
  background: color-mix(in srgb, var(--warning, #d97706) 7%, transparent);
  color: var(--warning, #b45309);
  font-size: 11.5px;
}
.script-segment-detail-toolbar {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 14px;
  border-bottom: 1px dashed var(--border);
}
.script-view-toggle {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--bg-1);
}
.script-view-toggle button {
  padding: 4px 9px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-3);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.script-view-toggle button.active {
  background: var(--surface-raised);
  color: var(--text-0);
  box-shadow: var(--shadow-sm);
}
.script-segment-detail-body {
  flex: 0 1 auto;
  min-height: 0;
  max-height: 48%;
  overflow-y: auto;
  padding: 12px 14px 4px;
}
.script-segment-plain {
  margin: 0;
  padding: 2px 0 10px;
  white-space: pre-wrap;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.8;
  color: var(--text-1);
}
.script-segment-body { font-size: 13px; line-height: 1.85; color: var(--text-1); }
.script-segment-body.is-collapsed {
  max-height: 210px;
  overflow: hidden;
  mask-image: linear-gradient(to bottom, #000 72%, transparent 100%);
}
.script-segment-action { margin: 0 0 9px; white-space: pre-wrap; }
.script-segment-dialogue {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 5px;
  margin: 0 0 7px;
  padding: 4px 9px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--accent-bg) 38%, transparent);
}
.script-segment-os-badge {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-2));
  color: var(--accent-text);
  font-size: 9px;
  font-weight: 700;
}
.script-segment-dialogue.is-os {
  border-left: 2px solid color-mix(in srgb, var(--accent) 45%, var(--border));
}
.script-segment-action-badge {
  display: inline-flex;
  align-items: center;
  margin-right: 5px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent-bg);
  color: var(--accent-text);
  font-size: 9.5px;
  font-weight: 700;
  vertical-align: 1px;
}
.script-segment-speaker { flex-shrink: 0; font-weight: 700; color: var(--accent-text); }
.script-segment-cue { color: var(--text-3); font-size: 11.5px; }
.script-segment-line { color: var(--text-0); }
.script-segment-expand {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 0 0 8px;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: var(--accent-text);
  font-size: 11px;
  cursor: pointer;
}
.script-segment-editor { padding: 0; }
.script-segment-textarea {
  width: 100%;
  min-height: 300px;
  resize: vertical;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-input);
  color: var(--text-0);
  font-family: var(--font-body);
  font-size: 13px;
  line-height: 1.8;
  outline: none;
}
.script-segment-textarea:focus { border-color: var(--accent); }
.script-segment-editor-actions { display: flex; align-items: center; gap: 7px; margin-top: 8px; }
.script-segment-editor-hint { flex: 1; font-size: 11px; color: var(--text-3); }
.script-segment-shots {
  flex: 1 1 auto;
  min-height: 110px;
  overflow-y: auto;
  border-top: 1px dashed var(--border);
  padding: 10px 14px 12px;
}
.script-segment-shots-head { display: flex; align-items: center; gap: 8px; margin-bottom: 7px; }
.script-segment-shots-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--text-2);
}
.script-segment-shots-hint { margin-left: auto; font-size: 10.5px; color: var(--text-3); }
.script-segment-shot-rows { display: flex; flex-direction: column; gap: 5px; }
.script-segment-shot-row {
  display: grid;
  grid-template-columns: 8px 42px minmax(0, 1fr) auto auto 14px;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 7px 9px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--bg-1);
  color: var(--text-1);
  text-align: left;
  cursor: pointer;
}
.script-segment-shot-row:hover { border-color: var(--accent); background: var(--accent-bg); }
.script-segment-shot-row.active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent-bg) 48%, var(--bg-1));
}
.script-segment-shot-dot { width: 6px; height: 6px; border-radius: 999px; background: var(--text-3); }
.script-segment-shot-row.is-ok .script-segment-shot-dot { background: var(--success); }
.script-segment-shot-row.is-bad .script-segment-shot-dot { background: var(--danger, #dc2626); }
.script-segment-shot-row.is-warn .script-segment-shot-dot { background: var(--warning, #d97706); }
.script-segment-shot-number { font-family: var(--font-mono); font-size: 10.5px; font-weight: 700; }
.script-segment-shot-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; }
.script-segment-shot-duration { font-family: var(--font-mono); font-size: 10px; color: var(--text-3); }
.script-segment-shot-status { font-size: 10px; color: var(--text-3); white-space: nowrap; }
.script-segment-no-shots { padding: 4px 0; font-size: 11.5px; color: var(--text-3); }
.script-segment-unassigned {
  flex: 0 0 auto;
  max-height: 180px;
  overflow-y: auto;
  margin: 12px 0 0;
  border: 1px dashed var(--border);
  border-radius: 10px;
  padding: 10px 14px 12px;
  background: color-mix(in srgb, var(--bg-1) 70%, transparent);
}
.script-segment-shot-list { display: flex; flex-wrap: wrap; gap: 6px; }
.script-segment-shot {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg-1);
  color: var(--text-1);
  font-family: var(--font-mono);
  font-size: 10.5px;
  cursor: pointer;
}
.script-segment-shot:hover { border-color: var(--accent); }
.script-segment-shot.active { border-color: var(--accent); background: var(--accent-bg); }
.script-shot-inspector {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-raised);
  box-shadow: var(--shadow-sm);
}
.script-shot-inspector-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--surface-raised) 82%, var(--bg-1));
}
.script-shot-inspector-title {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.script-shot-inspector-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.script-shot-video-generate { white-space: nowrap; }
.script-shot-inspector-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-0);
}
.script-shot-preview {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 150px;
  max-height: 280px;
  background: var(--bg-0, #0b0d10);
  border-bottom: 1px dashed var(--border);
}
.script-shot-preview video,
.script-shot-preview img {
  display: block;
  width: 100%;
  max-height: 280px;
  object-fit: contain;
}
.script-shot-preview-empty {
  color: var(--text-3);
  font-size: 11.5px;
}
.script-shot-inspector-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 12px 14px;
}
.script-shot-inspector-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 9px;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-3);
}
.script-shot-inspector-section {
  margin: 0 0 10px;
  padding-bottom: 9px;
  border-bottom: 1px dashed color-mix(in srgb, var(--border) 65%, transparent);
}
.script-shot-inspector-section:last-child { border-bottom: 0; }
.script-shot-inspector-section h4 {
  margin: 0 0 4px;
  font-size: 10.5px;
  font-weight: 700;
  color: var(--text-3);
  letter-spacing: 0.04em;
}
.script-shot-inspector-section p {
  margin: 0;
  white-space: pre-wrap;
  font-size: 12px;
  line-height: 1.75;
  color: var(--text-1);
}
.script-shot-inspector-section summary {
  cursor: pointer;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--accent-text);
}
.script-shot-inspector-section pre {
  margin: 7px 0 0;
  padding: 8px;
  white-space: pre-wrap;
  word-break: break-word;
  border-radius: 6px;
  background: var(--bg-input);
  color: var(--text-2);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 1.7;
}
.script-segment-assets {
  flex: 0 0 auto;
  min-height: 0;
  max-height: 250px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-top: 1px dashed var(--border);
  padding: 9px 14px 10px;
  background: color-mix(in srgb, var(--bg-1) 58%, transparent);
}
.script-asset-head { display: flex; align-items: center; gap: 8px; }
.script-asset-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--text-2);
}
.script-asset-title em {
  min-width: 16px;
  height: 16px;
  display: inline-grid;
  place-items: center;
  border-radius: 999px;
  background: var(--accent-bg);
  color: var(--accent-text);
  font-style: normal;
  font-size: 9px;
}
.script-asset-hint {
  margin-left: auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
  color: var(--text-3);
}
.script-selected-assets {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  min-height: 22px;
}
.script-selected-label {
  flex-shrink: 0;
  padding-top: 4px;
  font-size: 10px;
  font-weight: 700;
  color: var(--text-3);
}
.script-selected-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  max-height: 54px;
  overflow-y: auto;
}
.script-selected-empty { padding-top: 3px; font-size: 10px; color: var(--text-3); }
.script-asset-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 2px 6px 2px 3px;
  border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--border));
  border-radius: 999px;
  background: var(--accent-bg);
  color: var(--accent-text);
  font-size: 10px;
  cursor: pointer;
}
.script-asset-chip img,
.script-asset-chip-initial {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  border-radius: 50%;
  object-fit: cover;
  display: inline-grid;
  place-items: center;
  background: var(--surface);
  font-size: 8.5px;
  font-weight: 700;
}
.script-asset-chip > span:not(.script-asset-chip-initial) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.script-asset-groups {
  min-height: 0;
  max-height: 150px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-right: 3px;
}
.script-asset-group { display: flex; flex-direction: column; gap: 3px; }
.script-asset-group-head {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--text-3);
  font-size: 9.5px;
  font-weight: 700;
}
.script-asset-group-head em {
  min-width: 14px;
  height: 14px;
  display: inline-grid;
  place-items: center;
  border-radius: 999px;
  background: var(--bg-2);
  color: var(--text-3);
  font-style: normal;
  font-size: 8.5px;
}
.script-asset-rows { display: flex; flex-direction: column; gap: 3px; }
.script-asset-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 5px;
  padding: 2px 4px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-1);
}
.script-asset-row.selected {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--border));
  background: color-mix(in srgb, var(--accent-bg) 46%, var(--bg-1));
}
.script-asset-main {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 1px;
  border: 0;
  background: transparent;
  color: var(--text-1);
  text-align: left;
  cursor: pointer;
}
.script-asset-main:disabled { cursor: default; opacity: 0.7; }
.script-asset-check {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--on-accent);
  background: transparent;
}
.script-asset-row.selected .script-asset-check {
  border-color: var(--accent);
  background: var(--accent);
}
.script-asset-thumb {
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 5px;
  background: var(--bg-2);
  color: var(--text-3);
  font-size: 10px;
  font-weight: 700;
}
.script-asset-thumb img { width: 100%; height: 100%; object-fit: cover; }
.script-asset-info { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.script-asset-info b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  font-weight: 600;
}
.script-asset-info small { font-size: 9px; color: var(--text-3); }
.script-asset-generate { height: 23px; padding: 0 7px; font-size: 9.5px; white-space: nowrap; }
.script-asset-empty {
  padding: 10px 2px;
  color: var(--text-3);
  font-size: 10.5px;
}
.script-shot-prompt-hint {
  margin: 7px 0 0;
  color: var(--text-3);
  font-size: 10.5px;
  line-height: 1.6;
}
.script-shot-inspector-empty {
  margin: auto;
  padding: 20px;
  color: var(--text-3);
  font-size: 12px;
  text-align: center;
}
.script-segment-empty {
  min-height: 260px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text-2);
}
.script-segment-empty-title { font-size: 16px; font-weight: 700; color: var(--text-0); }
.script-segment-empty-desc { font-size: 12.5px; }
@media (max-width: 1180px) {
  .script-segment-view { overflow-y: auto; }
  .script-segment-shell { flex: 0 0 auto; grid-template-columns: 220px minmax(0, 1fr); }
  .script-pane-resizer { display: none; }
  .script-segment-detail { grid-column: 2; overflow: visible; }
  .script-segment-detail-body { max-height: none; overflow: visible; }
  .script-segment-shots { flex: 0 0 auto; min-height: 0; overflow: visible; }
  .script-shot-inspector { grid-column: 1 / -1; max-height: 520px; }
  .script-shot-preview { min-height: 180px; }
}
@media (max-width: 900px) {
  .script-segment-shell { grid-template-columns: 1fr; }
  .script-segment-list { max-height: 220px; }
  .script-segment-detail { grid-column: 1; }
  .script-shot-inspector { grid-column: 1; max-height: none; }
  .script-segment-actions { width: 100%; padding-left: 56px; }
  .script-segment-shot-row { grid-template-columns: 8px 42px minmax(0, 1fr) auto 14px; }
  .script-segment-shot-status { display: none; }
}
</style>
