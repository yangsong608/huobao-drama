<!-- 任务中心抽屉（计划点7 自 episode.vue 迁出；仅模板与样式下沉，状态经 props 桥接） -->
<template>
      <div v-if="open" class="task-drawer-overlay" @click.self="requestClose">
        <aside ref="dialogRef" class="task-drawer" role="dialog" aria-modal="true" :aria-label="t('episode.tasks.centerTitle')" @keydown="onKeydown">
          <header class="task-drawer-head">
            <div>
              <div class="video-task-title">{{ t('episode.tasks.centerTitle') }}</div>
              <div class="video-task-meta">{{ t('episode.tasks.metaCenter', { n: taskCenterRows.length, active: taskCenterActiveCount }) }}</div>
            </div>
            <div class="task-drawer-head-actions">
              <button class="btn btn-sm" :disabled="!genTaskClearableCount || clearTasks.loading" @click="clearTasks.open = true">
                <Trash2 :size="12" />
                {{ t('episode.tasks.clear') }}
              </button>
              <button class="btn btn-sm" @click="loadGenTasks">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                {{ t('common.refresh') }}
              </button>
              <button ref="closeRef" class="btn btn-ghost btn-icon" :aria-label="t('common.close')" @click="requestClose"><X :size="14" /></button>
            </div>
          </header>
          <div class="video-task-metrics task-drawer-metrics">
            <span class="video-task-metric is-pending">{{ t('episode.vid.metricPending', { n: taskCenterActiveCount }) }}</span>
            <span class="video-task-metric is-done">{{ t('episode.vid.metricDone', { n: taskCenterDoneCount }) }}</span>
            <span class="video-task-metric is-failed">{{ t('episode.vid.metricFailed', { n: taskCenterFailedCount }) }}</span>
          </div>
          <div class="task-center-tabs" role="tablist" :aria-label="t('episode.tasks.centerTitle')">
            <button
              v-for="tabItem in taskCenterTabs"
              :key="tabItem.key"
              type="button"
              role="tab"
              :aria-selected="tab === tabItem.key"
              :class="['task-center-tab', { on: tab === tabItem.key }]"
              @click="$emit('update:tab', tabItem.key)"
            >
              <span>{{ tabItem.label }}</span>
              <span v-if="tabItem.count" class="task-center-tab-count">{{ tabItem.count }}</span>
              <span v-if="tabItem.active" class="task-center-tab-active" :title="t('episode.tasks.activeHint')">{{ tabItem.active }}</span>
            </button>
          </div>
          <div v-if="!visibleTaskCenterRows.length" class="step-empty task-drawer-empty">
            <div class="empty-visual">
              <ListTodo :size="32" />
            </div>
            <div class="empty-title">{{ t('episode.tasks.emptyTitle') }}</div>
            <div class="empty-desc">{{ t('episode.tasks.emptyDesc') }}</div>
          </div>
          <div v-else class="video-task-table task-drawer-body">
            <div
              v-for="row in visibleTaskCenterRows"
              :key="row.key"
              :class="['video-task-row', 'gen-task-row', 'is-' + row.statusClass]"
            >
              <div :class="['video-task-preview', { 'is-audio': row.previewType === 'audio' }]">
                <video
                  v-if="row.previewType === 'video' && row.previewUrl"
                  :src="genTaskPreviewSrc(row.previewUrl)"
                  :poster="posterOf(genTaskPreviewSrc(row.previewUrl)) || undefined"
                  controls
                  preload="none"
                  playsinline
                  webkit-playsinline
                />
                <audio
                  v-else-if="row.previewType === 'audio' && row.previewUrl"
                  :src="genTaskPreviewSrc(row.previewUrl)"
                  controls
                  preload="none"
                />
                <img
                  v-else-if="row.previewType === 'image' && row.previewUrl"
                  :src="thumbOf(genTaskPreviewSrc(row.previewUrl))"
                  :alt="row.targetLabel"
                  loading="lazy"
                  @error="thumbFallback($event, genTaskPreviewSrc(row.previewUrl))"
                  @click="openImageViewer(genTaskPreviewSrc(row.previewUrl), row.targetLabel)"
                />
                <div v-else class="video-task-empty">
                  <Loader2 v-if="row.statusClass === 'pending'" :size="18" class="animate-spin" />
                  <svg v-else width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
                </div>
                <span class="video-task-index">{{ genTaskKindLabel(row.kind, row.transitionId) }}</span>
              </div>
              <div class="video-task-main">
                <div class="video-task-line">
                  <strong class="video-task-name truncate">{{ row.targetLabel }}</strong>
                </div>
                <div class="video-task-meta-line">
                  <span class="video-task-loc truncate">{{ row.providerLabel }}</span>
                  <template v-if="genTaskDuration(row)">
                    <span class="video-task-sep">·</span>
                    <span>{{ t('episode.tasks.duration', { dur: genTaskDuration(row) }) }}</span>
                  </template>
                  <template v-if="typeof row.id === 'number'">
                    <span class="video-task-sep">·</span>
                    <span>#{{ row.id }}</span>
                  </template>
                </div>
                <div v-if="row.detail" class="video-task-detail truncate" :title="row.detail">{{ row.detail }}</div>
                <div v-if="row.errorMsg" class="video-task-error" :title="row.errorMsg">
                  {{ mapError(row.errorMsg) }}
                  <div v-if="row.kind === 'video'" class="flex gap-2">
                    <button v-if="row.recoverable" class="btn btn-sm" @click.stop="recoverTask(row.id, row.storyboardId)">{{ t('episode.recovery.restore') }}</button>
                    <button class="btn btn-sm" @click.stop="copyTaskDiagnostics(row.id)">{{ t('episode.recovery.diagnostics') }}</button>
                  </div>
                  <div v-if="row.kind === 'video' && videoModerationHint(row.errorMsg)" class="video-task-error-hint">{{ videoModerationHint(row.errorMsg) }}</div>
                </div>
                <span v-if="row.ttsUnknown || row.kind === 'video' && row.statusClass !== 'done'" role="status">系统保留原任务及已取得的结果，提交结果未知时不会重复发送，其他任务继续执行。</span>
              </div>
              <span :class="['video-task-status', 'is-' + row.statusClass]">
                <span :class="['dot', row.statusClass === 'done' && 'ok', row.statusClass === 'pending' && 'pending']" />
                {{ row.statusLabel }}
              </span>
            </div>
          </div>
        </aside>
      </div>
