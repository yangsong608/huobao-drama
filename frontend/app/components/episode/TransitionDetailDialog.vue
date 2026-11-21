<!-- 过渡详情弹窗（计划点7 自 episode.vue 迁出） -->
<template>
      <div v-if="open" class="overlay" @click.self="$emit('update:open', false)">
        <div class="dialog transition-detail-dialog">
          <header class="dialog-head">
            <div class="image-viewer-title">{{ t('episode.export.aiTransition.detailTitle') }}</div>
            <span class="ai-transition-kind">{{ transitionKindLabel(transitionDetailBoundary) }}</span>
            <span :class="['ai-transition-status', transitionStatusClass(transitionDetailBoundary)]">
              {{ transitionStatusLabel(transitionDetailBoundary) }}
            </span>
            <span class="dim" style="font-size:11px">{{ transitionPairLabel(transitionDetailBoundary) }}</span>
            <span v-if="transitionDurationLabel(transitionDetailBoundary)" class="dim" style="font-size:11px">
              {{ transitionDurationLabel(transitionDetailBoundary) }}
            </span>
            <button class="btn btn-ghost btn-icon" style="margin-left:auto" @click="$emit('update:open', false)">
              <X :size="14" />
            </button>
          </header>
          <div class="dialog-body transition-detail-body">
            <div v-if="transitionDetailBoundary.video_url" class="transition-detail-video">
              <video
                :key="transitionDetailBoundary.video_url"
                :src="'/' + transitionDetailBoundary.video_url"
                :poster="posterOf('/' + transitionDetailBoundary.video_url) || undefined"
                controls
                preload="metadata"
                playsinline
                webkit-playsinline
              />
            </div>
            <div v-else-if="transitionDetailBoundary.error_msg" class="transition-detail-error">
              {{ mapError(transitionDetailBoundary.error_msg) }}
            </div>
            <div class="transition-detail-modes">
              <span class="dim" style="font-size:11px">{{ t('episode.export.aiTransition.switchKind') }}</span>
              <button
                v-for="option in transitionCreateKindOptions.filter(item => item.value !== transitionKindOf(transitionDetailBoundary))"
                :key="option.value"
                type="button"
                class="btn btn-sm"
                :disabled="transitionDetailBoundary.status === 'processing' || transitionDetailBoundary.status === 'pending'"
                @click="switchTransitionKind(transitionDetailBoundary, option.value)"
              >{{ option.label }}</button>
            </div>
            <template v-if="transitionKindOf(transitionDetailBoundary) === 'ai'">
            <div v-if="transitionDetailEffectiveFrameUrl(transitionDetailBoundary, 'first') || transitionDetailEffectiveFrameUrl(transitionDetailBoundary, 'last')" class="transition-detail-frames">
              <button
                v-if="transitionDetailEffectiveFrameUrl(transitionDetailBoundary, 'first')"
                type="button"
                class="transition-detail-frame"
                @click="openImageViewer('/' + transitionDetailEffectiveFrameUrl(transitionDetailBoundary, 'first'), t('episode.export.aiTransition.firstFrame'))"
              >
                <img :src="'/' + transitionDetailEffectiveFrameUrl(transitionDetailBoundary, 'first')" :alt="t('episode.export.aiTransition.firstFrame')" loading="lazy" />
                <span>{{ t('episode.export.aiTransition.firstFrame') }}</span>
                <span v-if="transitionUploadedFrameUrl(transitionDetailBoundary, 'first')" class="transition-slot-tag">{{ t('episode.export.aiTransition.slotUploadedTag') }}</span>
              </button>
              <button
                v-if="transitionDetailEffectiveFrameUrl(transitionDetailBoundary, 'last')"
                type="button"
                class="transition-detail-frame"
                @click="openImageViewer('/' + transitionDetailEffectiveFrameUrl(transitionDetailBoundary, 'last'), t('episode.export.aiTransition.lastFrame'))"
              >
                <img :src="'/' + transitionDetailEffectiveFrameUrl(transitionDetailBoundary, 'last')" :alt="t('episode.export.aiTransition.lastFrame')" loading="lazy" />
                <span>{{ t('episode.export.aiTransition.lastFrame') }}</span>
                <span v-if="transitionUploadedFrameUrl(transitionDetailBoundary, 'last')" class="transition-slot-tag">{{ t('episode.export.aiTransition.slotUploadedTag') }}</span>
              </button>
            </div>
            <div v-if="transitionDetailBoundary.id" class="transition-detail-slots">
              <div class="transition-slot-row">
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="transitionRefBusy['slot:first:' + transitionDetailBoundary.id]"
                  @click="uploadTransitionSlotImage(transitionDetailBoundary, 'first')"
                >
                  {{ transitionRefBusy['slot:first:' + transitionDetailBoundary.id]
                    ? t('episode.export.aiTransition.slotUploading')
                    : t('episode.export.aiTransition.slotUpload') }}
                </button>
                <button
                  v-if="transitionUploadedFrameUrl(transitionDetailBoundary, 'first')"
                  type="button"
                  class="btn btn-sm btn-ghost"
                  :disabled="transitionRefBusy['slot:first:' + transitionDetailBoundary.id]"
                  @click="resetTransitionSlot(transitionDetailBoundary, 'first')"
                >
                  {{ t('episode.export.aiTransition.slotRestore') }}
                </button>
              </div>
              <div class="transition-slot-row">
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="transitionRefBusy['slot:last:' + transitionDetailBoundary.id]"
                  @click="uploadTransitionSlotImage(transitionDetailBoundary, 'last')"
                >
                  {{ transitionRefBusy['slot:last:' + transitionDetailBoundary.id]
                    ? t('episode.export.aiTransition.slotUploading')
                    : t('episode.export.aiTransition.slotUpload') }}
                </button>
                <button
                  v-if="transitionUploadedFrameUrl(transitionDetailBoundary, 'last')"
                  type="button"
                  class="btn btn-sm btn-ghost"
                  :disabled="transitionRefBusy['slot:last:' + transitionDetailBoundary.id]"
                  @click="resetTransitionSlot(transitionDetailBoundary, 'last')"
                >
                  {{ t('episode.export.aiTransition.slotRestore') }}
                </button>
              </div>
            </div>
            <p v-if="transitionDetailEffectiveFrameUrl(transitionDetailBoundary, 'first') || transitionDetailEffectiveFrameUrl(transitionDetailBoundary, 'last')" class="ai-transition-prompt-note">
              {{ t('episode.export.aiTransition.framesHint') }}
            </p>
            <div v-if="transitionDetailBoundary.id" class="transition-ref-section">
              <div class="transition-ref-head">
                <span class="transition-ref-title">{{ t('episode.export.aiTransition.refsTitle') }}</span>
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="transitionRefBusy['refs:' + transitionDetailBoundary.id]"
                  @click="addTransitionReferences(transitionDetailBoundary)"
                >
                  {{ transitionRefBusy['refs:' + transitionDetailBoundary.id]
                    ? t('episode.export.aiTransition.refsAdding')
                    : t('episode.export.aiTransition.refsAdd') }}
                </button>
                <span class="dim transition-ref-hint">{{ t('episode.export.aiTransition.refsHint', { n: transitionReferenceLimit() }) }}</span>
              </div>
              <p v-if="!transitionReferenceAllowed() && transitionReferenceUrls(transitionDetailBoundary).length" class="ai-transition-prompt-note transition-ref-warning">
                {{ t('episode.export.aiTransition.refsNotAllowed') }}
              </p>
              <div v-if="transitionReferenceUrls(transitionDetailBoundary).length" class="transition-ref-list">
                <div
                  v-for="(url, i) in transitionReferenceUrls(transitionDetailBoundary)"
                  :key="`${url}-${i}`"
                  class="transition-ref-item"
                >
                  <img
                    :src="'/' + url"
                    :alt="t('episode.export.aiTransition.refsTitle')"
                    loading="lazy"
                    @click="openImageViewer('/' + url, t('episode.export.aiTransition.refsTitle'))"
                  />
                  <button
                    type="button"
                    class="transition-ref-remove"
                    :disabled="transitionRefBusy['refs:' + transitionDetailBoundary.id]"
                    :aria-label="t('episode.export.aiTransition.refsRemoved')"
                    @click="removeTransitionReference(transitionDetailBoundary, i)"
                  >
                    <X :size="10" />
                  </button>
                </div>
              </div>
              <p v-else class="dim transition-ref-empty">{{ t('episode.export.aiTransition.refsEmpty') }}</p>
            </div>
            <div class="ai-transition-prompt transition-detail-prompt">
              <div class="ai-transition-prompt-head">
                <span :class="['ai-transition-prompt-source', transitionPromptSourceClass(transitionDetailBoundary)]">
                  {{ transitionPromptSourceLabel(transitionDetailBoundary) }}
                </span>
                <button
                  class="btn btn-sm btn-ghost"
                  :disabled="transitionPromptBusy[transitionPromptKey(transitionDetailBoundary)]"
                  @click="analyzeTransitionItem(transitionDetailBoundary)"
                >
                  {{ transitionPromptBusy[transitionPromptKey(transitionDetailBoundary)]
                    ? t('episode.export.aiTransition.prompt.analyzing')
                    : t('episode.export.aiTransition.prompt.analyze') }}
                </button>
              </div>
              <textarea
                v-model="transitionPromptDrafts[transitionPromptKey(transitionDetailBoundary)]"
                class="input ai-transition-prompt-input"
                rows="4"
                maxlength="1200"
                :disabled="transitionPromptBusy[transitionPromptKey(transitionDetailBoundary)]"
                :aria-label="t('episode.export.aiTransition.prompt.label')"
                :placeholder="t('episode.export.aiTransition.prompt.placeholder')"
                @input="markTransitionPromptDirty(transitionDetailBoundary)"
              />
              <div class="ai-transition-prompt-actions">
                <button
                  class="btn btn-sm"
                  :disabled="transitionPromptBusy[transitionPromptKey(transitionDetailBoundary)]"
                  @click="saveTransitionPromptItem(transitionDetailBoundary)"
                >
                  {{ t('episode.export.aiTransition.prompt.save') }}
                </button>
                <button
                  class="btn btn-sm btn-primary"
                  :disabled="transitionPromptBusy[transitionPromptKey(transitionDetailBoundary)]
                    || transitionDetailBoundary.status === 'processing' || transitionDetailBoundary.status === 'pending'"
                  @click="regenerateTransitionWithPrompt(transitionDetailBoundary)"
                >
                  {{ t('episode.export.aiTransition.prompt.regenerate') }}
                </button>
              </div>
              <p v-if="transitionPromptEffectiveSource(transitionDetailBoundary) === 'fallback'" class="ai-transition-prompt-note">
                {{ t('episode.export.aiTransition.prompt.fallbackNote') }}
              </p>
              <p class="ai-transition-prompt-note">{{ t('episode.export.aiTransition.prompt.hint') }}</p>
            </div>
            </template>
            <template v-else>
              <div class="transition-detail-custom">
                <p v-if="transitionDetailBoundary.degraded" class="ai-transition-prompt-note transition-detail-degraded">
                  {{ t('episode.export.aiTransition.degraded') }}
                </p>
                <div v-if="transitionDetailBoundary.text_content" class="transition-detail-custom-text">
                  <strong>{{ transitionDetailBoundary.text_content }}</strong>
                  <span v-if="transitionDetailBoundary.text_subtitle" class="dim">{{ transitionDetailBoundary.text_subtitle }}</span>
                </div>
                <p v-if="transitionDetailBoundary.prompt" class="transition-detail-custom-text">{{ transitionDetailBoundary.prompt }}</p>
                <p v-if="transitionKindOf(transitionDetailBoundary) === 'fade'" class="transition-detail-custom-note">
                  {{ t('episode.audit.transition.fadeStyleLabel') }}: {{ fadeStyleLabel(transitionDetailBoundary.style) }}
                </p>
                <p v-if="transitionDetailBoundary.scene_id" class="dim transition-detail-custom-note">
                  {{ getSceneName({ scene_id: transitionDetailBoundary.scene_id }) }}
                </p>
                <button
                  class="btn btn-sm"
                  :disabled="transitionDetailBoundary.status === 'processing' || transitionDetailBoundary.status === 'pending'"
                  @click="editTransitionCustom(transitionDetailBoundary)"
                >{{ t('episode.export.aiTransition.editCustom') }}</button>
              </div>
            </template>
          </div>
          <footer class="dialog-foot">
            <button
              class="btn btn-ghost transition-detail-delete"
              :disabled="transitionDetailBoundary.status === 'processing' || transitionDetailBoundary.status === 'pending'"
              :title="transitionDetailBoundary.status === 'processing' || transitionDetailBoundary.status === 'pending' ? t('episode.export.aiTransition.processingHint') : null"
              @click="askDeleteTransition(transitionDetailBoundary)"
            >
              <Trash2 :size="12" />
              {{ t('episode.export.aiTransition.delete') }}
            </button>
            <button class="btn" style="margin-left:auto" @click="$emit('update:open', false)">{{ t('common.close') }}</button>
          </footer>
        </div>
      </div>
