<template>
  <section class="crew-workflow-status" :aria-label="t('episode.crewStatus.title')">
    <!-- 一行说清：计划对能不能往前走；细节收进折叠，不再占版面 -->
    <header>
      <strong>{{ t('episode.crewStatus.title') }}</strong>
      <span v-if="gate" :class="['tag', gateTagClass]">{{ gateLabel }}</span>
      <span class="crew-workflow-gate-copy" :title="gateMessage">{{ gateMessage }}</span>
      <span v-if="attentionRows.length" class="crew-workflow-count">{{ attentionRows.length }} 项待办</span>
      <span v-else-if="rows.length" class="crew-workflow-count">{{ rows.length }} 条动态</span>
    </header>
    <p v-if="error" role="status">{{ error }}</p>
    <details v-if="attentionRows.length || historyRows.length" class="crew-workflow-history">
      <summary>剧组动态与待办（{{ rows.length }}）</summary>
      <p v-for="row in attentionRows" :key="row.key" class="crew-workflow-row is-attention" role="status">
        <span class="tag v3-warning">{{ t('episode.crewStatus.attention') }}</span>
        <span>{{ row.message }}</span>
      </p>
      <p v-for="row in historyRows" :key="row.key" :class="['crew-workflow-row', `is-${row.state || 'completed'}`]">
        {{ row.message }}
      </p>
    </details>
    <span v-if="!rows.length && !error" class="dim">{{ t('episode.crewStatus.empty') }}</span>
  </section>
</template>
<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '~/composables/useApi'
const props = defineProps({ episodeId: { type: Number, required: true } })
const { t } = useI18n()
const rows = ref([]), gate = ref(null), error = ref('')
let sequence = 0
const gateLabel = computed(() => t(`episode.crewStatus.gate.${gate.value?.state || 'awaiting_plan'}`))
const gateMessage = computed(() => t(`episode.crewStatus.gateMessage.${gate.value?.state || 'awaiting_plan'}`))
const attentionRows = computed(() => rows.value.filter(row => row.state === 'attention'))
const historyRows = computed(() => rows.value.filter(row => row.state !== 'attention'))
const gateTagClass = computed(() => {
  if (gate.value?.state === 'approved') return 'tag-success'
  if (gate.value?.state === 'blocked' || gate.value?.state === 'stale') return 'v3-warning'
  return ''
})
async function load() {
  const current = ++sequence
  try {
    const result = await api.get(`/episodes/${props.episodeId}/crew-status`)
    if (current === sequence) {
      rows.value = result.rows || []
      gate.value = result.v3_gate || null
      error.value = ''
    }
  } catch (e) { if (current === sequence) error.value = e.message }
}
watch(() => props.episodeId, load, { immediate: true })
let timer
onMounted(() => { timer = setInterval(load, 10000) })
onUnmounted(() => { clearInterval(timer); sequence++ })
</script>
<style scoped>
.crew-workflow-status { display: grid; gap: 6px; padding: 8px 0; border-bottom: 1px solid var(--border); font-size: 11.5px; overflow-wrap: anywhere; }
.crew-workflow-status header { display: flex; align-items: center; gap: 8px; min-width: 0; }
.crew-workflow-gate-copy {
  min-width: 0;
  flex: 1;
  color: var(--text-3);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.crew-workflow-count { margin-left: auto; flex: 0 0 auto; color: var(--text-3); font-size: 10px; }
.crew-workflow-gate { display: flex; flex-wrap: wrap; gap: 7px; align-items: baseline; padding: 7px 9px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--text-2); font-size: 11.5px; line-height: 1.5; }
.crew-workflow-gate.is-approved { border-color: color-mix(in srgb, #16a34a 35%, var(--border)); }
.crew-workflow-gate.is-blocked, .crew-workflow-gate.is-stale { border-color: color-mix(in srgb, #f59e0b 45%, var(--border)); color: #a16207; }
.crew-workflow-row { display: flex; align-items: flex-start; gap: 6px; margin: 0; line-height: 1.45; }
.crew-workflow-row.is-attention { color: #a16207; }
.crew-workflow-history > summary { width: fit-content; color: var(--text-3); cursor: pointer; font-size: 10.5px; font-weight: 700; }
.crew-workflow-history[open] > summary { color: var(--text-1); }
.crew-workflow-history .crew-workflow-row { margin-top: 5px; font-size: 11px; }
.crew-workflow-history .crew-workflow-row:not(.is-attention) { color: var(--text-3); }
.v3-warning { color: #b45309; border-color: color-mix(in srgb, #f59e0b 35%, var(--border)); }
</style>
