<template>
  <div v-if="hasGeneratedFrame" class="frame-asset-actions">
    <button type="button" class="btn btn-sm" :disabled="busyId === `generated-${storyboard.id}`" @click="$emit('register', storyboard)">
      <Loader2 v-if="busyId === `generated-${storyboard.id}`" :size="11" class="animate-spin" />
      {{ t('episode.frameAssets.useGeneratedFirstFrame') }}
    </button>
  </div>
</template>

<script setup>
import { Loader2 } from 'lucide-vue-next'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps({
  storyboard: { type: Object, required: true },
  generating: { type: Boolean, default: false },
  busyId: { type: [String, Number], default: null },
})

defineEmits(['generate', 'register'])

const { t } = useI18n()
const hasGeneratedFrame = computed(() => Boolean(props.storyboard.composed_image || props.storyboard.composedImage))
</script>
