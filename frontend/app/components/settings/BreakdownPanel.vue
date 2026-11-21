<template>
  <div class="settings-scroll">
    <div class="settings-head">
      <h2 class="settings-title">{{ t('settings.breakdown.title') }}</h2>
      <p class="settings-desc">{{ t('settings.breakdown.subtitle') }}</p>
    </div>

    <section class="card svc-group v2-coverage-card">
      <div class="svc-group-head">
        <div class="svc-group-heading">
          <span class="svc-group-title">
            {{ t('storyboardV2.settings.title') }}
            <span class="tag">{{ t('storyboardV2.shadow') }}</span>
          </span>
          <div class="svc-group-sub">{{ t('storyboardV2.settings.subtitle') }}</div>
        </div>
        <span v-if="v2ConfigSaving || v2ProductionSaving" class="tag tag-accent ml-auto">{{ t('settings.breakdown.saving') }}</span>
      </div>
      <label class="v2-production-toggle">
        <input
          type="checkbox"
          :checked="v2Config.production_enabled"
          :disabled="v2ProductionSaving"
          @change="toggleV2Production($event.target.checked)"
        />
        <span>
          <strong>{{ t('storyboardV2.settings.productionTitle') }}</strong>
          <small>{{ t('storyboardV2.settings.productionHint') }}</small>
        </span>
      </label>
      <p v-if="v2ConfigLoading" class="config-empty"><Loader2 :size="14" class="animate-spin" /> {{ t('common.loading') }}</p>
      <p v-else-if="v2ConfigLoadFailed" class="config-empty">{{ t('storyboardV2.settings.loadFailed') }}</p>
      <template v-else>
        <div class="v2-preset-grid">
          <button
            v-for="preset in v2Config.presets"
            :key="preset.key"
            type="button"
            :class="['v2-preset-card', { active: preset.key === v2Config.active_preset_key }]"
            @click="selectV2Preset(preset.key)"
          >
            <span class="v2-preset-head">
              <strong>{{ preset.name }}</strong>
              <span v-if="preset.key === v2Config.active_preset_key" class="tag tag-accent">{{ t('storyboardV2.settings.active') }}</span>
            </span>
            <span class="v2-preset-desc">{{ preset.description }}</span>
            <span class="v2-preset-meta">{{ t('storyboardV2.settings.rhythmTarget', { n: preset.targetAverageSeconds }) }}</span>
          </button>
        </div>
        <div class="v2-checklist-head">
          <div>
            <strong>{{ t('storyboardV2.settings.checklistTitle') }}</strong>
            <p class="field-hint">{{ t('storyboardV2.settings.checklistHint') }}</p>
          </div>
          <button class="btn btn-sm" :disabled="v2ChecklistSaving" @click="saveV2Checklist">
            <Loader2 v-if="v2ChecklistSaving" :size="12" class="animate-spin" />
            {{ t('storyboardV2.settings.checklistSave') }}
          </button>
        </div>
        <div class="v2-checklist">
          <label v-for="item in v2ChecklistItems" :key="item.key" class="v2-checklist-item">
            <input type="checkbox" :checked="item.enabled" @change="toggleV2Checklist(item.key, $event.target.checked)" />
            <span>
              <strong>{{ item.label }}</strong>
              <small>{{ item.prompt }}</small>
            </span>
          </label>
        </div>
      </template>
    </section>

    <div class="breakdown-layout">
      <section class="card svc-group breakdown-list-card">
        <div class="svc-group-head">
          <div class="svc-group-heading">
            <span class="svc-group-title">{{ t('settings.breakdown.title') }}</span>
            <div class="svc-group-sub">{{ t('settings.breakdown.methodCount', { count: breakdownMethods.length }) }}</div>
          </div>
          <button class="btn btn-primary btn-sm ml-auto" @click="newBreakdownMethod">
            <Plus :size="13" /> {{ t('settings.breakdown.new') }}
          </button>
        </div>
        <div
          v-for="m in breakdownMethods"
          :key="m.key"
          :class="['breakdown-item', { active: m.key === breakdownEditingKey }]"
          role="button"
          tabindex="0"
          @click="selectBreakdownMethod(m)"
          @keydown.enter.prevent="selectBreakdownMethod(m)"
        >
          <div class="config-line">
            <span class="config-name">{{ m.name }}</span>
            <span class="tag" :class="{ 'tag-success': m.builtin }">{{ m.builtin ? t('settings.breakdown.builtin') : t('settings.breakdown.custom') }}</span>
            <span v-if="m.customized" class="tag tag-accent">{{ t('settings.breakdown.customized') }}</span>
          </div>
          <div class="config-sub truncate">{{ m.description || '—' }}</div>
          <div class="config-sub">{{ t('settings.breakdown.usage', { count: m.usage_count }) }}</div>
        </div>
        <p v-if="breakdownLoading && !breakdownMethods.length" class="config-empty">
          <Loader2 :size="14" class="animate-spin" /> {{ t('common.loading') }}
        </p>
        <p v-else-if="breakdownLoadFailed" class="config-empty">{{ t('settings.breakdown.loadFailed') }}</p>
        <p v-else-if="!breakdownMethods.length" class="config-empty">{{ t('settings.breakdown.empty') }}</p>
      </section>

      <section class="card svc-group breakdown-editor-card">
        <div class="svc-group-head">
          <div class="svc-group-heading">
            <span class="svc-group-title">{{ currentBreakdownMethod?.name || t('settings.breakdown.new') }}</span>
            <div v-if="currentBreakdownMethod" class="svc-group-sub">
              {{ currentBreakdownMethod.builtin ? t('settings.breakdown.builtin') : t('settings.breakdown.custom') }}
              · {{ t('settings.breakdown.usage', { count: currentBreakdownMethod.usage_count }) }}
            </div>
          </div>
          <span v-if="breakdownDirty" class="tag tag-accent ml-auto">{{ t('settings.breakdown.unsavedTag') }}</span>
        </div>

        <label class="field">
          <span class="field-label">{{ t('settings.breakdown.name') }} <span class="dim">{{ breakdownDraft.name.length }} / 60</span></span>
          <input v-model="breakdownDraft.name" class="input" maxlength="60" :placeholder="t('settings.breakdown.name')" />
        </label>
        <label class="field">
          <span class="field-label">{{ t('settings.breakdown.description') }}</span>
          <textarea v-model="breakdownDraft.description" class="textarea" rows="2" maxlength="500" />
        </label>
        <label class="field">
          <span class="field-label">{{ t('settings.breakdown.prompt') }} <span class="dim">{{ breakdownDraft.prompt.length }} / 20000</span></span>
          <textarea v-model="breakdownDraft.prompt" class="textarea" rows="8" maxlength="20000" :placeholder="t('settings.breakdown.promptHint')" />
          <span class="field-hint">{{ t('settings.breakdown.promptHint') }}</span>
        </label>
        <label class="field">
          <span class="field-label">{{ t('settings.breakdown.skill') }} <span class="dim">{{ breakdownDraft.skill.length }} / 40000</span></span>
          <textarea v-model="breakdownDraft.skill" class="textarea" rows="10" maxlength="40000" :placeholder="t('settings.breakdown.skillHint')" />
          <span class="field-hint">{{ t('settings.breakdown.skillHint') }}</span>
        </label>

        <p v-if="bothBreakdownTextsEmpty" class="breakdown-empty-hint">{{ t('settings.breakdown.bothEmptyHint') }}</p>

        <div class="breakdown-actions">
          <button class="btn btn-primary" :disabled="breakdownSaving || !breakdownDraft.name.trim()" @click="saveBreakdownMethod">
            <Loader2 v-if="breakdownSaving" :size="13" class="animate-spin" />
            {{ breakdownSaving ? t('settings.breakdown.saving') : t('settings.breakdown.save') }}
          </button>
          <button class="btn" :disabled="!breakdownEditingKey || breakdownSaving" @click="duplicateBreakdownMethod">{{ t('settings.breakdown.duplicate') }}</button>
          <button v-if="currentBreakdownMethod?.builtin" class="btn btn-ghost" :disabled="breakdownSaving" @click="resetBreakdownMethod">{{ t('settings.breakdown.reset') }}</button>
          <button v-if="currentBreakdownMethod && !currentBreakdownMethod.builtin" class="btn btn-danger" :disabled="breakdownSaving" @click="breakdownToDelete = currentBreakdownMethod">{{ t('settings.breakdown.delete') }}</button>
        </div>
      </section>
    </div>

    <ConfirmDialog
      :open="!!breakdownToDelete"
      :title="t('settings.breakdown.deleteTitle')"
      :message="`${t('settings.breakdown.deleteMessage', { name: breakdownToDelete?.name })} ${t('settings.breakdown.deleteUsage', { count: breakdownToDelete?.usage_count || 0 })}`"
      :loading="breakdownDeleting"
      @confirm="confirmDeleteBreakdownMethod"
      @cancel="breakdownToDelete = null"
    />
  </div>
