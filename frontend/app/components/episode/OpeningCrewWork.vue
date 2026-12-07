<template>
  <section class="opening-crew-work">
    <div class="work-head"><strong>首帧剧组工单</strong><div class="work-actions"><button class="btn btn-sm" type="button" title="刷新工单状态" aria-label="刷新工单状态" :disabled="refreshing" @click="load()"><RefreshCw :size="12" /></button><button class="btn btn-sm" :disabled="busy" @click="create"><ClipboardPlus :size="12" />创建工单</button></div></div>
    <p class="work-capability-note">摄影构图与图片候选可运行；图片待场记独立审核后再采用。</p>
    <span v-if="error" role="alert">{{ error }}</span>
    <span v-if="refreshing" class="work-refreshing" role="status">正在同步工单状态…</span>
    <div v-for="work in works" :key="work.id" class="work-row">
      <span>#{{ work.id }} · {{ statusLabel(work.status) }} · v{{ work.revision }}</span>
      <span>摄影 #{{ work.profileVersionId }} / 场记 #{{ work.reviewerProfileVersionId }}</span>
      <span>尝试 {{ work.reservedAttempts }}/{{ work.maxAttempts }}</span>
      <span v-if="work.readiness?.attemptQuota">同镜输入尝试 {{ work.readiness.attemptQuota.used }}/{{ work.readiness.attemptQuota.limit }}</span>
      <span v-if="work.readiness?.imageAttemptQuota">图片尝试 {{ work.readiness.imageAttemptQuota.used }}/{{ work.readiness.imageAttemptQuota.limit }}</span>
      <span v-if="work.readiness?.reviewAttemptQuota">画面审核尝试 {{ work.readiness.reviewAttemptQuota.used }}/{{ work.readiness.reviewAttemptQuota.limit }}</span>
      <span>交付记录 {{ work.events?.length || 0 }}</span>
      <span v-if="work.readiness?.repairAttemptQuota">返修尝试 {{ work.readiness.repairAttemptQuota.used }}/{{ work.readiness.repairAttemptQuota.limit }}</span>
      <span v-if="repairExhausted(work)" class="work-blocked" role="status">两轮返修额度已用尽，请核对历史交付与审核意见。</span>
      <span v-if="work.readiness?.automation">自动流程：{{ work.readiness.automation.enabled ? '运行中' : '已停止' }}<template v-if="!work.readiness.automation.enabled"> · {{ automationReason(work.readiness.automation.reason) }}</template></span>
      <button v-if="work.readiness?.automation?.enabled" class="btn btn-sm" :disabled="busy" @click="setAutomation(work, false)"><X :size="12" />停止自动推进</button>
      <button v-else-if="['ready', 'awaiting_media', 'awaiting_visual_review', 'rejected'].includes(work.status)" class="btn btn-sm" :disabled="busy || !work.readiness?.capabilityReady || repairExhausted(work)" @click="setAutomation(work, true)"><Camera :size="12" />自动制作与返修</button>
      <div v-if="work.status === 'failed' && work.readiness?.submissionEvidence" class="work-failure" role="alert">
        <strong>{{ taskStageLabel(work.readiness.submissionEvidence) }}失败 · 任务 #{{ work.readiness.submissionEvidence.id }}</strong>
        <span>{{ work.readiness.submissionEvidence.error || '任务未返回具体原因，请刷新后核对任务记录。' }}</span>
        <span v-if="work.readiness.submissionEvidence.provider || work.readiness.submissionEvidence.model">{{ work.readiness.submissionEvidence.provider || '供应商未记录' }} · {{ work.readiness.submissionEvidence.model || '模型未记录' }}</span>
      </div>
      <div v-if="work.status === 'submission_unknown'" class="work-details">
        <strong>提交核对</strong>
        <span>供应商取消未确认；放弃工单不退回尝试额度。</span>
        <pre>{{ JSON.stringify(work.readiness?.submissionEvidence, null, 2) }}</pre>
        <textarea v-model="reconciliationNotes[work.id]" aria-label="提交核对依据" placeholder="供应商查询结果、时间与处置依据" maxlength="2000" />
        <button class="btn btn-sm" :disabled="busy || (reconciliationNotes[work.id] || '').trim().length < 5" @click="reconcile(work, false)"><Check :size="12" />记录核对，保持未知</button>
        <button class="btn btn-sm" :disabled="busy || (reconciliationNotes[work.id] || '').trim().length < 5" @click="reconcile(work, true)"><X :size="12" />记录核对，放弃工单</button>
      </div>
      <span v-for="event in work.events || []" :key="event.id">#{{ event.id }} · {{ eventLabel(event) }}</span>
      <details v-if="compositionVersions(work).length > 1 || rejectionReports(work).length" class="work-details">
        <summary>构图版本与退回依据</summary>
        <div v-for="version in compositionVersions(work)" :key="version.id"><strong>交付 #{{ version.id }}</strong><pre>{{ version.text }}</pre></div>
        <div v-for="review in rejectionReports(work)" :key="review.id"><strong>退回 #{{ review.id }} · 对象 #{{ review.targetEventId }}</strong><pre>{{ review.checks.map(check => `${check.field}：${check.evidence}`).join('\n') }}</pre></div>
      </details>
      <details class="work-details">
        <summary>工单详情 #{{ work.id }}</summary>
        <dl><dt>输入指纹</dt><dd>{{ work.inputHash }}</dd><dt>指纹协议</dt><dd>v{{ inputSnapshot(work).fingerprintVersion || 1 }}</dd></dl>
        <details><summary>冻结合同</summary><pre>{{ JSON.stringify(inputSnapshot(work).contract || {}, null, 2) }}</pre></details>
        <details><summary>提交构图输入</summary><pre>{{ inputSnapshot(work).prompt }}</pre></details>
        <details><summary>参考媒体指纹</summary><pre>{{ JSON.stringify(inputSnapshot(work).media || [], null, 2) }}</pre></details>
        <details v-for="event in work.events || []" :key="event.id"><summary>#{{ event.id }} · {{ eventLabel(event) }} · 任务 #{{ event.taskId }}</summary><pre>{{ JSON.stringify(JSON.parse(event.payloadJson), null, 2) }}</pre></details>
      </details>
      <span v-for="check in work.readiness?.checks || []" :key="check.agent" :class="{ 'work-blocked': !check.ready }">{{ check.agent === 'photography' ? '摄影' : '场记' }}：{{ check.ready ? `${check.model} · 能力检查通过` : check.reason }}</span>
      <span v-if="work.readiness?.photographyBlockedReason" class="work-blocked">{{ work.readiness.photographyBlockedReason }}</span>
      <button v-if="!['cancelled', 'adopted', 'submission_unknown'].includes(work.status)" class="btn btn-sm" :disabled="busy" @click="cancel(work)"><X :size="12" />取消工单</button>
      <span v-if="['ready', 'rejected', 'failed'].includes(work.status) && work.readiness?.attemptRemaining === 0" class="work-blocked">尝试额度已用尽</span>
      <button v-if="['ready', 'rejected', 'failed'].includes(work.status) && !work.readiness?.retryableReviewTaskId && !work.readiness?.photographyBlockedReason" class="btn btn-sm" :disabled="busy || !work.readiness?.capabilityReady || work.readiness?.attemptRemaining === 0 || repairExhausted(work)" @click="runPhotography(work)"><Camera :size="12" />{{ work.status === 'rejected' ? '按审核意见修订构图' : '运行摄影构图' }}</button>
      <button v-if="work.status === 'rejected' && rejectionReports(work).some(review => review.visual && review.id === JSON.parse(work.reviewJson || '{}').eventId)" class="btn btn-sm" :disabled="busy || !work.readiness?.capabilityReady || work.readiness?.imageAttemptQuota?.remaining === 0 || repairExhausted(work)" @click="generateOpeningImage(work, true)"><ImagePlus :size="12" />保留构图，仅返修图片</button>
      <button v-if="work.status === 'failed' && work.readiness?.retryableImageTaskId" class="btn btn-sm" :disabled="busy || !work.readiness?.capabilityReady || work.readiness?.imageAttemptQuota?.remaining === 0 || repairExhausted(work)" @click="generateOpeningImage(work, true)"><ImagePlus :size="12" />保留构图，重试失败图片</button>
      <span v-if="work.status === 'awaiting_media' && work.readiness?.imageAttemptQuota?.remaining === 0" class="work-blocked">图片尝试额度已用尽</span>
      <button v-if="work.status === 'awaiting_media'" class="btn btn-sm" :disabled="busy || !work.readiness?.capabilityReady" @click="reviewComposition(work)"><ScanEye :size="12" />审核构图文字</button>
      <button v-if="work.status === 'awaiting_media'" class="btn btn-sm" :disabled="busy || !work.readiness?.capabilityReady || work.readiness?.imageAttemptQuota?.remaining === 0" @click="generateOpeningImage(work)"><ImagePlus :size="12" />生成开场图片</button>
      <span v-if="work.readiness?.reviewAttemptQuota?.remaining === 0" class="work-blocked">画面审核尝试额度已用尽</span>
      <button v-if="work.status === 'awaiting_visual_review' || work.readiness?.retryableReviewTaskId" class="btn btn-sm" :disabled="busy || !work.readiness?.capabilityReady || work.readiness?.reviewAttemptQuota?.remaining === 0" @click="reviewVisual(work)"><ScanEye :size="12" />{{ work.readiness?.retryableReviewTaskId ? '保留图片，重试场记审核' : '运行画面审核' }}</button>
      <button v-if="work.status === 'signed'" class="btn btn-sm" :disabled="busy" @click="adopt(work)"><Check :size="12" />采用通过的首帧</button>
    </div>
  </section>
