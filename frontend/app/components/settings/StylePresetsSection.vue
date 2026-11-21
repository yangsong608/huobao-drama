<template>
  <div class="settings-scroll">
    <div class="settings-head">
      <h2 class="settings-title">{{ t('settings.styles.title') }}</h2>
      <p class="settings-desc">{{ t('settings.styles.desc') }}</p>
    </div>
    <section class="card svc-group">
      <div class="svc-group-head">
        <div class="svc-group-heading">
          <span class="svc-group-title">{{ t('settings.styles.allTitle') }}</span>
          <div class="svc-group-sub">{{ t('settings.styles.count', { active: stylePresets.filter(p => p.is_active).length, total: stylePresets.length }) }}</div>
        </div>
        <button class="btn btn-ghost btn-sm ml-auto" @click="startStyleFromImages"><Sparkles :size="13" /> {{ t('settings.styles.fromImages') }}</button>
        <button class="btn btn-ghost btn-sm" @click="startAddStyle"><Plus :size="13" /> {{ t('common.add') }}</button>
      </div>
      <div v-for="p in stylePresets" :key="p.id" class="config-row">
        <div class="provider-badge style-badge"><Palette :size="15" /></div>
        <div class="config-main">
          <div class="config-line">
            <span class="config-name">{{ p.name }}</span>
            <span class="tag mono">{{ p.value }}</span>
            <span v-if="!p.is_active" class="tag">{{ t('settings.common.disabled') }}</span>
          </div>
          <div class="config-sub mono truncate">{{ p.prompt }}</div>
          <div v-if="p.description" class="config-sub truncate">{{ p.description }}</div>
        </div>
        <label class="config-switch">
          <input type="checkbox" class="sr-only" :checked="p.is_active" @change="toggleStyle(p)">
          <span class="switch" :class="{ on: p.is_active }"></span>
        </label>
        <button class="btn btn-ghost btn-icon btn-sm" @click="startEditStyle(p)"><Pencil :size="13" /></button>
        <button class="btn btn-danger btn-icon btn-sm" @click="styleToDelete = p"><Trash2 :size="13" /></button>
      </div>
      <p v-if="!stylePresets.length" class="config-empty">{{ t('settings.styles.empty') }}</p>
    </section>
  </div>

  <!-- Style Preset Dialog -->
  <div v-if="styleDialog" class="overlay" @click.self="styleDialog = false">
    <form class="dialog config-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-style-title" @submit.prevent="saveStyle" @keydown="onSettingsDialogKeydown">
      <div class="dialog-head">
        <div>
          <div class="dialog-title" id="settings-style-title">{{ styleEditId ? t('settings.styleDialog.editTitle') : t('settings.styleDialog.addTitle') }}</div>
          <div class="dialog-sub">{{ t('settings.styleDialog.sub') }}</div>
        </div>
        <span class="tag tag-accent ml-auto"><Palette :size="12" /> {{ t('settings.styleDialog.tag') }}</span>
      </div>
      <div class="dialog-body config-dialog-body">
        <label class="field">
          <span class="field-label">{{ t('settings.styleDialog.name') }} <span class="required">*</span></span>
          <input v-model="styleForm.name" class="input" :placeholder="t('settings.styleDialog.namePlaceholder')" />
        </label>
        <label class="field">
          <span class="field-label">{{ t('settings.styleDialog.key') }} <span class="required">*</span></span>
          <input v-model="styleForm.value" class="input mono" :placeholder="t('settings.styleDialog.keyPlaceholder')" :disabled="!!styleEditId" />
          <span class="field-hint">{{ t('settings.styleDialog.keyHint') }}</span>
        </label>
        <label class="field">
          <span class="field-label">{{ t('settings.styleDialog.prompt') }} <span class="required">*</span></span>
          <textarea v-model="styleForm.prompt" class="textarea" rows="3" :placeholder="t('settings.styleDialog.promptPlaceholder')"></textarea>
        </label>
        <label class="field">
          <span class="field-label">{{ t('settings.styleDialog.description') }}</span>
          <input v-model="styleForm.description" class="input" :placeholder="t('settings.styleDialog.descPlaceholder')" />
        </label>
        <label class="field">
          <span class="field-label">{{ t('settings.styleDialog.sort') }}</span>
          <input v-model.number="styleForm.sort_order" class="input" type="number" min="0" max="999" />
        </label>
      </div>
      <div class="dialog-foot">
        <button type="button" class="btn" @click="styleDialog = false">{{ t('common.cancel') }}</button>
        <button type="submit" class="btn btn-primary">{{ t('common.save') }}</button>
      </div>
    </form>
  </div>
  <!-- 从参考图生成风格 -->
  <div v-if="styleRefDialog" class="overlay" @click.self="styleRefDialog = false">
    <div class="dialog config-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-style-ref-title" @keydown="onSettingsDialogKeydown">
      <div class="dialog-head">
        <div>
          <div class="dialog-title" id="settings-style-ref-title">{{ t('settings.styleRef.title') }}</div>
          <div class="dialog-sub">{{ t('settings.styleRef.sub') }}</div>
        </div>
        <span class="tag tag-accent ml-auto"><Sparkles :size="12" /> {{ t('settings.styleRef.tag') }}</span>
      </div>
      <div class="dialog-body config-dialog-body">
        <div class="style-ref-grid">
          <div v-for="(item, index) in styleRefImages" :key="item.path" class="style-ref-item">
            <img :src="item.url" alt="" />
            <button type="button" class="style-ref-remove" @click="removeStyleRefImage(index)"><X :size="10" /></button>
          </div>
          <button
            v-if="styleRefImages.length < 4"
            type="button"
            class="style-ref-add"
            :disabled="styleRefUploading"
            @click="pickStyleRefImages"
          >
            <Loader2 v-if="styleRefUploading" :size="15" class="animate-spin" />
            <Plus v-else :size="16" />
          </button>
        </div>
        <label v-if="styleRefTextOptions.length" class="field">
          <span class="field-label">{{ t('settings.styleRef.model') }}</span>
          <BaseSelect v-model="styleRefConfigId" :options="styleRefTextOptions" :placeholder="t('settings.styleRef.modelPlaceholder')" />
        </label>
        <p class="field-hint">{{ t('settings.styleRef.hint') }}</p>
      </div>
      <div class="dialog-foot">
        <button class="btn" @click="styleRefDialog = false">{{ t('common.cancel') }}</button>
        <button class="btn btn-primary" :disabled="styleRefAnalyzing || !styleRefImages.length" @click="analyzeStyleImages">
          <Loader2 v-if="styleRefAnalyzing" :size="12" class="animate-spin" />
          {{ styleRefAnalyzing ? t('settings.styleRef.analyzing') : t('settings.styleRef.analyze') }}
        </button>
      </div>
    </div>
  </div>

  <ConfirmDialog
    :open="!!styleToDelete"
    :title="t('settings.styleDelete.title')"
    :message="t('settings.styleDelete.message', { name: styleToDelete?.name })"
    :loading="deletingStyle"
    @confirm="confirmDelStyle"
    @cancel="styleToDelete = null"
  />