</template>

<script setup>
// ===== 分镜拆分方案（V2 覆盖预设/验收清单 + 方案管理）：从 settings.vue 迁出（计划点 5） =====
// 只依赖 breakdownMethodAPI/storyboardV2API，无跨面板状态；挂载即自加载，
// 页签入口 watch（settings.vue 内 loadBreakdownMethods/loadV2Config 委托桩）语义保持不变。
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Loader2, Plus } from 'lucide-vue-next'
import ConfirmDialog from '~/components/ConfirmDialog.vue'
import { toastError } from '~/composables/useToast'
import { breakdownMethodAPI, storyboardV2API } from '~/composables/useApi'

const { t } = useI18n()

// ===== 分镜 V2 覆盖预设 / 验收清单 =====
const v2Config = ref({ active_preset_key: '', presets: [], review_checklist: { items: [], enabled: [] } })
const v2ConfigLoading = ref(false)
const v2ConfigLoadFailed = ref(false)
const v2ConfigSaving = ref(false)
const v2ChecklistSaving = ref(false)
const v2ProductionSaving = ref(false)
const v2ChecklistItems = computed(() => v2Config.value.review_checklist?.items || [])

async function loadV2Config() {
  v2ConfigLoading.value = true
  v2ConfigLoadFailed.value = false
  try {
    v2Config.value = await storyboardV2API.config()
  } catch (e) {
    v2ConfigLoadFailed.value = true
    toastError(e, { fallback: 'storyboardV2.settings.loadFailed' })
  } finally {
    v2ConfigLoading.value = false
  }
}

