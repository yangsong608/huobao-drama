<template>
  <section class="crew-versions" :aria-label="label('岗位工作包版本')">
    <div class="crew-status">
      <strong>{{ label('工作包版本') }}</strong>
      <span>{{ label('草稿') }} {{ state?.draft?.revision || 0 }}</span>
      <span>{{ label(state?.runtimeMode === 'legacy_live' ? '归档选择' : '生效') }} {{ state?.head?.versionId ? `#${state.head.versionId}` : label('未发布') }}</span>
      <span v-if="state?.runtimeMode === 'legacy_live'" role="status" class="legacy-status">{{ label('此岗位当前执行仍读取实时设置；发布版尚未接入执行。') }}</span>
      <span v-if="error" role="alert">{{ error }}</span>
    </div>
    <div class="crew-actions project-selection">
      <label>{{ label('项目') }}<select v-model.number="projectId" class="input" :aria-label="label('岗位选版项目')"><option :value="0">{{ label('选择项目') }}</option><option v-for="project in projects" :key="project.id" :value="project.id">{{ project.title }}</option></select></label>
      <label v-if="projectState">{{ label('项目岗位版本') }}<select v-model.number="projectVersion" class="input" :aria-label="label('项目岗位版本')"><option :value="0">{{ label('跟随全局') }}</option><option v-for="version in state?.versions || []" :key="version.id" :value="version.id">v{{ version.revision }} · {{ version.contentHash.slice(0, 8) }}</option></select></label>
      <span v-if="projectState">{{ label('项目生效') }} {{ projectState.effectiveVersionId ? `#${projectState.effectiveVersionId}` : label('未发布') }}</span>
      <button v-if="projectState" class="btn btn-sm" :disabled="busy || projectVersion === (projectState.versionId || 0)" @click="saveProject"><Save :size="13" />{{ label('保存项目选择') }}</button>
    </div>
    <div class="crew-actions">
      <button class="btn btn-sm" :disabled="busy" @click="command('capture')"><Save :size="13" />{{ label('保存工作包草稿') }}</button>
      <button class="btn btn-primary btn-sm" :disabled="busy || !state?.draft" @click="command('publish')"><Upload :size="13" />{{ label('发布草稿') }}</button>
      <select v-model="selection" class="input" :aria-label="label('历史工作包版本')">
        <option :value="0">{{ label('选择历史版') }}</option>
        <option v-for="version in state?.versions || []" :key="version.id" :value="version.id">v{{ version.revision }} · {{ version.contentHash.slice(0, 8) }}</option>
      </select>
      <button class="btn btn-sm" :disabled="busy || !selection" @click="command('select')"><RotateCcw :size="13" />{{ label('切换生效版') }}</button>
      <button class="btn btn-sm" :disabled="busy" @click="refreshPreservingEdits"><RefreshCw :size="13" />{{ label('刷新并保留编辑') }}</button>
    </div>
    <div v-if="state?.draft" class="crew-models">
      <template v-for="slot in modelSlots" :key="slot.key">
        <label>{{ slot.label }} · {{ label('AI服务') }}<select v-model.number="bindings[`${slot.key}ConfigId`]" class="input" :disabled="busy" @change="selectService(slot.key)"><option :value="null">{{ label('选择配置') }}</option><option v-for="config in slot.key === 'image' ? imageConfigs : textConfigs" :key="config.id" :value="config.id">{{ config.name }} · {{ config.provider }} (#{{ config.id }})</option></select></label>
        <label>{{ slot.label }}<select v-model="bindings[`${slot.key}Model`]" class="input" :disabled="busy || !bindings[`${slot.key}ConfigId`]"><option v-for="model in modelsFor(slot.key)" :key="model" :value="model">{{ model }}</option></select></label>
      </template>
      <button class="btn btn-primary btn-sm" :disabled="busy || !dirtyBindings" @click="saveBindings"><Save :size="13" />{{ label('保存并生效') }}</button>
    </div>
    <div v-if="state?.draft" class="crew-models">
      <label>{{ label('尝试上限') }}<input v-model.number="budget.maxAttempts" type="number" min="1" max="10" step="1" class="input" :disabled="busy" /></label>
      <button class="btn btn-sm" :disabled="busy || !dirtyBudget" @click="saveBudget"><Save :size="13" />{{ label('保存尝试上限') }}</button>
    </div>
    <div v-if="state?.draft" class="crew-actions trial-actions">
      <button class="btn btn-sm" :disabled="busy || trialBusy || dirtyBindings || dirtyBudget" @click="runTrial"><FlaskConical :size="13" />{{ label(trialBusy ? '试岗中' : '运行正反例试岗') }}</button>
      <span>{{ label('有效语言') }}: {{ state.draft.content.locales[locale]?.effectivePromptLanguage }}</span>
      <button class="btn btn-sm" :disabled="busy || !state?.draft" @click="compareVersion"><GitCompareArrows :size="13" />{{ label('比较版本') }}</button>
    </div>
    <details v-if="comparison" open class="profile-comparison"><summary>{{ label('版本差异') }} ({{ comparison.length }})</summary>
      <div v-for="row in comparison" :key="row.path" class="diff-row"><strong>{{ differenceLabel(row.path) }}</strong><pre>{{ label('对照版本') }}: {{ row.before === '(absent)' ? label('未设置') : row.before }}</pre><pre>{{ label('当前草稿') }}: {{ row.after === '(absent)' ? label('未设置') : row.after }}</pre></div>
      <span v-if="!comparison.length">{{ label('无差异') }}</span>
    </details>
    <details v-if="trials.length" open class="profile-trials"><summary>{{ label('试岗记录') }}</summary>
      <article v-for="trial in trials" :key="trial.id"><strong>#{{ trial.id }} · r{{ trial.draftRevision }} · {{ trial.language }} · {{ trial.model }} · {{ label(trialStatus(trial)) }}</strong>
        <p v-for="(result, index) in trial.results" :key="index">{{ result.caseId }} · {{ label(result.passed ? '通过' : '未通过') }}<br />{{ result.answer?.evidence || result.error }}</p>
      </article>
    </details>
    <details v-if="state?.draft"><summary>{{ label('草稿有效内容') }}</summary><pre>{{ JSON.stringify(state.draft.content, null, 2) }}</pre></details>
  </section>
</template>

<script setup>
import { Save, Upload, RotateCcw, RefreshCw, FlaskConical, GitCompareArrows } from 'lucide-vue-next'
import { api } from '~/composables/useApi'
import { useAiConfigsStore } from '~/stores/aiConfigs'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useRepairLabels } from '~/composables/useRepairLabels'
import { profileDifferences } from '~/utils/profile-differences'
const label = useRepairLabels()
const { locale } = useI18n()
const props = defineProps({ agent: { type: String, required: true }, loadGate: Boolean })
const configStore = useAiConfigsStore()
const { cfgs } = storeToRefs(configStore)
const state = ref(null)
const busy = ref(false)
const error = ref('')
const selection = ref(0)
const projects = ref([])
const projectId = ref(0)
const projectVersion = ref(0)
const projectState = ref(null)
const trials = ref([])
const trialBusy = ref(false)
const comparison = ref(null)
function differenceLabel(path) {
  const names = { agentType: '岗位', roleId: '岗位', schemaVersion: '格式版本', model: '文本模型', tools: '工具',
    reviewerRoleId: '审核岗位', capabilities: '能力', outputContract: '输出合同', rubric: '审核量表',
    examples: '正反例', pass: '正例', reject: '反例', budget: '尝试上限', maxAttempts: '尝试上限',
    modelBindings: '模型绑定', textConfigId: '文本模型', imageConfigId: '图片生成模型', visionConfigId: '视觉审核模型',
    locales: '语言', requestedLanguage: '请求语言', effectivePromptLanguage: '有效语言', base: '系统提示',
    knowledge: '知识库', knowledgeIds: '知识条目', skills: '技能' }
  return path.split('.').filter((key, index, keys) => !(key === 'budget' && keys[index + 1] === 'maxAttempts')).map(key => label(names[key] || key)).join(' / ')
}
function trialStatus(trial) {
  if (trial.draftRevision !== state.value?.draft?.revision || trial.status === 'stale') return '已过期'
  if (trial.status === 'running') return '试岗中'
  return trial.status === 'passed' ? '通过' : '未通过'
}
async function runTrial() {
  if (trialBusy.value || !state.value?.draft) return
  const type = props.agent
  trialBusy.value = true
  error.value = ''
  try {
    await api.post(`/crew/${type}/trials`, { draft_revision: state.value.draft.revision, language: locale.value })
    if (type === props.agent) trials.value = await api.get(`/crew/${type}/trials`)
  } catch (e) { if (type === props.agent) error.value = e.message }
  finally { trialBusy.value = false }
}
async function compareVersion() {
  const type = props.agent
  const current = state.value?.draft
  if (!current) return
  busy.value = true
  try {
    const id = Number(selection.value) || state.value?.head?.versionId
    const other = id ? await api.get(`/crew/${type}/versions/${id}`) : null
    if (type === props.agent) comparison.value = profileDifferences(other?.content || {}, current.content)
  } catch (e) { if (type === props.agent) error.value = e.message }
  finally { busy.value = false }
}
async function refreshPreservingEdits() {
  const type = props.agent
  const old = state.value?.draft?.content || {}
  const localBindings = dirtyBindings.value ? { ...bindings } : null
  const localAttempts = dirtyBudget.value ? budget.maxAttempts : null
  busy.value = true
  error.value = ''
  try {
    await load()
    if (type !== props.agent) return
    comparison.value = profileDifferences(old, state.value?.draft?.content || {})
    if (localBindings) Object.assign(bindings, localBindings)
    if (localAttempts !== null) budget.maxAttempts = localAttempts
  } finally { busy.value = false }
}
let projectLoadSequence = 0
async function loadProject() {
  const sequence = ++projectLoadSequence
  projectState.value = null
  if (!projectId.value || !props.loadGate) return
  try {
    const result = await api.get(`/crew/${props.agent}/projects/${projectId.value}`)
    if (sequence === projectLoadSequence) { projectState.value = result; projectVersion.value = result.versionId || 0 }
  } catch (e) { if (sequence === projectLoadSequence) error.value = e.message }
}
watch(() => [props.agent, props.loadGate, projectId.value], loadProject)
async function saveProject() {
  if (busy.value || !projectState.value) return
  const type = props.agent
  const project = projectId.value
  busy.value = true
  error.value = ''
  try {
    const result = await api.put(`/crew/${type}/projects/${project}`, { version_id: projectVersion.value || null,
      expected_generation: projectState.value.generation })
    if (type === props.agent && project === projectId.value) projectState.value = result
  } catch (e) { if (type === props.agent && project === projectId.value) error.value = e.message }
  finally { busy.value = false }
}
let loadSequence = 0
const bindings = reactive({ textConfigId: null, imageConfigId: null, visionConfigId: null, textModel: '', visionModel: '', imageModel: '' })
const budget = reactive({ maxAttempts: 1 })
function budgetValue() {
  return { maxAttempts: budget.maxAttempts }
}
const dirtyBudget = computed(() => JSON.stringify(state.value?.draft?.content?.budget) !== JSON.stringify(budgetValue()))
const isProfessional = computed(() => ['photography', 'script_supervisor'].includes(props.agent))
const modelSlots = computed(() => [{ key: 'text', label: label('文本模型') },
  ...(isProfessional.value ? [{ key: 'vision', label: label('视觉审核模型') }] : []),
  ...(props.agent === 'photography' ? [{ key: 'image', label: label('图片生成模型') }] : [])])
