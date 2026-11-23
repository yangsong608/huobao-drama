<template>
  <section class="studio-frame">
    <p v-if="legacyNotice" class="studio-notice">
      原有小说已保留为短剧导入源；新创作请在小说工坊中进行。
    </p>
    <div v-if="error" class="studio-message" role="alert">
      <h1>无法打开小说工坊</h1>
      <p>{{ error }}</p>
      <button type="button" class="btn btn-primary" @click="reload">重新载入</button>
    </div>
    <div v-else-if="!ready" class="studio-message" role="status">
      <span class="studio-spinner" aria-hidden="true" />
      正在打开小说工坊…
    </div>
    <iframe
      v-if="ready"
      :key="revision"
      :src="src"
      title="火宝小说工坊"
      data-studio-host="huobao"
      class="studio-content"
    />
  </section>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue'
const props = defineProps<{ legacyNovelId?: string | string[] }>()
const ready = ref(false),
  error = ref(''),
  src = ref('/yinghui/worlds'),
  revision = ref(0),
  legacyNotice = ref(false)
async function reload() {
  ready.value = false
  error.value = ''
  try {
    const response = await fetch('/api/v1/novel-studio/health')
    const health = await response.json()
    if (!response.ok || !health.data?.available)
      throw new Error(
        health.data?.hint || '小说工坊尚未安装，请同步共享代码后重新启动火宝。',
      )
    if (!health.data.frontend)
      throw new Error('小说工坊前端尚未安装，请重新同步共享代码。')
    const id = Array.isArray(props.legacyNovelId)
      ? props.legacyNovelId[0]
      : props.legacyNovelId
    if (id && /^\d+$/.test(id)) {
      const mapping = await (
        await fetch(`/api/v1/novel-studio/sources/${encodeURIComponent(id)}`)
      ).json()
      if (mapping.data?.source_id)
        src.value = `/yinghui/novels/${encodeURIComponent(mapping.data.source_id)}`
      else {
        legacyNotice.value = true
        src.value = '/yinghui/novels'
      }
    }
    revision.value++
    ready.value = true
  } catch (e) {
    error.value =
      e instanceof Error ? e.message : '无法打开小说工坊，请检查火宝运行日志。'
  }
}
onMounted(reload)
</script>
<style scoped>
.studio-frame {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--surface-base);
}
.studio-content {
  display: block;
  border: 0;
  width: 100%;
  flex: 1;
  min-height: 0;
  background: var(--surface-base);
  color-scheme: normal;
}
.studio-message {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: var(--sp-4);
  padding: var(--sp-12) var(--sp-6);
  text-align: center;
  color: var(--text-2);
}
.studio-message h1 { font-size: 20px; }
.studio-message p { max-width: 42em; }
.studio-notice {
  padding: var(--sp-2) var(--sp-6);
  font-size: 12px;
  margin: 0;
  background: var(--accent-bg);
  color: var(--accent-text);
  border-bottom: 1px solid var(--border);
}
.studio-spinner {
  width: 24px;
  height: 24px;
  border: 2px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: studio-spin .8s linear infinite;
}
@keyframes studio-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .studio-spinner { animation: none; } }
</style>
