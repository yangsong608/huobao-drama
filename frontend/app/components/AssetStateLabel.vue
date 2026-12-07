<template>
  <span v-if="label" class="asset-state-label" :title="related">{{ label }}<span v-if="siblings > 1"> · {{ siblings }}个关联状态</span></span>
</template>

<script setup>
import { computed } from 'vue'
const props = defineProps({ asset: { type: Object, required: true }, assets: { type: Array, default: () => [] } })
const key = computed(() => props.asset.identityKey || props.asset.identity_key)
const rows = computed(() => props.asset.assetStates?.length
  ? props.asset.assetStates
  : key.value ? props.assets.filter(row => (row.identityKey || row.identity_key) === key.value) : [props.asset])
function stateOf(row) {
  const raw = row.assetState || row.asset_state || '{}'
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw
    return Object.values(value || {}).filter(Boolean).join(' · ') || row.time || '默认状态'
  } catch { return row.time || '默认状态' }
}
const siblings = computed(() => new Set(rows.value.map(row => JSON.stringify(row.assetState || row.asset_state || row.time || '{}'))).size)
const label = computed(() => {
  const value = stateOf(props.asset)
  return value === '默认状态' && siblings.value <= 1 ? (props.asset.time || '') : value
})
const related = computed(() => key.value
  ? `${props.asset.canonicalName || props.asset.canonical_name || props.asset.name || props.asset.location} · ${key.value}\n${rows.value.map(stateOf).join('\n')}`
  : label.value)
</script>

<style scoped>
.asset-state-label { display: block; font-size: 12px; color: var(--text-2); overflow-wrap: anywhere; line-height: 1.5; }
</style>