async function toggleV2Production(enabled) {
  if (v2ProductionSaving.value) return
  if (enabled && !window.confirm(t('storyboardV2.settings.productionConfirm'))) {
    await loadV2Config()
    return
  }
  v2ProductionSaving.value = true
  try {
    const result = await storyboardV2API.setProduction(enabled)
    v2Config.value.production_enabled = Boolean(result?.production_enabled)
    toast.success(t('storyboardV2.settings.productionSaved'))
  } catch (e) {
    toastError(e)
    await loadV2Config()
  } finally {
    v2ProductionSaving.value = false
  }
}

async function selectV2Preset(key) {
  if (!key || key === v2Config.value.active_preset_key || v2ConfigSaving.value) return
  v2ConfigSaving.value = true
  try {
    const data = await storyboardV2API.setActivePreset(key)
    v2Config.value = data
    toast.success(t('storyboardV2.settings.saved'))
  } catch (e) {
    toastError(e)
  } finally {
    v2ConfigSaving.value = false
  }
}

function toggleV2Checklist(key, checked) {
  const items = v2Config.value.review_checklist?.items || []
  const item = items.find(entry => entry.key === key)
  if (item) item.enabled = checked
  v2Config.value.review_checklist.enabled = items.filter(entry => entry.enabled).map(entry => entry.key)
}

async function saveV2Checklist() {
  if (v2ChecklistSaving.value) return
  v2ChecklistSaving.value = true
  try {
    const enabled = v2ChecklistItems.value.filter(item => item.enabled).map(item => item.key)
    const result = await storyboardV2API.saveReviewChecklist(enabled)
    v2Config.value.review_checklist = result
    toast.success(t('storyboardV2.settings.checklistSaved'))
  } catch (e) {
    toastError(e)
  } finally {
    v2ChecklistSaving.value = false
  }
}

