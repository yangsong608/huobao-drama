<template>
  <div class="writer-profile" role="status" aria-label="编剧执行依据">
    <span v-if="loading">编剧工作包加载中</span>
    <span v-else-if="error">{{ error }}</span>
    <template v-else-if="profile">
      <span>编剧工作包 #{{ profile.id }} · v{{ profile.revision }}</span>
      <span>文本配置 #{{ profile.content.modelBindings?.textConfigId || '-' }}<template v-if="profile.content.model"> · {{ profile.content.model }}</template></span>
    </template>
    <span v-else>编剧工作包未发布</span>
    <NuxtLink to="/settings?tab=agents">岗位设置</NuxtLink>
    <button type="button" :disabled="loading" title="刷新编剧执行依据" aria-label="刷新编剧执行依据" @click="load"><RefreshCw :size="13" /></button>
  </div>
</template>

<script setup>
import { api } from '~/composables/useApi'
import { RefreshCw } from 'lucide-vue-next'
const emit = defineEmits(['version'])
const profile = ref(null)
const loading = ref(true)
const error = ref('')
async function load() {
  loading.value = true
  error.value = ''
  emit('version', null)
  try { profile.value = await api.get('/crew/script_rewriter/effective') }
  catch (e) { error.value = e.message || '读取编剧工作包失败' }
  finally { loading.value = false; emit('version', error.value ? null : profile.value?.id || null) }
}
onMounted(load)
</script>

<style scoped>
.writer-profile { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; font-size: 12px; max-width: 380px; }
.writer-profile span, .writer-profile a { overflow-wrap: anywhere; }
</style>
