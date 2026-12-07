<!-- 五层分镜计划只读预览 -->
<template>
  <div v-if="open" class="overlay plan-preview-overlay" @click.self="$emit('update:open', false)">
    <div class="dialog plan-preview-dialog" role="dialog" aria-modal="true" :aria-label="t('storyboardV2.preview.titleV3')">
      <header class="dialog-head">
        <div>
          <h2 class="dialog-title">{{ t('storyboardV2.preview.titleV3') }}</h2>
          <p class="dialog-sub">{{ t('storyboardV2.preview.subtitle') }}</p>
        </div>
        <button class="btn btn-ghost btn-sm" @click="$emit('update:open', false)">{{ t('storyboardV2.preview.close') }}</button>
      </header>
      <div class="dialog-body plan-preview-body">
        <div v-if="planPreview.loading" class="plan-preview-state">
          <Loader2 :size="18" class="animate-spin" />
          {{ t('storyboardV2.preview.loading') }}
        </div>
        <div v-else-if="planPreview.error" class="plan-preview-state is-error">{{ planPreview.error || t('storyboardV2.preview.failed') }}</div>
        <template v-else-if="planDocument">
          <div class="plan-preview-summary">
            <span class="tag mono">{{ t('storyboardV2.preview.summaryV3', { scenes: planDocument.source.scenes, beats: planDocument.source.beats, shots: planDocument.layers.shotPlan.shots.length, avg: planDocument.layers.shotPlan.averageDuration }) }}</span>
            <span class="tag mono">{{ t('storyboardV2.preview.version', { n: planView.version }) }}</span>
            <span class="tag" :class="{ 'tag-success': planView.status === 'confirmed' }">{{ statusLabel(planView.status) }}</span>
            <span v-if="planView.stale" class="tag tag-warning">{{ t('storyboardV2.preview.stalePlan') }}</span>
            <span class="tag" :class="{ 'tag-success': planDocument.gates.combined.passed }">{{ planDocument.gates.combined.passed ? t('storyboardV2.preview.gatePass') : t('storyboardV2.preview.gateFail') }}</span>
          </div>
          <p v-if="planView.stale" class="plan-preview-state is-error" role="alert">{{ planDocument.source.invalidatedReason || t('storyboardV2.preview.stalePlan') }}</p>
          <div class="plan-preview-issues">
            <strong>{{ t('storyboardV2.preview.gates') }}</strong>
            <p v-for="gate in gateRows" :key="gate.key">
              <span class="tag">{{ gate.label }}</span>
              {{ gate.passed ? t('storyboardV2.preview.gatePass') : t('storyboardV2.preview.gateFail') }}
              · {{ t('storyboardV2.preview.gateCounts', { errors: gate.errorCount, warnings: gate.warningCount }) }}
            </p>
          </div>
          <div v-if="issues.length" class="plan-preview-issues">
            <strong>{{ t('storyboardV2.preview.issuesWithCount', { n: issues.length }) }}</strong>
            <p v-for="issue in issues" :key="`${issue.layer}-${issue.ruleId}-${issue.message}`">
              <span class="tag">{{ issue.layer }}/{{ issue.ruleId }}</span>
              {{ issue.shotIds?.length ? issue.shotIds.join('、') : t('storyboardV2.preview.globalScope') }}{{ t('storyboardV2.preview.issueSeparator') }}{{ issue.message }}{{ t('storyboardV2.preview.evidenceOpen') }}{{ issue.evidence }}{{ t('storyboardV2.preview.evidenceClose') }}
            </p>
          </div>
          <div v-else-if="!planView.stale" class="plan-preview-ok">{{ t('storyboardV2.preview.noIssues') }}</div>
          <section class="plan-preview-scenes">
            <h3>{{ t('storyboardV2.preview.shotPlan') }}</h3>
            <div class="plan-preview-shots">
              <article v-for="shot in planDocument.layers.shotPlan.shots" :key="shot.shotId" class="plan-shot-card">
                <header class="plan-shot-head">
                  <strong>{{ shot.shotId }}</strong>
                  <span class="tag">{{ p1FunctionLabels[shot.function] || shot.function }}</span>
                  <span class="mono">{{ shot.durationIntent }}s</span>
                </header>
                <div class="plan-shot-meta">
                  {{ t('storyboardV2.preview.speakerFlow', { speaker: shot.speaker || '—', listener: shot.listener || '—' }) }} · {{ t('storyboardV2.preview.castFlow', { cast: shot.castOnScreen.join('、') || '—' }) }}
                </div>
                <div class="plan-shot-meta">{{ shot.reason }}</div>
                <div v-if="shot.sourceExcerpt" class="plan-shot-block">
                  <span class="plan-shot-label">{{ t('storyboardV2.preview.sourceExcerpt') }}</span>
                  <p>{{ shot.sourceExcerpt }}</p>
                </div>
              </article>
            </div>
          </section>
          <section v-if="directorMappings.length" class="plan-preview-checklist">
            <h3>{{ t('storyboardV2.preview.directorMappingsWithCount', { n: directorMappings.length }) }}</h3>
            <ul>
              <li v-for="mapping in directorMappings" :key="`${mapping.directorShotId}-${mapping.shotId}`">
                <strong>{{ mapping.directorShotId }} → {{ mapping.shotId }}</strong>
                <span>{{ mapping.sceneKey }} · {{ mapping.purpose }} · {{ mapping.reason }}</span>
              </li>
            </ul>
          </section>
          <section v-if="slices.length" class="plan-preview-checklist">
            <h3>{{ t('storyboardV2.preview.slicesWithCount', { n: planDocument.layers.slices.length }) }}</h3>
            <ul>
              <li v-for="slice in slices" :key="slice.sliceId">
                <strong>{{ slice.sliceId }}</strong>
                <span>{{ slice.generationSeconds }}s → {{ slice.timelineSeconds }}s · {{ slice.seam }}</span>
              </li>
            </ul>
          </section>
          <section v-if="planDocument.layers.continuity" class="plan-preview-checklist">
            <h3>{{ t('storyboardV2.preview.continuity') }}</h3>
            <p>{{ t('storyboardV2.preview.continuityStats', { edges: planDocument.layers.continuity.edges.length, errors: planDocument.layers.continuity.gate.errorCount, warnings: planDocument.layers.continuity.gate.warningCount }) }}</p>
            <ul>
              <li v-for="issue in planDocument.layers.continuity.issues" :key="`${issue.ruleId}-${issue.message}`">
                <strong>{{ issue.ruleId }}</strong>
                <span>{{ issue.message }}；{{ issue.action }}</span>
              </li>
            </ul>
          </section>
        </template>
        <p v-else class="config-empty">{{ t('storyboardV2.preview.empty') }}</p>
      </div>
      <footer class="dialog-foot">
        <button class="btn" @click="$emit('update:open', false)">{{ t('storyboardV2.preview.close') }}</button>
        <button class="btn" :disabled="!previewHasPlan || planPreview.exporting" @click="exportPlanPreview">
          {{ planPreview.exporting ? t('storyboardV2.preview.exporting') : t('storyboardV2.preview.export') }}
        </button>
        <span class="dim ml-auto" role="status">{{ t('storyboardV2.preview.planPairGateNotice') }}</span>
      </footer>
    </div>
  </div>
