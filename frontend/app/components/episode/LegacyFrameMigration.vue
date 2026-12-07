<template>
  <details class="legacy-frames" @toggle="onToggle">
    <summary>{{ label('历史首帧来源') }}</summary>
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="legacy-actions"><button class="btn btn-sm" :disabled="busy" @click="load"><RefreshCw :size="13" />{{ label('刷新预览') }}</button>
      <button class="btn btn-sm" :disabled="busy || !state?.migratable" @click="migrate"><Archive :size="13" />{{ label('登记可证首帧') }} ({{ state?.migratable || 0 }})</button></div>
    <p v-for="row in state?.rows || []" :key="`${row.storyboardId}:${row.url}`">#{{ row.storyboardId }} · {{ label(names[row.classification]) }}<br /><span>{{ row.url }}</span></p>
  </details>
</template>
<script setup>
import { ref, watch } from 'vue'
import { RefreshCw, Archive } from 'lucide-vue-next'
import { api } from '~/composables/useApi'
import { useRepairLabels } from '~/composables/useRepairLabels'
const props = defineProps({ episodeId: { type: Number, required: true } })
const label = useRepairLabels()
const state = ref(null), error = ref(''), busy = ref(false)
const names = { proven: '唯一可证', ambiguous: '歧义', unknown: '来源未知', missing_file: '缺文件', registered: '已登记' }
let sequence = 0
watch(() => props.episodeId, () => { sequence++; state.value = null; error.value = ''; busy.value = false })
async function load() {
  const request = ++sequence, id = props.episodeId
  busy.value = true; error.value = ''
  try { const result = await api.get(`/episodes/${id}/frame-assets/legacy-preview`); if (request === sequence) state.value = result }
  catch (e) { if (request === sequence) error.value = e.message }
  finally { if (request === sequence) busy.value = false }
}
function onToggle(event) { if (event.target.open && !state.value) void load() }
async function migrate() {
  if (!state.value || busy.value) return
  const request = ++sequence, id = props.episodeId
  busy.value = true; error.value = ''
  try {
    const result = await api.post(`/episodes/${id}/frame-assets/legacy-migrate`, { token: state.value.token })
    if (request === sequence) state.value = result.preview
  } catch (e) { if (request === sequence) error.value = e.message }
  finally { if (request === sequence) busy.value = false }
}
</script>
<style scoped>
.legacy-frames { border-top: 1px solid var(--border); padding: 10px 0; font-size: 12px; overflow-wrap: anywhere; }
.legacy-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.legacy-frames p { line-height: 1.6; }
.legacy-frames span { color: var(--text-3); }
</style>
