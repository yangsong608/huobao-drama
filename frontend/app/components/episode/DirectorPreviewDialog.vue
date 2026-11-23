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
            <div class="director-stage-guide">
              <strong>{{ directorPreview.stage === 'preproduction' ? t('storyboardV2.preview.directorD0StageTitle') : t('storyboardV2.preview.directorD1StageTitle') }}</strong>
              <p>{{ directorPreview.stage === 'preproduction' ? t('storyboardV2.preview.directorD0StageDesc') : t('storyboardV2.preview.directorD1StageDesc') }}</p>
            </div>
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

              <section v-if="directorPreview.stage === 'preproduction' && keyBeats.length" class="v2-preview-scenes">
                <h3>{{ t('storyboardV2.preview.directorKeyBeats') }}（{{ keyBeats.length }}）</h3>
                <div class="v2-preview-shots">
                  <article v-for="(beat, index) in keyBeats" :key="beat.beatId || beat.id || index" class="v2-shot-card">
                    <header class="v2-shot-head">
                      <strong>{{ beat.beatId || beat.id || `B${index + 1}` }}</strong>
                      <span v-if="beat.beatType || beat.type" class="tag">{{ beat.beatType || beat.type }}</span>
                    </header>
                    <div class="v2-shot-meta">{{ beat.text || beat.summary || '—' }}</div>
                  </article>
                </div>
              </section>

              <div v-if="blockingIssues.length" class="v2-preview-issues">
                <strong>{{ t('storyboardV2.preview.issues') }}（{{ blockingIssues.length }}）</strong>
                <p v-for="issue in blockingIssues" :key="`${issue.ruleId}-${issue.message}`">
                  <span class="tag">{{ issue.ruleId }}</span>
                  {{ issue.message }}（{{ issue.evidence }}）
                </p>
              </div>
              <div v-else-if="warningIssues.length" class="v2-preview-ok">
                {{ t('storyboardV2.preview.directorWarningsAutoAccepted', { n: warningIssues.length }) }}
              </div>
              <div v-else class="v2-preview-ok">{{ t('storyboardV2.preview.noIssues') }}</div>

              <div v-if="derivations.length" class="v2-preview-summary">
                <strong>{{ t('storyboardV2.preview.directorDerivations', { n: derivations.length }) }}</strong>
                <p v-for="(item, index) in derivations" :key="`deriv-${index}`" class="v2-shot-meta">
                  <span class="tag">{{ item.kind || 'rewrite' }}</span>
                  {{ t('storyboardV2.preview.directorDerivationSource') }}：{{ derivationSource(item) }} →
                  {{ t('storyboardV2.preview.directorDerivationResult') }}：{{ item.result }}；
                  {{ t('storyboardV2.preview.directorDerivationReason') }}：{{ item.reason }}
                  <span v-if="derivationTarget(item)">（{{ t('storyboardV2.preview.directorDerivationTarget') }}：{{ derivationTarget(item) }}）</span>
                </p>
              </div>

              <div v-if="actionChains.length" class="v2-preview-summary">
                <strong>{{ t('storyboardV2.preview.directorActionChains', { n: actionChains.length }) }}</strong>
                <p v-for="(chain, index) in actionChains" :key="`action-${index}`" class="v2-shot-meta">
                  <span class="tag">{{ chain.kind || 'action' }}</span>
                  {{ chain.actionId || `#${index + 1}` }}
                  {{ t('storyboardV2.preview.directorActionPhases') }}：{{ actionPhases(chain) }}
                  {{ t('storyboardV2.preview.directorActionCoverage') }}：{{ actionCoverage(chain) }}
                  <span v-if="actionScore(chain)">（{{ actionScore(chain) }}）</span>
                </p>
              </div>

              <div class="v2-preview-summary" data-testid="director-continuity">
                <p v-if="continuityProblem" class="v2-shot-meta" role="status">{{ t(`storyboardV2.preview.directorContinuityProblem.${continuityProblem}`) }}</p>
                <strong>{{ t('storyboardV2.preview.directorContinuity', { n: continuityStates.length }) }}</strong>
                <details v-for="(item, index) in continuityStates" :key="`continuity-${index}`" class="v2-continuity-detail">
                  <summary>
                    <span class="tag">{{ item.shotRef || '—' }}</span>
                    <template v-if="continuityChanges(item)">{{ t('storyboardV2.preview.directorContinuityChange') }}：{{ continuityChanges(item) }}</template>
                    <template v-else>{{ t('storyboardV2.preview.directorContinuityStable') }}</template>
                  </summary>
                  <div class="v2-continuity-row">
                    <span>{{ item.sceneKey || '—' }}</span>
                    <b>{{ t('storyboardV2.preview.directorContinuityEntry') }}</b>
                    <b>{{ t('storyboardV2.preview.directorContinuityExit') }}</b>
                  </div>
                  <div v-for="field in CONTINUITY_STATE_FIELDS" :key="field" class="v2-continuity-row">
                    <b>{{ t(`storyboardV2.preview.directorContinuityFields.${field}`) }}</b>
                    <span>{{ item.entry[field] || '—' }}</span>
                    <span>{{ item.exit[field] || '—' }}</span>
                  </div>
                  <p v-for="(change, changeIndex) in item.changes" :key="changeIndex" class="v2-shot-meta">
                    {{ change.eventRef || '—' }} · {{ change.reason || '—' }} · {{ change.resolution || '—' }}
                  </p>
                </details>
              </div>

              <div v-if="needsSceneBeats" class="v2-preview-summary">
                <button class="btn btn-sm btn-primary" :disabled="sceneBeatsRepairing || remoteReadonly" @click="deriveSceneBeats">
                  <Loader2 v-if="sceneBeatsRepairing" :size="12" class="animate-spin" />
                  {{ t('storyboardV2.preview.directorSceneBeatsRepair') }}
                </button>
                <span class="v2-shot-meta">{{ t('storyboardV2.preview.directorSceneBeatsRepairHint') }}</span>
              </div>

              <section v-if="directorPreview.stage === 'production' && directorKeyShots.length" class="v2-preview-scenes">
                <DirectorShotBoard
                  :shots="directorKeyShots"
                  :scenes="directorScenes"
                  :aspect-ratio="dramaAspectRatio"
                  :sketch-urls="directorSketchUrls"
                  :character-models="directorCharacterModels"
                />
              </section>

              <section v-if="directorPreview.stage === 'production'" class="v2-preview-scenes">
                <h3>{{ t('storyboardV2.preview.directorD1Mapping') }}</h3>
                <div class="director-mapping">
                  <span v-for="mapping in d1Mappings" :key="mapping.id" class="tag mono">{{ mapping.id }} ← {{ mapping.source || '—' }}</span>
                </div>
              </section>

              <section v-if="directorPreview.stage === 'production' && scenePlans.length" class="v2-preview-scenes">
                <h3>{{ t('storyboardV2.preview.directorSegmentPlanTitle') }}（{{ scenePlans.length }}）</h3>
                <p class="v2-shot-meta">{{ t('storyboardV2.preview.directorSegmentPlanHint') }}</p>
                <div class="director-segment-plan">
                  <article v-for="plan in scenePlans" :key="plan.scene.sceneKey" class="v2-shot-card director-segment-card">
                    <header class="v2-shot-head">
                      <strong>{{ plan.scene.sceneKey }}</strong>
                      <span class="tag">{{ [plan.scene.location, plan.scene.time].filter(Boolean).join(' · ') || '—' }}</span>
                    </header>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.directorGoal') }}：{{ plan.scene.goal || '—' }}</div>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.directorResult') }}：{{ plan.scene.result || '—' }}</div>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.cast') }}：{{ (plan.scene.cast || []).join('、') || '—' }}</div>
                    <div v-if="plan.coverageSteps.length" class="director-coverage-steps">
                      <b>{{ t('storyboardV2.preview.directorSegmentCoverageOrder') }}</b>
                      <span v-for="(step, stepIndex) in plan.coverageSteps" :key="stepIndex">{{ stepIndex ? ' → ' : '' }}{{ step.text }}</span>
                    </div>
                    <div v-for="shot in plan.shots" :key="shot.directorShotId" class="director-segment-shot">
                      <div class="director-segment-shot-head">
                        <strong class="mono">{{ shot.directorShotId }} ← {{ shot.sourceD0ShotId || '—' }}</strong>
                      </div>
                      <p class="v2-shot-meta">{{ shot.purpose }}</p>
                      <div v-if="shot.coverageSteps.length" class="director-coverage-steps">
                        <b>{{ t('storyboardV2.preview.directorSegmentCoverageOrder') }}</b>
                        <span v-for="(step, stepIndex) in shot.coverageSteps" :key="stepIndex">{{ stepIndex ? ' → ' : '' }}{{ step.text }}</span>
                      </div>
                      <p class="v2-shot-meta">{{ t('storyboardV2.preview.directorSegmentBlocking') }}：{{ fieldText(shot.blocking) || '—' }}</p>
                      <p class="v2-shot-meta">{{ t('storyboardV2.preview.directorSegmentPerformance') }}：{{ fieldText(shot.performance) || '—' }}</p>
                      <p class="v2-shot-meta">{{ t('storyboardV2.preview.directorSegmentSoundVfx') }}：{{ fieldText(shot.soundVfx) || '—' }}</p>
                    </div>
                    <p v-if="plan.index < scenePlans.length - 1" class="director-segment-transition">
                      {{ t('storyboardV2.preview.directorSegmentTransition') }}：{{ plan.scene.location }} → {{ scenePlans[plan.index + 1].scene.location }}；{{ plan.scene.time }} → {{ scenePlans[plan.index + 1].scene.time }}。{{ t('storyboardV2.preview.directorSegmentTransitionHint') }}
                    </p>
                  </article>
                </div>
              </section>

              <section v-if="directorPreview.stage === 'preproduction' && directorScenes.length" class="v2-preview-scenes">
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
                    <div v-if="directorPreview.stage === 'production'" class="v2-shot-meta">{{ t('storyboardV2.preview.directorSceneBeats') }}：{{ (scene.beatIds || []).join('、') || '—' }}</div>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.directorSourceRefs') }}：{{ scene.sourceRefs?.length || 0 }}</div>
                  </article>
                </div>
              </section>

              <section class="v2-preview-scenes">
                <h3>{{ t('storyboardV2.preview.directorSketches') }}（{{ sketchCards.length }}）</h3>
                <div class="v2-preview-summary">
                  <button class="btn btn-sm" :disabled="directorPreview.sketching || directorSketchBusy || remoteReadonly" @click="generateDirectorSketches">
                    <Loader2 v-if="directorPreview.sketching" :size="12" class="animate-spin" />
                    {{ sketchCards.length ? t('storyboardV2.preview.directorSketchRegenerate') : t('storyboardV2.preview.directorSketchGenerate') }}
                  </button>
                  <button class="btn btn-sm" :disabled="directorSketchBusy || remoteReadonly" @click="refreshDirectorSketches">
                    {{ t('storyboardV2.preview.directorSketchRefresh') }}
                  </button>
                  <select
                    v-model="singleSketchId"
                    class="input director-sketch-target"
                    :disabled="directorPreview.sketching || remoteReadonly"
                    :aria-label="t('storyboardV2.preview.directorSketchSelectShot')"
                  >
                    <option value="">{{ t('storyboardV2.preview.directorSketchSelectShot') }}</option>
                    <option v-for="shot in singleSketchOptions" :key="shot.directorShotId" :value="shot.directorShotId">
                      {{ shot.directorShotId }}{{ shot.purpose ? ` · ${shot.purpose}` : '' }}
                    </option>
                  </select>
                  <button class="btn btn-sm" :disabled="!singleSketchId || directorPreview.sketching || remoteReadonly" @click="generateSingleDirectorSketch">
                    {{ t('storyboardV2.preview.directorSketchGenerateSingle') }}
                  </button>
                  <span class="v2-shot-meta">{{ t('storyboardV2.preview.directorSketchCost') }}</span>
                </div>
                <p class="v2-shot-meta">{{ t('storyboardV2.preview.directorSketchPurpose') }}</p>
                <p class="v2-shot-meta">{{ t('storyboardV2.preview.directorSketchSingleHint') }}</p>
                <div v-if="sketchCards.length" class="v2-preview-shots">
                  <article v-for="sketch in sketchCards" :key="sketch.id" class="v2-shot-card">
                    <header class="v2-shot-head">
                      <strong>
                        <template v-if="sketch.shotNumber">{{ t('storyboardV2.preview.directorSketchShotLabel', { n: sketch.shotNumber }) }} · </template>
                        {{ sketch.director_shot_id }}
                      </strong>
                      <span class="tag">{{ sketch.status }}</span>
                    </header>
                    <div class="v2-shot-meta">{{ sketch.shotPurpose || '—' }}</div>
                    <img v-if="sketchSrc(sketch)" :src="sketchSrc(sketch)" alt="director sketch" class="director-sketch-image" />
                    <div v-if="sketch.error" class="v2-shot-meta">{{ sketch.error }}</div>
                    <div class="v2-shot-meta">{{ t('storyboardV2.preview.directorSketchNotFinal') }}</div>
                    <div class="v2-preview-summary">
                      <button v-if="canRegenerateSketch(sketch)" class="btn btn-sm" :disabled="directorPreview.sketching || remoteReadonly" @click="regenerateDirectorSketch(sketch)">
                        {{ t('storyboardV2.preview.directorSketchRegenerateOne') }}
                      </button>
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
import { computed, ref, watch } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import DirectorShotBoard from '~/components/DirectorShotBoard.vue'
import { parseCoverageText } from '~/utils/director-blocking-layout'
import { CONTINUITY_STATE_FIELDS, normalizeDirectorContinuityStates } from '../../../../backend/src/services/director-plan-continuity.ts'

