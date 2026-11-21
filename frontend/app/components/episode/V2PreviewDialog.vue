<!-- 分镜 V2 预览弹窗（计划点7 自 episode.vue 迁出） -->
<template>
      <div v-if="open" class="overlay v2-preview-overlay" @click.self="$emit('update:open', false)">
        <div class="dialog v2-preview-dialog" role="dialog" aria-modal="true" :aria-label="t('storyboardV2.preview.title')">
          <header class="dialog-head">
            <div>
              <h2 class="dialog-title">{{ v2Preview.kind === 'v3' ? t('storyboardV2.preview.titleV3') : t('storyboardV2.preview.title') }}</h2>
              <p class="dialog-sub">{{ t('storyboardV2.preview.subtitle') }}</p>
            </div>
            <div class="v2-preview-kind-tabs">
              <button class="btn btn-sm" :class="{ 'btn-primary': v2Preview.kind === 'v2' }" @click="switchV2PreviewKind('v2')">{{ t('storyboardV2.preview.kindV2') }}</button>
              <button class="btn btn-sm" :class="{ 'btn-primary': v2Preview.kind === 'v3' }" @click="switchV2PreviewKind('v3')">{{ t('storyboardV2.preview.kindV3') }}</button>
            </div>
            <button class="btn btn-ghost btn-sm" @click="$emit('update:open', false)">{{ t('storyboardV2.preview.close') }}</button>
          </header>
          <div class="dialog-body v2-preview-body">
            <div v-if="v2Preview.loading" class="v2-preview-state">
              <Loader2 :size="18" class="animate-spin" />
              {{ t('storyboardV2.preview.loading') }}
            </div>
            <div v-else-if="v2Preview.error" class="v2-preview-state is-error">{{ v2Preview.error || t('storyboardV2.preview.failed') }}</div>
            <template v-else-if="v3Document">
              <div class="v2-preview-summary">
                <span class="tag mono">{{ t('storyboardV2.preview.summaryV3', { scenes: v3Document.source.scenes, beats: v3Document.source.beats, shots: v3Document.layers.shotPlan.shots.length, avg: v3Document.layers.shotPlan.averageDuration }) }}</span>
                <span class="tag mono">{{ t('storyboardV2.preview.version', { n: v2Preview.view.version }) }}</span>
                <span class="tag" :class="{ 'tag-success': v2Preview.view.status === 'confirmed' }">{{ v2StatusLabels[v2Preview.view.status] || v2Preview.view.status }}</span>
                <span v-if="v2Preview.view.stale" class="tag tag-warning">{{ t('storyboardV2.preview.stalePlan') }}</span>
                <span class="tag" :class="{ 'tag-success': v3Document.gates.combined.passed }">{{ v3Document.gates.combined.passed ? t('storyboardV2.preview.gatePass') : t('storyboardV2.preview.gateFail') }}</span>
              </div>
              <div class="v2-preview-issues">
                <strong>{{ t('storyboardV2.preview.gates') }}</strong>
                <p v-for="gate in v3GateRows" :key="gate.key">
                  <span class="tag">{{ gate.label }}</span>
                  {{ gate.passed ? t('storyboardV2.preview.gatePass') : t('storyboardV2.preview.gateFail') }}
                  · {{ t('storyboardV2.preview.gateCounts', { errors: gate.errorCount, warnings: gate.warningCount }) }}
                </p>
              </div>
              <div v-if="v3Issues.length" class="v2-preview-issues">
                <strong>{{ t('storyboardV2.preview.issues') }}（{{ v3Issues.length }}）</strong>
                <p v-for="issue in v3Issues" :key="`${issue.layer}-${issue.ruleId}-${issue.message}`">
                  <span class="tag">{{ issue.layer }}/{{ issue.ruleId }}</span>
                  {{ (issue.shotIds || []).join('、') || '全局' }}：{{ issue.message }}（{{ issue.evidence }}）
                </p>
              </div>
              <div v-else class="v2-preview-ok">{{ t('storyboardV2.preview.noIssues') }}</div>
              <section class="v2-preview-scenes">
                <h3>{{ t('storyboardV2.preview.shotPlan') }}</h3>
                <div class="v2-preview-shots">
                  <article v-for="shot in v3Document.layers.shotPlan.shots" :key="shot.shotId" class="v2-shot-card">
                    <header class="v2-shot-head">
                      <strong>{{ shot.shotId }}</strong>
                      <span class="tag">{{ p1FunctionLabels[shot.function] || shot.function }}</span>
                      <span class="mono">{{ shot.durationIntent }}s</span>
                    </header>
                    <div class="v2-shot-meta">
                      {{ t('storyboardV2.preview.speaker') }}：{{ shot.speaker || '—' }} → {{ shot.listener || '—' }} · {{ t('storyboardV2.preview.cast') }}：{{ shot.castOnScreen.join('、') || '—' }}
                    </div>
                    <div class="v2-shot-meta">{{ shot.reason }}</div>
                    <div v-if="shot.sourceExcerpt" class="v2-shot-block">
                      <span class="v2-shot-label">{{ t('storyboardV2.preview.sourceExcerpt') }}</span>
                      <p>{{ shot.sourceExcerpt }}</p>
                    </div>
                  </article>
                </div>
              </section>
              <section v-if="v3DirectorMappings.length" class="v2-preview-checklist">
                <h3>{{ t('storyboardV2.preview.directorMappings') }}（{{ v3DirectorMappings.length }}）</h3>
                <ul>
                  <li v-for="mapping in v3DirectorMappings" :key="`${mapping.directorShotId}-${mapping.shotId}`">
                    <strong>{{ mapping.directorShotId }} → {{ mapping.shotId }}</strong>
                    <span>{{ mapping.sceneKey }} · {{ mapping.purpose }} · {{ mapping.reason }}</span>
                  </li>
                </ul>
              </section>
              <section v-if="v3Slices.length" class="v2-preview-checklist">
                <h3>{{ t('storyboardV2.preview.slices') }}（{{ v3Document.layers.slices.length }}）</h3>
                <ul>
                  <li v-for="slice in v3Slices" :key="slice.sliceId">
                    <strong>{{ slice.sliceId }}</strong>
                    <span>{{ slice.generationSeconds }}s → {{ slice.timelineSeconds }}s · {{ slice.seam }}</span>
                  </li>
                </ul>
              </section>
              <section v-if="v3Document.layers.continuity" class="v2-preview-checklist">
                <h3>{{ t('storyboardV2.preview.continuity') }}</h3>
                <p>{{ t('storyboardV2.preview.continuityStats', { edges: v3Document.layers.continuity.edges.length, errors: v3Document.layers.continuity.gate.errorCount, warnings: v3Document.layers.continuity.gate.warningCount }) }}</p>
                <ul>
                  <li v-for="issue in v3Document.layers.continuity.issues" :key="`${issue.ruleId}-${issue.message}`">
                    <strong>{{ issue.ruleId }}</strong>
                    <span>{{ issue.message }}；{{ issue.action }}</span>
                  </li>
                </ul>
              </section>
            </template>
            <template v-else-if="v2Plan">
              <div class="v2-preview-summary">
                <span class="tag mono">{{ t('storyboardV2.preview.summary', { scenes: v2Plan.diagnostics.sceneCount, beats: v2Plan.diagnostics.beatCount, shots: v2Plan.diagnostics.shotCount, avg: v2Plan.diagnostics.averageDuration }) }}</span>
                <span class="tag">{{ t('storyboardV2.preview.preset') }}：{{ v2Plan.config.coveragePresetName }}</span>
                <span v-if="v2Plan.config.sceneStrategyMode" class="tag">{{ v2Plan.config.sceneStrategyMode === 'long_take' ? t('storyboardV2.preview.strategyLongTake') : v2Plan.config.sceneStrategyMode === 'coverage' ? t('storyboardV2.preview.strategyCoverage') : t('storyboardV2.preview.strategyAuto') }}</span>
                <span class="tag mono">{{ t('storyboardV2.preview.version', { n: v2Preview.view.version }) }}</span>
                <span class="tag" :class="{ 'tag-success': v2Preview.view.status === 'confirmed' }">{{ v2StatusLabels[v2Preview.view.status] || v2Preview.view.status }}</span>
              </div>
              <div v-if="v2Preview.view.issues.length" class="v2-preview-issues">
                <strong>{{ t('storyboardV2.preview.issues') }}（{{ v2Preview.view.issues.length }}）</strong>
                <p v-for="issue in v2Preview.view.issues" :key="`${issue.ruleId}-${issue.shotId}-${issue.message}`">
                  <span class="tag">{{ issue.ruleId }}</span>
                  {{ issue.shotId || '全局' }}：{{ issue.message }}（{{ issue.evidence }}）
                </p>
              </div>
              <div v-else class="v2-preview-ok">{{ t('storyboardV2.preview.noIssues') }}</div>
              <section v-if="v2Plan.scenes?.length" class="v2-preview-scenes">
                <h3>{{ t('storyboardV2.preview.scenePlan') }}</h3>
                <article v-for="scene in v2Plan.scenes" :key="scene.sceneDirectionId" class="v2-scene-card">
                  <header>
                    <strong>{{ scene.sceneLabel }}{{ scene.time ? ` · ${scene.time}` : '' }}</strong>
                    <span class="tag">{{ scene.strategy === 'long_take' ? t('storyboardV2.preview.strategyLongTake') : t('storyboardV2.preview.strategyCoverage') }}</span>
                  </header>
                  <div class="v2-shot-meta">{{ t('storyboardV2.preview.cast') }}：{{ scene.cast.join('、') || '—' }}</div>
                  <div class="v2-shot-meta">{{ t('storyboardV2.preview.camera') }}：{{ v2SizeLabels[scene.camera?.shotSize] || scene.camera?.shotSize || '—' }} / {{ v2AngleLabels[scene.camera?.angle] || scene.camera?.angle || '—' }} / {{ v2MovementLabels[scene.camera?.movement] || scene.camera?.movement || '—' }}</div>
                  <div class="v2-shot-meta">{{ t('storyboardV2.preview.space') }}：{{ [scene.screenLeft ? `左：${scene.screenLeft}` : '', scene.screenRight ? `右：${scene.screenRight}` : '', scene.axisSide ? `轴线：${scene.axisSide}` : '', scene.landmarkSide ? `地标：${scene.landmarkSide}` : ''].filter(Boolean).join('；') || '—' }}</div>
                  <div class="v2-shot-meta">{{ t('storyboardV2.preview.strategyReason') }}：{{ scene.strategyReason.join('；') }}</div>
                  <div v-if="scene.longTakeUnitId" class="v2-shot-meta mono">{{ t('storyboardV2.preview.longTakeUnit') }}：{{ scene.longTakeUnitId }}</div>
                </article>
              </section>
              <div class="v2-preview-shots">
                <article v-for="shot in v2Plan.shots" :key="shot.shotId" class="v2-shot-card">
                  <header class="v2-shot-head">
                    <strong>{{ shot.shotId }}</strong>
                    <span class="tag">{{ v2CoverageLabels[shot.coverage] || shot.coverage }}</span>
                    <span v-if="shot.renderMode === 'long_take_segment'" class="tag tag-success">{{ t('storyboardV2.preview.longTakeSegment', { i: shot.longTakeIndex, n: shot.longTakeCount }) }}</span>
                    <span class="mono">{{ shot.duration }}s</span>
                  </header>
                  <div class="v2-shot-meta">
                    {{ v2CutLabels[shot.cutReason] || shot.cutReason }} · {{ v2SizeLabels[shot.camera.shotSize] || shot.camera.shotSize }} / {{ v2AngleLabels[shot.camera.angle] || shot.camera.angle }} / {{ v2MovementLabels[shot.camera.movement] || shot.camera.movement }}
                  </div>
                  <div class="v2-shot-scene">{{ shot.sceneLabel }}{{ shot.time ? ` · ${shot.time}` : '' }}</div>
                  <div v-if="shot.lines.length" class="v2-shot-block">
                    <span class="v2-shot-label">台词</span>
                    <p v-for="line in shot.lines" :key="line.beatId"><b>{{ line.speaker }}</b> {{ line.text }}</p>
                  </div>
                  <div v-if="shot.actions.length" class="v2-shot-block">
                    <span class="v2-shot-label">{{ shot.actions.every(action => action.narration) ? '旁白' : '动作' }}</span>
                    <p v-for="action in shot.actions" :key="action.beatId">{{ action.text }}</p>
                  </div>
                  <div v-if="!shot.lines.length && !shot.actions.length" class="v2-shot-empty">{{ t('storyboardV2.preview.noLines') }}</div>
                </article>
              </div>
              <section v-if="v2PreviewChecklist.length" class="v2-preview-checklist">
                <h3>{{ t('storyboardV2.preview.checklist') }}</h3>
                <ul>
                  <li v-for="item in v2PreviewChecklist" :key="item.key">
                    <strong>{{ item.label }}</strong>
                    <span>{{ item.prompt }}</span>
                  </li>
                </ul>
              </section>
            </template>
            <p v-else class="config-empty">{{ t('storyboardV2.preview.empty') }}</p>
          </div>
          <footer class="dialog-foot">
            <button class="btn" @click="$emit('update:open', false)">{{ t('storyboardV2.preview.close') }}</button>
            <button class="btn" :disabled="v2Preview.loading || remoteReadonly" :title="t('storyboardV2.preview.regenHint')" @click="regenerateV2Preview">
              {{ previewHasPlan ? t('storyboardV2.preview.regenerate') : t('storyboardV2.preview.generate') }}
            </button>
            <button class="btn" :disabled="!previewHasPlan || v2Preview.exporting" @click="exportV2Preview">
              {{ v2Preview.exporting ? t('storyboardV2.preview.exporting') : t('storyboardV2.preview.export') }}
            </button>
            <button v-if="v2Preview.kind === 'v3'" class="btn" :disabled="!previewHasPlan || v2Preview.applying || v2Preview.view?.status !== 'confirmed' || previewConfirmBlocked" @click="applyV3Plan">
              <Loader2 v-if="v2Preview.applying" :size="12" class="animate-spin" />
              {{ v2Preview.applying ? t('storyboardV2.preview.applying') : t('storyboardV2.preview.apply') }}
            </button>
            <button class="btn btn-primary ml-auto" :disabled="!previewHasPlan || v2Preview.confirming || v2Preview.view?.status === 'confirmed' || previewConfirmBlocked" @click="confirmV2Preview">
              <Loader2 v-if="v2Preview.confirming" :size="12" class="animate-spin" />
              {{ t('storyboardV2.preview.confirm') }}
            </button>
          </footer>
        </div>
      </div>