</template>

<script setup>
import { nextTick, ref, watch } from 'vue'
import { Trash2, X, ListTodo, Loader2 } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { mapError } from '~/composables/useToast'
import { thumbOf, thumbFallback, posterOf } from '~/composables/useMedia'
import { isTopOverlay, useOverlayHistory } from '~/composables/useOverlayHistory'
import TtsSubmissionReconciliation from './TtsSubmissionReconciliation.vue'
import VideoSubmissionReconciliation from './VideoSubmissionReconciliation.vue'

const { t } = useI18n()
const props = defineProps({
  open: { type: Boolean, default: false },
  taskCenterRows: { type: Array, default: () => [] },
  taskCenterTabs: { type: Array, default: () => [] },
  tab: { type: String, default: '' },
  taskCenterActiveCount: { type: Number, default: 0 },
  taskCenterDoneCount: { type: Number, default: 0 },
  taskCenterFailedCount: { type: Number, default: 0 },
  visibleTaskCenterRows: { type: Array, default: () => [] },
  genTaskClearableCount: { type: Number, default: 0 },
  clearTasks: { type: Object, required: true },
  loadGenTasks: { type: Function, required: true },
  genTaskPreviewSrc: { type: Function, required: true },
  genTaskDuration: { type: Function, required: true },
  genTaskKindLabel: { type: Function, required: true },
  videoModerationHint: { type: Function, required: true },
  recoverTask: { type: Function, required: true },
  copyTaskDiagnostics: { type: Function, required: true },
  openImageViewer: { type: Function, required: true },
})