</template>

<script setup>
import { Loader2 } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = defineProps({
  open: { type: Boolean, default: false },
  planPreview: { type: Object, required: true },
  planView: { type: Object, default: null },
  planDocument: { type: Object, default: null },
  gateRows: { type: Array, default: () => [] },
  issues: { type: Array, default: () => [] },
  directorMappings: { type: Array, default: () => [] },
  slices: { type: Array, default: () => [] },
  previewHasPlan: { type: Boolean, default: false },
  remoteReadonly: { type: Boolean, default: false },
  p1FunctionLabels: { type: Object, required: true },
  statusLabels: { type: Object, default: () => ({}) },
  exportPlanPreview: { type: Function, required: true },
})

defineEmits(['update:open'])

function statusLabel(status) {
  return props.statusLabels[status] || t(`storyboardV2.preview.planStatus.${status || 'draft'}`)
}
</script>

<style scoped>
.dialog-sub { margin: 4px 0 0; color: var(--text-2); font-size: 12px; line-height: 1.5; }
.plan-preview-dialog { width: min(1000px, calc(100vw - 48px)); max-height: 88vh; display: flex; flex-direction: column; }
.plan-preview-body { display: flex; flex-direction: column; gap: 12px; min-height: 0; }
.plan-preview-state { display: flex; align-items: center; gap: 8px; padding: 28px 0; color: var(--text-2); font-size: 13px; }
.plan-preview-state.is-error { color: var(--danger, #dc2626); }
.plan-preview-summary { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.plan-preview-issues, .plan-preview-ok { border-radius: 8px; padding: 10px 12px; font-size: 12px; line-height: 1.6; }
.plan-preview-issues { border: 1px solid color-mix(in srgb, var(--danger, #dc2626) 35%, var(--border)); background: color-mix(in srgb, var(--danger, #dc2626) 7%, transparent); }
.plan-preview-issues p { margin: 5px 0 0; }
.plan-preview-ok { border: 1px solid color-mix(in srgb, #16a34a 30%, var(--border)); color: #15803d; background: color-mix(in srgb, #16a34a 7%, transparent); }
.plan-preview-scenes { display: flex; flex-direction: column; gap: 8px; }
.plan-preview-scenes h3 { margin: 0; font-size: 12px; }
.plan-preview-shots { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 10px; }
.plan-shot-card { display: flex; flex-direction: column; gap: 6px; padding: 10px 11px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2); min-width: 0; }
.plan-shot-head { display: flex; align-items: center; gap: 7px; }
.plan-shot-head .mono { margin-left: auto; color: var(--text-3); font-size: 11px; }
.plan-shot-meta { color: var(--text-3); font-size: 11.5px; line-height: 1.45; }
.plan-shot-block { border-top: 1px dashed var(--border); padding-top: 6px; }
.plan-shot-label { color: var(--text-3); font-size: 10px; font-weight: 700; }
.plan-shot-block p { margin: 3px 0 0; font-size: 12px; line-height: 1.55; color: var(--text-1); }
.plan-preview-checklist { border-top: 1px solid var(--border); padding-top: 10px; }
.plan-preview-checklist h3 { margin: 0 0 6px; font-size: 12px; }
.plan-preview-checklist ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
.plan-preview-checklist li { font-size: 12px; line-height: 1.55; color: var(--text-2); }
.plan-preview-checklist li strong { color: var(--text-1); margin-right: 6px; }
@media (max-width: 640px) {
  .plan-preview-dialog { width: calc(100vw - 20px); max-height: 92vh; }
  .plan-preview-shots { grid-template-columns: 1fr; }
}
</style>
