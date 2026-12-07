<template>
  <Teleport to="body">
    <div v-if="open" class="overlay" @click.self="emit('close')">
      <div ref="dialogRef" class="dialog confirm-dialog" role="alertdialog" aria-modal="true" :aria-label="t('episode.script.conflictTitle')" @keydown="onKeydown">
        <div class="confirm-icon"><AlertTriangle :size="20" :stroke-width="1.8" /></div>
        <h2 class="confirm-title">{{ t('episode.script.conflictTitle') }}</h2>
        <p class="confirm-message">{{ t(source === 'agent' ? 'episode.script.conflictAgentMessage' : 'episode.script.conflictMessage') }}</p>
        <p class="conflict-version">{{ t('episode.script.conflictVersion', { local: scriptVersion, remote: currentVersion }) }}</p>
        <div class="confirm-actions">
          <button ref="cancelRef" type="button" class="btn" @click="emit('close')">{{ t('common.cancel') }}</button>
          <button type="button" class="btn" @click="emit('reload')">{{ t('episode.script.conflictReload') }}</button>
          <button v-if="canOverwrite" type="button" class="btn conflict-overwrite-btn" @click="emit('overwrite')">{{ t('episode.script.conflictOverwrite') }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { AlertTriangle } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useOverlayHistory, isTopOverlay } from '~/composables/useOverlayHistory'

const { t } = useI18n()
const props = defineProps({
  open: { type: Boolean, default: false },
  source: { type: String, default: 'manual' },
  scriptVersion: { type: Number, default: 0 },
  currentVersion: { type: Number, default: 0 },
  currentScript: { type: String, default: '' },
  canOverwrite: { type: Boolean, default: false },
})
const emit = defineEmits(['close', 'reload', 'overwrite'])
const dialogRef = ref(null)
const cancelRef = ref(null)
function close() { emit('close') }
const overlay = useOverlayHistory(close)

function onKeydown(event) {
  if (event.defaultPrevented || !isTopOverlay(close)) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
    return
  }
  if (event.key !== 'Tab') return
  const focusable = [...dialogRef.value.querySelectorAll('button:not([disabled])')]
    .filter(element => element.getClientRects().length)
  if (!focusable.length) return
  event.preventDefault()
  const current = focusable.indexOf(document.activeElement)
  const next = current < 0
    ? (event.shiftKey ? focusable.length - 1 : 0)
    : (current + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length
  focusable[next].focus()
}

watch(() => props.open, async open => {
  if (open) {
    overlay.open()
    await nextTick()
    cancelRef.value?.focus()
  } else {
    overlay.close()
  }
})
</script>

<style scoped>
.confirm-dialog { width: 460px; max-width: calc(100vw - 32px); }
.confirm-icon { background: var(--action-warning-bg, var(--action-danger-bg)); color: var(--action-warning, var(--action-danger)); }
.confirm-message { max-width: 380px; }
.conflict-version { margin-top: 8px; font-size: 12px; color: var(--text-2); }
.confirm-actions { flex-wrap: wrap; }
.conflict-overwrite-btn { background: var(--action-danger); color: var(--on-accent); }
</style>