const emit = defineEmits(['update:open', 'update:tab'])
const dialogRef = ref(null)
const closeRef = ref(null)
const overlay = useOverlayHistory(requestClose)

watch(() => props.open, async (open) => {
  if (!open) {
    overlay.close()
    return
  }
  overlay.open()
  await nextTick()
  focusInitialControl()
})

function requestClose() {
  emit('update:open', false)
}

function focusInitialControl() {
  closeRef.value?.focus({ preventScroll: true })
}

function focusableElements() {
  if (!dialogRef.value) return []
  return [...dialogRef.value.querySelectorAll(
    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), audio[controls], video[controls], [tabindex]:not([tabindex="-1"])',
  )].filter(element => element.getClientRects().length && element.getAttribute('aria-hidden') !== 'true')
}

function onKeydown(event) {
  if (event.defaultPrevented || !isTopOverlay(requestClose)) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    requestClose()
    return
  }
  if (event.key !== 'Tab') return
  const focusable = focusableElements()
  if (!focusable.length) return
  event.preventDefault()
  const current = focusable.indexOf(document.activeElement)
  const next = current < 0
    ? (event.shiftKey ? focusable.length - 1 : 0)
    : (current + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length
  focusable[next].focus()
}
</script>

<style scoped>
/* 页内通用类在本组件内复制一份（子组件不继承父页 scope，样式保持渲染等价） */

