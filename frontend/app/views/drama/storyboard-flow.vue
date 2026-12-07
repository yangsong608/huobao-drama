<template>
  <div class="sflow-page">
    <header class="sflow-head">
      <button type="button" class="sflow-back" @click="goBack">
        <ArrowLeft :size="14" />
        <span>{{ t('episode.v3.compact.flowPage.back') }}</span>
      </button>

      <div class="sflow-title">
        <span class="sflow-eyebrow">{{ drama?.title || t('episode.v3.compact.flowPage.project') }} · {{ episodeLabel }}</span>
        <h1>{{ t('episode.v3.compact.flowPage.title') }}</h1>
        <p>{{ t('episode.v3.compact.flowPage.subtitle') }}</p>
      </div>

      <div class="sflow-head-side">
        <div class="sflow-progress">
          <span class="sflow-progress-num">{{ overall.done }}<i>/{{ overall.total }}</i></span>
          <span class="sflow-progress-label">{{ t('episode.v3.compact.done') }}</span>
          <span class="sflow-progress-track"><span :style="{ width: overall.percent + '%' }" /></span>
        </div>
        <button type="button" class="btn btn-sm" :disabled="loading" @click="load">
          <RefreshCw :size="12" :class="{ 'animate-spin': loading }" />
          {{ t('episode.v3.refresh') }}
        </button>
      </div>
    </header>

    <div v-if="loading && !steps.length" class="sflow-state" role="status">
      <Loader2 :size="20" class="animate-spin" />
      <span>{{ t('episode.workflowState.loading') }}</span>
    </div>
    <div v-else-if="error" class="sflow-state is-error" role="alert">
      <AlertTriangle :size="18" />
      <span>{{ error }}</span>
      <button type="button" class="btn btn-sm" @click="load">{{ t('episode.v3.compact.flowPage.retry') }}</button>
    </div>

    <template v-else>
      <section v-if="attention.length" class="sflow-attention" role="status">
        <div class="sflow-attention-head">
          <strong>{{ t('episode.v3.compact.flowPage.attention', { n: attention.length }) }}</strong>
          <span>{{ t('episode.v3.compact.flowPage.attentionHint') }}</span>
        </div>
        <div class="sflow-attention-list">
          <button
            v-for="step in attention.slice(0, 8)"
            :key="step.id"
            type="button"
            class="sflow-chip"
            :class="`is-${tone(step.state)}`"
            :title="blockReason(step) || stepSummary(step)"
            @click="goStage(step.id)"
          >
            <span class="sflow-chip-dot" aria-hidden="true" />
            {{ stageLabel(step.id) }}
            <em>{{ stateLabel(step.state) }}</em>
          </button>
          <span v-if="attention.length > 8" class="sflow-chip-more">
            {{ t('episode.v3.compact.flowPage.more', { n: attention.length - 8 }) }}
          </span>
        </div>
      </section>

      <div class="sflow-groups">
        <section v-for="(group, groupIndex) in groups" :key="group.id" class="sflow-group">
          <header class="sflow-group-head">
            <span class="sflow-group-index">{{ String(groupIndex + 1).padStart(2, '0') }}</span>
            <div class="sflow-group-title">
              <h2>{{ group.label }}</h2>
              <p>{{ t(`episode.v3.compact.flowPage.groupHints.${group.id}`) }}</p>
            </div>
            <span class="sflow-group-count">{{ group.done }}/{{ group.total }}</span>
            <span class="sflow-group-state" :class="`is-${group.tone}`">{{ group.toneLabel }}</span>
            <span class="sflow-group-track"><span :style="{ width: group.percent + '%' }" /></span>
          </header>

          <ol class="sflow-steps">
            <li
              v-for="row in group.rows"
              :key="row.stage.id"
              class="sflow-step"
              :class="`is-${tone(row.stage.state)}`"
            >
              <span class="sflow-step-index">{{ String(row.index + 1).padStart(2, '0') }}</span>
              <div class="sflow-step-main">
                <div class="sflow-step-title">
                  <strong>{{ stageLabel(row.stage.id) }}</strong>
                  <span class="sflow-tag" :class="`is-${tone(row.stage.state)}`">{{ stateLabel(row.stage.state) }}</span>
                  <span v-if="row.stage.currentRole" class="sflow-step-role">{{ roleLabel(row.stage.currentRole) }}</span>
                </div>
                <p v-if="stepSummary(row.stage)" class="sflow-step-summary">{{ stepSummary(row.stage) }}</p>
                <p v-if="row.showReason && blockReason(row.stage)" class="sflow-step-block">{{ blockReason(row.stage) }}</p>
              </div>
              <div class="sflow-step-side">
                <span v-if="nextActionLabel(row.stage)" class="sflow-step-next">{{ nextActionLabel(row.stage) }}</span>
                <button type="button" class="btn btn-sm" @click="goStage(row.stage.id)">
                  <ArrowRight :size="12" />
                  {{ t('episode.v3.compact.flowPage.handle') }}
                </button>
              </div>
            </li>
          </ol>
        </section>
      </div>

      <p class="sflow-foot">{{ t('episode.v3.compact.flowPage.foot') }}</p>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  AlertTriangle, ArrowLeft, ArrowRight, Loader2, RefreshCw,
} from 'lucide-vue-next'
import { dramaAPI, episodeAPI } from '~/composables/useApi'
import { toPublicText } from '~/utils/public-text'

