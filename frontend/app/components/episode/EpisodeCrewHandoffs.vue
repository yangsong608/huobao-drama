<template>
  <details class="crew-handoffs" @toggle="toggle">
    <summary>{{ label('适用岗位交付与人工接管') }}</summary>
    <p v-if="error" role="alert">{{ error }}</p>
    <button v-if="state" type="button" class="btn btn-sm" :disabled="busy" @click="adoptCurrent"><RefreshCw :size="13" />{{ label('保留草稿并采用当前版本') }}</button>
    <form v-if="state" @submit.prevent="save">
      <label>{{ label('岗位') }}<select v-model="draft.role" @change="capture"><option v-for="(text, key) in labels" :key="key" :value="key">{{ label(text) }}</option></select></label>
      <label>{{ label('接管人') }}<input v-model="draft.owner" minlength="2" maxlength="100" required /></label>
      <label>{{ label('接管依据') }}<textarea v-model="draft.reason" minlength="5" maxlength="2000" required /></label>
      <label>{{ label('交付内容及引用') }}<textarea v-model="draft.delivery" minlength="5" maxlength="6000" rows="4" required /></label>
      <button type="submit" class="btn btn-sm" :disabled="busy"><Save :size="13" />{{ label('记录人工接管交付') }}</button>
    </form>
    <div v-for="row in state?.rows || []" :key="row.key"><strong>{{ label(labels[row.role]) }} · {{ row.owner }} · {{ label(row.stale ? '输入已变化' : '当前输入') }}</strong><p>{{ row.reason }}</p><p>{{ row.delivery }}</p></div>
  </details>
</template>
<script setup>
import { ref, watch } from 'vue'
import { Save, RefreshCw } from 'lucide-vue-next'
import { api } from '~/composables/useApi'
import { useRepairLabels } from '~/composables/useRepairLabels'
const label = useRepairLabels()
const props = defineProps({ episodeId: { type: Number, required: true } })
const labels = { sound: '声音', editorial: '剪辑', quality: '质检', producer: '制片' }
const state = ref(null), error = ref(''), busy = ref(false), opened = ref(false)
const draft = ref({ role: 'sound', owner: '', reason: '', delivery: '', expectedInputHash: '', previousKey: null })
let ownerId = 0
function capture() { draft.value.expectedInputHash = state.value.inputHash; draft.value.previousKey = state.value.rows.find(row => row.role === draft.value.role)?.key ?? null }
async function load() {
  const id = props.episodeId
  try { const data = await api.get(`/episodes/${id}/crew-handoffs`); if (id === props.episodeId) { state.value = data; if (!draft.value.expectedInputHash) capture() } }
  catch (err) { if (id === props.episodeId) error.value = err.message }
}
function toggle(event) { opened.value = event.target.open; if (opened.value) load() }
async function adoptCurrent() { await load(); if (state.value) capture() }
async function save() {
  if (busy.value) return
  const id = props.episodeId
  busy.value = true; error.value = ''
  try { const data = await api.post(`/episodes/${id}/crew-handoffs`, draft.value); if (id === props.episodeId) { state.value = data; capture() } }
  catch (err) { if (id === props.episodeId) error.value = err.message }
  finally { busy.value = false }
}
watch(() => props.episodeId, id => {
  ownerId = 0; state.value = null; error.value = ''
  draft.value = { role: 'sound', owner: '', reason: '', delivery: '', expectedInputHash: '', previousKey: null }
  try { const saved = typeof localStorage === 'undefined' ? null : JSON.parse(localStorage.getItem(`huobao:crew-handoff:${id}`) || 'null'); if (saved) draft.value = saved } catch {}
  ownerId = id; if (opened.value) load()
}, { immediate: true })
watch(draft, value => { if (ownerId === props.episodeId && typeof localStorage !== 'undefined') localStorage.setItem(`huobao:crew-handoff:${ownerId}`, JSON.stringify(value)) }, { deep: true, flush: 'sync' })
</script>
<style scoped>
.crew-handoffs { border-top: 1px solid var(--border); padding: 12px 0; font-size: 12px; }
form, label { display: grid; gap: 6px; margin-top: 8px; }
input, select, textarea { width: 100%; min-width: 0; box-sizing: border-box; padding: 7px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-1); color: var(--text-0); }
p, strong { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
