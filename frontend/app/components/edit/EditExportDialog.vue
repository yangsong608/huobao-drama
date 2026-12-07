<template>
  <Teleport to="body">
    <div v-if="open" class="ed-export-mask" @click.self="requestClose()">
      <section
        ref="dialogRef"
        class="ed-export"
        role="dialog" aria-modal="true"
        aria-labelledby="edit-export-title"
        :aria-busy="busy"
        @keydown="onKeydown"
      >
        <header>
          <h2 id="edit-export-title">{{ t('edit.exportTitle') }}</h2>
          <button
            ref="closeRef"
            type="button"
            class="ed-close"
            :disabled="cancelling"
            :aria-label="busy ? t('edit.exportCancel') : t('common.close')"
            @click="requestClose()"
          >×</button>
        </header>

        <section v-if="warnings.length" class="ed-warn-list">
          <b>{{ t('edit.exportWarningTitle') }}</b>
          <p v-for="w in warnings" :key="w.code">{{ t(w.i18nKey) }}</p>
          <label class="ed-ack">
            <input ref="warningsAckRef" v-model="warningsAcked" type="checkbox" />
            <span>{{ t('edit.exportAck') }}</span>
          </label>
        </section>

        <label class="ed-row">
          <span>{{ t('edit.exportPreset') }}</span>
          <select v-model="preset" class="ed-select" :disabled="busy">
            <option value="vertical-hd">{{ t('edit.presetVerticalHd') }}</option>
            <option value="horizontal-hd">{{ t('edit.presetHorizontalHd') }}</option>
            <option value="vertical-high">{{ t('edit.presetVerticalHigh') }}</option>
          </select>
        </label>
        <div class="ed-row">
          <span id="edit-export-subtitle-label">{{ t('edit.exportSubtitle') }}</span>
          <span class="ed-radios" role="radiogroup" aria-labelledby="edit-export-subtitle-label">
            <label><input v-model="subtitleMode" type="radio" name="edit-export-subtitle" value="burn" :disabled="busy" />{{ t('edit.subtitleBurn') }}</label>
            <label><input v-model="subtitleMode" type="radio" name="edit-export-subtitle" value="soft" :disabled="busy" />{{ t('edit.subtitleSoft') }}</label>
            <label><input v-model="subtitleMode" type="radio" name="edit-export-subtitle" value="none" :disabled="busy" />{{ t('edit.subtitleNone') }}</label>
          </span>
        </div>
        <label class="ed-row ed-check-row">
          <span>{{ t('edit.exportSetCurrent') }}</span>
          <input v-model="setCurrent" type="checkbox" :disabled="busy" />
        </label>

        <footer>
          <button
            v-if="busy"
            ref="cancelRef"
            type="button"
            class="ed-cancel"
            :disabled="cancelling"
            @click="cancelExport"
          >
            {{ cancelling ? t('edit.exportCancelling') : t('edit.exportCancel') }}
          </button>
          <button
            ref="startRef"
            type="button"
            class="ed-start"
            :disabled="busy || cancelling || !canEdit || !warningsAcked"
            @click="startExport"
          >
            {{ busy ? t('edit.exportRunning') : t('edit.exportStart') }}
          </button>
        </footer>
        <p v-if="progressText" class="ed-progress" role="status" aria-live="polite">{{ progressText }}</p>
        <p v-if="error" class="ed-error" role="alert">{{ error }}</p>
      </section>
    </div>
  </Teleport>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { editAPI } from '~/composables/useApi'
import { useVisibilityPolling } from '~/composables/useVisibilityPolling'
import { isTopOverlay, useOverlayHistory } from '~/composables/useOverlayHistory'
import { collectExportWarnings } from '~/utils/edit-export-warnings'

const props = defineProps({
  open: { type: Boolean, default: false },
  episodeId: { type: Number, required: true },
  projectId: { type: Number, default: 0 },
  version: { type: Number, default: 0 },
  plan: { type: Object, required: true },
  canEdit: { type: Boolean, default: false },
})
const emit = defineEmits(['close', 'exported', 'started', 'cancelled'])
const { t } = useI18n()

const dialogRef = ref(null)
const closeRef = ref(null)
const warningsAckRef = ref(null)
const cancelRef = ref(null)
const startRef = ref(null)
const returnFocus = ref(null)
const busy = ref(false)
const cancelling = ref(false)
const warningsAcked = ref(false)
const subtitleMode = ref('burn')
const setCurrent = ref(false)
const preset = ref('vertical-hd')
const progressText = ref('')
const error = ref('')
let exportId = 0
let cancelAfterStart = false
const exportPoll = useVisibilityPolling(() => pollStatus(exportId), 2000)
const overlay = useOverlayHistory(requestClose)

