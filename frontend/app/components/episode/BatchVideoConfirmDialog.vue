<!-- 批量出片确认弹窗（计划点7 自 episode.vue 迁出；并发数经 v-model:concurrency 双向桥接） -->
<template>
      <div v-if="open" class="overlay" @click.self="$emit('update:open', false)">
        <div class="dialog batch-video-dialog">
          <header class="dialog-head">
            <h2 class="dialog-title">{{ t('episode.vid.confirmTitle') }}</h2>
            <button class="btn btn-ghost btn-icon" @click="$emit('update:open', false)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </header>
          <div class="dialog-body batch-video-body">
            <div class="batch-video-row"><span>{{ t('episode.vid.confirmShots') }}</span><strong>{{ t('episode.vid.confirmShotsValue', { n: batchVideoConfirm.targets.length }) }}</strong></div>
            <div class="batch-video-row"><span>{{ t('episode.vid.confirmTotal') }}</span><strong>{{ t('episode.vid.confirmApprox', { n: batchVideoTotalDuration }) }}</strong></div>
            <div class="batch-video-row"><span>{{ t('episode.vid.confirmModel') }}</span><strong>{{ effectiveVideoModelLabel || t('episode.vid.defaultModel') }}</strong></div>
            <div class="batch-video-row"><span>{{ t('episode.vid.confirmResolution') }}</span><strong>{{ episodeResolutionLabel }}</strong></div>
            <label class="batch-video-row batch-video-concurrency">
              <span>{{ t('episode.vid.confirmConcurrency') }}</span>
              <select v-model.number="concurrency" class="batch-video-concurrency-select">
                <option v-for="n in 5" :key="n" :value="n">{{ n }}</option>
              </select>
            </label>
            <p class="batch-video-concurrency-hint">{{ t('episode.vid.confirmConcurrencyHint') }}</p>
            <p class="batch-video-note">{{ t('episode.vid.confirmNote') }}</p>
          </div>
          <footer class="dialog-foot">
            <button class="btn" @click="$emit('update:open', false)">{{ t('common.cancel') }}</button>
            <button class="btn btn-primary" :disabled="remoteReadonly" :title="remoteReadonly ? t('remote.readonly.notice') : undefined" @click="confirmBatchVideos">{{ t('episode.vid.confirmStart', { n: batchVideoConfirm.targets.length }) }}</button>
          </footer>
        </div>
      </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { computed } from 'vue'

const { t } = useI18n()

const props = defineProps({
  open: { type: Boolean, default: false },
  batchVideoConfirm: { type: Object, required: true },
  batchVideoTotalDuration: { type: String, default: '' },
  effectiveVideoModelLabel: { type: String, default: '' },
  episodeResolutionLabel: { type: String, default: '' },
  remoteReadonly: { type: Boolean, default: false },
  concurrency: { type: Number, default: 2 },
  confirmBatchVideos: { type: Function, required: true },
})

const emit = defineEmits(['update:open', 'update:concurrency'])

// v-model.number 语义保持：number 修饰符由原生输入编译层应用，setter 仅回传
const concurrency = computed({
  get: () => props.concurrency,
  set: (v) => emit('update:concurrency', v),
})
</script>

<style scoped>
/* 随组件迁出的批量出片确认样式（计划点7） */
.batch-video-dialog { width: 420px; max-width: calc(100vw - 48px); }
.batch-video-body { display: flex; flex-direction: column; gap: 10px; }
.batch-video-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
  color: var(--text-2);
  padding: 8px 12px;
  border: 1px solid var(--surface-outline);
  border-radius: var(--radius);
  background: var(--bg-input);
}
.batch-video-row strong { color: var(--text-0); font-weight: 600; }
.batch-video-concurrency-select {
  min-width: 68px;
  padding: 4px 8px;
  border: 1px solid var(--surface-outline);
  border-radius: 8px;
  background: var(--bg-1);
  color: var(--text-0);
  font: inherit;
}
.batch-video-concurrency-hint { margin: -4px 0 0; font-size: 11px; color: var(--text-3); line-height: 1.5; }
.batch-video-note { margin: 4px 0 0; font-size: 11px; color: var(--text-3); line-height: 1.6; }
</style>
