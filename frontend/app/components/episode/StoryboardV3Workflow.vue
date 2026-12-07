<template>
  <section class="v3-workflow" aria-live="polite">
    <div class="v3-workflow-head">
      <div class="v3-workflow-title">
        <ListChecks :size="16" />
        <div>
          <strong>{{ t('episode.v3.title') }}</strong>
          <p>{{ t('episode.v3.compact.subtitle') }}</p>
        </div>
      </div>
      <div class="v3-head-side">
        <span class="v3-overall">
          <b>{{ overall.done }}/{{ overall.total }}</b>
          <span>{{ t('episode.v3.compact.done', { n: overall.done, total: overall.total }) }}</span>
        </span>
        <div class="v3-overall-track" :title="`${overall.percent}%`">
          <span :style="{ width: overall.percent + '%' }" />
        </div>
        <button type="button" class="btn btn-sm" @click="emit('open-flow')">
          <Route :size="12" />
          {{ t('episode.v3.compact.openFlow') }}
        </button>
        <button type="button" class="btn btn-sm" :disabled="loading || readonly" @click="refreshAll">
          <RefreshCw :size="12" :class="{ 'animate-spin': loading }" />
          {{ t('episode.v3.refresh') }}
        </button>
      </div>
    </div>

    <div v-if="workflowError" class="v3-message is-error" role="alert">
      {{ workflowError }}
    </div>
    <div v-else-if="workflowLoading && !stageRows.length" class="v3-message" role="status">
      {{ t('episode.workflowState.loading') }}
    </div>
    <div v-else-if="!stageRows.length" class="v3-message" role="alert">
      {{ t('episode.workflowState.noNode') }}
    </div>

    <template v-else>
      <!-- 计划被上游挡住时，先把入口顶到页面上；不能只让用户展开分组才看见一句原因 -->
      <div v-if="planBlockerCta" class="v3-blocker-banner" role="alert">
        <div class="v3-blocker-copy">
          <strong>{{ t('episode.v3.compact.blockedTitle') }}</strong>
          <span>{{ planBlockerReason }}</span>
        </div>
        <button
          type="button"
          class="btn btn-sm is-primary"
          :disabled="readonly || (planBlockerCta.target === 'd1' && busy.director)"
          @click="planBlockerCta.target === 'd1' ? regenerateDirectorPlan() : emit('open-stage', planBlockerCta.target)"
        >
          <Loader2 v-if="planBlockerCta.target === 'd1' && busy.director" :size="12" class="animate-spin" />
          <ArrowRight v-else :size="12" />
          {{ planBlockerCta.target === 'd1' && busy.director ? t('episode.v3.compact.blockedCta.d1Busy') : planBlockerCta.label }}
        </button>
      </div>

      <!-- 四段式概览：默认只占一条，镜头板直接露出来；点哪段才展开哪段的明细 -->
      <div class="v3-groups" role="tablist" :aria-label="t('episode.v3.compact.groupsLabel')">
        <button
          v-for="group in flowGroups"
          :key="group.id"
          type="button"
          role="tab"
          class="v3-group-card"
          :class="[`is-${group.tone}`, { 'is-open': activeGroup === group.id }]"
          :aria-selected="activeGroup === group.id"
          :title="group.title"
          @click="toggleGroup(group.id)"
        >
          <span class="v3-group-top">
            <span class="v3-group-dot" aria-hidden="true" />
            <strong>{{ group.label }}</strong>
            <span class="v3-group-count">{{ group.done }}/{{ group.total }}</span>
          </span>
          <span class="v3-group-next">{{ group.nextText }}</span>
          <span class="v3-group-foot">
            <span class="v3-group-track"><span :style="{ width: group.percent + '%' }" /></span>
            <ChevronDown :size="12" class="v3-group-chevron" />
          </span>
        </button>
      </div>

      <!-- D1 段级拍摄方案入口：属于「计划与落镜」，只在展开该段时出现，
           不常驻概览条下方——镜头板必须紧跟概览条，不能被额外一行挤出首屏。 -->
      <div v-if="canGenerateSegmentPlan && activeGroup === 'plan'" class="v3-segment-bar">
        <span class="v3-segment-copy">
          {{ segmentHint }}
          <em v-if="segmentError" class="v3-segment-error">{{ segmentError }}</em>
        </span>
        <button
          type="button"
          class="btn btn-sm"
          :disabled="readonly || busy.segment"
          @click="generateSegmentPlan()"
        >
          <Loader2 v-if="busy.segment" :size="12" class="animate-spin" />
          <Layers v-else :size="12" />
          {{ busy.segment ? t('episode.v3.compact.segment.busy') : t('episode.v3.compact.segment.cta') }}
        </button>
      </div>

      <div v-if="activeGroupMeta" class="v3-group-detail">
        <div class="v3-group-detail-head">
          <strong>{{ activeGroupMeta.label }}</strong>
          <span class="dim">{{ activeGroupMeta.done }}/{{ activeGroupMeta.total }}</span>
          <span v-if="activeGroupMeta.blocker" class="v3-group-blocker">
            {{ t('episode.v3.compact.blockedAt', { stage: activeGroupMeta.blockerStage, reason: activeGroupMeta.blocker }) }}
          </span>
          <span v-else-if="activeGroupMeta.nextStage" class="v3-group-blocker is-next">
            {{ t('episode.v3.compact.nextStep', { stage: stageLabel(activeGroupMeta.nextStage.id) }) }}
          </span>
          <button type="button" class="btn btn-sm v3-group-collapse" @click="activeGroup = null">
            {{ t('episode.v3.compact.collapse') }}
          </button>
        </div>
        <ol class="v3-flow">
          <li
            v-for="(stage, index) in activeGroupStages"
        :id="`storyboard-substage-${stage.id}`"
        :key="stage.id"
        class="v3-row"
        :data-substage-id="stage.id"
        :data-state="stage.state"
        :data-current-role="stage.currentRole || ''"
        :data-result-summary="stage.result?.summary || ''"
        :data-invalidates="(stage.invalidation || []).join(',')"
        :data-recovery-status="stage.recovery?.status || 'not_needed'"
        :data-recovery-mode="stage.recovery?.mode || 'none'"
        :data-recovery-action="stage.recovery?.action || ''"
        :class="{
          done: stage.state === 'complete',
          active: ['ready', 'running', 'current'].includes(stage.state),
          blocked: ['blocked', 'stale'].includes(stage.state),
        }"
      >
        <span class="v3-row-index">{{ String(activeGroupOffset + index + 1).padStart(2, '0') }}</span>

        <div class="v3-row-main">
          <div class="v3-row-head">
            <strong>{{ stageLabel(stage.id) }}</strong>
            <span
              class="tag"
              :class="{
                'tag-success': stage.state === 'complete',
                'v3-tag-warning': ['blocked', 'stale'].includes(stage.state),
              }"
            >{{ stateLabel(stage.state) }}</span>
            <span v-if="stage.currentRole" class="v3-row-role">{{ roleLabel(stage.currentRole) }}</span>
            <span class="v3-row-summary" :title="summaryFull(stage)">{{ stageSummary(stage) }}</span>
          </div>

          <p v-if="stageHint(stage)" class="v3-row-hint">{{ stageHint(stage) }}</p>

          <div v-if="stage.id === 'plan' && planView" class="v3-inline-actions">
            <button class="btn btn-sm" :disabled="readonly" @click="emit('preview', planView)">
              <Eye :size="12" />
              {{ t('episode.v3.plan.preview') }}
            </button>
            <button class="btn btn-sm" :disabled="readonly || revision.saving" @click="startPlanRevision">
              <PencilLine :size="12" />
              {{ t('episode.v3.plan.revise') }}
            </button>
          </div>

          <form
            v-if="stage.id === 'plan' && revision.open && planView"
            class="v3-plan-revision"
            @submit.prevent="submitPlanRevision"
          >
            <header>
              <strong>{{ t('episode.v3.plan.revisionTitle', { version: planView.version }) }}</strong>
              <button type="button" class="btn btn-sm" :disabled="revision.saving" @click="cancelPlanRevision">
                {{ t('common.cancel') }}
              </button>
            </header>
            <label class="field">
              <span class="field-label">{{ t('episode.v3.plan.revisionReason') }}</span>
              <input v-model.trim="revision.reason" class="input" :placeholder="t('episode.v3.plan.revisionReasonPlaceholder')" />
            </label>
            <label class="field">
              <span class="field-label">{{ t('episode.v3.plan.shot') }}</span>
              <select v-model="revision.shotId" class="input" @change="loadRevisionShot">
                <option v-for="shot in planShots" :key="shot.shotId" :value="shot.shotId">
                  {{ specialistShotLabel(shot.shotId) }}
                </option>
              </select>
            </label>
            <div class="v3-plan-revision-grid">
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.cameraSize') }}</span>
                <select v-model="revision.camera.shotSize" class="input">
                  <option value="wide">wide</option>
                  <option value="medium">medium</option>
                  <option value="medium_close">medium_close</option>
                  <option value="close_up">close_up</option>
                </select>
              </label>
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.cameraAngle') }}</span>
                <select v-model="revision.camera.angle" class="input">
                  <option value="eye_level">eye_level</option>
                  <option value="high_angle">high_angle</option>
                  <option value="low_angle">low_angle</option>
                  <option value="over_shoulder">over_shoulder</option>
                </select>
              </label>
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.cameraMovement') }}</span>
                <select v-model="revision.camera.movement" class="input">
                  <option value="static">static</option>
                  <option value="follow">follow</option>
                  <option value="push_in">push_in</option>
                </select>
              </label>
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.durationIntent') }}</span>
                <input v-model.number="revision.durationIntent" class="input" type="number" min="1" max="60" step="0.5" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.subject') }}</span>
                <input v-model="revision.subject" class="input" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.gazeTarget') }}</span>
                <input v-model="revision.gazeTarget" class="input" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.screenLeft') }}</span>
                <input v-model="revision.screenLeft" class="input" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.screenRight') }}</span>
                <input v-model="revision.screenRight" class="input" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.blockingStart') }}</span>
                <input v-model="revision.blockingStart" class="input" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.blockingEnd') }}</span>
                <input v-model="revision.blockingEnd" class="input" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.castOnScreen') }}</span>
                <input v-model="revision.castOnScreen" class="input" :placeholder="t('episode.v3.plan.commaHint')" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('episode.v3.plan.castOffScreen') }}</span>
                <input v-model="revision.castOffScreen" class="input" :placeholder="t('episode.v3.plan.commaHint')" />
              </label>
              <label class="field v3-plan-revision-wide">
                <span class="field-label">{{ t('episode.v3.plan.props') }}</span>
                <input v-model="revision.props" class="input" :placeholder="t('episode.v3.plan.commaHint')" />
              </label>
              <label class="field v3-plan-revision-wide">
                <span class="field-label">{{ t('episode.v3.plan.reason') }}</span>
                <textarea v-model="revision.reasonText" class="textarea" rows="2" />
              </label>
              <label class="field v3-plan-revision-wide">
                <span class="field-label">{{ t('episode.v3.plan.coverageReason') }}</span>
                <textarea v-model="revision.coverageReason" class="textarea" rows="2" />
              </label>
              <label class="field v3-plan-revision-wide">
                <span class="field-label">{{ t('episode.v3.plan.transition') }}</span>
                <select v-model="revision.transition" class="input">
                  <option value="cut">cut</option>
                  <option value="match_cut">match_cut</option>
                  <option value="action_cut">action_cut</option>
                  <option value="dissolve">dissolve</option>
                  <option value="fade_in">fade_in</option>
                  <option value="fade_out">fade_out</option>
                  <option value="seamless">seamless</option>
                </select>
              </label>
            </div>
            <p class="v3-step-note">{{ t('episode.v3.plan.identityLocked') }}</p>
            <div class="v3-inline-actions">
              <button type="submit" class="btn btn-sm is-primary" :disabled="revision.saving">
                <Loader2 v-if="revision.saving" :size="12" class="animate-spin" />
                <ShieldCheck v-else :size="12" />
                {{ revision.saving ? t('episode.v3.plan.revising') : t('episode.v3.plan.reviseSubmit') }}
              </button>
            </div>
          </form>

          <div v-if="stage.id === 'sound_plan' && soundPlan" class="v3-inline-actions">
            <button class="btn btn-sm" :disabled="readonly" @click="emit('open-sound-plan', soundPlan.id)">
              <SlidersHorizontal :size="12" />
              {{ t('episode.v3.sound.produce') }}
            </button>
          </div>

          <div v-if="stage.id === 'split' && run" class="v3-inline-actions">
            <span class="tag mono">{{ t('episode.v3.apply.run', { id: run.id }) }}</span>
            <button class="btn btn-sm" :disabled="busy.trace" @click="loadTrace">
              <Loader2 v-if="busy.trace" :size="12" class="animate-spin" />
              <Route v-else :size="12" />
              {{ t('episode.v3.apply.trace') }}
            </button>
          </div>

          <div v-if="stage.id === 'approve_pair' && latestPairReview" class="v3-pair-review" :class="{ 'is-approved': pairApproved }">
            <header>
              <strong>{{ t('episode.v3.review.title') }}</strong>
              <span :class="['tag', pairApproved ? 'tag-success' : 'tag-warning']">
                {{ workflowStatusLabel(latestPairReview.status) }}
              </span>
              <span v-if="latestPairReview.stale" class="tag v3-tag-warning">{{ t('episode.v3.review.inputStale') }}</span>
              <span class="tag v3-tag-warning">
                {{ t('episode.v3.review.issueCount', { n: Number(latestPairReview.review?.issues?.length || 0) }) }}
              </span>
            </header>
            <p v-if="latestPairReview.review?.summary" class="v3-review-summary" :title="latestPairReview.review.summary">
              {{ reviewSummaryText(latestPairReview.review.summary) }}
            </p>
            <div v-if="repairedOnce" class="v3-review-outcome">
              <span class="tag">{{ t('episode.v3.review.repairedOnce') }}</span>
              <span v-if="approvedAfterRepair" class="tag tag-success">{{ t('episode.v3.review.approvedAfterRepair') }}</span>
            </div>
            <details v-if="latestPairReview.review?.issues?.length" class="v3-pair-issues">
              <summary>展开 {{ latestPairReview.review.issues.length }} 项问题清单</summary>
              <ul>
                <li v-for="(issue, index) in latestPairReview.review.issues" :key="`latest-${latestPairReview.id}-${index}`">
                  <strong>{{ pairResponsibilityLabel(issue.responsibility) }}</strong>
                  <span>{{ issue.message }}</span>
                  <small><b>{{ t('episode.v3.review.evidence') }}</b>{{ issue.evidence }}</small>
                </li>
              </ul>
            </details>
          </div>

          <details v-if="hasRowDetail(stage)" class="v3-row-detail">
            <summary>详情</summary>
            <div class="v3-row-detail-body">
              <p><b>{{ t('episode.workflowState.workResult') }}</b>{{ summaryFull(stage) || t('episode.workflowState.noWorkResult') }}</p>
              <p><b>{{ t('episode.workflowState.dependsOn') }}</b>{{ dependencyText(stage.dependencies) }}</p>
              <p v-if="stage.invalidation?.length">
                <b>{{ t('episode.workflowState.redoInvalidates') }}</b>{{ invalidationText(stage.invalidation) }}
              </p>
              <p v-if="stage.recovery?.status !== 'not_needed'">
                <b>{{ t('episode.workflowState.recoveryLabel') }}</b>
                {{ recoveryLabel(stage.recovery?.status) }}<template v-if="stage.recovery?.reason"> · {{ stage.recovery.reason }}</template>
              </p>

              <div v-if="secondaryActions(stage).length" class="v3-row-more-actions">
                <button
                  v-for="item in secondaryActions(stage)"
                  :key="item.id"
                  type="button"
                  class="btn btn-sm"
                  :disabled="readonly || busy[localAction(item.id)] || !item.enabled"
                  :data-action-id="item.id"
                  :data-enabled="String(Boolean(item.enabled))"
                  :title="item.reason || ''"
                  @click="localAction(item.id) ? runStageAction(item.id) : openStageWork(stage.id)"
                >
                  {{ actionLabel(item.id) }}
                </button>
              </div>

              <details v-if="stage.id === 'specialists' && planView" class="v3-specialists-detail">
                <summary>{{ t('episode.v3.specialists.detail', { n: specialistRows.length }) }}</summary>
                <div v-if="specialistRows.length" class="v3-specialist-list">
                  <article v-for="row in specialistRows" :key="`${row.planShotId}:${row.role}`" class="v3-specialist-row">
                    <header>
                      <span class="mono">{{ specialistShotLabel(row.planShotId) }}</span>
                      <strong>{{ specialistRoleLabel(row.role) }}</strong>
                      <span :class="['tag', specialistStateTag(row.state)]">{{ specialistStateLabel(row.state) }}</span>
                      <span v-if="row.submission?.revision" class="tag mono">
                        {{ t('episode.v3.specialists.revision', { n: row.submission.revision }) }}
                      </span>
                      <span v-if="row.consumed" class="tag tag-success">{{ t('episode.v3.specialists.finalConsumed') }}</span>
                    </header>
                    <p v-if="row.requirement"><b>{{ t('episode.v3.specialists.requirement') }}</b>{{ row.requirement }}</p>
                    <p v-if="row.submission?.reviewNote"><b>{{ t('episode.v3.specialists.reviewNote') }}</b>{{ row.submission.reviewNote }}</p>
                    <details v-if="row.submission?.content">
                      <summary>{{ t('episode.v3.specialists.submission') }}</summary>
                      <p class="v3-long-copy">{{ row.submission.content }}</p>
                    </details>
                  </article>
                </div>
                <p v-else class="v3-empty-copy">{{ t('episode.v3.specialists.noRows') }}</p>
              </details>

              <details v-if="stage.id === 'approve_pair' && pairReviews.length > 1" class="v3-specialists-detail">
                <summary>{{ t('episode.v3.review.history', { n: pairReviews.length }) }}</summary>
                <article v-for="review in pairReviews" :key="review.id" class="v3-review-row">
                  <header>
                    <span class="mono">#{{ review.id }}</span>
                    <span :class="['tag', review.status === 'approved' ? 'tag-success' : 'tag-warning']">
                      {{ workflowStatusLabel(review.status) }}
                    </span>
                    <span v-if="review.stale" class="tag v3-tag-warning">{{ t('episode.v3.review.inputStale') }}</span>
                    <time v-if="review.createdAt">{{ formatReviewTime(review.createdAt) }}</time>
                  </header>
                  <p v-if="review.review?.summary">{{ review.review.summary }}</p>
                  <ul v-if="review.review?.issues?.length">
                    <li v-for="(issue, index) in review.review.issues" :key="`${review.id}-${index}`">
                      <strong>{{ pairResponsibilityLabel(issue.responsibility) }}</strong>
                      <span>{{ issue.message }}</span>
                      <small><b>{{ t('episode.v3.review.evidence') }}</b>{{ issue.evidence }}</small>
                    </li>
                  </ul>
                </article>
              </details>
            </div>
          </details>
        </div>

        <div class="v3-row-actions">
          <button
            v-if="blockerCta(stage)"
            type="button"
            class="btn btn-sm is-primary"
            :disabled="readonly || (blockerCta(stage).target === 'd1' && busy.director)"
            :data-blocked-by="blockerCta(stage).target"
            @click="blockerCta(stage).target === 'd1' ? regenerateDirectorPlan() : emit('open-stage', blockerCta(stage).target)"
          >
            <Loader2 v-if="blockerCta(stage).target === 'd1' && busy.director" :size="12" class="animate-spin" />
            <ArrowRight v-else :size="12" />
            {{ blockerCta(stage).target === 'd1' && busy.director ? t('episode.v3.compact.blockedCta.d1Busy') : blockerCta(stage).label }}
          </button>
          <button
            v-else-if="primaryAction(stage)"
            type="button"
            class="btn btn-sm"
            :class="{ 'is-primary': primaryAction(stage).enabled }"
            :disabled="readonly || busy[localAction(primaryAction(stage).id)] || !primaryAction(stage).enabled"
            :data-action-id="primaryAction(stage).id"
            :data-enabled="String(Boolean(primaryAction(stage).enabled))"
            :title="primaryAction(stage).reason || ''"
            @click="localAction(primaryAction(stage).id) ? runStageAction(primaryAction(stage).id) : openStageWork(stage.id)"
          >
            <Loader2 v-if="busy[localAction(primaryAction(stage).id)]" :size="12" class="animate-spin" />
            <component v-else :is="actionIcon(primaryAction(stage).id)" :size="12" />
            {{ actionLabel(primaryAction(stage).id) }}
          </button>
        </div>
      </li>
        </ol>
      </div>
    </template>

    <div v-if="error" class="v3-message is-error" role="alert">{{ error }}</div>
    <div v-if="run?.error" class="v3-message is-error" role="alert">{{ run.error }}</div>

    <details v-if="trace" class="v3-trace">
      <summary>{{ t('episode.v3.apply.traceTitle') }}</summary>
      <ol>
        <li v-for="(step, index) in trace.steps || []" :key="step.id || index">
          <span class="mono">{{ step.item_key || step.scope || `#${index + 1}` }}</span>
          <span>{{ step.status }}</span>
          <span>{{ step.message || step.error || '' }}</span>
        </li>
      </ol>
      <p v-if="!(trace.steps || []).length" class="dim">{{ t('episode.v3.apply.traceEmpty') }}</p>
    </details>
  </section>