const warnings = computed(() => collectExportWarnings(props.plan))

watch(() => props.plan?.project?.aspect, (aspect) => {
  preset.value = aspect === '16:9' ? 'horizontal-hd' : 'vertical-hd'
}, { immediate: true })

watch(warnings, (value) => {
  warningsAcked.value = !value.length
}, { immediate: true })

watch(() => props.open, async (open) => {
  if (open) {
    returnFocus.value = document.activeElement
    overlay.open()
    if (!busy.value) {
      error.value = ''
      progressText.value = ''
      exportId = 0
    }
    await nextTick()
    focusInitialControl()
    return
  }
  stopPolling()
  overlay.close()
  await nextTick()
  if (returnFocus.value?.isConnected && returnFocus.value.getClientRects().length) {
    returnFocus.value.focus({ preventScroll: true })
  }
  returnFocus.value = null
})

function focusInitialControl() {
  const target = startRef.value && !startRef.value.disabled
    ? startRef.value
    : warningsAckRef.value || closeRef.value
  target?.focus({ preventScroll: true })
}

function focusableElements() {
  if (!dialogRef.value) return []
  const elements = [...dialogRef.value.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
  )]
  const radios = elements.filter((element) => element.type === 'radio')
  return elements.filter((element) => (
    element.getClientRects().length
    && element.getAttribute('aria-hidden') !== 'true'
    && (element.type !== 'radio' || !radios.some((radio) => radio.name === element.name && radio.checked) || element.checked)
  ))
}

function onKeydown(e) {
  if (e.defaultPrevented || !isTopOverlay(requestClose)) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    requestClose()
    return
  }
  if (e.key !== 'Tab') return
  const focusable = focusableElements()
  if (!focusable.length) return
  e.preventDefault()
  const current = focusable.indexOf(document.activeElement)
  const next = current < 0
    ? (e.shiftKey ? focusable.length - 1 : 0)
    : (current + (e.shiftKey ? -1 : 1) + focusable.length) % focusable.length
  focusable[next].focus()
}

function requestClose() {
  if (!busy.value) {
    emit('close')
    return
  }
  void cancelExport().finally(() => {
    if (props.open) overlay.open()
  })
}

function stopPolling() {
  exportPoll.stop()
}

function startExport() {
  if (busy.value || cancelling.value || !props.canEdit || !warningsAcked.value) return
  busy.value = true
  cancelAfterStart = false
  error.value = ''
  progressText.value = t('edit.exportRunning')
  void runExport()
}

async function runExport() {
  try {
    const body = {
      preset: preset.value,
      subtitle_mode: subtitleMode.value,
      set_current: setCurrent.value,
      base_version: props.version,
    }
    if (props.projectId > 0) body.project_id = props.projectId
    const { export_id: id, draft_version: draftVersion } = await editAPI.render(props.episodeId, body)
    exportId = id
    if (Number.isSafeInteger(draftVersion)) emit('started', draftVersion)
    if (cancelAfterStart) {
      cancelAfterStart = false
      cancelling.value = false
      await cancelExport()
      return
    }
    stopPolling()
    exportPoll.start()
    await pollStatus(exportId)
  } catch (cause) {
    cancelAfterStart = false
    cancelling.value = false
    error.value = cause?.message || t('edit.exportFailed')
    progressText.value = ''
    busy.value = false
  }
}

async function cancelExport() {
  if (!busy.value || cancelling.value) return
  if (!exportId) {
    cancelAfterStart = true
    cancelling.value = true
    return
  }
  const id = exportId
  cancelling.value = true
  let cancelled = false
  try {
    const status = await editAPI.renderCancel(props.episodeId, id)
    stopPolling()
    busy.value = false
    exportId = 0
    progressText.value = t('edit.exportCancelled')
    error.value = ''
    emit('cancelled', status)
    cancelled = true
  } catch (cause) {
    error.value = cause?.message || t('edit.exportFailed')
  } finally {
    cancelAfterStart = false
    cancelling.value = false
  }
  if (!cancelled) return
  await nextTick()
  const target = startRef.value && !startRef.value.disabled ? startRef.value : closeRef.value
  target?.focus({ preventScroll: true })
}