// ===== 分镜拆分方案 =====
const breakdownMethods = ref([])
const breakdownLoading = ref(false)
const breakdownSaving = ref(false)
const breakdownDeleting = ref(false)
const breakdownLoadFailed = ref(false)
const breakdownEditingKey = ref('')
const breakdownToDelete = ref(null)
const BREAKDOWN_TEXT_FIELDS = ['name', 'description', 'prompt', 'skill']
function emptyBreakdownDraft() {
  return { key: '', name: '', description: '', prompt: '', skill: '' }
}
const breakdownDraft = ref(emptyBreakdownDraft())
const breakdownOriginal = ref(emptyBreakdownDraft())
const breakdownDirty = computed(() =>
  BREAKDOWN_TEXT_FIELDS.some(field => (breakdownDraft.value[field] || '') !== (breakdownOriginal.value[field] || '')),
)
const currentBreakdownMethod = computed(() =>
  breakdownMethods.value.find(item => item.key === breakdownEditingKey.value) || null,
)
const bothBreakdownTextsEmpty = computed(() =>
  !breakdownDraft.value.prompt.trim() && !breakdownDraft.value.skill.trim(),
)

function applyBreakdownMethod(method) {
  const next = {
    key: method?.key || '',
    name: method?.name || '',
    description: method?.description || '',
    prompt: method?.prompt || '',
    skill: method?.skill || '',
  }
  breakdownEditingKey.value = next.key
  breakdownDraft.value = next
  breakdownOriginal.value = { ...next }
}

async function loadBreakdownMethodDetail(key) {
  const method = await breakdownMethodAPI.get(key)
  applyBreakdownMethod(method)
}

async function loadBreakdownMethods(preferredKey = '') {
  breakdownLoading.value = true
  breakdownLoadFailed.value = false
  try {
    const data = await breakdownMethodAPI.list()
    breakdownMethods.value = Array.isArray(data?.list) ? data.list : []
    const target = [preferredKey, breakdownEditingKey.value, breakdownMethods.value[0]?.key]
      .find(key => key && breakdownMethods.value.some(item => item.key === key))
    if (target) {
      await loadBreakdownMethodDetail(target)
    } else {
      applyBreakdownMethod(null)
    }
  } catch (e) {
    breakdownLoadFailed.value = true
    toastError(e, { fallback: 'settings.breakdown.loadFailed' })
  } finally {
    breakdownLoading.value = false
  }
}

async function selectBreakdownMethod(method) {
  if (!method || method.key === breakdownEditingKey.value) return
  if (breakdownDirty.value && !window.confirm(t('settings.breakdown.unsaved'))) return
  try {
    await loadBreakdownMethodDetail(method.key)
  } catch (e) { toastError(e) }
}

function newBreakdownMethod() {
  if (breakdownDirty.value && !window.confirm(t('settings.breakdown.unsaved'))) return
  applyBreakdownMethod(null)
}

async function saveBreakdownMethod() {
  if (breakdownSaving.value) return
  const name = breakdownDraft.value.name.trim()
  if (!name) return
  breakdownSaving.value = true
  try {
    const payload = {
      name,
      description: breakdownDraft.value.description,
      prompt: breakdownDraft.value.prompt,
      skill: breakdownDraft.value.skill,
    }
    const saved = breakdownDraft.value.key
      ? await breakdownMethodAPI.update(breakdownDraft.value.key, payload)
      : await breakdownMethodAPI.create(payload)
    toast.success(t('settings.breakdown.saved'))
    await loadBreakdownMethods(saved?.key || breakdownDraft.value.key)
  } catch (e) {
    toastError(e)
  } finally {
    breakdownSaving.value = false
  }
}

async function resetBreakdownMethod() {
  const key = breakdownEditingKey.value
  if (!key) return
  if (!window.confirm(t('settings.breakdown.resetConfirm'))) return
  try {
    await breakdownMethodAPI.reset(key)
    await loadBreakdownMethods(key)
  } catch (e) { toastError(e) }
}

async function duplicateBreakdownMethod() {
  const key = breakdownEditingKey.value
  if (!key) return
  try {
    const copy = await breakdownMethodAPI.duplicate(key)
    await loadBreakdownMethods(copy?.key || key)
  } catch (e) { toastError(e) }
}

