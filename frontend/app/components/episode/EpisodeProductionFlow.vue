<template>
  <section class="production-flow" :aria-label="t('episode.productionFlow.title')">
    <header class="flow-header">
      <div class="flow-heading">
        <span class="flow-eyebrow">{{ t('episode.productionFlow.eyebrow') }}</span>
        <h2>{{ t('episode.productionFlow.title') }}</h2>
        <p>{{ t('episode.productionFlow.subtitle') }}</p>
      </div>
      <div v-if="currentStage" class="flow-current" role="status">
        <span>{{ t('episode.workflowState.currentObject') }}</span>
        <strong>{{ stageName(currentStage.id) }}</strong>
        <small>{{ stateLabel(currentStage.state) }}</small>
      </div>
      <button type="button" class="btn btn-sm flow-refresh" :disabled="loading" @click="load">
        <Loader2 v-if="loading" :size="12" class="animate-spin" />
        <RefreshCw v-else :size="12" />
        {{ t('episode.productionFlow.refresh') }}
      </button>
    </header>

    <div v-if="error" class="flow-message is-error" role="alert">
      <AlertTriangle :size="16" />
      <span>{{ error }}</span>
      <button type="button" class="btn btn-sm" @click="load">{{ t('episode.productionFlow.retry') }}</button>
    </div>

    <div v-else-if="loading && !flowState" class="flow-message" role="status">
      <Loader2 :size="20" class="animate-spin" />
      <span>{{ t('episode.productionFlow.loading') }}</span>
    </div>

    <ol v-else-if="flowState" class="flow-stage-list">
      <li
        v-for="(stage, index) in stageRows"
        :key="stage.id"
        :class="['flow-stage', `is-${stage.state}`]"
        :data-stage-id="stage.id"
        :data-state="stage.state"
        :data-current-role="stage.currentRole || ''"
        :data-result-summary="stage.result?.summary || ''"
        :data-recovery-status="stage.recovery?.status || 'not_needed'"
        :data-recovery-mode="stage.recovery?.mode || 'none'"
        :data-recovery-action="stage.recovery?.action || ''"
      >
        <div class="flow-stage-index" aria-hidden="true">{{ String(index + 1).padStart(2, '0') }}</div>
        <div class="flow-stage-body">
          <header class="flow-stage-head">
            <div class="flow-stage-title">
              <h3>{{ stageName(stage.id) }}</h3>
              <p>{{ t(`episode.productionFlow.stages.${stage.id}.description`) }}</p>
            </div>
            <span :class="['flow-state-tag', `is-${stage.state}`]">{{ stateLabel(stage.state) }}</span>
            <button type="button" class="btn btn-sm stage-open-btn" @click="openStage(stage.id)">
              <ArrowRight :size="12" />
              {{ t('episode.productionFlow.openStage') }}
            </button>
          </header>

          <dl class="flow-facts">
            <div>
              <dt>{{ t('episode.workflowState.worker') }}</dt>
              <dd>{{ roleLabel(stage.currentRole) || waitingLabel(stage) }}</dd>
            </div>
            <div>
              <dt>{{ t('episode.workflowState.workResult') }}</dt>
              <dd>{{ toPublicText(stage.result?.summary) || t('episode.workflowState.noWorkResult') }}</dd>
            </div>
          </dl>

          <div v-if="stage.recovery?.status !== 'not_needed'" :class="['flow-recovery', `is-${stage.recovery.status}`]">
            <RotateCcw :size="12" />
            <strong>{{ recoveryLabel(stage.recovery) }}</strong>
            <span v-if="stage.recovery.reason">{{ stage.recovery.reason }}</span>
            <button
              v-if="canRecover(stage.recovery)"
              type="button"
              class="btn btn-sm"
              :data-recovery-action-id="stage.recovery.action"
              @click="recoverStage(stage.recovery.action)"
            >
              {{ t('episode.workflowState.recoverNow') }}
            </button>
          </div>

          <div class="flow-io">
            <span>{{ t('episode.productionFlow.stageInput') }} · {{ t(`episode.productionFlow.stages.${stage.id}.input`) }}</span>
            <span>{{ t('episode.productionFlow.stageOutput') }} · {{ t(`episode.productionFlow.stages.${stage.id}.output`) }}</span>
          </div>

          <details v-if="stageRecords(stage.id).length" class="flow-stage-records">
            <summary>
              <UserRound :size="12" />
              {{ t('episode.productionFlow.records') }}
              <span>{{ stageRecords(stage.id).length }}</span>
            </summary>
            <RecordList :records="stageRecords(stage.id)" />
          </details>
        </div>
      </li>
    </ol>
  </section>