definePageMeta({ layout: 'studio' })

const route = useRoute()
const { t } = useI18n()
const dramaId = Number(route.params.id)
const episodeNumber = Number(route.params.episodeNumber)

const drama = ref(null)
const episode = ref(null)
const workflowState = ref(null)
const loading = ref(true)
const error = ref('')

const episodeLabel = computed(() => {
  const n = episode.value?.episode_number ?? episode.value?.episodeNumber ?? episodeNumber
  return t('episode.topbar.episodeN', { n })
})

const GROUPS = [
  { id: 'plan', ids: ['plan', 'specialists', 'sound_plan', 'approve_pair', 'split'] },
  { id: 'picture', ids: ['first_frames', 'video_prompts', 'videos'] },
  { id: 'sound', ids: ['lines_prepare', 'voice_assign', 'sound_generate', 'dub'] },
  { id: 'delivery', ids: ['mix', 'subtitles', 'edit', 'export', 'confirm'] },
]

const steps = computed(() => {
  const order = workflowState.value?.substageOrder || []
  const rows = workflowState.value?.nodes?.storyboard?.substages || []
  return order.map(id => rows.find(row => row.id === id)).filter(Boolean)
})
const stepIndex = computed(() => new Map(steps.value.map((step, index) => [step.id, index])))

const groups = computed(() => GROUPS.map((group) => {
  const rows = group.ids
    .map(id => steps.value.find(step => step.id === id))
    .filter(Boolean)
    .map(stage => ({ stage, index: stepIndex.value.get(stage.id) ?? 0, showReason: true }))
  // 上游没做完时，下游往往挂着同一句原因；只在组内第一次出现时展示，避免整页复读。
  const seenReasons = new Set()
  for (const row of rows) {
    const reason = blockReason(row.stage)
    row.showReason = Boolean(reason) && !seenReasons.has(reason)
    if (reason) seenReasons.add(reason)
  }
  const done = rows.filter(row => ['complete', 'current'].includes(row.stage.state)).length
  const blocked = rows.some(row => ['blocked', 'stale'].includes(row.stage.state))
  const running = rows.some(row => ['running', 'recovering'].includes(row.stage.state))
  const groupTone = blocked ? 'blocked' : running ? 'running' : (rows.length && done === rows.length ? 'complete' : 'ready')
  return {
    id: group.id,
    label: t(`episode.v3.compact.groups.${group.id}`),
    rows,
    done,
    total: rows.length,
    tone: groupTone,
    toneLabel: t(`episode.v3.compact.flowPage.groupStates.${groupTone}`),
    percent: rows.length ? Math.round(done / rows.length * 100) : 0,
  }
}))

const overall = computed(() => {
  const total = steps.value.length
  const done = steps.value.filter(step => ['complete', 'current'].includes(step.state)).length
  return { done, total, percent: total ? Math.round(done / total * 100) : 0 }
})

const attention = computed(() => steps.value.filter(step => (
  ['blocked', 'stale', 'ready', 'running', 'recovering'].includes(step.state)
)))

function tone(state) {
  if (['blocked', 'stale'].includes(state)) return 'blocked'
  if (['running', 'recovering'].includes(state)) return 'running'
  if (['complete', 'current'].includes(state)) return 'complete'
  if (state === 'missing') return 'missing'
  return 'ready'
}

function stageLabel(id) {
  const key = `episode.workflowState.substages.${id}`
  const label = t(key)
  return label === key ? id : label
}

function stateLabel(state) {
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
  return label === key ? '' : label
}

/** 只看“该做什么”和“为什么没做”，不复述内部代号。 */
function nextActionLabel(step) {
  const actions = step.actions || []
  const action = actions.find(item => item.enabled) || actions[0]
  return action ? actionLabel(action.id) : ''
}

function blockReason(step) {
  const action = (step.actions || []).find(item => !item.enabled && item.reason)
  const text = action?.reason || step.recovery?.reason || ''
  return String(text).replace(/\s+/g, ' ').trim()
}