</template>

<script setup>
import {
  ArrowRight,
  AudioLines,
  ChevronDown,
  Clapperboard,
  Eye,
  FilePlus2,
  Layers,
  ListChecks,
  Loader2,
  PencilLine,
  RefreshCw,
  Route,
  ShieldCheck,
  SlidersHorizontal,
  WandSparkles,
} from 'lucide-vue-next'
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { directorPlanAPI, storyboardPipelineAPI, storyboardV2API } from '~/composables/useApi'
import { toastError } from '~/composables/useToast'
import { toPublicText } from '~/utils/public-text'

const props = defineProps({
  episodeId: { type: Number, required: true },
  dramaId: { type: Number, required: true },
  readonly: { type: Boolean, default: false },
  workflowState: { type: Object, default: null },
  workflowLoading: { type: Boolean, default: false },
  workflowError: { type: String, default: '' },
})

const emit = defineEmits([
  'preview',
  'open-sound-plan',
  'open-stage',
  'open-flow',
  'job-changed',
  'completed',
  'workflow-changed',
  'recover',
])
const { t } = useI18n()

const loading = ref(false)
const planView = ref(null)
const professionals = reactive({ requirements: [], submissions: [] })
const soundPlanView = ref(null)
const pairReviews = ref([])
const run = ref(null)
const trace = ref(null)
const error = ref('')
const busy = reactive({
  createPlan: false,
  specialists: false,
  sound: false,
  review: false,
  apply: false,
  trace: false,
  director: false,
  segment: false,
})
const revision = reactive({
  open: false,
  saving: false,
  reason: '',
  shotId: '',
  camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' },
  subject: '',
  castOnScreen: '',
  castOffScreen: '',
  screenLeft: '',
  screenRight: '',
  blockingStart: '',
  blockingEnd: '',
  gazeTarget: '',
  props: '',
  durationIntent: 5,
  reasonText: '',
  coverageReason: '',
  transition: 'cut',
})