</template>

<script setup>
import { Loader2 } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

defineProps({
  open: { type: Boolean, default: false },
  v2Preview: { type: Object, required: true },
  v2Plan: { type: Object, default: null },
  v3Document: { type: Object, default: null },
  v3GateRows: { type: Array, default: () => [] },
  v3Issues: { type: Array, default: () => [] },
  v3DirectorMappings: { type: Array, default: () => [] },
  v3Slices: { type: Array, default: () => [] },
  v2PreviewChecklist: { type: Array, default: () => [] },
  previewHasPlan: { type: Boolean, default: false },
  previewConfirmBlocked: { type: Boolean, default: false },
  remoteReadonly: { type: Boolean, default: false },
  p1FunctionLabels: { type: Object, required: true },
  v2StatusLabels: { type: Object, required: true },
  v2SizeLabels: { type: Object, required: true },
  v2AngleLabels: { type: Object, required: true },
  v2MovementLabels: { type: Object, required: true },
  v2CoverageLabels: { type: Object, required: true },
  v2CutLabels: { type: Object, required: true },
  switchV2PreviewKind: { type: Function, required: true },
  regenerateV2Preview: { type: Function, required: true },
  exportV2Preview: { type: Function, required: true },
  applyV3Plan: { type: Function, required: true },
  confirmV2Preview: { type: Function, required: true },
})