function stepSummary(step) {
  const text = toPublicText(step.result?.summary).replace(/\s+/g, ' ').trim()
  if (!text) return ''
  // 纯机器代号（completed / plan_created）对操作者没有信息量
  if (/^[A-Za-z0-9_:.\-]+$/.test(text)) return ''
  return text.length > 110 ? `${text.slice(0, 110)}…` : text
}

function goStage(stageId) {
  const n = episode.value?.episode_number ?? episode.value?.episodeNumber ?? episodeNumber
  // 步骤本身只是被上游挡住时，直接送到该处理的上游（例如分镜计划 → 导演拍摄方案），
  // 否则回到分镜页仍然只能看到一句无法点击的原因。
  const step = steps.value.find(row => row.id === stageId)
  const blocked = (step?.actions || []).find(item => !item.enabled && item.blockedBy)
  const target = blocked?.blockedBy || stageId
  navigateTo({ path: `/drama/${dramaId}/episode/${n}`, query: { panel: 'storyboard', substage: target } })
}

function goBack() {
  const n = episode.value?.episode_number ?? episode.value?.episodeNumber ?? episodeNumber
  navigateTo(`/drama/${dramaId}/episode/${n}`)
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const detail = await dramaAPI.get(dramaId)
    drama.value = detail
    const found = detail.episodes?.find(item => (item.episode_number || item.episodeNumber) === episodeNumber)
    if (!found) throw new Error(t('episode.v3.compact.flowPage.notFound'))
    episode.value = found
    workflowState.value = await episodeAPI.workflowState(found.id)
  } catch (value) {
    error.value = value?.message || String(value)
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.sflow-page {
  height: 100%;
  overflow-y: auto;
  padding: 18px 22px 40px;
  background: var(--bg-base);
  color: var(--text-1);
  font-size: 12px;
}
.sflow-head { display: flex; align-items: flex-start; gap: 16px; margin-bottom: 16px; }
.sflow-back {
  display: inline-flex; align-items: center; gap: 5px;
  margin-top: 2px; padding: 5px 10px;
  border: 1px solid var(--border); border-radius: 999px;
  background: var(--surface); color: var(--text-2);
  font-size: 11px; cursor: pointer;
}
.sflow-back:hover { border-color: var(--border-strong); color: var(--text-0); }
.sflow-title { min-width: 0; }
.sflow-eyebrow { color: var(--text-3); font-size: 10.5px; }
.sflow-title h1 { margin: 3px 0 0; font-size: 20px; font-weight: 700; letter-spacing: -.01em; }
.sflow-title p { margin: 4px 0 0; color: var(--text-3); font-size: 11.5px; line-height: 1.5; }
.sflow-head-side { margin-left: auto; display: flex; align-items: center; gap: 14px; flex: 0 0 auto; }
.sflow-progress { display: grid; grid-template-columns: auto auto; align-items: baseline; gap: 0 6px; }
.sflow-progress-num { font-family: var(--font-mono); font-size: 20px; font-weight: 700; color: var(--text-0); }
.sflow-progress-num i { font-style: normal; color: var(--text-3); font-size: 12px; font-weight: 500; }
.sflow-progress-label { color: var(--text-3); font-size: 10.5px; }
.sflow-progress-track { grid-column: 1 / -1; width: 138px; height: 4px; margin-top: 4px; border-radius: 999px; background: var(--bg-2); overflow: hidden; }
.sflow-progress-track > span { display: block; height: 100%; border-radius: inherit; background: var(--accent); }

.sflow-state {
  display: flex; align-items: center; gap: 8px;
  padding: 14px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--surface); color: var(--text-2);
}
.sflow-state.is-error { color: var(--error); border-color: color-mix(in srgb, var(--error) 32%, var(--border)); }