const { t } = useI18n()

const props = defineProps({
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
  deriveSceneBeats: { type: Function, default: null },
  sceneBeatsRepairing: { type: Boolean, default: false },
})

defineEmits(['update:open'])

const blockingIssues = computed(() => (props.directorPreview.view?.issues || []).filter(issue => issue.severity === 'error'))
const warningIssues = computed(() => (props.directorPreview.view?.issues || []).filter(issue => issue.severity !== 'error'))
const singleSketchId = ref('')
const singleSketchOptions = computed(() => (props.directorKeyShots || []).filter(shot => shot?.directorShotId))
const keyBeats = computed(() => (props.directorPlan?.keyBeats || []).filter(Boolean))
const derivations = computed(() => (Array.isArray(props.directorPlan?.derivations) ? props.directorPlan.derivations : []).filter(Boolean))
function derivationSource(item) {
  const refs = Array.isArray(item?.sourceRefs) ? item.sourceRefs : []
  return refs.map(ref => typeof ref === 'string'
    ? ref
    : [ref?.start, ref?.end, ref?.text].filter(value => value !== undefined && value !== null && value !== '').join(' → '))
    .filter(Boolean)
    .join('；') || '-'
}
function derivationTarget(item) {
  const target = item?.target || {}
  return [target.sceneKey, target.beatId, target.directorShotId].filter(Boolean).join(' / ')
}
const actionChains = computed(() => (Array.isArray(props.directorPlan?.actionChains) ? props.directorPlan.actionChains : []).filter(Boolean))
function actionPhases(chain) {
  return (Array.isArray(chain?.events) ? chain.events : []).map(event => event?.phase).filter(Boolean).join(' → ')
}
function actionCoverage(chain) {
  return (Array.isArray(chain?.coverage) ? chain.coverage : []).map(item => item?.type).filter(Boolean).join('、')
}
function actionScore(chain) {
  return [chain?.score, chain?.round].filter(Boolean).join(' / ')
}
const continuityStates = computed(() => {
  return normalizeDirectorContinuityStates(props.directorPlan?.continuityStates ?? props.directorPlan?.continuity?.shots)
})
const continuityProblem = computed(() => {
  const raw = props.directorPlan?.continuityStates ?? props.directorPlan?.continuity?.shots
  if (raw == null) return 'missing'
  if (!Array.isArray(raw) && !Array.isArray(raw?.shots) && !Array.isArray(raw?.states)) return 'invalid'
  if (!continuityStates.value.length) return 'empty'
  if (continuityStates.value.some(item => !item.shotRef || !item.entryProvided || !item.exitProvided)) return 'incomplete'
  return ''
})
function continuityChanges(item) {
  return (Array.isArray(item?.changes) ? item.changes : []).map(change => {
    const fields = (Array.isArray(change?.changedFields) ? change.changedFields : []).join('/')
    return `${fields}${change?.eventRef ? `@${change.eventRef}` : ''}${change?.resolution ? `(${change.resolution})` : ''}`
  }).filter(Boolean).join('；')
}
const d1Mappings = computed(() => (props.directorKeyShots || [])
  .filter(shot => shot?.directorShotId)
  .map(shot => ({ id: shot.directorShotId, source: shot.sourceD0ShotId || '' })))