</template>

<script setup>
import { X, Trash2 } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { mapError } from '~/composables/useToast'
import { posterOf } from '~/composables/useMedia'

const { t } = useI18n()

defineProps({
  open: { type: Boolean, default: false },
  transitionDetailBoundary: { type: Object, default: null },
  transitionRefBusy: { type: Object, default: () => ({}) },
  transitionPromptBusy: { type: Object, default: () => ({}) },
  transitionPromptDrafts: { type: Object, default: () => ({}) },
  transitionCreateKindOptions: { type: Array, default: () => [] },
  remoteReadonly: { type: Boolean, default: false },
  transitionKindLabel: { type: Function, required: true },
  transitionKindOf: { type: Function, required: true },
  transitionPairLabel: { type: Function, required: true },
  fadeStyleLabel: { type: Function, required: true },
  transitionDurationLabel: { type: Function, required: true },
  transitionStatusLabel: { type: Function, required: true },
  transitionStatusClass: { type: Function, required: true },
  transitionDetailEffectiveFrameUrl: { type: Function, required: true },
  transitionUploadedFrameUrl: { type: Function, required: true },
  transitionReferenceAllowed: { type: Function, required: true },
  transitionReferenceLimit: { type: Function, required: true },
  transitionReferenceUrls: { type: Function, required: true },
  getSceneName: { type: Function, required: true },
  switchTransitionKind: { type: Function, required: true },
  editTransitionCustom: { type: Function, required: true },
  resetTransitionSlot: { type: Function, required: true },
  uploadTransitionSlotImage: { type: Function, required: true },
  removeTransitionReference: { type: Function, required: true },
  addTransitionReferences: { type: Function, required: true },
  openImageViewer: { type: Function, required: true },
  askDeleteTransition: { type: Function, required: true },
  toggleTransitionPrompt: { type: Function, required: true },
  transitionPromptKey: { type: Function, required: true },
  transitionPromptSourceClass: { type: Function, required: true },
  transitionPromptSourceLabel: { type: Function, required: true },
  transitionPromptEffectiveSource: { type: Function, required: true },
  analyzeTransitionItem: { type: Function, required: true },
  markTransitionPromptDirty: { type: Function, required: true },
  saveTransitionPromptItem: { type: Function, required: true },
  regenerateTransitionWithPrompt: { type: Function, required: true },
})

