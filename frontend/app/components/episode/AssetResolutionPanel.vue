<template>
  <!-- 资产身份由系统自动核对：同名同类别归为同一主体，状态不同存成同一主体的新状态。
       这里只交代系统做了什么，不提供需要用户裁决的操作。 -->
  <section v-if="rows.length" class="asset-resolution-panel">
    <details :open="pendingRows.length > 0 || Boolean(error)">
      <summary>
        <strong>{{ label('资产身份自动核对') }}</strong>
        <span v-if="pendingRows.length" class="arp-status is-busy">{{ label('核对中') }} · {{ pendingRows.length }} {{ label('项') }}</span>
        <span v-else class="arp-status">{{ label('已自动处理') }} {{ resolvedRows.length }} {{ label('项') }}</span>
      </summary>
      <p v-if="error" role="alert" class="arp-note is-error">{{ error }}</p>
      <p v-else-if="pendingRows.length" class="arp-note" role="status">
        {{ label('同名、同类别按同一主体自动归档，不需要你确认；状态不同的会作为同一主体的新状态保存。') }}
      </p>
      <ul class="arp-list">
        <li v-for="row in resolvedRows" :key="row.key">
          <span class="arp-kind">{{ label(labels[row.kind]) }}</span>
          <strong class="arp-name">{{ row.incoming.name || row.incoming.location }}</strong>
          <span class="arp-decision">{{ describe(row) }}</span>
        </li>
      </ul>
    </details>
  </section>
</template>
<script setup>
import { computed, ref, watch } from 'vue'
import { api } from '~/composables/useApi'
import { useRepairLabels } from '~/composables/useRepairLabels'
const label = useRepairLabels()
const props = defineProps({
  episodeId: { type: Number, required: true },
})
const emit = defineEmits(['resolved', 'workflow-changed'])
const rows = ref([])
const busy = ref(false)
const error = ref('')
const labels = { characters: '角色', scenes: '场景', props: '道具', animals: '动物', items: '物品', systems: '系统' }
/** 正常情况下后端会即时处理完；这里只是让还没归档的记录显示为"核对中"，不出现确认按钮。 */
const pendingRows = computed(() => rows.value.filter(row => row.status !== 'resolved'))
const resolvedRows = computed(() => rows.value.filter(row => row.status === 'resolved'))
function describe(row) {
  const resolution = row.resolution || {}
  if (resolution.command === 'dismiss') return label('忽略本次重复提取')
  if (resolution.command === 'reuse') return `${label('复用已有身份')} #${resolution.assetId ?? '-'}`
  if (resolution.parentAssetId) return `${label('作为')} #${resolution.parentAssetId} ${label('的新状态保存')}`
  return `${label('新建独立身份')} #${resolution.assetId ?? '-'}`
}
async function load() {
  const id = props.episodeId
  try {
    const result = await api.get(`/episodes/${id}/asset-resolutions`)
    if (id === props.episodeId) rows.value = result || []
  } catch (err) { if (id === props.episodeId) error.value = err.message }
}
/** 历史遗留的待确认记录在这里自愈：打开资产页即让系统自行归档，不打扰用户。 */
async function autoResolve() {
  const id = props.episodeId
  if (busy.value || !id) return
  busy.value = true
  error.value = ''
  try {
    const result = await api.post(`/episodes/${id}/asset-resolutions/auto`, {})
    if (id !== props.episodeId) return
    if (Array.isArray(result?.resolutions)) rows.value = result.resolutions
    else await load()
    emit('resolved')
    emit('workflow-changed')
    if (result?.remaining) error.value = `${label('还有')} ${result.remaining} ${label('项未归档，下次提取或刷新时会继续处理')}`
  } catch (err) {
    if (id === props.episodeId) error.value = `${label('自动核对未完成')}：${err.message}${label('（不影响继续使用，下次提取会再试）')}`
  } finally {
    busy.value = false
  }
}
watch(() => props.episodeId, id => {
  rows.value = []
  error.value = ''
  if (!id) return
  load().then(() => { if (pendingRows.value.length) autoResolve() })
}, { immediate: true })
</script>
<style scoped>
.asset-resolution-panel { padding: 6px 0; border-bottom: 1px solid var(--border); }
summary { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; cursor: pointer; list-style: none; }
summary::-webkit-details-marker { display: none; }
summary strong { font-size: 12px; color: var(--text-2); font-weight: 600; }
.arp-status { font-size: 11px; color: var(--text-3); }
.arp-status.is-busy { color: var(--accent, #f59e0b); }
.arp-note { margin: 8px 0 0; font-size: 11.5px; line-height: 1.6; color: var(--text-3); }
.arp-note.is-error { color: var(--error, #dc2626); }
.arp-list { margin: 8px 0 0; padding: 0; list-style: none; display: grid; gap: 4px; }
.arp-list li { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; font-size: 11.5px; line-height: 1.55; color: var(--text-3); }
.arp-kind { flex: none; padding: 0 5px; border: 1px solid var(--border); border-radius: 3px; font-size: 10.5px; color: var(--text-3); }
.arp-name { color: var(--text-1); font-weight: 600; }
.arp-decision { color: var(--text-3); }
</style>