async function pollStatus(id) {
  try {
    const status = await editAPI.renderStatus(props.episodeId, id)
    if (!props.open || !exportPoll.isRunning()) return
    if (!['completed', 'failed', 'cancelled'].includes(status.status)) {
      progressText.value = `${t('edit.exportProgress')} ${Math.round(Number(status.progress) || 0)}%`
      return
    }
    stopPolling()
    busy.value = false
    cancelling.value = false
    exportId = 0
    if (status.status === 'cancelled') {
      progressText.value = t('edit.exportCancelled')
      error.value = ''
      emit('cancelled', status)
      return
    }
    if (status.status === 'failed') {
      progressText.value = ''
      error.value = status.error || t('edit.exportFailed')
      return
    }
    if (status.error) {
      error.value = status.error
      progressText.value = ''
      emit('exported', status)
      return
    }
    progressText.value = ''
    emit('exported', status)
    emit('close')
  } catch (cause) {
    stopPolling()
    busy.value = false
    progressText.value = ''
    error.value = cause?.message || t('edit.exportFailed')
  }
}

onBeforeUnmount(stopPolling)
</script>

<style scoped>
.ed-export-mask {
  position: fixed; inset: 0; z-index: 65; display: flex; align-items: center;
  justify-content: center; padding: 24px; background: rgba(0, 0, 0, .5);
}
.ed-export {
  width: 440px; max-width: 100%; max-height: calc(100dvh - 48px); overflow-y: auto;
  display: flex; flex-direction: column; gap: 12px;
  padding: 16px; border: 1px solid var(--border); border-radius: 12px;
  background: var(--bg-1); box-shadow: 0 18px 50px rgba(0, 0, 0, .35);
}
.ed-export header { display: flex; align-items: center; justify-content: space-between; }
.ed-export header h2 { margin: 0; font-size: 13px; }
.ed-close {
  width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent;
  color: var(--text-2); font-size: 18px; cursor: pointer;
}
.ed-close:disabled { opacity: .4; cursor: not-allowed; }
.ed-warn-list {
  display: flex; flex-direction: column; gap: 4px; padding: 9px 11px; border-radius: 9px;
  background: color-mix(in srgb, var(--warning) 10%, var(--bg-1));
}
.ed-warn-list b { font-size: 11px; color: var(--warning); }
.ed-warn-list p { margin: 0; font-size: 11px; color: var(--text-2); }
.ed-ack { display: flex; align-items: center; gap: 6px; margin-top: 4px; font-size: 11px; color: var(--text-1); cursor: pointer; }
.ed-row { display: flex; align-items: center; gap: 12px; font-size: 12px; }
.ed-row > span:first-child { flex: 0 0 88px; color: var(--text-2); }
.ed-select {
  flex: 1; min-width: 0; height: 28px; padding: 0 8px; border: 1px solid var(--border);
  border-radius: 7px; background: var(--bg-2); color: var(--text-0); font-size: 11px;
}
.ed-radios { display: flex; gap: 14px; flex: 1; }
.ed-radios label, .ed-row > input[type='checkbox'] { cursor: pointer; }
.ed-radios label { display: inline-flex; align-items: center; }
.ed-radios { font-size: 11px; color: var(--text-1); }
.ed-radios input { margin-right: 4px; }
.ed-export footer { display: flex; justify-content: flex-end; gap: 8px; }
.ed-cancel {
  height: 30px; padding: 0 16px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--bg-2); color: var(--text-1); font-size: 12px; cursor: pointer;
}
.ed-cancel:disabled { opacity: .45; cursor: not-allowed; }
.ed-start {
  height: 30px; padding: 0 16px; border: 1px solid var(--accent); border-radius: 8px;
  background: var(--accent-bg); color: var(--accent-text); font-size: 12px; cursor: pointer;
}
.ed-start:disabled { opacity: .45; cursor: not-allowed; }
.ed-progress { margin: 0; font-size: 11px; color: var(--text-2); font-variant-numeric: tabular-nums; }
.ed-error {
  margin: 0; padding: 6px 9px; border-radius: 7px; font-size: 11px;
  background: color-mix(in srgb, var(--action-danger) 10%, var(--bg-1)); color: var(--action-danger);
}
@media (hover: none) and (pointer: coarse) {
  .ed-close { min-width: var(--tap-min); min-height: var(--tap-min); }
  .ed-select { min-height: 44px; }
  .ed-start { min-width: 44px; min-height: 44px; }
  .ed-cancel { min-width: 44px; min-height: 44px; }
  .ed-radios label { min-height: 44px; }
  .ed-ack { min-height: 44px; }
  .ed-check-row { min-height: 44px; }
}
</style>