</template>
<script setup>
import { ClipboardPlus, X, ScanEye, Camera, ImagePlus, Check, RefreshCw } from 'lucide-vue-next'
import { api } from '~/composables/useApi'
import { crewEventLabel } from '~/utils/crew-work-display.js'
const props = defineProps({
  storyboardId: { type: Number, required: true },
  currentFirstFrame: { type: String, default: null },
  firstFrameRevision: { type: Number, default: 0 },
})
const emit = defineEmits(['adopted'])
const works = ref([])
const busy = ref(false)
const error = ref('')
const reconciliationNotes = ref({})
const refreshing = ref(false)
let sequence = 0
let pendingKey = null
let loadInFlight = false
let queuedLoad = false
let queuedLoadQuiet = true
let disposed = false
let queuedLoadPromise = null
let resolveQueuedLoad = null
let rejectQueuedLoad = null
const activeStatuses = new Set(['queued', 'running', 'reviewing_composition', 'reviewing_visual'])
let pollTimer = null
function statusLabel(status) { return ({ ready: '待领取', queued: '排队中', running: '执行中', cancelled: '已取消', failed: '失败', rejected: '退回', missing: '缺件', expired: '已过期', adopted: '已采用', signed: '已签审', waiting_human: '待人工', awaiting_visual_review: '待画面审核', reviewing_visual: '画面审核中', awaiting_media: '等待媒体', reviewing_composition: '构图文字审核中', submission_unknown: '提交状态未知，请核对后再处理' })[status] || status }
function eventLabel(event) { return crewEventLabel(event) }
function repairExhausted(work) { return Boolean(work.readiness?.repairRequired && work.readiness?.repairAttemptQuota?.remaining === 0) }
function automationReason(reason) {
  if (reason === 'user') return '人工停止'
  if (reason === 'repair_limit') return '已达到两轮返修上限'
  if (reason.startsWith('status:')) return statusLabel(reason.slice(7))
  return reason.startsWith('blocked:') ? reason.slice(8) : reason
}
async function setAutomation(work, enabled) {
  return runCommand(work, `/crew-works/${work.id}/automation`, { enabled, expected_revision: work.revision })
}
function taskStageLabel(task) {
  if (task.stage === 'crew_visual_review') return '场记画面审核'
  if (task.stage === 'crew_photography') return '摄影构图'
  return task.type === 'image' ? '开场图片生成' : '工单任务'
}
function compositionVersions(work) {
  return (work.events || []).filter(event => event.kind === 'composition').map(event => ({ id: event.id, text: JSON.parse(event.payloadJson).output.composition }))
}
function rejectionReports(work) {
  return (work.events || []).filter(event => ['composition_rejected', 'visual_review'].includes(event.kind)).flatMap(event => {
    const report = JSON.parse(event.payloadJson).report
    return report.textVerdict === 'reject' || report.verdict === 'reject'
      ? [{ id: event.id, targetEventId: report.targetEventId, visual: event.kind === 'visual_review', checks: report.checks.filter(check => check.verdict === 'reject') }] : []
  })
}
function inputSnapshot(work) { return JSON.parse(work.inputJson) }
function startPolling() {
  if (pollTimer || typeof document === 'undefined') return
  pollTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible' && works.value.some(work => activeStatuses.has(work.status) || work.readiness?.automation?.enabled)) void load({ quiet: true }).catch(() => {})
  }, 2500)
}
function stopPolling() {
  if (pollTimer) window.clearInterval(pollTimer)
  pollTimer = null
}
async function load({ quiet = false } = {}) {
  if (loadInFlight) {
    queuedLoad = true
    queuedLoadQuiet = queuedLoadQuiet && quiet
    if (!queuedLoadPromise) {
      queuedLoadPromise = new Promise((resolve, reject) => {
        resolveQueuedLoad = resolve
        rejectQueuedLoad = reject
      })
    }
    return queuedLoadPromise
  }
  loadInFlight = true
  const request = ++sequence
  if (!quiet) refreshing.value = true
  try {
    const rows = await api.get(`/storyboards/${props.storyboardId}/crew-works`)
    await Promise.all(rows.map(async work => {
      const [readiness, events] = await Promise.all([api.get(`/crew-works/${work.id}/readiness`), api.get(`/crew-works/${work.id}/events`)])
      work.readiness = readiness; work.events = events
    }))
    if (request === sequence) {
      works.value = rows
      if (rows.some(work => activeStatuses.has(work.status) || work.readiness?.automation?.enabled)) startPolling()
      else stopPolling()
    }
  } catch (e) {
    if (request === sequence) {
      if (!quiet) error.value = e.message
      else if (works.value.some(work => activeStatuses.has(work.status))) stopPolling()
    }
    throw e
  }
  finally {
    loadInFlight = false
    if (request === sequence) refreshing.value = false
    if (queuedLoad && !disposed) {
      queuedLoad = false
      const quietQueuedLoad = queuedLoadQuiet
      queuedLoadQuiet = true
      const resolve = resolveQueuedLoad
      const reject = rejectQueuedLoad
      queuedLoadPromise = null
      resolveQueuedLoad = null
      rejectQueuedLoad = null
      queueMicrotask(() => load({ quiet: quietQueuedLoad }).then(resolve, reject))
    }
  }
}
watch(() => props.storyboardId, () => {
  stopPolling()
  sequence++
  works.value = []; error.value = ''; pendingKey = null
  void load().catch(() => {})
}, { immediate: true })
onMounted(() => {
  document.addEventListener('visibilitychange', onVisibilityChange)
})
onUnmounted(() => {
  disposed = true
  stopPolling()
  sequence++
  resolveQueuedLoad?.()
  queuedLoad = false
  queuedLoadQuiet = true
  queuedLoadPromise = null
  resolveQueuedLoad = null
  rejectQueuedLoad = null
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
function onVisibilityChange() {
  if (document.visibilityState === 'visible' && works.value.some(work => activeStatuses.has(work.status))) void load({ quiet: true }).catch(() => {})
}
async function runCommand(work, path, body, { reconcile = true, activeStatus = null } = {}) {
  if (busy.value) return null
  busy.value = true; error.value = ''
  const shotId = props.storyboardId
  if (activeStatus) {
    work.status = activeStatus
    startPolling()
  }
  try {
    const result = await api.post(path, body)
    if (props.storyboardId === shotId) await load()
    return result
  } catch (e) {
    const rejected = [401, 403, 409, 422].includes(e.status)
    if (props.storyboardId === shotId && reconcile) {
      try {
        await load()
        if (rejected) error.value = e.message || '请求已被拒绝，请核对工单状态。'
        else error.value = `请求未返回明确结果，已刷新权威状态；请核对工单后再决定下一步。${e.message ? ` ${e.message}` : ''}`
      } catch {
        stopPolling()
        error.value = rejected
          ? `请求已被拒绝，当前无法刷新工单状态。${e.message ? ` ${e.message}` : ''}`
          : `请求结果未知，当前无法读取权威状态。请手动刷新核对工单；不要直接重复提交。${e.message ? ` ${e.message}` : ''}`
      }
    } else if (props.storyboardId === shotId) error.value = e.message
    return null
  } finally { busy.value = false }
}
async function create() {
  if (busy.value) return
  busy.value = true; error.value = ''
  const shotId = props.storyboardId
  pendingKey ||= crypto.randomUUID()
  try {
    await api.post(`/storyboards/${shotId}/crew-works`, { idempotency_key: pendingKey })
    if (props.storyboardId === shotId) { pendingKey = null; await load() }
  } catch (e) { if (props.storyboardId === shotId) error.value = e.message }
  finally { busy.value = false }
}
async function cancel(work) {
  return runCommand(work, `/crew-works/${work.id}/cancel`, { expected_revision: work.revision })
}
async function reconcile(work, abandon) {
  return runCommand(work, `/crew-works/${work.id}/reconcile`, { expected_revision: work.revision,
    note: reconciliationNotes.value[work.id], decision: abandon ? 'abandon_work' : 'keep_unknown' }, { reconcile: false })
}
async function reviewVisual(work) {
  const eventId = JSON.parse(work.artifactJson || '{}').eventId
  return runCommand(work, `/crew-works/${work.id}/visual-review`, { event_id: eventId, expected_revision: work.revision }, { activeStatus: 'reviewing_visual' })
}
async function reviewComposition(work) {
  const eventId = JSON.parse(work.artifactJson || '{}').eventId
  return runCommand(work, `/crew-works/${work.id}/composition-review`, { event_id: eventId, expected_revision: work.revision }, { activeStatus: 'reviewing_composition' })
}
async function adopt(work) {
  if (busy.value) return
  const shotId = props.storyboardId
  const result = await runCommand(work, `/crew-works/${work.id}/adopt`, {
    expected_revision: work.revision,
    expected_first_frame: props.currentFirstFrame,
    expected_frame_revision: props.firstFrameRevision,
  }, { reconcile: false })
  if (result && props.storyboardId === shotId) emit('adopted', result.selection)
}
async function runPhotography(work) {
  return runCommand(work, `/crew-works/${work.id}/photography`, { expected_revision: work.revision }, { activeStatus: 'running' })
}
async function generateOpeningImage(work, retryImage = false) {
  return runCommand(work, `/crew-works/${work.id}/opening-image`, { expected_revision: work.revision, retry_image: retryImage }, { activeStatus: 'running' })
}
</script>
<style scoped>
.opening-crew-work { border-block: 1px solid var(--border); padding-block: 10px; font-size: 12px; }
.work-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.work-actions { display: flex; align-items: center; gap: 6px; }
.work-capability-note { margin-block: 6px 0; color: var(--text-3); font-size: 11px; }
.work-refreshing { color: var(--text-3); }
.work-row { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 10px; overflow-wrap: anywhere; }
.work-row > * { min-width: 0; max-width: 100%; }
.work-budget, .cost-entry { display: grid; gap: 4px; width: 100%; min-width: 0; }
.cost-entry { padding-block: 6px; }
.cost-entry label { display: block; min-width: 0; }
.cost-entry input:not([type=checkbox]), .cost-entry textarea { display: block; box-sizing: border-box; width: 100%; min-width: 0; }
.cost-entry button { white-space: normal; }
[role=alert] { color: var(--error); }
.work-blocked { color: var(--error); }
.work-failure { display: grid; gap: 4px; flex-basis: 100%; min-width: 0; border-inline-start: 2px solid var(--error); padding-inline-start: 8px; }
.opening-crew-work .work-row { max-height: 280px; overflow-y: auto; }
.work-details { flex-basis: 100%; min-width: 0; }
.work-details summary { cursor: pointer; padding-block: 6px; overflow-wrap: anywhere; }
.work-details pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 280px; overflow: auto; font-size: 11px; }
.work-details dd { margin-inline-start: 0; overflow-wrap: anywhere; }
</style>