</template>

<script setup>
// ===== 风格预设面板（预设列表 / 预设弹窗 / 参考图提炼） =====
// 自 settings.vue 组件化迁出（计划点 6b）：挂载即自加载；
// 两个弹窗开关由页内持有（closeSettingsDialogs 访客返回层需要），经 v-model 双向同步；
// 参考图提炼的文本配置选项读 aiConfigs store（styleRefTextOptions）
import { Sparkles, Plus, Palette, Pencil, Trash2, X, Loader2 } from 'lucide-vue-next'
import BaseSelect from '~/components/BaseSelect.vue'
import { useAiConfigsStore } from '~/stores/aiConfigs'
import { stylePresetAPI, uploadAPI } from '~/composables/useApi'
import { toast } from 'vue-sonner'
import { toastError } from '~/composables/useToast'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'

const props = defineProps({
  /** 预设编辑弹窗开关（页内持有，双向同步） */
  editOpen: { type: Boolean, default: false },
  /** 参考图提炼弹窗开关（页内持有，双向同步） */
  refOpen: { type: Boolean, default: false },
})
const emit = defineEmits(['update:editOpen', 'update:refOpen'])
// 弹窗开关的页内持有态：可写 computed 转发为 update 事件，模板与处理函数沿用原名
const styleDialog = computed({
  get: () => props.editOpen,
  set: v => emit('update:editOpen', v),
})
const styleRefDialog = computed({
  get: () => props.refOpen,
  set: v => emit('update:refOpen', v),
})

