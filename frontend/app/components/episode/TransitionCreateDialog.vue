<!-- 过渡创建弹窗（计划点7 自 episode.vue 迁出） -->
<template>
      <div v-if="open" class="overlay" @click.self="$emit('update:open', false)">
        <div class="dialog transition-create-dialog">
          <header class="dialog-head">
            <div class="image-viewer-title">{{ t('episode.audit.transition.title') }}</div>
            <span class="audit-kind-hint">{{ t('episode.audit.transition.kindLabel') }}: {{ t(`episode.audit.transition.kind.${transitionCreate.kind}`) }}</span>
            <button class="btn btn-ghost btn-icon" style="margin-left:auto" @click="$emit('update:open', false)"><X :size="14" /></button>
          </header>
          <div class="dialog-body transition-create-body">
            <label class="transition-create-field">
              <span>{{ t('episode.audit.transition.boundary', { pair: transitionCreatePairLabel() || '—' }) }}</span>
              <select v-if="!transitionCreate.fromId" v-model="transitionCreate.pairKey" class="input" :disabled="transitionCreate.submitting">
                <option v-for="pair in transitionCreatePairs" :key="pair.key" :value="pair.key">{{ pair.label }}</option>
              </select>
              <span v-else class="transition-create-fixed">{{ transitionCreatePairLabel() }}</span>
            </label>
            <label class="transition-create-field">
              <span>{{ t('episode.audit.transition.kindName') }}</span>
              <select v-model="transitionCreate.kind" class="input" :disabled="transitionCreate.submitting">
                <option v-for="option in transitionCreateKindOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </label>
            <label class="transition-create-field">
              <span>{{ t('episode.audit.transition.duration') }}</span>
              <select v-model.number="transitionCreate.duration" class="input" :disabled="transitionCreate.submitting">
                <option v-for="value in transitionCustomDurations" :key="value" :value="value">{{ value }}s</option>
              </select>
            </label>
            <label v-if="transitionCreate.kind === 'fade'" class="transition-create-field">
              <span>{{ t('episode.audit.transition.fadeStyleLabel') }}</span>
              <select v-model="transitionCreate.style" class="input" :disabled="transitionCreate.submitting">
                <option v-for="option in fadeStyleOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
              <span class="dim" style="font-size:11px">{{ t('episode.audit.transition.fadeHint') }}</span>
            </label>
            <label v-if="transitionCreate.kind === 'scene'" class="transition-create-field">
              <span>{{ t('episode.audit.transition.scene') }}</span>
              <select v-model.number="transitionCreate.sceneId" class="input" :disabled="transitionCreate.submitting">
                <option :value="null">{{ t('episode.audit.transition.scenePlaceholder') }}</option>
                <option v-for="scene in transitionCreateScenes" :key="scene.id" :value="scene.id">{{ scene.label }}</option>
              </select>
            </label>
            <template v-if="transitionCreate.kind === 'text'">
              <label class="transition-create-field">
                <span>{{ t('episode.audit.transition.textContent') }}</span>
                <input v-model="transitionCreate.title" class="input" maxlength="20" :disabled="transitionCreate.submitting" :placeholder="t('episode.audit.transition.textHint')" />
              </label>
              <label class="transition-create-field">
                <span>{{ t('episode.audit.transition.textSubtitle') }}</span>
                <input v-model="transitionCreate.subtitle" class="input" maxlength="40" :disabled="transitionCreate.submitting" />
              </label>
              <label class="transition-create-field">
                <span>{{ t('episode.audit.transition.scene') }}</span>
                <select v-model.number="transitionCreate.sceneId" class="input" :disabled="transitionCreate.submitting">
                  <option :value="null">{{ t('episode.audit.transition.scenePlaceholder') }}</option>
                  <option v-for="scene in transitionCreateScenes" :key="scene.id" :value="scene.id">{{ scene.label }}</option>
                </select>
              </label>
            </template>
            <label v-if="transitionCreate.kind !== 'text' && transitionCreate.kind !== 'fade'" class="transition-create-field">
              <span>{{ t('episode.audit.transition.prompt') }}</span>
              <textarea v-model="transitionCreate.prompt" class="input" rows="4" maxlength="1200" :disabled="transitionCreate.submitting" :placeholder="t('episode.audit.transition.promptPlaceholder')" />
            </label>
          </div>
          <footer class="dialog-foot">
            <button class="btn" style="margin-left:auto" :disabled="transitionCreate.submitting" @click="$emit('update:open', false)">{{ t('episode.audit.transition.cancel') }}</button>
            <button class="btn btn-primary" :disabled="transitionCreate.submitting || remoteReadonly" :title="remoteReadonly ? t('remote.readonly.notice') : undefined" @click="transitionCreateSubmit()">
              <Loader2 v-if="transitionCreate.submitting" :size="11" class="animate-spin" />
              {{ transitionCreate.submitting ? t('episode.audit.transition.submitting') : t('episode.audit.transition.submit') }}
            </button>
          </footer>
        </div>
      </div>
</template>

<script setup>
import { X, Loader2 } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

defineProps({
  open: { type: Boolean, default: false },
  transitionCreate: { type: Object, required: true },
  remoteReadonly: { type: Boolean, default: false },
  transitionCustomDurations: { type: Array, default: () => [] },
  transitionCreateKindOptions: { type: Array, default: () => [] },
  transitionCreatePairs: { type: Array, default: () => [] },
  transitionCreateScenes: { type: Array, default: () => [] },
  fadeStyleOptions: { type: Array, default: () => [] },
  transitionCreatePairLabel: { type: Function, required: true },
  transitionCreateSubmit: { type: Function, required: true },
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
/* 随组件迁出的过渡创建样式（计划点7） */
.audit-kind-hint { font-size: 11px; color: var(--text-3); }
.transition-create-dialog { width: min(620px, calc(100vw - 48px)); }
.transition-create-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.transition-create-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--text-2);
}
.transition-create-fixed {
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface-raised);
  font-family: var(--mono, monospace);
  font-size: 12px;
  color: var(--text-1);
}
@media (max-width: 1180px) {
  .dialog.transition-create-dialog { width: 100%; max-width: 100%; }
}
</style>
