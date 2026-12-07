<template>
  <div class="tts-reconciliation">
    <button v-if="!editing" class="btn btn-sm" @click="begin"><ClipboardCheck :size="14" />{{ t('episode.tasks.ttsReview') }}</button>
    <form v-else @submit.prevent="submit">
      <label :for="`tts-note-${taskId}`">{{ t('episode.tasks.ttsNote') }}</label>
      <textarea :id="`tts-note-${taskId}`" v-model="note" rows="3" maxlength="2000" :disabled="saving" required />
      <p>{{ t('episode.tasks.ttsConsequence') }}</p>
      <div v-if="error" role="alert" class="reconciliation-error">{{ error }}</div>
      <div class="reconciliation-actions">
        <button type="button" class="btn btn-sm" :disabled="saving" @click="editing = false">{{ t('common.cancel') }}</button>
        <button type="submit" class="btn btn-sm" :disabled="saving || note.trim().length < 5">
          <Loader2 v-if="saving" :size="14" class="animate-spin" /><Check v-else :size="14" />{{ t('episode.tasks.ttsAllowRetry') }}
        </button>
      </div>
    </form>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, ClipboardCheck, Loader2 } from 'lucide-vue-next'
import { taskAPI } from '~/composables/useApi'
import { mapError } from '~/composables/useToast'

const props = defineProps({ taskId: { type: Number, required: true }, updatedAt: { type: String, required: true } })
const emit = defineEmits(['reconciled'])
const { t } = useI18n()
const editing = ref(false)
const saving = ref(false)
const note = ref('')
const error = ref('')
let expectedUpdatedAt = ''
function begin() {
  expectedUpdatedAt = props.updatedAt
  error.value = ''
  editing.value = true
}
async function submit() {
  if (saving.value || note.value.trim().length < 5) return
  saving.value = true
  error.value = ''
  try {
    await taskAPI.reconcileTts(props.taskId, expectedUpdatedAt, note.value.trim())
    editing.value = false
    emit('reconciled')
  } catch (err) {
    error.value = mapError(err?.message || String(err))
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.tts-reconciliation { margin-top: 8px; }
form { display: grid; gap: 6px; }
label, p, .reconciliation-error { font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
p { margin: 0; color: var(--text-2); }
textarea { width: 100%; min-width: 0; box-sizing: border-box; resize: vertical; padding: 8px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-1); color: var(--text-0); }
.reconciliation-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.reconciliation-actions button { white-space: normal; }
.reconciliation-error { color: var(--error); }
</style>