</template>

<script setup>
import { computed, h, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  AlertTriangle, ArrowRight, Loader2, RefreshCw, RotateCcw, UserRound,
} from 'lucide-vue-next'
import { episodeAPI } from '~/composables/useApi'

const props = defineProps({
  episodeId: { type: Number, required: true },
})
const emit = defineEmits(['open-stage', 'summary', 'recover'])
const { t } = useI18n()

const flowState = ref(null)
const flowData = ref(null)
const loading = ref(false)
const error = ref('')
let requestSequence = 0
let timer = null

const stageRows = computed(() => {
  const order = flowState.value?.executionOrder || []
  const rows = flowState.value?.executionStages || []
  return order.map(id => rows.find(stage => stage.id === id)).filter(Boolean)
})

const currentStage = computed(() => {
  const id = flowState.value?.current_stage
  return stageRows.value.find(stage => stage.id === id) || null
})

function stageName(id) {
  return t(`episode.productionFlow.stages.${id}.name`)
}

function stateLabel(state) {
  return t(`episode.workflowState.states.${state || 'missing'}`)
}

function roleLabel(role) {
  if (!role) return ''
  const key = `episode.productionFlow.roles.${role}`
  const label = t(key)
  return label === key ? role : label
}

function waitingLabel(stage) {
  if (['current', 'complete'].includes(stage.state)) return t('episode.workflowState.noWorkResult')
  return t('episode.workflowState.waiting')
}

function recoveryLabel(recovery) {
  const status = t(`episode.workflowState.recovery.${recovery?.status || 'blocked'}`)
  const modeKey = `episode.workflowState.recoveryModes.${recovery?.mode || 'none'}`
  const mode = t(modeKey)
  return mode === modeKey ? status : `${status} · ${mode}`
}

function canRecover(recovery) {
  return Boolean(recovery?.status === 'ready' && recovery?.automatic && recovery?.action)
}

function recoverStage(actionId) {
  if (actionId) emit('recover', actionId)
}

function stageRecords(stageId) {
  return flowData.value?.stages?.[stageId]?.records || []
}

function openStage(stageId) {
  emit('open-stage', stageId)
}

async function load() {
  if (!props.episodeId) return
  const current = ++requestSequence
  loading.value = true
  try {
    const [state, evidence] = await Promise.all([
      episodeAPI.workflowState(props.episodeId),
      episodeAPI.productionFlow(props.episodeId),
    ])
    if (current !== requestSequence) return
    flowState.value = state
    flowData.value = evidence
    error.value = ''
    emit('summary', {
      currentStage: state?.current_stage || null,
      done: state?.executionStages?.filter(stage => ['current', 'complete'].includes(stage.state)).length || 0,
      total: state?.executionStages?.length || 11,
      stageOrder: state?.executionOrder || [],
    })
  } catch (err) {
    if (current !== requestSequence) return
    error.value = err?.message || t('episode.productionFlow.loadFailed')
  } finally {
    if (current === requestSequence) loading.value = false
  }
}

