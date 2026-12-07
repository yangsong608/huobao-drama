<template>
  <section
    class="workflow-page-status-shell"
    :aria-label="t('episode.workflowState.title')"
    :data-node-id="node?.id || dataNodeId || ''"
    :data-state="node?.state || (error ? 'blocked' : loading ? 'loading' : 'missing')"
    :data-current-role="node?.currentRole || ''"
    :data-result-summary="node?.result?.summary || ''"
    :data-invalidates="(node?.invalidation || []).join(',')"
    :data-recovery-status="node?.recovery?.status || 'not_needed'"
    :data-recovery-mode="node?.recovery?.mode || 'none'"
    :data-recovery-action="node?.recovery?.action || ''"
    aria-live="polite"
  >
    <div v-if="loading" class="workflow-status-message is-loading" role="status">
      <Loader2 :size="14" class="animate-spin" />
      <span>{{ t('episode.workflowState.loading') }}</span>
    </div>

    <div v-else-if="error" class="workflow-status-message is-error" role="alert">
      <AlertTriangle :size="14" />
      <span class="workflow-message-copy">{{ error }}</span>
      <button type="button" class="btn btn-sm" @click="emit('retry')">
        <RefreshCw :size="12" />
        {{ t('episode.workflowState.retry') }}
      </button>
    </div>

    <div v-else-if="!node" class="workflow-status-message is-empty" role="status">
      <CircleDashed :size="14" />
      <span class="workflow-message-copy">{{ t('episode.workflowState.noNode') }}</span>
      <button type="button" class="btn btn-sm" @click="emit('retry')">
        <RefreshCw :size="12" />
        {{ t('episode.workflowState.retry') }}
      </button>
    </div>

    <template v-else>
      <!-- 只回答三件事：现在在哪、谁在做、下一步做什么 -->
      <div class="workflow-status-bar" :class="`is-${node.state}`">
        <div class="ws-identity">
          <span class="ws-marker" aria-hidden="true" />
          <strong>{{ t(`episode.workflowState.nodes.${node.id}`) }}</strong>
          <span class="ws-state">{{ nodeStateLabel }}</span>
          <span v-if="node.version !== null && node.version !== undefined" class="ws-version">
            v{{ node.version }}
          </span>
        </div>

        <div class="ws-worker">
          <span class="ws-kicker">{{ t('episode.workflowState.worker') }}</span>
          <strong>{{ node.currentRole ? roleLabel(node.currentRole) : t('episode.workflowState.waiting') }}</strong>
          <span class="ws-result" :title="fullResult">{{ oneLineResult }}</span>
        </div>

        <div class="ws-next">
          <span class="ws-kicker">下一步</span>
          <strong>{{ nextStep.label }}</strong>
          <span v-if="!nextStep.enabled && nextStep.reason" class="ws-reason" :title="nextStep.reason">
            {{ nextStep.reason }}
          </span>
          <span v-else-if="substageRows.length" class="ws-reason">
            分镜内部步骤 {{ substageStats.done }}/{{ substageStats.total }} 已完成
          </span>
        </div>

        <div class="ws-tools">
          <button
            v-if="canRecover(node.recovery)"
            type="button"
            class="btn btn-sm workflow-recover-btn"
            :disabled="node.state === 'recovering'"
            :data-recovery-action-id="node.recovery.action"
            @click="emit('recover', node.recovery.action)"
          >
            <RotateCcw :size="12" />
            {{ t('episode.workflowState.recoverNow') }}
          </button>
          <details class="ws-detail">
            <summary>明细</summary>
            <div class="ws-detail-body">
              <p v-if="node.possibleStates?.length" class="ws-detail-row">
                <b>状态流转</b>
                <span>{{ node.possibleStates.map(stateLabel).join(' → ') }}</span>
              </p>
              <p v-for="item in allActions" :key="item.id" class="ws-detail-row">
                <b>{{ actionLabel(item.id) }}</b>
                <span :class="{ 'is-blocked': !item.enabled }">
                  {{ item.enabled ? '可用' : (item.reason || '当前不可用') }}
                </span>
              </p>
              <p v-if="invalidationRows.length" class="ws-detail-row">
                <b>{{ t('episode.workflowState.redoInvalidates') }}</b>
                <span>{{ invalidationRows.map(row => row.invalidates).join('；') }}</span>
              </p>
              <p v-if="node.recovery?.status && node.recovery.status !== 'not_needed'" class="ws-detail-row">
                <b>{{ t('episode.workflowState.recoveryLabel') }}</b>
                <span>
                  {{ t(`episode.workflowState.recovery.${node.recovery.status}`) }}
                  <template v-if="node.recovery.mode"> · {{ recoveryModeLabel(node.recovery.mode) }}</template>
                  <template v-if="node.recovery.reason"> · {{ node.recovery.reason }}</template>
                </span>
              </p>
              <p v-if="substageRows.length" class="ws-detail-row">
                <b>内部步骤</b>
                <span>{{ substageStats.total }} 个 · {{ substageStats.done }} 已完成 · {{ substageStats.waiting }} 待处理</span>
              </p>
            </div>
          </details>
        </div>
      </div>

      <!-- 分镜节点把 17 个子步骤收进了页内的四段概览，这里不再重复一排“待处理”。 -->
      <div v-if="node.id !== 'storyboard' && attentionSubstages.length" class="workflow-status-attention" role="status">
        <span class="ws-attention-label">待处理</span>
        <span
          v-for="stage in attentionSubstages"
          :key="stage.id"
          class="ws-attention-item"
          :class="`is-${stage.state}`"
          :title="stage.result?.summary ? toPublicText(stage.result.summary) : ''"
        >
          {{ substageLabel(stage.id) }} · {{ stateLabel(stage.state) }}
        </span>
        <span v-if="hiddenAttentionCount" class="ws-attention-more">另有 {{ hiddenAttentionCount }} 个</span>
      </div>
    </template>
  </section>
