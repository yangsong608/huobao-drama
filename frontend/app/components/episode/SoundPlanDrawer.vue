<!-- 声音计划抽屉（计划点7 自 episode.vue 迁出） -->
<template>
      <div v-if="open" class="task-drawer-overlay" @click.self="$emit('update:open', false)">
        <aside class="task-drawer sound-plan-drawer" role="dialog" aria-modal="true" :aria-label="t('episode.soundPanel.title')">
          <header class="task-drawer-head">
            <div>
              <div class="video-task-title">{{ t('episode.soundPanel.title') }}</div>
              <div class="video-task-meta">
                <template v-if="soundPlanPanel.plan">
                  {{ t('episode.soundPanel.version', { v: soundPlanPanel.plan.version }) }} ·
                  {{ soundPlanPanel.plan.delivery === 'post' ? t('episode.soundPanel.deliveryPost') : t('episode.soundPanel.deliveryNative') }}
                </template>
                <template v-else>{{ t('episode.soundPanel.empty') }}</template>
              </div>
            </div>
            <div class="task-drawer-head-actions">
              <button
                type="button"
                class="btn btn-sm"
                :disabled="soundPlanPanel.loading || soundPlanBusy || !soundPlanPanel.audioConfigReady || !soundPlanMissingCues.length"
                :title="!soundPlanPanel.audioConfigReady ? t('episode.soundPanel.needAudioConfig') : t('episode.soundPanel.generateAllHint')"
                @click="generateAllSoundCues"
              >
                <Loader2 v-if="soundPlanBusy" :size="11" class="animate-spin" />
                {{ soundPlanBusy ? t('episode.soundPanel.generatingProgress', { done: soundPlanDoneCount, total: soundPlanTotalCount }) : t('episode.soundPanel.generateAll') }}
              </button>
              <button v-if="soundPlanBusy" type="button" class="btn btn-sm" @click="cancelSoundPlanGeneration">
                {{ t('episode.soundPanel.cancelGenerate') }}
              </button>
              <button class="btn btn-ghost btn-icon" :aria-label="t('episode.soundPanel.close')" @click="$emit('update:open', false)"><X :size="14" /></button>
            </div>
          </header>
          <div class="task-drawer-body">
            <div v-if="soundPlanPanel.loading" class="step-empty">{{ t('episode.soundPanel.loading') }}</div>
            <div v-else-if="!soundPlanPanel.plan" class="step-empty">{{ t('episode.soundPanel.empty') }}</div>
            <div v-else class="sound-plan-body">
              <p v-if="soundPlanPanel.plan.summary" class="sound-plan-summary">{{ soundPlanPanel.plan.summary }}</p>
              <p v-if="soundPlanPanel.warnings?.length" class="sound-plan-warning">{{ soundPlanPanel.warnings.join('；') }}</p>
              <section v-for="unit in soundPlanUnits" :key="unit.key" class="sound-unit">
                <div class="sound-unit-head">
                  <b>{{ unit.label }}</b>
                  <span>#{{ unit.from }}–#{{ unit.to }}</span>
                </div>
                <div v-for="track in soundTracks" :key="track.kind" class="sound-track">
                  <div class="sound-track-label">{{ t(`episode.soundPanel.track.${track.kind}`) }}</div>
                  <div class="sound-track-cues">
                    <div v-for="cue in unit.cues.filter(item => item.kind === track.kind)" :key="cue.id" class="sound-cue">
                      <div class="sound-cue-main">
                        <span class="sound-cue-range">#{{ cue.from_shot_number }}–#{{ cue.to_shot_number }}</span>
                        <span class="sound-cue-text">{{ cue.description }}</span>
                        <span v-if="cue.entry" class="dim">{{ t('episode.soundPanel.entry') }}{{ cue.entry }}</span>
                        <span v-if="cue.exit" class="dim">{{ t('episode.soundPanel.exit') }}{{ cue.exit }}</span>
                        <span class="sound-cue-status" :class="'is-' + (cue.generation_status || 'idle')">{{ soundCueStatusLabel(cue) }}</span>
                      </div>
                      <div v-if="cue.kind !== 'silence'" class="sound-cue-actions">
                        <button
                          type="button"
                          class="btn btn-sm"
                          :disabled="soundPlanBusy || !cue.can_generate || cue.generation_status === 'running'"
                          :title="!cue.can_generate ? t('episode.soundPanel.needAudioConfig') : ''"
                          @click="generateSoundCue(cue)"
                        >
                          <Loader2 v-if="cue.generation_status === 'running'" :size="10" class="animate-spin" />
                          {{ cue.asset ? t('episode.soundPanel.regenerate') : t('episode.soundPanel.generate') }}
                        </button>
                        <button v-if="cue.asset" type="button" class="btn btn-sm" @click="toggleSoundCuePreview(cue)">
                          {{ soundPreviewCueId === cue.id ? t('episode.soundPanel.stopPreview') : t('episode.soundPanel.preview') }}
                        </button>
                        <button v-if="cue.asset" type="button" class="btn btn-sm" @click="downloadSoundCue(cue)">
                          {{ t('episode.soundPanel.download') }}
                        </button>
                        <button
                          v-if="cue.asset"
                          type="button"
                          class="btn btn-sm"
                          :disabled="!cue.can_attach || soundPlanAttachingCueId === cue.id"
                          :title="!cue.can_attach ? t('episode.soundPanel.needMerge') : ''"
                          @click="attachSoundCueToMix(cue)"
                        >
                          <Loader2 v-if="soundPlanAttachingCueId === cue.id" :size="10" class="animate-spin" />
                          {{ cue.attached ? t('episode.soundPanel.updateTrack') : t('episode.soundPanel.attach') }}
                        </button>
                      </div>
                      <div v-if="cue.asset" class="sound-cue-asset">
                        <span>{{ t('episode.soundPanel.duration') }} {{ Math.round((cue.asset.durationMs || 0) / 1000) }}s</span>
                        <span v-if="cue.asset.model" class="dim">{{ cue.asset.model }}</span>
                        <span class="dim">{{ formatSoundCueTime(cue) }}</span>
                        <span class="dim">{{ soundTimeSourceLabel(cue.time_source) }}</span>
                      </div>
                      <div v-if="cue.generation_error" class="sound-cue-error">{{ cue.generation_error }}</div>
                      <details class="sound-cue-basis">
                        <summary>{{ t('episode.soundPanel.retire') }}</summary>
                        <label>{{ t('episode.soundPanel.retireReason') }}
                          <textarea v-model="retireReasons[cue.id]" rows="2" maxlength="1000" />
                        </label>
                        <p>{{ t('episode.soundPanel.retireImpact') }}</p>
                        <button type="button" class="btn btn-sm" :disabled="soundPlanBusy || retiring || !retireReasons[cue.id]?.trim()" @click="confirmRetire(cue)">
                          <Archive :size="12" />{{ t('episode.soundPanel.retireConfirm') }}
                        </button>
                        <p v-if="retireErrors[cue.id]" class="sound-cue-error" role="alert">{{ retireErrors[cue.id] }}</p>
                      </details>
                      <details v-if="cue.kind !== 'silence'" class="sound-cue-basis">
                        <summary>{{ t('episode.soundPanel.generationBasis') }}</summary>
                        <div class="sound-cue-source">{{ cue.source_summary }}</div>
                        <div class="sound-cue-meta">
                          <span>{{ t('episode.soundPanel.dialogueCount', { n: cue.dialogue_count || 0 }) }}</span>
                          <span>{{ soundTimeSourceLabel(cue.time_source) }}</span>
                        </div>
                        <textarea
                          v-model="soundPromptDrafts[cue.id]"
                          rows="3"
                          spellcheck="false"
                          maxlength="2000"
                          :placeholder="t('episode.soundPanel.promptPlaceholder')"
                        />
                        <p class="dim">{{ t('episode.soundPanel.promptHint') }}</p>
                      </details>
                    </div>
                    <span v-if="!unit.cues.some(item => item.kind === track.kind)" class="dim">—</span>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </aside>
      </div>