const RecordList = {
  props: { records: { type: Array, default: () => [] } },
  setup(recordProps) {
    const { t } = useI18n()
    return () => h('div', { class: 'flow-record-list' }, recordProps.records.map(record => h('article', {
      class: ['flow-record', `is-${String(record.status || 'pending').toLowerCase()}`],
      key: record.id,
    }, [
      h('div', { class: 'flow-record-head' }, [
        h('strong', record.title || record.id),
        h('span', { class: 'flow-record-state' }, recordStatusLabel(record.status)),
      ]),
      h('div', { class: 'flow-record-meta' }, [
        roleLabel(record.role),
        sourceLabel(record.source),
        record.model ? `${t('episode.productionFlow.model')} ${record.model}` : null,
        record.provider ? `${t('episode.productionFlow.provider')} ${record.provider}` : null,
      ].filter(Boolean).join(' · ')),
      record.summary ? h('p', record.summary) : null,
      record.evidence?.length ? h(EvidenceList, { items: record.evidence }) : null,
    ])))
  },
}

const EvidenceList = {
  props: { items: { type: Array, default: () => [] } },
  setup(evidenceProps) {
    const { t } = useI18n()
    return () => h('div', { class: 'flow-evidence' }, evidenceProps.items.map((item, index) => h('details', {
      key: `${item.kind || 'evidence'}:${index}`,
    }, [
      h('summary', [
        h('span', evidenceLabel(item.kind)),
        h('small', item.label || item.kind || ''),
      ]),
      h('pre', item.content || ''),
    ])))
  },
}

function recordStatusLabel(status) {
  const key = `episode.productionFlow.recordStatus.${String(status || 'pending').toLowerCase()}`
  const label = t(key)
  return label === key ? String(status || 'pending') : label
}

function sourceLabel(source) {
  const key = `episode.productionFlow.sources.${source}`
  const label = t(key)
  return label === key ? String(source || '') : label
}

function evidenceLabel(kind) {
  const key = `episode.productionFlow.evidenceKind.${String(kind || 'metadata')}`
  const label = t(key)
  return label === key ? String(kind || 'evidence') : label
}

watch(() => props.episodeId, load, { immediate: true })
onMounted(() => { timer = setInterval(load, 12000) })
onUnmounted(() => { clearInterval(timer); requestSequence++ })

defineExpose({ load })
</script>

