<template>
  <details @toggle="load"><summary>{{ label('视频原任务核对与取消') }}</summary>
    <p v-if="error" role="alert">{{ error }}</p>
    <form v-if="state?.errorCode === 'submission_unknown'" @submit.prevent="save">
      <label>{{ label('核对结果') }}<select v-model="command"><option value="attach-task">{{ label('已找到原供应商任务') }}</option><option value="confirmed-not-submitted">{{ label('已确认没有提交') }}</option></select></label>
      <label v-if="command === 'attach-task'">{{ label('供应商任务编号') }}<input v-model="upstreamTaskId" maxlength="300" required /></label>
      <label>{{ label('核对依据') }}<textarea v-model="note" minlength="5" maxlength="2000" required /></label>
      <button class="btn btn-sm" :disabled="busy"><Check :size="13" />{{ label('保存核对') }}</button>
    </form>
    <form v-if="state && state.status !== 'completed' && state.stage !== 'cancelled'" @submit.prevent="cancel">
      <label>{{ label('取消依据') }}<textarea v-model="cancelNote" minlength="5" maxlength="2000" required /></label>
      <button class="btn btn-sm" :disabled="busy"><X :size="13" />{{ label('取消本地采用') }}</button>
    </form>
  </details>
</template>
<script setup>
import { ref, watch } from 'vue'
import { Check, X } from 'lucide-vue-next'
import { api } from '~/composables/useApi'
import { useRepairLabels } from '~/composables/useRepairLabels'
const label = useRepairLabels()
const props = defineProps({ taskId: { type: Number, required: true } })
const emit = defineEmits(['changed'])
const state = ref(null), command = ref('attach-task'), upstreamTaskId = ref(''), note = ref(''), error = ref(''), busy = ref(false)
const cancelNote = ref('')
watch(() => props.taskId, id => { state.value = null; try { const saved = JSON.parse(localStorage.getItem(`huobao:video-reconciliation:${id}`) || 'null'); command.value = saved?.command || 'attach-task'; upstreamTaskId.value = saved?.upstreamTaskId || ''; note.value = saved?.note || ''; cancelNote.value = saved?.cancelNote || '' } catch {} }, { immediate: true })
watch([command, upstreamTaskId, note, cancelNote], () => { try { localStorage.setItem(`huobao:video-reconciliation:${props.taskId}`, JSON.stringify({ command: command.value, upstreamTaskId: upstreamTaskId.value, note: note.value, cancelNote: cancelNote.value })) } catch {} })
async function load(event) { if (!event.target.open) return; try { state.value = await api.get(`/tasks/${props.taskId}/diagnostics`) } catch (err) { error.value = err.message } }
async function save() { if (busy.value) return; busy.value = true; error.value = ''; try { await api.post(`/tasks/${props.taskId}/video-reconciliation`, { command: command.value, expectedUpdatedAt: state.value.updatedAt, note: note.value, ...(command.value === 'attach-task' ? { upstreamTaskId: upstreamTaskId.value } : {}) }); state.value = null; emit('changed') } catch (err) { error.value = err.message } finally { busy.value = false } }
async function cancel() { if (busy.value) return; busy.value = true; error.value = ''; try { await api.post(`/tasks/${props.taskId}/cancel`, { expectedUpdatedAt: state.value.updatedAt, note: cancelNote.value }); state.value = null; emit('changed') } catch (err) { error.value = err.message } finally { busy.value = false } }
</script>
<style scoped>
form, label { display: grid; gap: 6px; margin-top: 8px; font-size: 12px; } input, textarea, select { width: 100%; min-width: 0; box-sizing: border-box; padding: 6px; border: 1px solid var(--border); background: var(--bg-1); color: var(--text-0); border-radius: 4px; }
</style>
