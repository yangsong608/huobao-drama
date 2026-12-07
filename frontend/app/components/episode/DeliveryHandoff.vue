<template>
  <div class="handoff-actions">
    <button class="btn btn-sm" type="button" :disabled="busy" @click="download"><Download :size="14" />{{ labels.download }}</button>
    <span v-if="busy" role="status">{{ labels.loading }}</span>
    <span v-if="error" role="alert">{{ error }}</span>
    <ul v-if="blockers.length"><li v-for="item in blockers" :key="item">{{ blockerLabel(item) }}</li></ul>
  </div>
</template>
<script setup>
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Download } from 'lucide-vue-next'
import { api } from '~/composables/useApi'
import { useRepairLabels } from '~/composables/useRepairLabels'
const props = defineProps({ episodeId: { type: Number, required: true } })
const { locale } = useI18n()
const label = useRepairLabels()
function blockerLabel(text) {
  const fixed = {
    'Current film is missing or unreadable': '当前成片缺失或无法读取',
    'Current film has no valid frozen delivery record': '当前成片没有有效的冻结交付记录',
  }
  if (text.startsWith('交付复核尚未确认：')) {
    const fields = { visual: '画面及动作', audio: '逐句说话人、内容、停连与重叠', subtitles: '字幕内容及对应', timing: '时长与时间窗', readability: '字幕与画面可读性' }
    const key = text.slice('交付复核尚未确认：'.length)
    return `${label('交付复核尚未确认')}：${label(fields[key] || key)}`
  }
  return label(fixed[text] || text)
}
const messages = { zh: { download: '下载交付清单', loading: '读取中' }, en: { download: 'Download delivery manifest', loading: 'Loading' }, ja: { download: '納品一覧をダウンロード', loading: '読み込み中' }, ko: { download: '납품 목록 다운로드', loading: '불러오는 중' } }
const labels = computed(() => messages[locale.value] || messages.zh)
const busy = ref(false), error = ref(''), blockers = ref([])
async function download() {
  if (busy.value) return
  const id = props.episodeId
  busy.value = true; error.value = ''; blockers.value = []
  try {
    const manifest = await api.get(`/episodes/${id}/delivery-handoff`)
    if (id !== props.episodeId) return
    blockers.value = manifest.blockers || []
    const url = URL.createObjectURL(new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a'); link.href = url; link.download = `episode-${id}-delivery.json`; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (err) { if (id === props.episodeId) error.value = err.message } finally { busy.value = false }
}
</script>
<style scoped>
.handoff-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 8px 0; font-size: 12px; }
ul { flex-basis: 100%; margin: 0; overflow-wrap: anywhere; }
</style>