.sflow-attention {
  margin-bottom: 16px; padding: 10px 12px;
  border: 1px solid color-mix(in srgb, #d97706 38%, var(--border));
  border-radius: 8px;
  background: color-mix(in srgb, #d97706 7%, var(--surface));
}
.sflow-attention-head { display: flex; align-items: baseline; gap: 8px; }
.sflow-attention-head strong { color: #a16207; font-size: 12px; }
.sflow-attention-head span { color: var(--text-3); font-size: 10.5px; }
.sflow-attention-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.sflow-chip {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 9px; border: 1px solid var(--border); border-radius: 999px;
  background: var(--surface); color: var(--text-1);
  font-size: 10.5px; cursor: pointer;
}
.sflow-chip:hover { border-color: var(--border-strong); }
.sflow-chip em { color: var(--text-3); font-style: normal; font-size: 9.5px; }
.sflow-chip-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--text-3); }
.sflow-chip.is-blocked .sflow-chip-dot { background: #d97706; }
.sflow-chip.is-running .sflow-chip-dot { background: var(--accent); }
.sflow-chip.is-complete .sflow-chip-dot { background: #16a34a; }
.sflow-chip-more { align-self: center; color: var(--text-3); font-size: 10.5px; }

.sflow-groups { display: grid; gap: 14px; }
.sflow-group {
  border: 1px solid var(--border); border-radius: 10px;
  background: var(--surface); overflow: hidden;
}
.sflow-group-head {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px 12px;
  padding: 11px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-2);
}
.sflow-group-index { font-family: var(--font-mono); font-size: 11px; font-weight: 800; color: var(--text-3); }
.sflow-group-title h2 { margin: 0; font-size: 13px; font-weight: 650; color: var(--text-0); }
.sflow-group-title p { margin: 2px 0 0; color: var(--text-3); font-size: 10.5px; }
.sflow-group-count { font-family: var(--font-mono); color: var(--text-2); font-size: 11px; }
.sflow-group-state { padding: 2px 7px; border: 1px solid var(--border); border-radius: 4px; font-size: 9.5px; color: var(--text-3); }
.sflow-group-state.is-blocked { color: #a16207; border-color: color-mix(in srgb, #d97706 40%, var(--border)); }
.sflow-group-state.is-running { color: var(--accent-text); border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); }
.sflow-group-state.is-complete { color: #15803d; border-color: color-mix(in srgb, #16a34a 35%, var(--border)); }
.sflow-group-track { grid-column: 2 / -1; height: 3px; border-radius: 999px; background: var(--bg-2); overflow: hidden; }
.sflow-group-track > span { display: block; height: 100%; border-radius: inherit; background: var(--accent); }
.sflow-group-state.is-complete ~ .sflow-group-track > span { background: #16a34a; }

.sflow-steps { margin: 0; padding: 0; list-style: none; }
.sflow-step {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  gap: 10px;
  align-items: start;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  box-shadow: inset 3px 0 0 transparent;
}
.sflow-step:last-child { border-bottom: 0; }
.sflow-step.is-blocked { box-shadow: inset 3px 0 0 #d97706; background: color-mix(in srgb, #d97706 3%, var(--surface)); }
.sflow-step.is-running { box-shadow: inset 3px 0 0 var(--accent); }
.sflow-step.is-complete { box-shadow: inset 3px 0 0 color-mix(in srgb, #16a34a 45%, transparent); }
.sflow-step-index { padding-top: 2px; font-family: var(--font-mono); font-size: 10px; font-weight: 800; color: var(--text-3); }
.sflow-step-main { display: grid; gap: 4px; min-width: 0; }
.sflow-step-title { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.sflow-step-title strong { font-size: 12.5px; color: var(--text-0); }
.sflow-tag { padding: 1px 6px; border: 1px solid var(--border); border-radius: 4px; font-size: 9.5px; color: var(--text-2); }
.sflow-tag.is-blocked { color: #a16207; border-color: color-mix(in srgb, #d97706 38%, var(--border)); }
.sflow-tag.is-running { color: var(--accent-text); border-color: color-mix(in srgb, var(--accent) 36%, var(--border)); }
.sflow-tag.is-complete { color: #15803d; border-color: color-mix(in srgb, #16a34a 32%, var(--border)); }
.sflow-step-role { color: var(--text-3); font-size: 10px; }
.sflow-step-summary { margin: 0; color: var(--text-2); font-size: 11px; line-height: 1.5; }
.sflow-step-block { margin: 0; color: #a16207; font-size: 10.5px; line-height: 1.5; }
.sflow-step-side { display: flex; align-items: center; gap: 10px; padding-top: 1px; }
.sflow-step-next { max-width: 190px; color: var(--text-3); font-size: 10px; line-height: 1.35; text-align: right; }
.sflow-step-side .btn { white-space: nowrap; }

.sflow-foot { margin: 16px 2px 0; color: var(--text-3); font-size: 10.5px; line-height: 1.6; }

@media (max-width: 900px) {
  .sflow-page { padding: 14px 12px 32px; }
  .sflow-head { flex-wrap: wrap; }
  .sflow-head-side { width: 100%; justify-content: space-between; margin-left: 0; }
  .sflow-group-head { grid-template-columns: auto minmax(0, 1fr) auto; }
  .sflow-group-state { grid-column: 2; justify-self: start; }
  .sflow-step { grid-template-columns: 26px minmax(0, 1fr); }
  .sflow-step-side { grid-column: 2; justify-content: flex-start; }
  .sflow-step-next { text-align: left; }
}
</style>