<style scoped>
.production-flow {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 14px;
  overflow: auto;
  padding: 18px;
}
.flow-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: start;
  gap: 14px;
}
.flow-heading h2 { margin: 3px 0 4px; font-size: 20px; line-height: 1.25; }
.flow-heading p { max-width: 760px; margin: 0; color: var(--text-3); font-size: 12px; line-height: 1.55; }
.flow-eyebrow { color: var(--accent); font-size: 10px; font-weight: 700; text-transform: uppercase; }
.flow-current {
  display: grid;
  min-width: 170px;
  gap: 2px;
  padding: 8px 10px;
  border-left: 2px solid var(--accent);
  background: var(--surface);
}
.flow-current span,
.flow-stage-records summary,
.flow-io span,
.flow-facts dt {
  color: var(--text-3);
  font-size: 9px;
}
.flow-current strong { font-size: 12px; }
.flow-current small { color: var(--accent); font-size: 10px; }
.flow-refresh { white-space: nowrap; }
.flow-message {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  font-size: 12px;
}
.flow-message.is-error { color: var(--error); }
.flow-message .btn { margin-left: auto; }
.flow-stage-list { display: grid; gap: 9px; margin: 0; padding: 0; list-style: none; }
.flow-stage {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr);
  border: 1px solid var(--border);
  border-left: 3px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
}
.flow-stage.is-current,
.flow-stage.is-complete { border-left-color: #16a34a; }
.flow-stage.is-running,
.flow-stage.is-recovering { border-left-color: var(--accent); }
.flow-stage.is-stale,
.flow-stage.is-blocked { border-left-color: #d97706; }
.flow-stage-index {
  padding: 14px 0;
  border-right: 1px solid var(--border);
  color: var(--text-3);
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11px;
  text-align: center;
}
.flow-stage-body { display: grid; min-width: 0; gap: 8px; padding: 12px 13px; }
.flow-stage-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: start;
  gap: 9px;
}
.flow-stage-title h3 { margin: 0 0 2px; font-size: 14px; }
.flow-stage-title p { margin: 0; color: var(--text-3); font-size: 11px; line-height: 1.45; }
.flow-state-tag {
  display: inline-flex;
  min-height: 22px;
  align-items: center;
  padding: 2px 7px;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text-3);
  font-size: 10px;
  white-space: nowrap;
}
.flow-state-tag.is-current,
.flow-state-tag.is-complete { border-color: color-mix(in srgb, #16a34a 35%, var(--border)); color: #15803d; }
.flow-state-tag.is-running,
.flow-state-tag.is-recovering { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); color: var(--accent); }
.flow-state-tag.is-stale,
.flow-state-tag.is-blocked { border-color: color-mix(in srgb, #d97706 42%, var(--border)); color: #a16207; }
.flow-facts {
  display: grid;
  grid-template-columns: minmax(150px, .45fr) minmax(0, 1.55fr);
  gap: 10px;
  margin: 0;
}
.flow-facts div { display: grid; gap: 2px; min-width: 0; }
.flow-facts dt { font-weight: 700; text-transform: uppercase; }
.flow-facts dd { margin: 0; color: var(--text-1); font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
.flow-recovery {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 7px;
  border: 1px solid var(--border);
  border-radius: 5px;
  color: #a16207;
  font-size: 10px;
  line-height: 1.45;
}
.flow-recovery.is-running { color: var(--accent); }
.flow-recovery.is-blocked { color: var(--error); }
.flow-io {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
}
.flow-io span { line-height: 1.5; overflow-wrap: anywhere; }

/* 宽屏：岗位/结果与输入/输出横向铺开，避免内容只占左半边、右侧大片空白 */
@media (min-width: 1600px) {
  .flow-facts {
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
    gap: 16px;
  }
  .flow-io {
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
    gap: 16px;
  }
}
@media (min-width: 2200px) {
  .flow-facts { grid-template-columns: minmax(0, 1fr) minmax(0, 3fr); }
  .flow-io { grid-template-columns: minmax(0, 1fr) minmax(0, 3fr); }
}
.stage-open-btn { white-space: nowrap; }
.flow-stage-records summary {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  font-weight: 700;
}
.flow-stage-records summary span {
  min-width: 18px;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--bg);
  text-align: center;
}
.flow-record-list { display: grid; gap: 6px; margin-top: 7px; }
.flow-record {
  display: grid;
  gap: 4px;
  padding: 7px 0 7px 9px;
  border-left: 2px solid var(--border);
}
.flow-record-head { display: flex; justify-content: space-between; gap: 8px; }
.flow-record-head strong { min-width: 0; font-family: var(--mono, ui-monospace, monospace); font-size: 10px; overflow-wrap: anywhere; }
.flow-record-state { color: var(--text-3); font-size: 9px; white-space: nowrap; }
.flow-record-meta { color: var(--text-3); font-size: 9px; line-height: 1.45; }
.flow-record p { margin: 0; color: var(--text-2); font-size: 10px; line-height: 1.5; overflow-wrap: anywhere; }
.flow-evidence { display: grid; gap: 4px; }
.flow-evidence details { border: 1px solid var(--border); border-radius: 4px; }
.flow-evidence summary {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 7px;
  color: var(--text-2);
  cursor: pointer;
  font-size: 9px;
}
.flow-evidence summary small { color: var(--text-3); overflow-wrap: anywhere; }
.flow-evidence pre {
  max-height: 420px;
  margin: 0;
  overflow: auto;
  padding: 8px;
  border-top: 1px solid var(--border);
  color: var(--text-2);
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 10px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

@media (max-width: 760px) {
  .production-flow { padding: 12px; }
  .flow-header { grid-template-columns: minmax(0, 1fr) auto; }
  .flow-current { grid-column: 1 / -1; grid-row: 2; }
  .flow-refresh { grid-column: 2; grid-row: 1; }
  .flow-stage { grid-template-columns: 30px minmax(0, 1fr); }
  .flow-stage-head { grid-template-columns: minmax(0, 1fr) auto; }
  .stage-open-btn { grid-column: 1 / -1; justify-self: start; }
  .flow-facts,
  .flow-io { grid-template-columns: 1fr; }
}
</style>
