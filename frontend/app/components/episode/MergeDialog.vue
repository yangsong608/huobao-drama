<!-- 合并弹窗（计划点7 自 episode.vue 迁出） -->
<template>
      <div v-if="open" class="overlay" @click.self="$emit('update:open', false)">
        <div class="dialog merge-title-dialog">
          <header class="dialog-head">
            <h2 class="dialog-title">{{ t('episode.export.titleDialog') }}</h2>
            <button class="btn btn-ghost btn-icon" @click="$emit('update:open', false)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </header>
          <div class="dialog-body">
            <label class="field">
              <span class="field-label">{{ t('episode.export.titleLabel') }}</span>
              <input
                v-model="mergeDialog.title"
                class="input"
                maxlength="80"
                :placeholder="t('episode.export.titlePlaceholder')"
                @keydown.enter.prevent="confirmMerge"
              />
            </label>
            <p class="batch-video-note">{{ t('episode.export.titleNote', { n: mergeDialog.ids.length }) }}</p>

            <div class="ai-transition-block">
              <label class="ai-transition-toggle">
                <input
                  v-model="mergeDialog.useAiTransitions"
                  type="checkbox"
                  :disabled="!transitionSupported || !mergeDialogBoundaries.length"
                  @change="mergeDialog.useAiTransitionsTouched = true"
                />
                <span>{{ t('episode.export.aiTransition.toggle') }}</span>
                <span class="dim">
                  {{ t('episode.export.aiTransition.readyHint', { ready: mergeDialogReadyCount, total: mergeDialogBoundaries.length }) }}
                </span>
                <span class="dim">
                  {{ t('episode.export.aiTransition.selectedHint', { n: mergeDialogSelectedCount, total: mergeDialogBoundaries.length }) }}
                </span>
              </label>
              <p v-if="!transitionSupported" class="batch-video-note">{{ t('episode.export.aiTransition.unsupported') }}</p>
              <template v-else>
                <div v-if="mergeDialogBoundaries.length" class="ai-transition-rows">
                  <div
                    v-for="b in mergeDialogBoundaries"
                    :key="`${b.from_storyboard_id}-${b.to_storyboard_id}`"
                    class="ai-transition-row"
                  >
                    <div class="ai-transition-row-head">
                      <label class="ai-transition-pick" :title="t('episode.export.aiTransition.pickHint')">
                        <input
                          type="checkbox"
                          :checked="isMergeBoundarySelected(b)"
                          :aria-label="transitionPairLabel(b)"
                          @change="toggleMergeBoundary(b)"
                        />
                      </label>
                      <span class="ai-transition-pair">{{ transitionPairLabel(b) }}</span>
                      <span :class="['ai-transition-status', transitionStatusClass(b)]">{{ transitionStatusLabel(b) }}</span>
                      <span v-if="transitionRefCountLabel(b)" class="ai-transition-refs-badge">{{ transitionRefCountLabel(b) }}</span>
                      <span v-if="transitionDurationLabel(b)" class="dim ai-transition-duration">{{ transitionDurationLabel(b) }}</span>
                      <span class="ai-transition-actions">
                        <button
                          v-if="b.id"
                          class="btn btn-sm btn-ghost"
                          @click="toggleTransitionPrompt(b)"
                        >
                          {{ t('episode.export.aiTransition.prompt.toggle') }}
                        </button>
                        <button
                          v-if="b.status === 'completed' && b.video_url && !b.stale"
                          class="btn btn-sm"
                          @click="openTransitionPreview(b)"
                        >
                          {{ t('episode.export.aiTransition.preview') }}
                        </button>
                        <button
                          v-if="b.status === 'failed' || b.stale"
                          class="btn btn-sm"
                          :disabled="transitionPreparing"
                          @click="retryTransitionItem(b)"
                        >
                          {{ t('episode.export.aiTransition.retry') }}
                        </button>
                        <button
                          v-if="b.status === 'skipped'"
                          class="btn btn-sm"
                          :disabled="transitionPreparing"
                          @click="retryTransitionItem(b)"
                        >
                          {{ t('episode.export.aiTransition.resume') }}
                        </button>
                        <button
                          v-if="b.enabled !== false && (b.status === 'completed' || b.status === 'failed')"
                          class="btn btn-sm btn-ghost"
                          :disabled="transitionPreparing"
                          @click="skipTransitionItem(b)"
                        >
                          {{ t('episode.export.aiTransition.skip') }}
                        </button>
                      </span>
                    </div>
                    <div v-if="b.id && transitionPromptOpen[transitionPromptKey(b)]" class="ai-transition-prompt">
                      <div class="ai-transition-prompt-head">
                        <span :class="['ai-transition-prompt-source', transitionPromptSourceClass(b)]">
                          {{ transitionPromptSourceLabel(b) }}
                        </span>
                        <button
                          class="btn btn-sm btn-ghost"
                          :disabled="transitionPromptBusy[transitionPromptKey(b)]"
                          @click="analyzeTransitionItem(b)"
                        >
                          {{ transitionPromptBusy[transitionPromptKey(b)]
                            ? t('episode.export.aiTransition.prompt.analyzing')
                            : t('episode.export.aiTransition.prompt.analyze') }}
                        </button>
                      </div>
                      <textarea
                        v-model="transitionPromptDrafts[transitionPromptKey(b)]"
                        class="input ai-transition-prompt-input"
                        rows="3"
                        maxlength="1200"
                        :disabled="transitionPromptBusy[transitionPromptKey(b)]"
                        :aria-label="t('episode.export.aiTransition.prompt.label')"
                        :placeholder="t('episode.export.aiTransition.prompt.placeholder')"
                        @input="markTransitionPromptDirty(b)"
                      />
                      <div class="ai-transition-prompt-actions">
                        <button
                          class="btn btn-sm"
                          :disabled="transitionPromptBusy[transitionPromptKey(b)]"
                          @click="saveTransitionPromptItem(b)"
                        >
                          {{ t('episode.export.aiTransition.prompt.save') }}
                        </button>
                        <button
                          class="btn btn-sm btn-primary"
                          :disabled="transitionPromptBusy[transitionPromptKey(b)]
                            || b.status === 'processing' || b.status === 'pending'"
                          @click="regenerateTransitionWithPrompt(b)"
                        >
                          {{ t('episode.export.aiTransition.prompt.regenerate') }}
                        </button>
                      </div>
                      <p v-if="transitionPromptEffectiveSource(b) === 'fallback'" class="ai-transition-prompt-note">
                        {{ t('episode.export.aiTransition.prompt.fallbackNote') }}
                      </p>
                      <p class="ai-transition-prompt-note">{{ t('episode.export.aiTransition.prompt.hint') }}</p>
                    </div>
                  </div>
                </div>
                <p v-else class="batch-video-note">{{ t('episode.export.aiTransition.needTwoShots') }}</p>
                <div class="ai-transition-pickers">
                  <label class="field">
                    <span class="field-label">{{ t('episode.export.aiTransition.duration') }}</span>
                    <select v-model.number="mergeDialog.duration" class="input">
                      <option v-for="seconds in [2, 3, 4, 5]" :key="seconds" :value="seconds">{{ seconds }}s</option>
                    </select>
                  </label>
                  <label class="field">
                    <span class="field-label">{{ t('episode.export.aiTransition.audioMode') }}</span>
                    <select v-model="mergeDialog.audioMode" class="input">
                      <option value="ambient">{{ t('episode.export.aiTransition.audioAmbient') }}</option>
                      <option value="silent">{{ t('episode.export.aiTransition.audioSilent') }}</option>
                    </select>
                  </label>
                </div>
                <p class="batch-video-note">{{ t('episode.export.aiTransition.fallbackHint') }}</p>
              </template>
            </div>
          </div>
          <footer class="dialog-foot">
            <button class="btn" @click="$emit('update:open', false)">{{ t('common.cancel') }}</button>
            <button
              class="btn"
              :disabled="!transitionSupported || transitionPreparing || transitionBusy || !mergeDialogSelectedCount"
              @click="generateMissingTransitions"
            >
              {{ t('episode.export.aiTransition.regenerateMissing') }}
            </button>
            <button class="btn btn-primary" :disabled="!mergeDialog.ids.length || remoteReadonly" :title="remoteReadonly ? t('remote.readonly.notice') : undefined" @click="confirmMerge">
              {{ t('episode.export.mergeSelected', { n: mergeDialog.ids.length }) }}
            </button>
          </footer>
        </div>
      </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