defineEmits(['update:open'])
</script>

<style scoped>
/* 随组件迁出的分镜 V2 预览样式（计划点7） */
.dialog-sub { margin: 4px 0 0; color: var(--text-2); font-size: 12px; line-height: 1.5; }
.v2-preview-dialog { width: min(1000px, calc(100vw - 48px)); max-height: 88vh; display: flex; flex-direction: column; }
.v2-preview-body { display: flex; flex-direction: column; gap: 12px; min-height: 0; }
.v2-preview-state { display: flex; align-items: center; gap: 8px; padding: 28px 0; color: var(--text-2); font-size: 13px; }
.v2-preview-state.is-error { color: var(--danger, #dc2626); }
.v2-preview-summary { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.v2-preview-kind-tabs { display: flex; gap: 6px; margin-left: auto; margin-right: 8px; }
.v2-preview-issues, .v2-preview-ok { border-radius: 8px; padding: 10px 12px; font-size: 12px; line-height: 1.6; }
.v2-preview-issues { border: 1px solid color-mix(in srgb, var(--danger, #dc2626) 35%, var(--border)); background: color-mix(in srgb, var(--danger, #dc2626) 7%, transparent); }
.v2-preview-issues p { margin: 5px 0 0; }
.v2-preview-ok { border: 1px solid color-mix(in srgb, #16a34a 30%, var(--border)); color: #15803d; background: color-mix(in srgb, #16a34a 7%, transparent); }
.v2-preview-scenes { display: flex; flex-direction: column; gap: 8px; }
.v2-preview-scenes h3 { margin: 0; font-size: 12px; }
.v2-scene-card { display: flex; flex-direction: column; gap: 5px; padding: 10px 11px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-2); }
.v2-scene-card header { display: flex; align-items: center; gap: 7px; }
.v2-preview-shots { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 10px; }
.v2-shot-card { display: flex; flex-direction: column; gap: 6px; padding: 10px 11px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-2); min-width: 0; }
.v2-shot-head { display: flex; align-items: center; gap: 7px; }
.v2-shot-head .mono { margin-left: auto; color: var(--text-3); font-size: 11px; }
.v2-shot-meta, .v2-shot-scene { color: var(--text-3); font-size: 11.5px; line-height: 1.45; }
.v2-shot-block { border-top: 1px dashed var(--border); padding-top: 6px; }
.v2-shot-label { color: var(--text-3); font-size: 10px; font-weight: 700; letter-spacing: .04em; }
.v2-shot-block p { margin: 3px 0 0; font-size: 12px; line-height: 1.55; color: var(--text-1); }
.v2-shot-block p b { color: var(--text-2); font-weight: 600; }
.v2-shot-empty { color: var(--text-3); font-size: 11.5px; }
.v2-preview-checklist { border-top: 1px solid var(--border); padding-top: 10px; }
.v2-preview-checklist h3 { margin: 0 0 6px; font-size: 12px; }
.v2-preview-checklist ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
.v2-preview-checklist li { font-size: 12px; line-height: 1.55; color: var(--text-2); }
.v2-preview-checklist li strong { color: var(--text-1); margin-right: 6px; }
@media (max-width: 640px) {
  .v2-preview-dialog { width: calc(100vw - 20px); max-height: 92vh; }
  .v2-preview-shots { grid-template-columns: 1fr; }
}
</style>