const LOCAL_ACTIONS = {
  'storyboard.plan': 'createPlan',
  'storyboard.specialists': 'specialists',
  'storyboard.sound_plan': 'sound',
  'storyboard.approve_pair': 'review',
  'storyboard.split': 'apply',
}

const planShots = computed(() => planView.value?.document?.layers?.shotPlan?.shots || [])
const soundPlan = computed(() => soundPlanView.value?.sound_plan || null)
const latestPairReview = computed(() => pairReviews.value[0] || null)
const repairedOnce = computed(() => pairReviews.value.length > 1 && pairReviews.value[1]?.status === 'rejected')
const pairApproved = computed(() => Boolean(
  latestPairReview.value?.status === 'approved'
  && latestPairReview.value?.current
  && !latestPairReview.value?.stale,
))
const approvedAfterRepair = computed(() => pairApproved.value && repairedOnce.value)
const specialistRows = computed(() => {
  const latest = new Map()
  for (const submission of professionals.submissions) {
    const key = `${submission.planShotId || submission.plan_shot_id}:${submission.role}`
    if (!latest.has(key)) latest.set(key, submission)
  }
  return professionals.requirements.map((requirement) => {
    const key = `${requirement.planShotId || requirement.plan_shot_id}:${requirement.role}`
    const submission = latest.get(key) || null
    const consumed = submission?.isFinalConsumed === 1
      || submission?.isFinalConsumed === true
      || submission?.is_final_consumed === 1
      || submission?.is_final_consumed === true
    const applicable = requirement.applicable === 1 || requirement.applicable === true
    const state = !applicable
      ? 'notRequired'
      : !submission
        ? 'missing'
        : submission.status === 'approved' || consumed
          ? 'approved'
          : submission.status === 'rejected'
            ? 'rejected'
            : 'delivered'
    return {
      ...requirement,
      planShotId: requirement.planShotId || requirement.plan_shot_id,
      submission,
      consumed,
      state,
    }
  })
})
const stageRows = computed(() => {
  const order = props.workflowState?.substageOrder || []
  const rows = props.workflowState?.nodes?.storyboard?.substages || []
  return order
    .map((id) => rows.find(item => item.id === id))
    .filter(Boolean)
})

