<!-- 导演预演弹窗（计划点7 自 episode.vue 迁出） -->
<template>
      <div v-if="open" class="overlay" @click.self="$emit('update:open', false)">
        <div class="dialog v2-preview-dialog" role="dialog" aria-modal="true" :aria-label="t('storyboardV2.preview.directorTitle')">
          <header class="dialog-head">
            <div>
              <h2 class="dialog-title">{{ t('storyboardV2.preview.directorTitle') }}</h2>
              <p class="dialog-sub">{{ t('storyboardV2.preview.directorSubtitle') }}</p>
            </div>
            <div class="v2-preview-kind-tabs">
              <button class="btn btn-sm" :class="{ 'btn-primary': directorPreview.stage === 'preproduction' }" @click="switchDirectorStage('preproduction')">
                {{ t('storyboardV2.preview.directorD0') }}
              </button>
              <button class="btn btn-sm" :class="{ 'btn-primary': directorPreview.stage === 'production' }" @click="switchDirectorStage('production')">
                {{ t('storyboardV2.preview.directorD1') }}
              </button>
            </div>
            <button class="btn btn-ghost btn-sm" @click="$emit('update:open', false)">{{ t('storyboardV2.preview.close') }}</button>
          </header>

          <div class="dialog-body v2-preview-body">
            <div v-if="directorPreview.loading" class="v2-preview-state">
              <Loader2 :size="18" class="animate-spin" />
              {{ t('storyboardV2.preview.loading') }}
            </div>
            <div v-else-if="directorPreview.error" class="v2-preview-state is-error">{{ directorPreview.error }}</div>
            <template v-else-if="directorPreview.view">
              <div class="v2-preview-summary">
                <span class="tag mono">{{ directorPreview.stage === 'preproduction' ? t('storyboardV2.preview.directorD0') : t('storyboardV2.preview.directorD1') }}</span>
                <span class="tag mono">{{ t('storyboardV2.preview.version', { n: directorPreview.view.version }) }}</span>
                <span class="tag" :class="{ 'tag-success': directorPreview.view.status === 'approved' }">
                  {{ directorPreview.view.status === 'approved' ? t('storyboardV2.preview.directorApproved') : directorPreview.view.status }}
                </span>
                <span v-if="directorPreview.view.stale" class="tag tag-warning">{{ t('storyboardV2.preview.directorStale') }}</span>
                <span class="tag" :class="{ 'tag-success': !directorGateBlocked }">
                  {{ t('storyboardV2.preview.gates') }} {{ directorGateBlocked ? t('storyboardV2.preview.gateFail') : t('storyboardV2.preview.gatePass') }}
                  · {{ t('storyboardV2.preview.gateCounts', { errors: directorPreview.view.gate?.errorCount || 0, warnings: directorPreview.view.gate?.warningCount || 0 }) }}
                </span>
              </div>

              <p v-if="directorPreview.view.document?.lastChange?.reason" class="v2-shot-meta">
                {{ t('storyboardV2.preview.directorLastChange') }}：{{ directorPreview.view.document.lastChange.reason }}
              </p>
              <div v-if="directorPreview.lastDiff.length" class="v2-preview-issues">
                <strong>{{ t('storyboardV2.preview.directorDiff') }}</strong>
                <p v-for="(op, i) in directorPreview.lastDiff" :key="i">
                  <span class="tag">{{ op.op }}</span> {{ op.path }}
                </p>
              </div>

              <section v-if="directorPreview.versions.length" class="v2-preview-issues">
                <strong>{{ t('storyboardV2.preview.directorVersions') }}</strong>
                <p v-for="version in directorPreview.versions" :key="version.id">
                  <span class="tag mono">v{{ version.version }}</span>
                  <span class="tag" :class="{ 'tag-success': version.status === 'approved' }">{{ version.status }}</span>
                  <span v-if="version.stale" class="tag tag-warning">{{ t('storyboardV2.preview.directorStale') }}</span>
                  <button v-if="version.id !== directorPreview.view?.id && !version.stale" class="btn btn-sm" :disabled="remoteReadonly" @click="restoreDirectorVersion(version)">
                    {{ t('storyboardV2.preview.directorRestore') }}
                  </button>
                </p>
              </section>

              <div v-if="directorPlan?.episodeIntent" class="v2-preview-issues">
                <strong>{{ t('storyboardV2.preview.directorIntent') }}</strong>
                <p>{{ directorPlan.episodeIntent }}</p>
                <p v-if="directorPlan.episodeStructure">{{ directorPlan.episodeStructure }}</p>
              </div>

              <div v-if="directorPreview.view.issues?.length" class="v2-preview-issues">
                <strong>{{ t('storyboardV2.preview.issues') }}（{{ directorPreview.view.issues.length }}）</strong>
                <p v-for="issue in directorPreview.view.issues" :key="`${issue.ruleId}-${issue.message}`">
                  <span class="tag">{{ issue.ruleId }}</span>
                  {{ issue.message }}（{{ issue.evidence }}）
                </p>
              </div>
              <div v-else class="v2-preview-ok">{{ t('storyboardV2.preview.noIssues') }}</div>

              <section v-if="directorKeyShots.length" class="v2-preview-scenes">
                <DirectorShotBoard
                  :shots="directorKeyShots"
                  :scenes="directorScenes"
                  :aspect-ratio="dramaAspectRatio"
                  :sketch-urls="directorSketchUrls"
                  :character-models="directorCharacterModels"
                />
              </section>

              <section v-if="directorScenes.length" class="v2-preview-scenes">
                <h3>{{ t('storyboardV2.preview.directorScenes') }}（{{ directorScenes.length }}）</h3>
                <div class="v2-preview-shots">
                  <article v-for="scene in directorScenes" :key="scene.sceneKey" class="v2-shot-card">
                    <header class="v2-shot-head">
                      <strong>{{ scene.sceneKey }}</strong>
                      <span class="tag">{{ [scene.location, scene.time].filter(Boolean).join(' · ') || '—' }}</span>
                    </header>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.directorGoal') }}：{{ scene.goal || '—' }}</div>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.directorObstacle') }}：{{ scene.obstacle || '—' }}</div>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.directorTurn') }}：{{ scene.turn || '—' }}</div>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.directorResult') }}：{{ scene.result || '—' }}</div>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.cast') }}：{{ (scene.cast || []).join('、') || '—' }}</div>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.directorSourceRefs') }}：{{ scene.sourceRefs?.length || 0 }}</div>
                  </article>
                </div>
              </section>

              <section class="v2-preview-scenes">
                <h3>{{ t('storyboardV2.preview.directorSketches') }}（{{ directorPreview.sketches.length }}）</h3>
                <div class="v2-preview-summary">
                  <button class="btn btn-sm" :disabled="directorPreview.sketching || directorSketchBusy || remoteReadonly" @click="generateDirectorSketches">
                    <Loader2 v-if="directorPreview.sketching" :size="12" class="animate-spin" />
                    {{ directorPreview.sketches.length ? t('storyboardV2.preview.directorSketchRegenerate') : t('storyboardV2.preview.directorSketchGenerate') }}
                  </button>
                  <button class="btn btn-sm" :disabled="directorSketchBusy || remoteReadonly" @click="refreshDirectorSketches">
                    {{ t('storyboardV2.preview.directorSketchRefresh') }}
                  </button>
                  <span class="v2-shot-meta">{{ t('storyboardV2.preview.directorSketchCost') }}</span>
                </div>
                <div v-if="directorPreview.sketches.length" class="v2-preview-shots">
                  <article v-for="sketch in directorPreview.sketches" :key="sketch.id" class="v2-shot-card">
                    <header class="v2-shot-head">
                      <strong>{{ sketch.director_shot_id }}</strong>
                      <span class="tag">{{ sketch.status }}</span>
                    </header>
                    <img v-if="sketchSrc(sketch)" :src="sketchSrc(sketch)" alt="director sketch" class="director-sketch-image" />
                    <div v-if="sketch.error" class="v2-shot-meta">{{ sketch.error }}</div>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.directorSketchNotFinal') }}</div>
                    <div class="v2-preview-summary">
                      <button v-if="sketch.status === 'completed'" class="btn btn-sm btn-primary" :disabled="remoteReadonly" @click="approveDirectorSketchUI(sketch)">
                        {{ t('storyboardV2.preview.directorSketchApprove') }}
                      </button>
                      <button v-if="sketch.status === 'completed' || sketch.status === 'failed'" class="btn btn-sm" :disabled="remoteReadonly" @click="rejectDirectorSketchUI(sketch)">
                        {{ t('storyboardV2.preview.directorSketchReject') }}
                      </button>
                    </div>
                  </article>
                </div>
                <p v-else class="v2-shot-meta">{{ t('storyboardV2.preview.directorSketchNone') }}</p>
              </section>

              <section class="v2-preview-issues">
                <strong>{{ t('storyboardV2.preview.directorRepair') }}</strong>
                <p class="v2-shot-meta">{{ t('storyboardV2.preview.directorRepairHint') }}</p>
                <textarea v-model="directorPreview.requirement" class="input" rows="3" :disabled="directorPreview.repairing" :placeholder="t('storyboardV2.preview.directorRepairPlaceholder')"></textarea>
                <div class="v2-preview-summary">
                  <button class="btn btn-sm" :disabled="!directorPreview.requirement.trim() || directorPreview.repairing || directorPreview.view.stale || remoteReadonly" @click="repairDirectorPlanUI">
                    <Loader2 v-if="directorPreview.repairing" :size="12" class="animate-spin" />
                    {{ t('storyboardV2.preview.directorRepair') }}
                  </button>
                  <button class="btn btn-sm" :disabled="directorPreview.saving || remoteReadonly" @click="beginDirectorEdit">{{ t('storyboardV2.preview.directorEdit') }}</button>
                </div>
                <textarea v-if="directorPreview.editing" v-model="directorPreview.planText" class="input mono" rows="12"></textarea>
                <div v-if="directorPreview.editing" class="v2-preview-summary">
                  <button class="btn btn-sm" @click="directorPreview.editing = false">{{ t('common.cancel') }}</button>
                  <button class="btn btn-sm btn-primary" :disabled="directorPreview.saving || remoteReadonly" @click="saveDirectorEdit">
                    {{ t('storyboardV2.preview.directorSave') }}
                  </button>
                </div>
              </section>
            </template>
            <div v-else class="config-empty">
              <p>{{ t('storyboardV2.preview.directorNoPlan') }}</p>
              <p class="v2-shot-meta">{{ t('storyboardV2.preview.directorLegacyHint') }}</p>
              <p v-if="directorPreview.legacyStatus" class="v2-shot-meta">
                {{ t('storyboardV2.preview.directorLegacySummary', {
                  scriptChars: directorPreview.legacyStatus.script_chars,
                  storyboards: directorPreview.legacyStatus.storyboard_count,
                }) }}
              </p>
              <p v-if="directorPreview.legacyStatus && !directorPreview.legacyStatus.can_seed_d0 && directorPreview.stage === 'preproduction'" class="v2-shot-meta">
                {{ t('storyboardV2.preview.directorLegacyNoScript') }}
              </p>
              <p v-if="directorPreview.legacyStatus && directorPreview.stage === 'production' && !directorPreview.legacyStatus.can_seed_d1" class="v2-shot-meta">
                {{ t('storyboardV2.preview.directorLegacyNeedD0') }}
              </p>
              <div v-if="directorPreview.legacyStatus" class="v2-preview-summary">
                <button
                  v-if="directorPreview.stage === 'preproduction' ? directorPreview.legacyStatus.can_seed_d0 : directorPreview.legacyStatus.can_seed_d1"
                  class="btn btn-primary"
                  :disabled="directorPreview.legacySeeding || directorPreview.generating || rn || remoteReadonly"
                  @click="seedLegacyDirectorDraft"
                >
                  <Loader2 v-if="directorPreview.legacySeeding" :size="12" class="animate-spin" />
                  {{ directorPreview.stage === 'preproduction' ? t('storyboardV2.preview.directorLegacySeedD0') : t('storyboardV2.preview.directorLegacySeedD1') }}
                </button>
                <button class="btn" :disabled="directorPreview.generating || rn || remoteReadonly" @click="generateDirectorPlan">
                  <Loader2 v-if="directorPreview.generating" :size="12" class="animate-spin" />
                  {{ t('storyboardV2.preview.directorGenerate') }}
                </button>
              </div>
              <button v-else class="btn btn-primary" :disabled="directorPreview.generating || rn || remoteReadonly" @click="generateDirectorPlan">
                <Loader2 v-if="directorPreview.generating" :size="12" class="animate-spin" />
                {{ t('storyboardV2.preview.directorGenerate') }}
              </button>
              <p v-if="directorPreview.legacyStatus?.can_seed_d0 || directorPreview.legacyStatus?.can_seed_d1" class="v2-shot-meta">
                {{ t('storyboardV2.preview.directorLegacySeedHint') }}
              </p>
            </div>
          </div>

          <footer class="dialog-foot">
            <button class="btn" @click="$emit('update:open', false)">{{ t('storyboardV2.preview.close') }}</button>
            <button class="btn" :disabled="directorPreview.generating || rn || remoteReadonly" @click="generateDirectorPlan">
              {{ directorPreview.view ? t('storyboardV2.preview.directorRegenerate') : t('storyboardV2.preview.directorGenerate') }}
            </button>
            <button class="btn btn-primary ml-auto" :disabled="directorApproveDisabled" @click="approveDirectorPlanUI">
              <Loader2 v-if="directorPreview.approving" :size="12" class="animate-spin" />
              {{ t('storyboardV2.preview.directorApprove') }}
            </button>
          </footer>
        </div>
      </div>