const textConfigs = computed(() => cfgs.value.filter(config => config.service_type === 'text' && config.is_active))
const imageConfigs = computed(() => cfgs.value.filter(config => config.service_type === 'image' && config.is_active))
const firstModel = config => Array.isArray(config.model) ? (config.model[0] || label('未选模型')) : (config.model || label('未选模型'))
function modelsFor(slot) {
  const config = cfgs.value.find(item => item.id === bindings[`${slot}ConfigId`])
  return config ? (Array.isArray(config.model) ? config.model : [config.model]).filter(Boolean) : []
}
function selectService(slot) { bindings[`${slot}Model`] = modelsFor(slot)[0] || '' }
const dirtyBindings = computed(() => {
  const saved = state.value?.draft?.content?.modelBindings || {}
  return ['textConfigId', 'imageConfigId', 'visionConfigId'].some(key => (saved[key] ?? null) !== bindings[key])
    || modelSlots.value.some(slot => (saved[`${slot.key}Model`] || (slot.key === 'text' ? state.value?.draft?.content?.model : '') || modelsFor(slot.key)[0] || '') !== bindings[`${slot.key}Model`])
})
function syncBindings() {
  const saved = state.value?.draft?.content?.modelBindings || {}
  for (const key of ['textConfigId', 'imageConfigId', 'visionConfigId']) bindings[key] = saved[key] ?? null
  for (const slot of ['text', 'vision', 'image']) bindings[`${slot}Model`] = saved[`${slot}Model`] || (slot === 'text' ? state.value?.draft?.content?.model : '') || modelsFor(slot)[0] || ''
  const stored = state.value?.draft?.content?.budget
  budget.maxAttempts = stored?.maxAttempts || 1
}
async function load() {
  const sequence = ++loadSequence
  if (!props.loadGate) return
  try {
    if (configStore.cfgs.length === 0) await configStore.load()
    if (sequence !== loadSequence) return
    const result = await api.get(`/crew/${props.agent}/state`)
    if (sequence === loadSequence) {
      state.value = result; syncBindings(); await loadProject()
      const history = await api.get(`/crew/${props.agent}/trials`)
      if (sequence === loadSequence) trials.value = history
    }
    if (!projects.value.length) projects.value = (await api.get('/dramas?page_size=1000')).items
  } catch (e) { if (sequence === loadSequence) error.value = e.message }
}
watch(() => [props.agent, props.loadGate], () => {
  state.value = null
  selection.value = 0
  comparison.value = null
  trials.value = []
  error.value = ''
  void load()
}, { immediate: true })
async function saveBindings() {
  if (busy.value || !state.value?.draft) return
  busy.value = true
  error.value = ''
  const type = props.agent
  const revision = state.value.draft.revision
  const snapshot = { ...bindings }
  try {
    await api.put(`/crew/${type}/model-bindings`, { model_bindings: snapshot, expected_draft_revision: revision })
    if (type === props.agent) await load()
  } catch (e) { if (type === props.agent) error.value = e.message }
  finally { busy.value = false }
}
async function saveBudget() {
  if (busy.value || !state.value?.draft) return
  busy.value = true
  error.value = ''
  const type = props.agent
  try {
    await api.put(`/crew/${type}/budget`, { budget: budgetValue(), expected_draft_revision: state.value.draft.revision })
    if (type === props.agent) await load()
  } catch (e) { if (type === props.agent) error.value = e.message }
  finally { busy.value = false }
}
async function command(name) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  const type = props.agent
  const current = state.value
  try {
    await api.post(`/crew/${type}/${name}`, {
      expected_draft_revision: current?.draft?.revision || 0,
      draft_revision: current?.draft?.revision || 0,
      expected_generation: current?.head?.generation || 0,
      version_id: selection.value,
    })
    if (type === props.agent) await load()
  } catch (e) { if (type === props.agent) error.value = e.message }
  finally { busy.value = false }
}
</script>

<style scoped>
.crew-versions { padding: 12px 0; margin-bottom: 16px; border-block: 1px solid var(--border); }
.crew-status, .crew-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.crew-models { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; margin-top: 12px; }
.crew-models label { display: grid; gap: 4px; min-width: 190px; font-size: 12px; }
.crew-models select { max-width: 100%; }
.crew-status { margin-bottom: 10px; font-size: 12px; }
.crew-status [role=alert] { color: var(--error); }
.legacy-status { color: var(--warning, #c28324); flex-basis: 100%; }
.crew-actions select { width: auto; max-width: 100%; }
.trial-actions { margin-top: 12px; font-size: 12px; }
.diff-row, .profile-trials article { border-top: 1px solid var(--border); padding: 8px 0; overflow-wrap: anywhere; }
.diff-row pre { margin: 4px 0; }
.crew-versions { min-width: 0; }
.crew-actions label { display: grid; gap: 4px; max-width: 100%; }
.crew-versions button { white-space: normal; }
@media (max-width: 480px) { .crew-models label { min-width: 0; width: 100%; } }
details { margin-top: 10px; font-size: 12px; }
pre { max-height: 260px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