/* Step Empty State */
.step-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  flex: 1; min-height: 300px; gap: 10px; padding: 46px;
  animation: fadeIn 0.3s var(--ease-out);
}
.empty-visual {
  width: 72px; height: 72px; border-radius: 22px;
  background: var(--bg-1); color: var(--accent);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-sm);
  display: flex; align-items: center; justify-content: center;
  margin-bottom: 8px;
}
.empty-title { font-size: 22px; font-weight: 700; font-family: var(--font-display); color: var(--text-0); }
.empty-desc { font-size: 13px; color: var(--text-2); max-width: 420px; text-align: center; line-height: 1.8; }
.step-empty-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: center; }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--bg-3); flex-shrink: 0; }
.dot.ok { background: var(--success); }
.dot.pending {
  background: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-glow);
}
.video-task-title {
  font-size: 13px;
  line-height: 1.2;
  font-weight: 850;
  color: var(--text-0);
}
.video-task-meta {
  margin-top: 3px;
  font-size: 11px;
  line-height: 1.35;
  color: var(--text-3);
}
.video-task-metrics {
  margin-left: auto;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex-wrap: wrap;
}
.video-task-metric,
.video-task-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 22px;
  padding: 0 8px;
  border: 1px solid var(--surface-outline);
  border-radius: 999px;
  background: var(--overlay-track);
  color: var(--text-2);
  font-size: 11px;
  font-weight: 750;
  white-space: nowrap;
}
.video-task-metric.is-done,
.video-task-status.is-done {
  color: var(--success);
  border-color: var(--success-bg);
  background: var(--success-bg);
}
.video-task-metric.is-pending,
.video-task-status.is-pending,
.video-task-status.is-ready {
  color: var(--accent-text);
  border-color: var(--accent-glow);
  background: var(--accent-bg);
}
.video-task-metric.is-failed,
.video-task-status.is-failed,
.video-task-status.is-blocked {
  color: var(--warning);
  border-color: var(--warning-bg);
  background: var(--warning-bg);
}
.video-task-table {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}
.video-task-error-hint {
  margin-top: 3px;
  color: var(--accent-text);
  font-weight: 600;
}
.video-task-row {
  position: relative;
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-top: 1px solid var(--surface-outline);
  transition: background 0.16s var(--ease-out), border-color 0.16s var(--ease-out);
  cursor: pointer;
}
.video-task-row:first-child {
  border-top: 0;
}
.video-task-row:hover,
.video-task-row.is-pending {
  background: var(--bg-hover);
}
.video-task-row.is-failed {
  background: var(--error-bg);
}
.video-task-row.active {
  background: var(--sel-bg);
  box-shadow: inset 0 0 0 1.5px var(--sel), 0 0 0 3px var(--sel-glow);
}
.video-task-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.video-task-preview {
  position: relative;
  width: 56px;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border: 1px solid var(--surface-outline);
  border-radius: var(--radius-sm);
  background: var(--bg-2);
}
.video-task-preview video,
.video-task-preview img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}
.video-task-empty {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-3);
}
.video-task-index {
  position: absolute;
  left: 3px;
  top: 3px;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(0,0,0,0.56);
  color: #fff;
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 800;
}
.video-task-main {
  min-width: 0;
}
.video-task-line {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}
.video-task-name {
  min-width: 0;
  font-size: 12px;
  line-height: 1.35;
  color: var(--text-0);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.video-task-meta-line {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
  font-size: 10.5px;
  color: var(--text-3);
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
}
.video-task-loc {
  color: var(--text-2);
}
.video-task-sep { color: var(--text-3); opacity: 0.5; }
.video-task-error {
  margin-top: 5px;
  font-size: 11px;
  line-height: 1.45;
  color: var(--error);
}
.video-task-error-hint {
  margin-top: 3px;
  color: var(--accent-text, var(--accent));
  font-weight: 600;
}
.video-task-status {
  justify-self: end;
  align-self: center;
}
/* 行内紧凑状态（窄列表用）：小圆点 + 文字 */
/* 以下为随组件迁出的弹层专属样式（计划点7） */
.gen-task-row {
  grid-template-columns: 84px minmax(0, 1fr) auto;
  cursor: default;
}
.gen-task-row .video-task-preview img {
  cursor: zoom-in;
}
.task-drawer-overlay {
  position: fixed;
  inset: 0;
  z-index: 118;
  display: flex;
  justify-content: flex-end;
  background: var(--scrim);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  animation: fadeIn 0.18s var(--ease-out);
}
.task-drawer {
  width: min(560px, 100vw);
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--panel-bg);
  border-left: 1px solid var(--panel-border);
  box-shadow: var(--shadow-xl);
  animation: taskDrawerIn 0.22s var(--ease-out);
}
@keyframes taskDrawerIn {
  from { transform: translateX(24px); opacity: 0; }
  to { transform: translateX(0); opacity: 1; }
}
.task-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--surface-outline);
}
.task-drawer-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.task-drawer-metrics {
  padding: 10px 16px;
  border-bottom: 1px solid var(--surface-outline);
}
.task-drawer-body {
  flex: 1;
  overflow-y: auto;
}
.task-drawer-empty {
  flex: 1;
  justify-content: center;
}
.task-center-tabs {
  display: flex;
  gap: 4px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--surface-outline);
  overflow-x: auto;
}
.task-center-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--text-3);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.task-center-tab:hover {
  background: var(--surface-soft);
  color: var(--text-1);
}
.task-center-tab.on {
  background: var(--accent-bg);
  border-color: var(--surface-outline-strong);
  color: var(--text-1);
}
.task-center-tab-count {
  font-variant-numeric: tabular-nums;
  opacity: 0.72;
}
.task-center-tab-active {
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--accent);
  color: var(--accent-text);
  font-size: 10px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}
.video-task-detail {
  margin-top: 2px;
  font-size: 11px;
  color: var(--text-3);
}
.video-task-preview.is-audio {
  display: flex;
  align-items: center;
  justify-content: center;
}
.video-task-preview.is-audio audio {
  width: 100%;
  height: 28px;
}
</style>