defineProps({
  open: { type: Boolean, default: false },
  mergeDialog: { type: Object, required: true },
  mergeDialogBoundaries: { type: Array, default: () => [] },
  mergeDialogReadyCount: { type: Number, default: 0 },
  mergeDialogSelectedCount: { type: Number, default: 0 },
  transitionSupported: { type: Boolean, default: false },
  transitionPreparing: { type: Boolean, default: false },
  transitionBusy: { type: Boolean, default: false },
  remoteReadonly: { type: Boolean, default: false },
  transitionPromptBusy: { type: Object, default: () => ({}) },
  transitionPromptDrafts: { type: Object, default: () => ({}) },
  transitionPromptOpen: { type: Object, default: () => ({}) },
  confirmMerge: { type: Function, required: true },
  isMergeBoundarySelected: { type: Function, required: true },
  toggleMergeBoundary: { type: Function, required: true },
  transitionPairLabel: { type: Function, required: true },
  transitionStatusClass: { type: Function, required: true },
  transitionStatusLabel: { type: Function, required: true },
  transitionRefCountLabel: { type: Function, required: true },
  transitionDurationLabel: { type: Function, required: true },
  toggleTransitionPrompt: { type: Function, required: true },
  openTransitionPreview: { type: Function, required: true },
  retryTransitionItem: { type: Function, required: true },
  skipTransitionItem: { type: Function, required: true },
  transitionPromptKey: { type: Function, required: true },
  transitionPromptSourceClass: { type: Function, required: true },
  transitionPromptSourceLabel: { type: Function, required: true },
  transitionPromptEffectiveSource: { type: Function, required: true },
  analyzeTransitionItem: { type: Function, required: true },
  markTransitionPromptDirty: { type: Function, required: true },
  saveTransitionPromptItem: { type: Function, required: true },
  regenerateTransitionWithPrompt: { type: Function, required: true },
  generateMissingTransitions: { type: Function, required: true },
})

