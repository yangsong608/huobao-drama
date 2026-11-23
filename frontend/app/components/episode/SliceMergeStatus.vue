<template>
  <div v-if="result && !remote" data-testid="slice-merge-status" role="status" class="slice-merge-status" :class="{ degraded: result.fallback }">
    <span>{{ t('episode.sliceMerge.requested') }}：{{ t(`episode.sliceMerge.${result.requested}`) }}</span>
    <strong>{{ t('episode.sliceMerge.actual') }}：{{ t(`episode.sliceMerge.${result.actual}`) }}</strong>
    <span v-if="result.fallback">{{ t('episode.sliceMerge.fallback') }}：{{ t(`episode.sliceMerge.${result.reason}`) }}</span>
  </div>
</template>
<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { sliceMergePresentation } from '../../utils/slice-merge-status.js'
const props = defineProps({ tasks: { type: Array, default: () => [] }, mediaPath: { type: String, default: '' }, remote: Boolean })
const { t } = useI18n()
// Associate the outcome with the media being watched, including historical takes.
const result = computed(() => {
  if (!props.mediaPath) return null
  const task = props.tasks.find(task => (task.local_path || task.localPath || task.result_url || task.resultUrl) === props.mediaPath)
  return sliceMergePresentation(task)
})
</script>
<style scoped>
.slice-merge-status { display: flex; flex-wrap: wrap; gap: 6px 12px; padding: 10px 12px; font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.slice-merge-status.degraded { color: var(--warning, #ad6813); background: var(--warning-bg, #fff7e6); border-radius: 8px; }
</style>