</template>

<script setup>
import { Loader2 } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import DirectorShotBoard from '~/components/DirectorShotBoard.vue'

const { t } = useI18n()

defineProps({
  open: { type: Boolean, default: false },
  directorPreview: { type: Object, required: true },
  directorPlan: { type: Object, default: null },
  directorGateBlocked: { type: Boolean, default: false },
  directorKeyShots: { type: Array, default: () => [] },
  directorScenes: { type: Array, default: () => [] },
  directorSketchUrls: { type: Object, default: () => ({}) },
  directorCharacterModels: { type: Object, default: () => ({}) },
  dramaAspectRatio: { type: String, default: '' },
  directorSketchBusy: { type: Boolean, default: false },
  directorApproveDisabled: { type: Boolean, default: false },
  rn: { type: Boolean, default: false },
  remoteReadonly: { type: Boolean, default: false },
  switchDirectorStage: { type: Function, required: true },
  generateDirectorPlan: { type: Function, required: true },
  generateDirectorSketches: { type: Function, required: true },
  refreshDirectorSketches: { type: Function, required: true },
  sketchSrc: { type: Function, required: true },
  approveDirectorSketchUI: { type: Function, required: true },
  rejectDirectorSketchUI: { type: Function, required: true },
  repairDirectorPlanUI: { type: Function, required: true },
  beginDirectorEdit: { type: Function, required: true },
  saveDirectorEdit: { type: Function, required: true },
  seedLegacyDirectorDraft: { type: Function, required: true },
  restoreDirectorVersion: { type: Function, required: true },
  approveDirectorPlanUI: { type: Function, required: true },
})

defineEmits(['update:open'])
</script>

<style scoped>
/* 页内通用类在本组件内复制一份（子组件不继承父页 scope，样式保持渲染等价） */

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
.v2-preview-shots { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 10px; }
.v2-shot-card { display: flex; flex-direction: column; gap: 6px; padding: 10px 11px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-2); min-width: 0; }
/* 随组件迁出的导演预演样式（计划点7） */
.director-sketch-image { width: 100%; max-height: 260px; object-fit: contain; border-radius: 6px; background: #111; }
.v2-shot-head { display: flex; align-items: center; gap: 7px; }
.v2-shot-head .mono { margin-left: auto; color: var(--text-3); font-size: 11px; }
.v2-shot-meta, .v2-shot-scene { color: var(--text-3); font-size: 11.5px; line-height: 1.45; }
@media (max-width: 640px) {
  .v2-preview-dialog { width: calc(100vw - 20px); max-height: 92vh; }
  .v2-preview-shots { grid-template-columns: 1fr; }
}
</style>