function fieldText(value) {
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object') {
    if (value.schemaVersion === 1 && Array.isArray(value.steps)) return value
    return [value.start, value.end, value.text].filter(Boolean).map(item => String(item).trim()).join(' → ')
  }
  return ''
}

const scenePlans = computed(() => (props.directorScenes || []).map((scene, index) => {
  const shots = (props.directorKeyShots || []).filter(shot => shot.sceneKey === scene.sceneKey)
  return {
    scene,
    index,
    coverageSteps: parseCoverageText(fieldText(scene.coverageMode)).steps,
    shots: shots.map(shot => ({
      ...shot,
      coverageSteps: parseCoverageText(fieldText(shot.coverage)).steps,
    })),
  }
}))
const needsSceneBeats = computed(() => props.directorPreview.stage === 'production'
  && (props.directorPreview.view?.issues || []).some(issue =>
    issue.ruleId === 'D1-SCENE' && /beatIds/i.test(issue.message)))
const sketchCards = computed(() => {
  const shots = props.directorKeyShots || []
  const order = new Map(shots.map((shot, index) => [shot.directorShotId, index]))
  const meta = new Map(shots.map((shot, index) => [shot.directorShotId, { number: index + 1, purpose: shot.purpose || '' }]))
  return [...(props.directorPreview.sketches || [])]
    .sort((a, b) => {
      const left = order.get(a.director_shot_id) ?? 999
      const right = order.get(b.director_shot_id) ?? 999
      return left - right || Number(b.id) - Number(a.id)
    })
    .map(sketch => ({
      ...sketch,
      shotNumber: meta.get(sketch.director_shot_id)?.number || 0,
      shotPurpose: meta.get(sketch.director_shot_id)?.purpose || '',
    }))
})
watch(
  () => singleSketchOptions.value.map(shot => shot.directorShotId).join('|'),
  () => {
    if (!singleSketchOptions.value.some(shot => shot.directorShotId === singleSketchId.value)) singleSketchId.value = ''
  },
)
function generateSingleDirectorSketch() {
  if (!singleSketchId.value) return
  props.generateDirectorSketches(singleSketchId.value)
}
function regenerateDirectorSketch(sketch) {
  if (!sketch?.director_shot_id) return
  props.generateDirectorSketches(sketch.director_shot_id)
}
function canRegenerateSketch(sketch) {
  return ['completed', 'failed', 'rejected'].includes(sketch?.status)
}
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
.director-sketch-target { width: min(300px, 100%); min-width: 0; }
.director-stage-guide { padding: 9px 12px; border: 1px solid var(--border); border-left: 3px solid var(--accent); border-radius: 8px; background: var(--surface-soft); }
.director-stage-guide strong { font-size: 12px; }
.director-stage-guide p { margin: 4px 0 0; color: var(--text-2); font-size: 11px; line-height: 1.5; }
.director-ladder, .director-mapping { display: flex; flex-wrap: wrap; gap: 6px; }
.director-ladder .tag, .director-mapping .tag { background: var(--surface-2); }
.director-segment-plan { display: flex; flex-direction: column; gap: 10px; }
.director-segment-card { gap: 6px; }
.director-segment-shot { display: flex; flex-direction: column; gap: 4px; padding-top: 8px; border-top: 1px dashed var(--border); }
.director-segment-shot-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.director-coverage-steps { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; color: var(--text-2); font-size: 10px; line-height: 1.55; }
.director-coverage-steps b { min-width: 60px; color: var(--text-3); font-weight: 500; }
.director-coverage-steps span { padding: 2px 6px; border-radius: 999px; background: var(--surface-2); }
.director-segment-transition { margin: 4px 0 0; color: var(--text-3); font-size: 10px; line-height: 1.5; }
.v2-shot-head { display: flex; align-items: center; gap: 7px; }
.v2-shot-head .mono { margin-left: auto; color: var(--text-3); font-size: 11px; }
.v2-shot-meta, .v2-shot-scene { color: var(--text-3); font-size: 11.5px; line-height: 1.45; }
@media (max-width: 640px) {
  .v2-preview-dialog { width: calc(100vw - 20px); max-height: 92vh; }
  .v2-preview-shots { grid-template-columns: 1fr; }
}
.v2-continuity-detail { width: 100%; min-width: 0; font-size: 12px; }
.v2-continuity-detail summary { cursor: pointer; overflow-wrap: anywhere; }
.v2-continuity-row { display: grid; grid-template-columns: 1fr 1.5fr 1.5fr; gap: 8px; padding: 5px 0; border-bottom: 1px solid var(--border); overflow-wrap: anywhere; }
</style>