/**
 * 分镜页只负责「画面怎么来」：计划与落镜、镜头画面。
 * 声音制作（配音/音色）与混音交付（混音/字幕/剪辑/导出）不在这里做——
 * 它们在剧集页的成片中心、配音阶段与拼接导出里有独立入口，
 * 摆在分镜概览条上会让这一页变成全流程导航，镜头板被挤到首屏之外。
 * 全量 17 步仍可在「分镜流程」页（/drama/:id/episode/:n/flow）查看。
 */
const FLOW_GROUPS = [
  { id: 'plan', ids: ['plan', 'specialists', 'sound_plan', 'approve_pair', 'split'] },
  { id: 'picture', ids: ['first_frames', 'video_prompts', 'videos'] },
]
const activeGroup = ref(null)
const stageById = (id) => stageRows.value.find(item => item.id === id) || null
const planBlockerCta = computed(() => {
  const stage = stageById('plan')
  return stage ? blockerCta(stage) : null
})
const planBlockerReason = computed(() => {
  const stage = stageById('plan')
  const action = (stage?.actions || []).find(item => item.id === 'storyboard.plan') || null
  return action?.reason || ''
})
/**
 * 段级拍摄方案入口的显示条件：
 * - D1 已批准（否则先走「重新生成导演拍摄方案」）；
 * - 还有剧本段没有段级方案——全部齐了就不出按钮，避免无谓重跑（每段两次 AI 调用）。
 * 按钮只挂在「计划与落镜」分组展开时，不占概览条首屏。
 */