</template>

<script setup>
import { computed } from 'vue'
import { AlertTriangle, CircleDashed, Loader2, RefreshCw, RotateCcw } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { toPublicText } from '~/utils/public-text'

const props = defineProps({
  node: { type: Object, default: null },
  dataNodeId: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['retry', 'recover'])
const { t } = useI18n()

const substageRows = computed(() => props.node?.substages || [])
const allActions = computed(() => props.node?.actions || [])

const substageStats = computed(() => {
  const rows = substageRows.value
  const done = rows.filter(row => ['complete', 'current'].includes(row.state)).length
  return { total: rows.length, done, waiting: Math.max(0, rows.length - done) }
})

/** 需要人看一眼的步骤：断的、过期的、正在跑的和下一步可做的。 */
const attentionRows = computed(() => substageRows.value
  .filter(row => ['blocked', 'stale', 'running', 'recovering', 'ready'].includes(row.state)))
const attentionSubstages = computed(() => attentionRows.value.slice(0, 3))
const hiddenAttentionCount = computed(() => Math.max(0, attentionRows.value.length - 3))

const fullResult = computed(() => humanizeResult(props.node?.result?.summary))
/** 岗位回执可能是整段 JSON 或内部代号，这里只留一句人话。 */
const oneLineResult = computed(() => {
  const text = fullResult.value
  if (!text) return t('episode.workflowState.noWorkResult')
  return text.length > 72 ? `${text.slice(0, 72)}…` : text
})

/** 阶段级状态：ready 表示“输入已就绪、可以发起”，和子步骤的“可审核”不是一回事。 */
const nodeStateLabel = computed(() => {
  const state = props.node?.state
  if (!state) return ''
  const key = `episode.workflowState.nodeStates.${state}`
  const label = t(key)
  return label === key ? stateLabel(state) : label
})

const MACHINE_STATUS = {
  completed: '已完成',
  complete: '已完成',
  success: '已完成',
  ok: '已完成',
  running: '执行中',
  pending: '等待中',
  queued: '排队中',
  failed: '失败',
  error: '失败',
  skipped: '已跳过',
  approved: '已批准',
  rejected: '已退回',
  stale: '已过期',
}
const MACHINE_VERBS = {
  rewrite: '已改写',
  extract: '已提取',
  generate: '已生成',
  repair: '已返修',
  regenerate: '已重新生成',
  generate_images: '已生成设定图',
  voice: '已分配音色',
  plan: '已出计划',
  approve: '已批准',
}

/**
 * 回执经常是 `automation:rewrite`、`completed` 这类内部代号，对操作者没有信息量。
 * 能翻译成一句人话就翻译，翻译不了就当作“没有回执”，不把实现术语抛给用户。
 */
function humanizeResult(value) {
  const text = toPublicText(value).replace(/\s+/g, ' ').trim()
  if (!text) return ''
  if (!/^[A-Za-z0-9_:.\-]+$/.test(text)) return text
  const token = text.toLowerCase()
  if (MACHINE_STATUS[token]) return MACHINE_STATUS[token]
  const tail = token.split(/[.:]/).pop()
  if (MACHINE_STATUS[tail]) return MACHINE_STATUS[tail]
  if (MACHINE_VERBS[tail]) return MACHINE_VERBS[tail]
  return ''
}

const nextStep = computed(() => {
  // 已完成的阶段不该再把“重新生成”当成下一步；但分镜还有内部步骤时不能宣称做完。
  const allStepsDone = !substageRows.value.length
    || substageRows.value.every(row => ['complete', 'current'].includes(row.state))
  if (['current', 'complete'].includes(props.node?.state) && allStepsDone) {
    return { label: '本阶段已完成，可进入下一阶段', enabled: true, reason: '' }
  }
  const rows = substageRows.value
  const pool = allActions.value.length
    ? allActions.value
    : (rows.find(row => !['complete', 'current'].includes(row.state))?.actions
      || rows[rows.length - 1]?.actions
      || [])
  const action = pool.find(item => item.enabled) || pool.find(item => item.reason) || pool[0]
  if (!action) {
    return {
      label: props.node?.state === 'complete' ? '当前阶段已完成' : '暂无可用动作',
      enabled: false,
      reason: '',
    }
  }
  return {
    label: actionLabel(action.id),
    enabled: Boolean(action.enabled),
    reason: action.enabled ? '' : (action.reason || ''),
  }
})

function roleLabel(role) {
  const key = `episode.productionFlow.roles.${role}`
  const label = t(key)
  return label === key ? role : label
}

function stateLabel(state) {
  return t(`episode.workflowState.states.${state}`)
}

function substageLabel(id) {
  const key = `episode.workflowState.substages.${id}`
  const label = t(key)
  return label === key ? id : label
}

function actionLabel(actionId) {
  const key = `episode.workflowState.actions["${actionId}"]`
  const label = t(key)
  return label === key ? actionId : label
}

function recoveryModeLabel(mode) {
  if (!mode || mode === 'none') return ''
  const key = `episode.workflowState.recoveryModes.${mode}`
  const label = t(key)
  return label === key ? mode : label
}

/** 作废对象可能是阶段或子步骤，按已翻译名称展示，避免把内部 id 甩给用户。 */
function downstreamLabel(id) {
  const substageKey = `episode.workflowState.substages.${id}`
  const substage = t(substageKey)
  if (substage !== substageKey) return substage
  const nodeKey = `episode.workflowState.nodes.${id}`
  const node = t(nodeKey)
  return node === nodeKey ? id : node
}

const invalidationRows = computed(() => {
  const groups = new Map()
  for (const item of allActions.value) {
    const ids = item.invalidates || []
    if (!ids.length) continue
    const key = ids.join(',')
    const group = groups.get(key) || { ids }
    groups.set(key, group)
  }
  return [...groups.values()].map(group => ({
    ids: group.ids,
    invalidates: group.ids.map(downstreamLabel).join('、'),
  }))
})

function canRecover(recovery) {
  return Boolean(recovery?.status === 'ready' && recovery?.automatic && recovery?.action)
}
</script>

<style scoped>
.workflow-page-status-shell {
  flex: 0 0 auto;
  margin: 10px 12px 0;
}
.workflow-status-message {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text-2);
  font-size: 11px;
}
.workflow-status-message.is-error {
  color: var(--error);
  border-color: color-mix(in srgb, var(--error) 34%, var(--border));
}
.workflow-status-message.is-empty { color: var(--text-3); }
.workflow-message-copy {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

/* 一行结论：现在在哪 / 谁在做 / 下一步。三列都可收缩，避免把主工作区挤没。 */
.workflow-status-bar {
  display: grid;
  grid-template-columns: minmax(180px, .62fr) minmax(220px, 1fr) minmax(240px, 1.1fr) auto;
  align-items: center;
  gap: 14px;
  padding: 9px 12px;
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent);
  border-radius: 7px;
  background: var(--surface);
}
.workflow-status-bar.is-stale,
.workflow-status-bar.is-blocked { border-left-color: #d97706; }
.workflow-status-bar.is-current,
.workflow-status-bar.is-complete { border-left-color: #16a34a; }
.workflow-status-bar.is-running,
.workflow-status-bar.is-recovering { border-left-color: var(--accent); }

.ws-identity,
.ws-worker,
.ws-next {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.ws-identity { grid-template-columns: auto auto auto 1fr; }
.ws-marker {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
}
.is-complete .ws-marker,
.is-current .ws-marker { background: #16a34a; }
.is-blocked .ws-marker,
.is-stale .ws-marker { background: #d97706; }
.ws-identity strong { font-size: 13px; }
.ws-state {
  padding: 1px 6px;
  border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border));
  border-radius: 4px;
  color: var(--accent);
  font-size: 10px;
  line-height: 1.6;
}
.is-complete .ws-state,
.is-current .ws-state { color: #15803d; border-color: color-mix(in srgb, #16a34a 35%, var(--border)); }
.is-blocked .ws-state,
.is-stale .ws-state { color: #a16207; border-color: color-mix(in srgb, #d97706 40%, var(--border)); }
.ws-version { color: var(--text-3); font-size: 10px; font-family: var(--font-mono); }
.ws-kicker {
  color: var(--text-3);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: .04em;
}
.ws-worker strong,
.ws-next strong { font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ws-result,
.ws-reason {
  min-width: 0;
  color: var(--text-3);
  font-size: 10.5px;
  line-height: 1.45;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ws-next { grid-column-gap: 6px; }
.ws-tools { position: relative; display: flex; align-items: center; gap: 6px; justify-self: end; }
.ws-detail summary {
  padding: 3px 7px;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text-3);
  cursor: pointer;
  font-size: 10px;
  list-style: none;
}
.ws-detail summary::-webkit-details-marker { display: none; }
.ws-detail[open] summary { color: var(--text-1); border-color: color-mix(in srgb, var(--accent) 35%, var(--border)); }
.ws-detail-body {
  position: absolute;
  z-index: 30;
  top: calc(100% + 6px);
  right: 0;
  width: min(460px, calc(100vw - 40px));
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  box-shadow: var(--shadow-card);
}
.ws-detail-row {
  display: grid;
  grid-template-columns: minmax(64px, auto) minmax(0, 1fr);
  gap: 8px;
  margin: 0 0 5px;
  color: var(--text-2);
  font-size: 10.5px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.ws-detail-row b { color: var(--text-1); font-weight: 650; }
.ws-detail-row .is-blocked { color: #a16207; }

.workflow-status-attention {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  padding: 0 2px;
  font-size: 10.5px;
}
.ws-attention-label { color: #a16207; font-weight: 700; }
.ws-attention-item {
  padding: 2px 7px;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--text-2);
  background: var(--surface);
  white-space: nowrap;
}
.ws-attention-item.is-blocked,
.ws-attention-item.is-stale { border-color: color-mix(in srgb, #d97706 40%, var(--border)); color: #a16207; }
.ws-attention-item.is-ready { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); color: var(--accent); }
.ws-attention-more { color: var(--text-3); }
.workflow-recover-btn { width: fit-content; }

@media (max-width: 1180px) {
  .workflow-status-bar { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .ws-tools { grid-column: 2; grid-row: 1; }
}
@media (max-width: 744px) {
  .workflow-page-status-shell { margin: 8px 8px 0; }
  .workflow-status-bar { grid-template-columns: 1fr; gap: 8px; }
  .ws-tools { grid-column: 1; grid-row: auto; justify-self: start; }
  .ws-detail-body { right: 8px; }
  .workflow-status-message { align-items: flex-start; flex-wrap: wrap; }
  .workflow-status-message .btn { margin-left: 22px; }
}
</style>