</template>

<script setup>
import { X, Loader2, Archive } from 'lucide-vue-next'
import { reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = defineProps({
  open: { type: Boolean, default: false },
  soundPlanPanel: { type: Object, required: true },
  soundPlanBusy: { type: Boolean, default: false },
  soundPlanMissingCues: { type: Array, default: () => [] },
  soundPlanUnits: { type: Array, default: () => [] },
  soundTracks: { type: Array, default: () => [] },
  soundPlanDoneCount: { type: Number, default: 0 },
  soundPlanTotalCount: { type: Number, default: 0 },
  soundPlanAttachingCueId: { type: String, default: '' },
  soundPreviewCueId: { type: String, default: '' },
  soundPromptDrafts: { type: Object, default: () => ({}) },
  generateAllSoundCues: { type: Function, required: true },
  cancelSoundPlanGeneration: { type: Function, required: true },
  generateSoundCue: { type: Function, required: true },
  toggleSoundCuePreview: { type: Function, required: true },
  downloadSoundCue: { type: Function, required: true },
  attachSoundCueToMix: { type: Function, required: true },
  retireSoundCue: { type: Function, required: true },
  soundCueStatusLabel: { type: Function, required: true },
  formatSoundCueTime: { type: Function, required: true },
  soundTimeSourceLabel: { type: Function, required: true },
})

const retireReasons = reactive({})
const retireErrors = reactive({})
const retiring = ref(false)
async function confirmRetire(cue) {
  if (retiring.value) return
  retiring.value = true
  retireErrors[cue.id] = ''
  try {
    await props.retireSoundCue(cue, retireReasons[cue.id])
    delete retireReasons[cue.id]
  } catch (error) {
    retireErrors[cue.id] = error?.message || String(error)
  } finally { retiring.value = false }
}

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
/* Step Empty State */
.step-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  flex: 1; min-height: 300px; gap: 10px; padding: 46px;
  animation: fadeIn 0.3s var(--ease-out);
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
/* 随组件迁出的声音计划样式（计划点7） */
.task-drawer.sound-plan-drawer { width: min(1120px, 96vw); max-width: 96vw; }
.sound-plan-body { padding: 12px 16px 24px; display: flex; flex-direction: column; gap: 16px; }
.sound-plan-summary { margin: 0; color: var(--text-3); font-size: 12px; }
.sound-plan-warning { margin: 0; color: #b45309; font-size: 11px; line-height: 1.5; }
.sound-unit {
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
  background: var(--surface-2);
}
.sound-unit-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  background: var(--surface-3);
  border-bottom: 1px solid var(--surface-outline);
  font-size: 12px;
}
.sound-unit-head span { color: var(--text-3); font-variant-numeric: tabular-nums; }
.sound-track {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr);
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px dashed var(--surface-outline);
}
.sound-track:last-child { border-bottom: 0; }
.sound-track-label { color: var(--text-3); font-size: 11px; }
.sound-track-cues { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.sound-cue {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--accent-bg);
  font-size: 12px;
  line-height: 1.45;
}
.sound-cue-main {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}
.sound-cue-range {
  flex: none;
  font-variant-numeric: tabular-nums;
  color: var(--accent-text);
}
.sound-cue-text { min-width: 0; }
.sound-cue-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.sound-cue-status {
  margin-left: auto;
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  color: var(--text-3);
  background: var(--surface-3);
}
.sound-cue-status.is-running { color: var(--accent-text); }
.sound-cue-status.is-ready { color: #16a34a; }
.sound-cue-status.is-failed { color: var(--danger, #dc2626); }
.sound-cue-asset,
.sound-cue-meta { display: flex; flex-wrap: wrap; gap: 8px; color: var(--text-3); font-size: 11px; }
.sound-cue-error { color: var(--danger, #dc2626); font-size: 11px; }
.sound-cue-basis { color: var(--text-3); }
.sound-cue-basis summary { cursor: pointer; font-size: 11px; }
.sound-cue-source { margin: 6px 0; color: var(--text-2); }
.sound-cue-basis textarea {
  width: 100%;
  box-sizing: border-box;
  margin-top: 6px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-2);
  color: var(--text-1);
  font: inherit;
  font-size: 11px;
  resize: vertical;
}
.sound-cue-basis textarea::placeholder { color: var(--text-3); }
@media (max-width: 900px) {
  .task-drawer.sound-plan-drawer { width: 100vw; max-width: 100vw; }
}
@media (max-width: 640px) {
  .sound-track { grid-template-columns: 60px minmax(0, 1fr); }
}
</style>