const segmentCoverage = computed(() => {
  const d1 = props.workflowState?.nodes?.d1
  const covered = String(d1?.summary?.segmentLabels || '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)
  const total = Number(d1?.summary?.segmentTotal || 0)
  return { covered, total, missing: Math.max(0, total - covered.length) }
})
const canGenerateSegmentPlan = computed(() =>
  segmentCoverage.value.total > 0
  && segmentCoverage.value.missing > 0
  && !planBlockerCta.value)
const segmentHint = computed(() => t('episode.v3.compact.segment.hint', { missing: segmentCoverage.value.missing }))
/** 自动补齐失败的原因：点名是哪一段没产出，不让用户只看到「还没生成」。 */
const segmentError = computed(() => String(props.workflowState?.nodes?.d1?.summary?.segmentError || ''))
const groupLabel = (id) => t(`episode.v3.compact.groups.${id}`)

/** 组内卡住时给一句能看懂的原因；没有原因就不编。 */
function stageBlockReason(stage) {
  const action = (stage.actions || []).find(item => !item.enabled && item.reason)
  const text = action?.reason || stage.recovery?.reason || stageHint(stage) || ''
  return String(text).replace(/\s+/g, ' ').trim()
}

function groupTone(rows, done) {
  // 只看这一组「第一个还没完成的步骤」：它能不能做，决定这组的状态。
  // 后面的步骤因为前序没完成而 blocked，不代表这组已经卡住。
  const firstOpen = rows.find(stage => !['complete', 'current'].includes(stage.state)) || null
  if (firstOpen && ['blocked', 'stale'].includes(firstOpen.state)) return 'blocked'
  if (rows.some(stage => ['running', 'recovering'].includes(stage.state))) return 'running'
  if (rows.length && done === rows.length) return 'complete'
  return 'ready'
}

const flowGroups = computed(() => FLOW_GROUPS.map((group, groupIndex) => {
  const rows = group.ids.map(stageById).filter(Boolean)
  const done = rows.filter(stage => ['complete', 'current'].includes(stage.state)).length
  const nextStage = rows.find(stage => !['complete', 'current'].includes(stage.state)) || null
  // 只有「第一个未完成步骤」本身不可做时才算卡点。否则会把下游的级联
  // blocked 误当成这组的结论，出现「计划可生成却显示卡在武指与特效」。
  const blockedStage = nextStage && ['blocked', 'stale'].includes(nextStage.state) ? nextStage : null
  const reason = blockedStage ? stageBlockReason(blockedStage) : ''
  // 上游没做完时下游也会是 blocked，这类级联原因不值得在四张卡上重复四遍。
  const cascading = /^(请先|必须先|需要先)/.test(reason)
  const nextText = !rows.length
    ? t('episode.v3.compact.emptyGroup')
    : done === rows.length
      ? t('episode.v3.compact.groupDone')
      : reason
        ? (cascading && groupIndex > 0
            ? t('episode.v3.compact.waitingPrev')
            : t('episode.v3.compact.groupStuck', { stage: stageLabel(blockedStage.id) }))
        : t('episode.v3.compact.nextStep', { stage: stageLabel(nextStage?.id) })
  return {
    ...group,
    label: groupLabel(group.id),
    rows,
    done,
    total: rows.length,
    tone: groupTone(rows, done),
    nextStage,
    blockerStage: blockedStage ? stageLabel(blockedStage.id) : '',
    blocker: reason,
    nextText,
    title: reason || nextText,
    percent: rows.length ? Math.round(done / rows.length * 100) : 0,
  }
}))

const activeGroupMeta = computed(() => flowGroups.value.find(group => group.id === activeGroup.value) || null)
const activeGroupStages = computed(() => activeGroupMeta.value?.rows || [])
const activeGroupOffset = computed(() => {
  const first = activeGroupStages.value[0]
  return first ? Math.max(0, stageRows.value.indexOf(first)) : 0
})
const overall = computed(() => {
  // 只统计本页可见的两段：概览条只剩 plan/picture 时，
  // 用全量 17 步算总进度会出现「12/17」但下面只有 8 个步骤的错位。
  const visible = new Set(FLOW_GROUPS.flatMap(group => group.ids))
  const rows = stageRows.value.filter(stage => visible.has(stage.id))
  const done = rows.filter(stage => ['complete', 'current'].includes(stage.state)).length
  return { done, total: rows.length, percent: rows.length ? Math.round(done / rows.length * 100) : 0 }
})

function toggleGroup(id) {
  activeGroup.value = activeGroup.value === id ? null : id
}

/** 主页面或外部入口要定位到某一步时，先展开它所在的组。 */
function openStageGroup(stageId) {
  const group = FLOW_GROUPS.find(item => item.ids.includes(stageId))
  if (group) activeGroup.value = group.id
}

watch(() => props.workflowState, () => {
  if (activeGroup.value && !flowGroups.value.some(group => group.id === activeGroup.value)) {
    activeGroup.value = null
  }
})

function localAction(actionId) {
  return LOCAL_ACTIONS[actionId] || null
}

function actionIcon(actionId) {
  if (actionId === 'storyboard.plan') return FilePlus2
  if (actionId === 'storyboard.specialists') return WandSparkles
  if (actionId === 'storyboard.sound_plan') return AudioLines
  if (actionId === 'storyboard.approve_pair') return ShieldCheck
  return Clapperboard
}

function stageLabel(id) {
  const key = `episode.workflowState.substages.${id}`
  const label = t(key)
  return label === key ? id : label
}

function stateLabel(state) {
  if (!state) return t('episode.workflowState.loading')
  return t(`episode.workflowState.states.${state}`)
}

function roleLabel(role) {
  const key = `episode.productionFlow.roles.${role}`
  const label = t(key)
  return label === key ? role : label
}

function actionLabel(actionId) {
  const key = `episode.workflowState.actions["${actionId}"]`
  const label = t(key)
  return label === key ? actionId : label
}

function recoveryLabel(status) {
  if (!status) return ''
  return t(`episode.workflowState.recovery.${status}`)
}

function recoveryModeLabel(mode) {
  if (!mode || mode === 'none') return ''
  const key = `episode.workflowState.recoveryModes.${mode}`
  const label = t(key)
  return label === key ? mode : label
}

function canRecover(recovery) {
  return Boolean(recovery?.status === 'ready' && recovery?.automatic && recovery?.action)
}

function recoverStage(actionId) {
  if (actionId) emit('recover', actionId)
}

function workflowStatusLabel(status) {
  const value = String(status || 'pending')
  const key = `episode.v3.status.${value}`
  const label = t(key)
  return label === key ? value : label
}

/** 合审结论常是长段回执，列表上只留一句；全文在“问题清单”和“详情”里。 */
function reviewSummaryText(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim()
  return value.length > 80 ? `${value.slice(0, 80)}…` : value
}

function stageSummary(stage) {
  const summary = stage.summary || {}
  if (stage.id === 'plan') return planView.value
    ? t('episode.v3.plan.current', { v: planView.value.version })
    : t('episode.v3.plan.empty')
  if (stage.id === 'specialists') {
    return t('episode.v3.specialists.requirements', { n: professionals.requirements.length })
      + ' · '
      + t('episode.v3.specialists.submissions', { n: professionals.submissions.length })
  }
  if (stage.id === 'sound_plan') {
    return soundPlan.value
      ? t('episode.v3.sound.ready', { v: soundPlan.value.version })
      : t('episode.v3.sound.empty')
  }
  if (stage.id === 'first_frames') {
    return t('episode.v3.stages.first_frames.summary', {
      ready: Number(summary.ready || 0),
      total: Number(summary.shots || 0),
    })
  }
  if (stage.id === 'video_prompts') {
    return t('episode.v3.stages.video_prompts.summary', {
      ready: Number(summary.approved || 0),
      total: Number(summary.shots || 0),
    })
  }
  if (stage.id === 'videos') {
    return t('episode.v3.stages.videos.summary', {
      ready: Number(summary.ready || 0),
      total: Number(summary.shots || 0),
    })
  }
  if (stage.id === 'split') return `${Number(summary.mapped || 0)} / ${Number(summary.planned || 0)}`
  if (stage.id === 'lines_prepare') return `${Number(summary.prepared || 0)} / ${Number(summary.rows || 0)}`
  if (stage.id === 'voice_assign') return `${Number(summary.voices || 0)} / ${Number(summary.speakers || 0)}`
  if (stage.id === 'sound_generate') return `${Number(summary.covered || 0)} / ${Number(summary.expected || 0)}`
  if (stage.id === 'dub') return `${Number(summary.adopted || 0)} / ${Number(summary.expected || 0)}`
  if (['mix', 'subtitles', 'edit', 'export'].includes(stage.id)) {
    return summary.completed ? stateLabel('complete') : stateLabel(stage.state)
  }
  if (stage.id === 'confirm') return summary.confirmed ? stateLabel('complete') : stateLabel(stage.state)
  return toPublicText(stage.result?.summary) || stateLabel(stage.state)
}

/** 一行说清这一步在等什么：只有没动作可点时才展示原因，避免每行都堆一行警告。 */
function stageHint(stage) {
  if (['complete', 'current'].includes(stage.state)) return ''
  const action = primaryAction(stage)
  if (action && !action.enabled && action.reason) return action.reason
  if (!action && stage.recovery?.status === 'blocked') return stage.recovery.reason || ''
  return ''
}

function summaryFull(stage) {
  return toPublicText(stage.result?.summary) || ''
}

function primaryAction(stage) {
  const actions = stage.actions || []
  return actions.find(item => item.enabled) || actions[0] || null
}

/**
 * 输入缺项时，主按钮是灰的，只留一句「请先批准…」用户没有可点的东西。
 * 后端在动作上带 blockedBy，这里把它换成一个真正能跳过去的入口。
 */
const BLOCKED_CTA = {
  d0: { target: 'd0', labelKey: 'episode.v3.compact.blockedCta.d0' },
  script: { target: 'script', labelKey: 'episode.v3.compact.blockedCta.script' },
  assets: { target: 'assets', labelKey: 'episode.v3.compact.blockedCta.assets' },
  d1: { target: 'd1', labelKey: 'episode.v3.compact.blockedCta.d1' },
}

function blockerCta(stage) {
  if (stage.id !== 'plan') return null
  const action = (stage.actions || []).find(item => item.id === 'storyboard.plan') || null
  if (!action || action.enabled || !action.blockedBy) return null
  const meta = BLOCKED_CTA[action.blockedBy]
  if (!meta) return null
  return { target: meta.target, label: t(meta.labelKey) }
}

/**
 * 导演拍摄方案过期时，不在分镜页和导演页之间来回踢皮球：
 * 这里直接调用同一套 director-auto 命令（服务端保存、复核、采用），
 * 完成后刷新工作流，plan 行就能继续。
 */
async function regenerateDirectorPlan() {
  if (props.readonly || busy.director) return
  busy.director = true
  error.value = ''
  try {
    const view = await directorPlanAPI.generate(props.episodeId, 'production', { force: true })
    if (view?.status === 'approved') {
      toast.success('导演拍摄方案已重新生成并采用')
      // 门禁解除后直接把「计划与落镜」展开，下一步「生成分镜计划」就在眼前。
      activeGroup.value = 'plan'
    } else {
      toast.warning('导演拍摄方案已生成，但还有待处理项；请到导演拍摄方案页查看')
    }
    emit('workflow-changed')
  } catch (value) {
    error.value = value?.message || String(value)
    toastError(value)
  } finally {
    busy.director = false
  }
}

/**
 * 按剧本段生成 D1 段级拍摄方案（导演 AI 写空间/调度/切换序列，摄影 AI 补机位）。
 * 这是分镜切分的唯一依据：有了它，分镜层按切换点划分大分镜，不再用启发式切碎。
 */
async function generateSegmentPlan() {
  if (props.readonly || busy.segment) return
  busy.segment = true
  error.value = ''
  try {
    // 不传段：服务端只补还没有段级方案的段，已有的不重跑。
    const result = await directorPlanAPI.segments(props.episodeId)
    if (result?.status === 'approved' && result.produced?.length) {
      toast.success(t('episode.v3.compact.segment.done', { segments: result.produced.join('、') }))
      activeGroup.value = 'plan'
    } else {
      // 失败时把原因落到页面而不是只弹一下：用户需要知道是哪一段没产出。
      const first = result?.issues?.find(item => item.severity === 'error')
      error.value = first?.message || t('episode.v3.compact.segment.failed')
    }
    emit('workflow-changed')
  } catch (value) {
    error.value = value?.message || String(value)
    toastError(value)
  } finally {
    busy.segment = false
  }
}

function secondaryActions(stage) {
  const primary = primaryAction(stage)
  return (stage.actions || []).filter(item => item !== primary)
}

/** 没有任何可展开内容时不放“详情”，避免每行都挂一个空折叠。 */
function hasRowDetail(stage) {
  return Boolean(
    secondaryActions(stage).length
    || stage.dependencies?.length
    || stage.invalidation?.length
    || (stage.recovery?.status && stage.recovery.status !== 'not_needed')
    || (stage.id === 'specialists' && planView.value)
    || (stage.id === 'approve_pair' && pairReviews.value.length > 1),
  )
}

function dependencyText(ids = []) {
  if (!ids.length) return t('episode.workflowState.noDependency')
  return ids.map((id) => {
    const substageKey = `episode.workflowState.substages.${id}`
    const substage = t(substageKey)
    if (substage !== substageKey) return substage
    const nodeKey = `episode.workflowState.nodes.${id}`
    const node = t(nodeKey)
    return node === nodeKey ? id : node
  }).join(' / ')
}

function invalidationText(ids = []) {
  return dependencyText(ids)
}

function workflowAction(actionId) {
  return props.workflowState?.nodes?.storyboard?.substages
    ?.flatMap(stage => stage.actions || [])
    .find(item => item.id === actionId) || null
}

function requireWorkflowAction(actionId) {
  const action = workflowAction(actionId)
  if (action?.enabled) return true
  toast.warning(action?.reason || t('episode.workflowState.actionBlocked'))
  return false
}

function openStageWork(stageId) {
  emit('open-stage', stageId)
}

function listText(value) {
  return Array.isArray(value) ? value.join('、') : String(value || '')
}

function parseList(value) {
  return String(value || '').split(/[、,，]/).map(item => item.trim()).filter(Boolean)
}

function loadRevisionShot() {
  const shot = planShots.value.find(item => item.shotId === revision.shotId)
  if (!shot) return
  revision.camera = { ...shot.camera }
  revision.subject = shot.subject || ''
  revision.castOnScreen = listText(shot.castOnScreen)
  revision.castOffScreen = listText(shot.castOffScreen)
  revision.screenLeft = shot.screenLeft || ''
  revision.screenRight = shot.screenRight || ''
  revision.blockingStart = shot.blockingStart || ''
  revision.blockingEnd = shot.blockingEnd || ''
  revision.gazeTarget = shot.gazeTarget || ''
  revision.props = listText(shot.props)
  revision.durationIntent = Number(shot.durationIntent || 5)
  revision.reasonText = shot.reason || ''
  revision.coverageReason = shot.coverageReason || ''
  revision.transition = currentPlanTransition(shot.shotId)
}

function currentPlanTransition(shotId) {
  return planView.value?.document?.layers?.editorialPlan?.shots
    ?.find(shot => shot.shotId === shotId)?.transitionIn || 'cut'
}

function startPlanRevision() {
  if (!requireWorkflowAction('storyboard.plan')) return
  const firstShot = planShots.value[0]
  if (!firstShot) {
    toast.warning(t('episode.v3.plan.empty'))
    return
  }
  revision.open = true
  revision.reason = ''
  revision.shotId = firstShot.shotId
  loadRevisionShot()
}

function cancelPlanRevision() {
  if (revision.saving) return
  revision.open = false
}

async function submitPlanRevision() {
  if (revision.saving || !planView.value) return
  if (!revision.reason.trim()) {
    toast.warning(t('episode.v3.plan.revisionReasonRequired'))
    return
  }
  revision.saving = true
  try {
    const result = await storyboardV2API.revisePlan(planView.value.id, {
      base_version: planView.value.version,
      base_hash: planView.value.document.source.inputFingerprint,
      reason: revision.reason,
      revised_by: 'storyboard_director',
      shot_changes: [{
        shot_id: revision.shotId,
        camera: { ...revision.camera },
        subject: revision.subject || null,
        cast_on_screen: parseList(revision.castOnScreen),
        cast_off_screen: parseList(revision.castOffScreen),
        screen_left: revision.screenLeft || null,
        screen_right: revision.screenRight || null,
        blocking_start: revision.blockingStart || null,
        blocking_end: revision.blockingEnd || null,
        gaze_target: revision.gazeTarget || null,
        props: parseList(revision.props),
        duration_intent: Number(revision.durationIntent),
        reason: revision.reasonText,
        coverage_reason: revision.coverageReason,
      }],
      editorial_transitions: { [revision.shotId]: revision.transition },
    })
    planView.value = result.view
    revision.open = false
    await loadPlanArtifacts()
    emit('workflow-changed')
    if (result.revision?.approved) toast.success(t('episode.v3.plan.revisionReviewed'))
    else toast.warning(result.revision?.directorReview?.error || t('episode.v3.plan.revisionBlocked'))
  } catch (error) {
    toastError(error)
  } finally {
    revision.saving = false
  }
}

function specialistShotLabel(planShotId) {
  const shot = planShots.value.find(item => item.shotId === planShotId)
  return shot?.sequence
    ? `#${String(shot.sequence).padStart(2, '0')} · ${planShotId}`
    : planShotId
}

function specialistRoleLabel(role) {
  return t(`episode.v3.specialists.roles.${role}`)
}

function specialistStateLabel(state) {
  return t(`episode.v3.specialists.states.${state}`)
}

function specialistStateTag(state) {
  if (state === 'approved') return 'tag-success'
  if (state === 'missing' || state === 'rejected') return 'v3-tag-warning'
  return ''
}

function pairResponsibilityLabel(value) {
  const key = value === 'storyboard' ? 'storyboard' : 'sound'
  return t(`episode.v3.review.responsibility.${key}`)
}

function formatReviewTime(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString()
}

function isNotFound(value) {
  return Number(value?.status) === 404
}

async function loadPlan() {
  try {
    planView.value = await storyboardV2API.latestPlan(props.episodeId)
  } catch (value) {
    if (!isNotFound(value)) throw value
    planView.value = null
  }
}

async function loadPlanArtifacts() {
  professionals.requirements = []
  professionals.submissions = []
  soundPlanView.value = null
  pairReviews.value = []
  if (!planView.value?.id) return
  const [professionalResult, soundResult] = await Promise.allSettled([
    storyboardV2API.professionals(planView.value.id),
    storyboardV2API.soundPlan(planView.value.id),
  ])
  if (professionalResult.status === 'fulfilled') {
    professionals.requirements = professionalResult.value?.requirements || []
    professionals.submissions = professionalResult.value?.submissions || []
  } else if (!isNotFound(professionalResult.reason)) {
    throw professionalResult.reason
  }
  if (soundResult.status === 'fulfilled') {
    soundPlanView.value = soundResult.value
    pairReviews.value = soundResult.value?.pair_reviews || []
  } else if (!isNotFound(soundResult.reason)) {
    throw soundResult.reason
  }
}

async function loadRun() {
  try {
    const result = await storyboardPipelineAPI.latestRun(props.episodeId)
    run.value = result?.job || null
    emit('job-changed', run.value)
  } catch {
    run.value = null
    emit('job-changed', null)
  }
}

async function refreshAll() {
  if (!props.episodeId || loading.value) return
  loading.value = true
  error.value = ''
  try {
    await loadPlan()
    await loadPlanArtifacts()
    await loadRun()
  } catch (value) {
    error.value = value?.message || String(value)
  } finally {
    loading.value = false
  }
}

async function createPlan() {
  if (!props.episodeId || busy.createPlan || props.readonly) return
  if (!requireWorkflowAction('storyboard.plan')) return
  if (planView.value && !window.confirm(t('episode.v3.plan.regenerateConfirm', { v: planView.value.version }))) return
  busy.createPlan = true
  error.value = ''
  try {
    planView.value = await storyboardV2API.createPlan(props.episodeId, { plan_kind: 'v3' })
    await loadPlanArtifacts()
    emit('workflow-changed')
    toast.success(t('episode.v3.plan.generated'))
  } catch (value) {
    error.value = value?.message || String(value)
    toastError(value)
  } finally {
    busy.createPlan = false
  }
}

async function generateProfessionals() {
  if (!planView.value?.id || busy.specialists || props.readonly) return
  if (!requireWorkflowAction('storyboard.specialists')) return
  busy.specialists = true
  error.value = ''
  try {
    await storyboardV2API.generateProfessionals(planView.value.id)
    const state = await storyboardV2API.professionals(planView.value.id)
    professionals.requirements = state?.requirements || []
    professionals.submissions = state?.submissions || []
    emit('workflow-changed')
    toast.success(t('episode.v3.specialists.generated'))
  } catch (value) {
    error.value = value?.message || String(value)
    toastError(value)
  } finally {
    busy.specialists = false
  }
}

async function generateSoundPlan() {
  if (!planView.value?.id || busy.sound || props.readonly) return
  if (!requireWorkflowAction('storyboard.sound_plan')) return
  busy.sound = true
  error.value = ''
  try {
    await storyboardV2API.generateSoundPlan(planView.value.id)
    await loadPlanArtifacts()
    emit('workflow-changed')
    toast.success(t('episode.v3.sound.generated'))
  } catch (value) {
    error.value = value?.message || String(value)
    toastError(value)
  } finally {
    busy.sound = false
  }
}

async function approvePair() {
  if (!planView.value?.id || busy.review || props.readonly) return
  if (!requireWorkflowAction('storyboard.approve_pair')) return
  busy.review = true
  error.value = ''
  try {
    const result = await storyboardV2API.approvePair(planView.value.id, planView.value.version)
    await loadPlan()
    await loadPlanArtifacts()
    const repaired = Boolean(result?.firstReview || result?.repair)
    emit('workflow-changed')
    toast.success(result?.approved === false
      ? t('episode.v3.review.rejected')
      : repaired
        ? t('episode.v3.review.approvedAfterRepair')
        : t('episode.v3.review.approved'))
  } catch (value) {
    error.value = value?.message || String(value)
    await Promise.allSettled([loadPlan(), loadPlanArtifacts()])
    toastError(value)
  } finally {
    busy.review = false
  }
}

async function applyPlan() {
  if (!planView.value?.id || busy.apply || props.readonly) return
  if (!requireWorkflowAction('storyboard.split')) return
  if (!window.confirm(t('episode.v3.apply.confirm', { n: planShots.value.length }))) return
  busy.apply = true
  error.value = ''
  try {
    const result = await storyboardPipelineAPI.createRun({
      episode_id: props.episodeId,
      drama_id: props.dramaId,
      plan_id: planView.value.id,
      plan_version: planView.value.version,
      message: t('episode.v3.apply.defaultMessage'),
    })
    run.value = result?.job || null
    emit('job-changed', run.value)
    if (run.value?.status === 'done') emit('completed', run.value)
    emit('workflow-changed')
    toast.success(t('episode.v3.apply.finished'))
  } catch (value) {
    error.value = value?.message || String(value)
    toastError(value)
  } finally {
    busy.apply = false
  }
}

async function runStageAction(actionId) {
  if (actionId === 'storyboard.plan') return createPlan()
  if (actionId === 'storyboard.specialists') return generateProfessionals()
  if (actionId === 'storyboard.sound_plan') return generateSoundPlan()
  if (actionId === 'storyboard.approve_pair') return approvePair()
  if (actionId === 'storyboard.split') return applyPlan()
}

async function loadTrace() {
  if (!run.value?.id || busy.trace) return
  busy.trace = true
  try {
    trace.value = await storyboardPipelineAPI.trace(run.value.id)
  } catch (value) {
    toastError(value)
  } finally {
    busy.trace = false
  }
}

watch(() => [props.episodeId, props.dramaId], refreshAll, { immediate: true })

defineExpose({ refreshAll, openStageGroup })
</script>

<style scoped>
.v3-workflow { display: flex; flex-direction: column; gap: 9px; border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; background: var(--surface); }
.v3-workflow-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.v3-workflow-title { display: flex; gap: 9px; align-items: flex-start; min-width: 0; }
.v3-workflow-title strong { font-size: 13px; }
.v3-workflow-title p { margin: 2px 0 0; color: var(--text-3); font-size: 11px; line-height: 1.45; }
.v3-head-side { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
.v3-overall { display: inline-flex; align-items: baseline; gap: 5px; color: var(--text-2); font-size: 10.5px; white-space: nowrap; }
.v3-overall b { color: var(--text-0); font-family: var(--font-mono); font-size: 12px; }
.v3-overall-track { width: 76px; height: 4px; border-radius: 999px; background: var(--bg-2); overflow: hidden; }
.v3-overall-track span { display: block; height: 100%; border-radius: inherit; background: var(--accent); transition: width .2s ease; }

/* 四段概览：一行四张卡，默认不展开；主要分镜（镜头板）紧接在下面 */
.v3-blocker-banner {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
  justify-content: space-between;
  padding: 9px 11px;
  border: 1px solid color-mix(in srgb, #d97706 40%, var(--border));
  border-radius: 7px;
  background: color-mix(in srgb, #f59e0b 7%, var(--surface));
}
.v3-blocker-copy { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; min-width: 0; }
.v3-blocker-copy strong { font-size: 12px; color: #a16207; }
.v3-blocker-copy span { font-size: 11.5px; line-height: 1.5; color: var(--text-2); }
/* 段级拍摄方案入口：一条细带，不抢镜头板的首屏位置。 */
.v3-segment-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
  justify-content: space-between;
  padding: 7px 10px;
  border: 1px dashed var(--border);
  border-radius: 7px;
  background: var(--surface);
}
.v3-segment-copy { min-width: 0; font-size: 11.5px; line-height: 1.5; color: var(--text-2); }
.v3-segment-error { display: block; margin-top: 2px; font-style: normal; color: var(--danger, #c0392b); }
.v3-groups { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.v3-group-card {
  display: grid;
  gap: 5px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface-2);
  color: var(--text-1);
  text-align: left;
  cursor: pointer;
  transition: border-color .15s ease, background .15s ease;
}
.v3-group-card:hover { border-color: color-mix(in srgb, var(--accent) 32%, var(--border)); background: var(--surface); }
.v3-group-card.is-open { border-color: color-mix(in srgb, var(--accent) 55%, var(--border)); background: color-mix(in srgb, var(--accent) 5%, var(--surface)); }
.v3-group-card.is-blocked { border-left: 3px solid #d97706; }
.v3-group-card.is-complete { border-left: 3px solid #16a34a; }
.v3-group-card.is-running { border-left: 3px solid var(--accent); }
.v3-group-card.is-ready { border-left: 3px solid var(--border-strong); }
.v3-group-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
.v3-group-top strong { font-size: 12px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.v3-group-dot { flex: 0 0 auto; width: 7px; height: 7px; border-radius: 50%; background: var(--border-strong); }
.is-blocked .v3-group-dot { background: #d97706; }
.is-complete .v3-group-dot { background: #16a34a; }
.is-running .v3-group-dot { background: var(--accent); }
.v3-group-count { margin-left: auto; color: var(--text-3); font-family: var(--font-mono); font-size: 10px; }
.v3-group-next {
  display: block;
  min-width: 0;
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.is-blocked .v3-group-next { color: #a16207; }
.v3-group-foot { display: flex; align-items: center; gap: 7px; }
.v3-group-track { flex: 1; height: 3px; border-radius: 999px; background: var(--bg-2); overflow: hidden; }
.v3-group-track span { display: block; height: 100%; border-radius: inherit; background: var(--accent); }
.is-complete .v3-group-track span { background: #16a34a; }
.is-blocked .v3-group-track span { background: #d97706; }
.v3-group-chevron { flex: 0 0 auto; color: var(--text-3); transition: transform .15s ease; }
.is-open .v3-group-chevron { transform: rotate(180deg); }

.v3-group-detail { display: grid; gap: 7px; }
.v3-group-detail-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 0 2px; }
.v3-group-detail-head strong { font-size: 12px; }
.v3-group-blocker { min-width: 0; color: #a16207; font-size: 10.5px; line-height: 1.4; overflow-wrap: anywhere; }
.v3-group-blocker.is-next { color: var(--text-3); }
.v3-group-collapse { margin-left: auto; }

.v3-steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(245px, 1fr)); gap: 8px; }
.v3-step { min-width: 0; display: flex; flex-direction: column; gap: 9px; padding: 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2); }
.v3-step.active { border-color: color-mix(in srgb, #0ea5e9 56%, var(--border)); }
.v3-step.done { border-color: color-mix(in srgb, #16a34a 48%, var(--border)); }
.v3-step.blocked { border-color: color-mix(in srgb, #d97706 45%, var(--border)); }
.v3-step header { display: flex; gap: 8px; min-width: 0; }
.v3-step header div { min-width: 0; }
.v3-step header strong { display: block; font-size: 12px; line-height: 1.35; }
.v3-step header p { margin: 3px 0 0; color: var(--text-3); font-size: 11px; line-height: 1.45; overflow-wrap: anywhere; }
.v3-step-number { flex: 0 0 auto; color: var(--text-3); font-size: 10px; font-weight: 800; letter-spacing: .04em; }
.v3-tags { display: flex; flex-wrap: wrap; gap: 5px; }
.v3-step-note { margin: 0; color: var(--text-3); font-size: 10.5px; line-height: 1.45; overflow-wrap: anywhere; }
.v3-step-note b { margin-right: 5px; color: var(--text-1); }
.v3-action-list, .v3-inline-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; }
.v3-plan-revision {
  display: grid;
  gap: 10px;
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border));
  border-radius: 6px;
  background: var(--bg);
}
.v3-plan-revision > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.v3-plan-revision-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.v3-plan-revision-wide { grid-column: 1 / -1; }
.v3-plan-revision .field {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.v3-plan-revision .field-label {
  color: var(--text-3);
  font-size: 9px;
  font-weight: 700;
}
.v3-action-list { flex-direction: column; align-items: stretch; }
.v3-action-row { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.v3-action-row .btn { min-width: 0; }
.v3-action-row small { color: var(--text-3); font-size: 10px; line-height: 1.4; overflow-wrap: anywhere; }
.v3-recovery-note { color: #a16207; font-size: 10px; line-height: 1.45; overflow-wrap: anywhere; }
.v3-recovery-note.is-ready { color: #0369a1; }
.v3-recovery-note.is-running { color: var(--accent); }
.v3-detail-panel { border-top: 1px solid var(--border); padding-top: 7px; font-size: 11.5px; }
.v3-detail-panel > summary { cursor: pointer; color: var(--text-2); font-weight: 700; }
.v3-specialist-list, .v3-review-row { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
.v3-specialist-row, .v3-review-row { padding: 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); }
    .v3-pair-review { display: flex; flex-direction: column; gap: 7px; padding: 9px; border: 1px solid color-mix(in srgb, #d97706 35%, var(--border)); border-radius: 6px; background: color-mix(in srgb, #f59e0b 6%, var(--surface)); }
    .v3-pair-review.is-approved { border-color: color-mix(in srgb, #16a34a 35%, var(--border)); background: color-mix(in srgb, #16a34a 6%, var(--surface)); }
    .v3-pair-review header, .v3-review-outcome, .v3-specialist-row header, .v3-review-row header { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
    .v3-pair-review p, .v3-specialist-row p, .v3-review-row p { margin: 0; color: var(--text-2); line-height: 1.5; overflow-wrap: anywhere; }
    /* 合审结论常常是长段机器回执，露两行即可，完整内容在问题清单和“详情”里 */
    .v3-review-summary { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.v3-specialist-row p b, .v3-review-row small b { margin-right: 5px; color: var(--text-1); }
    .v3-pair-review ul { display: flex; flex-direction: column; gap: 6px; margin: 0; padding-left: 17px; }    .v3-pair-review li { color: var(--text-2); line-height: 1.5; overflow-wrap: anywhere; }
    .v3-pair-review li strong { margin-right: 5px; color: var(--text-1); }
    .v3-pair-review li small { display: block; margin-top: 3px; color: var(--text-3); }
.v3-specialist-row details { margin-top: 6px; }
.v3-specialist-row details summary { cursor: pointer; color: var(--text-2); }
.v3-long-copy { white-space: pre-wrap; }
.v3-empty-copy { margin: 8px 0 0; color: var(--text-3); }
.v3-review-row ul { display: flex; flex-direction: column; gap: 6px; margin: 7px 0 0; padding-left: 17px; }
.v3-review-row li { color: var(--text-2); line-height: 1.5; overflow-wrap: anywhere; }
.v3-review-row li strong { margin-right: 5px; color: var(--text-1); }
.v3-review-row small { display: block; margin-top: 3px; color: var(--text-3); }
.v3-review-row time { margin-left: auto; color: var(--text-3); font-size: 10.5px; }
.v3-tag-warning { color: #b45309; border-color: color-mix(in srgb, #f59e0b 35%, var(--border)); }
.v3-message { padding: 9px 11px; border-radius: 8px; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.v3-message.is-error { border: 1px solid color-mix(in srgb, var(--danger, #dc2626) 35%, var(--border)); color: var(--danger, #dc2626); background: color-mix(in srgb, var(--danger, #dc2626) 6%, transparent); }
.v3-trace { border-top: 1px solid var(--border); padding-top: 8px; font-size: 12px; }
.v3-trace summary { cursor: pointer; font-weight: 700; }
.v3-trace ol { margin: 8px 0 0; padding-left: 20px; display: flex; flex-direction: column; gap: 5px; }
.v3-trace li { display: flex; flex-wrap: wrap; gap: 8px; }
@media (max-width: 1180px) {
  .v3-groups { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .v3-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 640px) {
  .v3-workflow { padding: 10px; }
  .v3-workflow-head { align-items: stretch; flex-direction: column; }
  .v3-head-side { flex-wrap: wrap; }
  .v3-groups { grid-template-columns: 1fr; }
  .v3-steps { grid-template-columns: 1fr; }
}
@media (max-width: 744px) {
  .v3-plan-revision-grid { grid-template-columns: 1fr; }
  .v3-plan-revision-wide { grid-column: auto; }
}

/* ——— 分镜内部步骤：一条可扫读的清单，只保留“名称/状态/一句话/一个主按钮” ——— */
.v3-flow {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  background: var(--surface-2);
}
.v3-row {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  gap: 10px;
  align-items: start;
  padding: 9px 11px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.v3-row:last-child { border-bottom: 0; }
.v3-row.active { background: color-mix(in srgb, var(--accent) 5%, var(--surface)); box-shadow: inset 3px 0 0 var(--accent); }
.v3-row.blocked { box-shadow: inset 3px 0 0 #d97706; }
.v3-row.done { box-shadow: inset 3px 0 0 color-mix(in srgb, #16a34a 55%, transparent); }
.v3-row-index {
  padding-top: 2px;
  color: var(--text-3);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 800;
}
.v3-row-main { display: grid; gap: 6px; min-width: 0; }
.v3-row-head { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; min-width: 0; }
.v3-row-head strong { font-size: 12px; }
.v3-row-role { color: var(--text-3); font-size: 10.5px; }
.v3-row-summary {
  max-width: 48%;
  margin-left: auto;
  color: var(--text-3);
  font-size: 10.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.v3-row-hint {
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin: 0;
  color: #a16207;
  font-size: 10.5px;
  line-height: 1.45;
}
.v3-row-detail > summary {
  width: fit-content;
  color: var(--text-3);
  cursor: pointer;
  font-size: 10px;
  font-weight: 700;
}
.v3-row-detail-body {
  display: grid;
  gap: 4px;
  margin-top: 6px;
  padding: 8px 10px;
  border-left: 2px solid var(--border);
  border-radius: 0 6px 6px 0;
  background: var(--surface-2);
}
.v3-row-detail-body p {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 6px;
  margin: 0;
  color: var(--text-2);
  font-size: 10.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.v3-row-detail-body p b { color: var(--text-1); font-weight: 650; }
.v3-row-more-actions { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 2px; }
.v3-specialists-detail { margin-top: 4px; }
.v3-specialists-detail > summary { cursor: pointer; color: var(--text-2); font-size: 10.5px; font-weight: 700; }
.v3-row-actions { display: flex; align-items: center; gap: 6px; padding-top: 1px; }
.v3-row-actions .btn { white-space: nowrap; }

@media (max-width: 900px) {
  .v3-row { grid-template-columns: 26px minmax(0, 1fr); }
  .v3-row-actions { grid-column: 2; }
  .v3-row-summary { max-width: 100%; width: 100%; margin-left: 0; }
}
.v3-pair-issues > summary { cursor: pointer; color: var(--text-2); font-size: 10.5px; font-weight: 700; }
</style>