defineEmits(['update:open'])
</script>

<style scoped>
/* 页内通用类在本组件内复制一份（子组件不继承父页 scope，样式保持渲染等价） */

.image-viewer-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-1);
  font-family: var(--font-display);
}
.ai-transition-kind {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--accent-bg);
  color: var(--accent-text);
  font-size: 10px;
}
.ai-transition-status {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-outline);
  color: var(--text-2);
}
.ai-transition-status.ok { color: var(--success); }
.ai-transition-status.failed { color: var(--error); }
.ai-transition-status.pending { color: var(--accent); }
/* 随组件迁出的过渡详情样式（计划点7） */
.transition-detail-modes {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.transition-detail-custom {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-start;
}
.transition-detail-custom-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-1);
}
.transition-detail-degraded { color: var(--warning); }
.transition-detail-custom-note { margin: 0; font-size: 11px; }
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
.transition-detail-dialog { width: min(760px, calc(100vw - 48px)); }
.transition-detail-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.transition-detail-video {
  border-radius: 8px;
  overflow: hidden;
  background: #000;
}
.transition-detail-video video {
  display: block;
  width: 100%;
  max-height: 46vh;
  background: #000;
}
.transition-detail-error {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--error-bg);
  color: var(--error);
  font-size: 12px;
}
.transition-detail-frames { display: flex; gap: 10px; }
.transition-detail-frame {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--surface-outline);
  border-radius: 8px;
  background: var(--bg-hover);
  color: var(--text-2);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  transition: border-color 0.15s var(--ease-out);
}
.transition-detail-frame:hover { border-color: var(--border-strong); }
.transition-detail-frame img {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  border-radius: 5px;
  background: var(--media-surface);
}
.transition-detail-prompt {
  padding: 10px;
  border: 1px solid var(--surface-outline);
  border-radius: 8px;
}
.transition-detail-delete { color: var(--error); }
.transition-detail-delete:hover:not(:disabled) { background: var(--error-bg); }
.transition-slot-tag {
  position: absolute;
  right: 10px;
  top: 8px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  background: var(--primary-bg);
  color: var(--primary);
}
.transition-detail-frame { position: relative; }
.transition-detail-slots { display: flex; gap: 10px; }
.transition-slot-row { display: flex; gap: 8px; flex: 1; }
.transition-slot-row .btn { flex: 1; }
.transition-ref-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--surface-outline);
  border-radius: 8px;
}
.transition-ref-head { display: flex; align-items: center; gap: 8px; }
.transition-ref-title { font-size: 12px; font-weight: 600; }
.transition-ref-hint { font-size: 11px; }
.transition-ref-warning { color: var(--warning, #b58a2b); }
.transition-ref-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.transition-ref-item {
  position: relative;
  width: 86px;
  aspect-ratio: 16 / 9;
  border-radius: 6px;
  overflow: hidden;
  border: 1px solid var(--surface-outline);
}
.transition-ref-item img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  background: var(--media-surface);
  cursor: pointer;
}
.transition-ref-remove {
  position: absolute;
  right: 3px;
  top: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  cursor: pointer;
}
.transition-ref-remove:hover:not(:disabled) { background: var(--error); }
.transition-ref-empty { margin: 0; font-size: 11px; }
</style>