const { t, locale } = useI18n()
// 弹窗键盘导航（Tab 陷阱等）由页内 useDialogA11y 持有，经 provide 注入到各迁出面板
const onSettingsDialogKeydown = inject('settingsDialogKeydown')
const { styleRefTextOptions } = storeToRefs(useAiConfigsStore())

// ===== Style Presets =====
const stylePresets = ref([])
const styleEditId = ref(null)
const styleForm = reactive({ name: '', value: '', prompt: '', description: '', sort_order: 0 })

async function loadStylePresets() {
  try { stylePresets.value = await stylePresetAPI.list(true) } catch (e) { toastError(e) }
}

async function toggleStyle(p) {
  try {
    await stylePresetAPI.update(p.id, { is_active: !p.is_active })
    loadStylePresets()
  } catch (e) { toastError(e) }
}

const styleToDelete = ref(null)
const deletingStyle = ref(false)

async function confirmDelStyle() {
  const p = styleToDelete.value
  if (!p) return
  try {
    deletingStyle.value = true
    await stylePresetAPI.del(p.id)
    styleToDelete.value = null
    toast.success(t('index.deleted'))
    loadStylePresets()
  } catch (e) {
    toastError(e)
  } finally {
    deletingStyle.value = false
  }
}

function startAddStyle() {
  styleEditId.value = null
  Object.assign(styleForm, {
    name: '', value: '', prompt: '', description: '',
    sort_order: (stylePresets.value.at(-1)?.sort_order ?? 0) + 1,
  })
  styleDialog.value = true
}

function startEditStyle(p) {
  styleEditId.value = p.id
  Object.assign(styleForm, {
    name: p.name,
    value: p.value,
    prompt: p.prompt,
    description: p.description || '',
    sort_order: p.sort_order ?? 0,
  })
  styleDialog.value = true
}

async function saveStyle() {
  if (!styleForm.name?.trim() || !styleForm.prompt?.trim() || (!styleEditId.value && !styleForm.value?.trim())) {
    toast.warning(t('settings.styleDialog.required'))
    return
  }
  try {
    if (styleEditId.value) {
      await stylePresetAPI.update(styleEditId.value, {
        name: styleForm.name,
        prompt: styleForm.prompt,
        description: styleForm.description,
        sort_order: styleForm.sort_order,
      })
    } else {
      await stylePresetAPI.create({ ...styleForm })
    }
    styleDialog.value = false
    toast.success(t('common.saved'))
    loadStylePresets()
  } catch (e) { toastError(e) }
}

// ===== 从参考图生成风格 =====
const styleRefImages = ref([])
const styleRefUploading = ref(false)
const styleRefAnalyzing = ref(false)
const styleRefConfigId = ref(null)

function startStyleFromImages() {
  styleRefImages.value = []
  styleRefConfigId.value = null
  styleRefDialog.value = true
}

function pickStyleRefImages() {
  if (styleRefUploading.value) return
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp'
  input.multiple = true
  input.onchange = async () => {
    const files = Array.from(input.files || []).slice(0, 4 - styleRefImages.value.length)
    if (!files.length) return
    styleRefUploading.value = true
    try {
      for (const file of files) {
        try {
          const res = await uploadAPI.image(file)
          styleRefImages.value.push({ path: res.path, url: res.url })
        } catch (error) { toastError(error) }
      }
    } finally {
      styleRefUploading.value = false
    }
  }
  input.click()
}

function removeStyleRefImage(index) { styleRefImages.value.splice(index, 1) }

async function analyzeStyleImages() {
  if (styleRefAnalyzing.value || !styleRefImages.value.length) return
  styleRefAnalyzing.value = true
  try {
    const res = await stylePresetAPI.analyze({
      images: styleRefImages.value.map(item => item.path),
      config_id: styleRefConfigId.value ? Number(styleRefConfigId.value) : undefined,
      language: locale.value,
    })
    toast.success(t('settings.styleRef.done', { name: res?.preset?.name || '' }))
    styleRefDialog.value = false
    await loadStylePresets()
  } catch (error) {
    toastError(error, { fallback: 'settings.styleRef.failed' })
  } finally {
    styleRefAnalyzing.value = false
  }
}