defineEmits(['update:open'])
</script>

<style scoped>
/* 页内通用类在本组件内复制一份（子组件不继承父页 scope，样式保持渲染等价） */

.ai-transition-status {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-outline);
  color: var(--text-2);
}
.ai-transition-status.ok { color: var(--success); }
.ai-transition-status.failed { color: var(--error); }
.ai-transition-status.pending { color: var(--accent); }
.field { display: flex; flex-direction: column; gap: 5px; }
.field-label { font-size: 12px; font-weight: 500; color: var(--text-1); }
/* 随组件迁出的合并弹窗样式（计划点7） */
.ai-transition-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--surface-outline);
}
.ai-transition-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-1);
  cursor: pointer;
}
.ai-transition-toggle input { accent-color: var(--accent); }
.ai-transition-pick { display: flex; align-items: center; }
.ai-transition-pick input {
  width: 13px;
  height: 13px;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}
.ai-transition-rows {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 320px;
  overflow: auto;
}
.ai-transition-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 5px 7px;
  border: 1px solid var(--surface-outline);
  border-radius: 6px;
  background: var(--bg-hover);
  font-size: 11px;
}
.ai-transition-row-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ai-transition-pair { min-width: 104px; color: var(--text-1); }
.ai-transition-duration { white-space: nowrap; }
.ai-transition-actions { display: flex; gap: 4px; margin-left: auto; }
.ai-transition-prompt {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px dashed var(--surface-outline);
}
.ai-transition-prompt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ai-transition-prompt-source {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-outline);
  color: var(--text-2);
  font-size: 10px;
}
.ai-transition-prompt-source.source-ai { color: var(--success); }
.ai-transition-prompt-source.source-fallback { color: var(--accent); }
.ai-transition-prompt-source.source-manual { color: var(--text-1); }
.ai-transition-prompt-input {
  width: 100%;
  min-height: 58px;
  resize: vertical;
  font-size: 11px;
  line-height: 1.5;
}
.ai-transition-prompt-actions { display: flex; justify-content: flex-end; gap: 6px; }
.ai-transition-prompt-note { margin: 0; color: var(--text-2); font-size: 10px; line-height: 1.4; }
.merge-title-dialog { width: min(760px, calc(100vw - 48px)); }
.ai-transition-refs-badge {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  background: var(--bg-hover);
  border: 1px solid var(--surface-outline);
  color: var(--text-2);
  white-space: nowrap;
}
.ai-transition-pickers {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.batch-video-note { margin: 4px 0 0; font-size: 11px; color: var(--text-3); line-height: 1.6; }
</style>