async function confirmDeleteBreakdownMethod() {
  const target = breakdownToDelete.value
  if (!target || breakdownDeleting.value) return
  breakdownDeleting.value = true
  try {
    await breakdownMethodAPI.del(target.key)
    breakdownToDelete.value = null
    toast.success(t('index.deleted'))
    await loadBreakdownMethods('standard')
  } catch (e) {
    toastError(e)
  } finally {
    breakdownDeleting.value = false
  }
}

onMounted(() => {
  loadBreakdownMethods()
  loadV2Config()
})

defineExpose({ loadBreakdownMethods, loadV2Config })
</script>

<style scoped>
/* 随组件迁出的设置页 scoped 样式：页内通用类在本组件内复制一份（子组件不继承父页 scope） */
.settings-head { margin-bottom: 20px; }
.settings-title { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
.settings-desc { font-size: 13px; color: var(--text-2); margin-top: 6px; }
.settings-scroll > .card + .card { margin-top: 14px; }
.settings-scroll > * { max-width: 1080px; margin-left: auto; margin-right: auto; }
.svc-group { overflow: hidden; }
.svc-group-head {
  display: flex; align-items: center; gap: 10px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--border);
}
.svc-group-heading { min-width: 0; }
.svc-group-title { font-size: 14px; font-weight: 700; color: var(--text-0); }
.svc-group-sub { font-size: 11.5px; color: var(--text-3); margin-top: 2px; }
.config-empty { font-size: 12px; color: var(--text-3); padding: 14px 20px; }
.config-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.config-name { font-size: 13.5px; font-weight: 650; color: var(--text-0); }
.config-sub { font-size: 11.5px; color: var(--text-3); }
.field { display: flex; flex-direction: column; gap: 5px; }
.field-label { font-size: 12px; font-weight: 550; color: var(--text-1); }
.field-hint { font-size: 11px; color: var(--text-3); margin-top: 2px; }

/* ===== 分镜拆分方案 ===== */
.breakdown-layout {
  display: grid;
  grid-template-columns: minmax(240px, 320px) minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}
.breakdown-list-card,
.breakdown-editor-card { margin-top: 0 !important; }
.breakdown-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}
.breakdown-item:first-of-type { margin-top: 0; }
.breakdown-item:hover { border-color: var(--accent); }
.breakdown-item.active { border-color: var(--accent); background: var(--accent-bg); }
.breakdown-editor-card .field { margin-top: 14px; }

.v2-coverage-card { margin-bottom: 16px; }
.v2-preset-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
.v2-preset-card {
  display: flex; flex-direction: column; gap: 6px; text-align: left;
  padding: 12px; border: 1px solid var(--border); border-radius: 10px;
  background: var(--surface-2); color: var(--text-1); cursor: pointer;
}
.v2-preset-card:hover { border-color: var(--accent); }
.v2-preset-card.active { border-color: var(--accent); background: var(--accent-bg); }
.v2-preset-head { display: flex; align-items: center; gap: 8px; justify-content: space-between; }
.v2-preset-desc { color: var(--text-2); font-size: 12px; line-height: 1.55; }
.v2-preset-meta { color: var(--text-3); font-size: 11px; }
.v2-production-toggle { display: flex; align-items: flex-start; gap: 9px; margin-top: 16px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-2); }
.v2-production-toggle input { margin-top: 3px; }
.v2-production-toggle span { display: flex; flex-direction: column; gap: 3px; }
.v2-production-toggle strong { font-size: 12px; }
.v2-production-toggle small { color: var(--text-2); font-size: 11.5px; line-height: 1.5; }
.v2-checklist-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-top: 18px; }
.v2-checklist-head .field-hint { margin: 4px 0 0; }
.v2-checklist { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 8px; margin-top: 10px; }
.v2-checklist-item {
  display: flex; align-items: flex-start; gap: 8px; padding: 9px 10px;
  border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2);
}
.v2-checklist-item input { margin-top: 3px; }
.v2-checklist-item span { display: flex; flex-direction: column; gap: 3px; }
.v2-checklist-item strong { font-size: 12px; }
.v2-checklist-item small { color: var(--text-2); font-size: 11.5px; line-height: 1.5; }
.breakdown-empty-hint {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--accent-bg);
  color: var(--accent);
  font-size: 12px;
}
.breakdown-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
}
@media (max-width: 900px) {
  .breakdown-layout { grid-template-columns: 1fr; }
}
</style>
