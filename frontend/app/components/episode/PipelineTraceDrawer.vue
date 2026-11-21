<!-- 流水线追踪抽屉（计划点7 自 episode.vue 迁出） -->
<template>
      <div v-if="open" class="task-drawer-overlay" @click.self="$emit('update:open', false)">
        <aside class="task-drawer" role="dialog" aria-modal="true" :aria-label="t('settings.pipeline.trace', '步骤追踪')">
          <div class="task-drawer-head">
            <div>
              <div class="video-task-title">{{ t('settings.pipeline.trace', '步骤追踪') }}</div>
              <div class="video-task-meta">{{ selectedChainName }} · #{{ splitJob?.id }} · {{ traceStatusLabel(splitJob?.status) }}</div>
            </div>
            <button class="btn btn-ghost btn-icon" :aria-label="t('common.close')" @click="$emit('update:open', false)"><X :size="14" /></button>
          </div>
          <div v-if="pipelineTrace.loading" class="task-drawer-empty">{{ t('common.loading') }}</div>
          <div v-else class="pipeline-trace-list">
            <div v-for="step in pipelineTrace.steps" :key="step.id" class="pipeline-trace-step">
              <div class="pipeline-trace-head">
                <span class="tag">{{ traceStatusLabel(step.status) }}</span>
                <strong>{{ traceStepLabel(step.step_key) }}</strong>
                <span class="dim">{{ traceItemLabel(step) }}</span>
                <span v-if="step.attempts > 1" class="tag">×{{ step.attempts }}</span>
              </div>
              <div v-if="step.issues?.length" class="pipeline-trace-issues">
                <div v-for="(issue, idx) in step.issues" :key="idx">{{ issue }}</div>
              </div>
            </div>
            <div v-if="!pipelineTrace.steps.length" class="task-drawer-empty">{{ t('settings.pipeline.traceLabels.empty') }}</div>
          </div>
        </aside>
      </div>
</template>

<script setup>
import { X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

defineProps({
  open: { type: Boolean, default: false },
  pipelineTrace: { type: Object, required: true },
  selectedChainName: { type: String, default: '' },
  splitJob: { type: Object, default: null },
  traceStatusLabel: { type: Function, required: true },
  traceStepLabel: { type: Function, required: true },
  traceItemLabel: { type: Function, required: true },
})

defineEmits(['update:open'])
</script>

<style scoped>
/* 页内通用类在本组件内复制一份（子组件不继承父页 scope，样式保持渲染等价） */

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
/* 随组件迁出的流水线追踪样式（计划点7） */
.pipeline-trace-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  overflow: auto;
}
.pipeline-trace-step {
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 8px 10px;
}
.pipeline-trace-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 12px;
}
.pipeline-trace-issues {
  margin-top: 4px;
  color: var(--danger, #d9534f);
  font-size: 12px;
  line-height: 1.5;
}
/* 页内共享类在本组件内复制一份（子组件不继承父页 scope，样式保持渲染等价） */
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
</style>