// 页签入口挂载即自加载；onMounted 首位 loadStylePresets() 委托桩在深链直达时仍生效
onMounted(() => { void loadStylePresets() })

defineExpose({ loadStylePresets })
</script>

<style scoped>
/* 随组件迁出的设置页 scoped 样式：页内通用类在本组件内复制一份（子组件不继承父页 scope）；
   .btn/.card/.dialog/.overlay/.tag 等全局类来自 assets/studio.css，无需复制 */

.settings-scroll { height: 100%; overflow-y: auto; padding: 20px 28px 48px; animation: fadeUp 0.3s var(--ease-out); }
.settings-scroll > .card + .card { margin-top: 14px; }
.settings-scroll > * { max-width: 1080px; margin-left: auto; margin-right: auto; }
.settings-head { margin-bottom: 20px; }
.settings-title { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
.settings-desc { font-size: 13px; color: var(--text-2); margin-top: 6px; }

/* ===== 风格参考图 ===== */
.style-ref-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.style-ref-item { position: relative; width: 84px; height: 84px; border-radius: var(--radius); overflow: hidden; border: 1px solid var(--border); }
.style-ref-item img { width: 100%; height: 100%; object-fit: cover; display: block; }
.style-ref-remove {
  position: absolute; top: 3px; right: 3px;
  display: flex; align-items: center; justify-content: center;
  width: 18px; height: 18px; border-radius: 50%;
  border: none; cursor: pointer;
  background: rgba(0, 0, 0, 0.55); color: #fff;
}
.style-ref-add {
  width: 84px; height: 84px;
  display: flex; align-items: center; justify-content: center;
  border: 1px dashed var(--border-strong); border-radius: var(--radius);
  background: var(--bg-input); color: var(--text-2); cursor: pointer;
}
.style-ref-add:hover { border-color: var(--accent); color: var(--accent); }

/* 按服务类型分组的配置卡 */
.svc-group { overflow: hidden; }
.svc-group-head {
  display: flex; align-items: center; gap: 10px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--border);
}
.svc-group-heading { min-width: 0; }
.svc-group-title { font-size: 14px; font-weight: 700; color: var(--text-0); }
.svc-group-sub { font-size: 11.5px; color: var(--text-3); margin-top: 2px; }
.config-row { display: flex; align-items: center; gap: 12px; padding: 12px 20px; }
.config-row + .config-row { border-top: 1px solid var(--border); }
.provider-badge {
  width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  font-weight: 700; font-size: 14px; color: var(--on-accent);
  background: var(--accent);
  box-shadow: 0 1px 4px rgba(0,0,0,0.12);
}
.config-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.config-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.config-name { font-size: 13.5px; font-weight: 650; color: var(--text-0); }
.config-sub { font-size: 11.5px; color: var(--text-3); }
.config-empty { font-size: 12px; color: var(--text-3); padding: 14px 20px; }
.config-switch { display: inline-flex; flex-shrink: 0; cursor: pointer; }
.config-switch input:focus-visible + .switch { box-shadow: 0 0 0 3.5px var(--button-focus); }

/* Shared */
.field { display: flex; flex-direction: column; gap: 5px; }
.field-label { font-size: 12px; font-weight: 550; color: var(--text-1); }
.field-hint { font-size: 11px; color: var(--text-3); margin-top: 2px; }
.required { color: var(--error); }

/* Dialogs */
.config-dialog { width: min(720px, calc(100vw - 40px)); }
.config-dialog-body { display: flex; flex-direction: column; gap: 14px; }
.dialog-sub { margin-top: 4px; font-size: 12px; color: var(--text-2); }

@media (max-width: 900px) {
  .settings-scroll { padding: 16px; }
  .config-row { flex-wrap: wrap; }
  .config-dialog {
    width: calc(100vw - 32px);
    max-height: calc(var(--app-vvh, 100dvh) - var(--safe-top, 0px) - var(--safe-bottom, 0px) - 24px);
  }
}
</style>
