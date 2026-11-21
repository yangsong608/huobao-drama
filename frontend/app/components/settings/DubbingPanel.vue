<template>
  <div class="settings-scroll">
    <div class="settings-head">
      <h2 class="settings-title">{{ t('settings.dubbing.title') }}</h2>
      <p class="settings-desc">{{ t('settings.dubbing.desc') }}</p>
    </div>

    <section class="card svc-group">
      <div class="svc-group-head">
        <div class="svc-group-heading">
          <span class="svc-group-title">{{ t('settings.dubbing.serviceTitle') }}</span>
          <div class="svc-group-sub">{{ t('settings.dubbing.serviceSub') }}</div>
        </div>
        <button class="btn btn-primary btn-sm ml-auto" @click="$emit('navigate', 'ai')">{{ t('settings.dubbing.manage') }}</button>
      </div>
      <div v-if="activeAudioCfgs.length" class="config-row">
        <div class="provider-badge" style="background:var(--accent-bg);color:var(--accent)"><Mic :size="15" /></div>
        <div class="config-main">
          <div class="config-line">
            <span class="config-name">{{ defaultAudioCfg?.name || t('common.serviceType.audio') }}</span>
            <span class="tag tag-success">{{ t('settings.dubbing.serviceActive', { n: activeAudioCfgs.length }) }}</span>
          </div>
          <div class="config-sub mono truncate">{{ defaultAudioCfg?.base_url || '—' }}</div>
          <div class="config-sub mono truncate">{{ defaultAudioModel || '—' }}</div>
        </div>
        <label class="config-switch" :title="t('settings.dubbing.enable')">
          <input type="checkbox" class="sr-only" :checked="dubbingEnabled" @change="toggleDubbing">
          <span class="switch" :class="{ on: dubbingEnabled }"></span>
        </label>
      </div>
      <div v-else class="config-row">
        <div class="provider-badge" style="background:var(--accent-bg);color:var(--accent)"><Mic :size="15" /></div>
        <div class="config-main">
          <div class="config-line"><span class="config-name">{{ t('settings.dubbing.serviceNone') }}</span></div>
          <div class="config-sub">{{ t('settings.dubbing.serviceNoneHint') }}</div>
        </div>
        <button class="btn btn-sm" @click="$emit('navigate', 'ai')">{{ t('settings.dubbing.configure') }}</button>
      </div>
      <p class="config-empty">{{ t('settings.dubbing.enableHint') }}</p>
    </section>

    <template v-if="dubbingDefaults">
      <section class="card svc-group">
        <div class="svc-group-head">
          <div class="svc-group-heading">
            <span class="svc-group-title">{{ t('settings.dubbing.voiceTitle') }}</span>
            <div class="svc-group-sub">{{ t('settings.dubbing.voiceSub') }}</div>
          </div>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.autoPrompt') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.autoPromptDesc') }}</div>
          </div>
          <label class="config-switch">
            <input type="checkbox" class="sr-only" :checked="dubbingDefaults.autoPromptVoices" @change="saveDubbing({ autoPromptVoices: $event.target.checked })">
            <span class="switch" :class="{ on: dubbingDefaults.autoPromptVoices }"></span>
          </label>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.autoPreview') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.autoPreviewDesc') }}</div>
          </div>
          <label class="config-switch">
            <input type="checkbox" class="sr-only" :checked="dubbingDefaults.autoPreviewVoices" @change="saveDubbing({ autoPreviewVoices: $event.target.checked })">
            <span class="switch" :class="{ on: dubbingDefaults.autoPreviewVoices }"></span>
          </label>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.autoDubNew') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.autoDubNewDesc') }}</div>
          </div>
          <label class="config-switch">
            <input type="checkbox" class="sr-only" :checked="dubbingDefaults.autoDubForNewEpisodes" @change="saveDubbing({ autoDubForNewEpisodes: $event.target.checked })">
            <span class="switch" :class="{ on: dubbingDefaults.autoDubForNewEpisodes }"></span>
          </label>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.videoAudio') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.videoAudioDesc') }}</div>
          </div>
          <div class="dub-select">
            <BaseSelect
              :model-value="dubbingDefaults.videoAudioModeForNewEpisodes"
              :options="videoAudioModeOptions"
              :searchable="false"
              @update:model-value="saveDubbing({ videoAudioModeForNewEpisodes: $event })"
            />
          </div>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.language') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.languageHint') }}</div>
          </div>
          <div class="lang-picker">
            <button
              v-for="l in voiceLanguageOptions"
              :key="l.value"
              type="button"
              :class="['lang-option', { on: dubbingDefaults.voiceLanguage === l.value }]"
              @click="saveDubbing({ voiceLanguage: l.value })"
            >{{ l.label }}</button>
          </div>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.speed') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.speedHint') }}</div>
          </div>
          <input
            class="dub-range"
            type="range"
            min="0.5"
            max="1.5"
            step="0.05"
            :value="dubbingDefaults.voiceSpeed"
            :disabled="dubbingSaving"
            @change="saveDubbing({ voiceSpeed: Number($event.target.value) })"
          >
          <span class="dub-value mono">{{ Number(dubbingDefaults.voiceSpeed).toFixed(2) }}×</span>
        </div>
      </section>

      <section class="card svc-group">
        <div class="svc-group-head">
          <div class="svc-group-heading">
            <span class="svc-group-title">{{ t('settings.dubbing.mixTitle') }}</span>
            <div class="svc-group-sub">{{ t('settings.dubbing.mixSub') }}</div>
          </div>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.originalAudio') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.originalAudioHint') }}</div>
          </div>
          <div class="lang-picker">
            <button
              v-for="o in originalAudioOptions"
              :key="o.value"
              type="button"
              :class="['lang-option', { on: dubbingDefaults.originalAudio === o.value }]"
              @click="saveDubbing({ originalAudio: o.value })"
            >{{ o.label }}</button>
          </div>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.ducking') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.duckingHint') }}</div>
          </div>
          <input
            class="dub-range"
            type="range"
            min="1"
            max="20"
            step="1"
            :value="dubbingDefaults.duckingRatio"
            :disabled="dubbingSaving"
            @change="saveDubbing({ duckingRatio: Number($event.target.value) })"
          >
          <span class="dub-value mono">{{ dubbingDefaults.duckingRatio }}</span>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.targetLufs') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.targetLufsHint') }}</div>
          </div>
          <input
            class="input dub-number"
            type="number"
            min="-30"
            max="-8"
            step="1"
            :value="dubbingDefaults.targetLufs"
            :disabled="dubbingSaving"
            @change="saveNumber('targetLufs', $event, -30, -8)"
          >
          <span class="dub-unit">LUFS</span>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.bgmVolume') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.bgmVolumeHint') }}</div>
          </div>
          <input
            class="dub-range"
            type="range"
            min="0"
            max="100"
            step="1"
            :value="Math.round(dubbingDefaults.bgmVolume * 100)"
            :disabled="dubbingSaving"
            @change="saveDubbing({ bgmVolume: Number($event.target.value) / 100 })"
          >
          <span class="dub-value mono">{{ Math.round(dubbingDefaults.bgmVolume * 100) }}%</span>
        </div>
      </section>

      <section class="card svc-group">
        <div class="svc-group-head">
          <div class="svc-group-heading">
            <span class="svc-group-title">{{ t('settings.dubbing.subtitleTitle') }}</span>
            <div class="svc-group-sub">{{ t('settings.dubbing.subtitleSub') }}</div>
          </div>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.subtitleMode') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.subtitleModeHint') }}</div>
          </div>
          <div class="lang-picker">
            <button
              v-for="o in subtitleModeOptions"
              :key="o.value"
              type="button"
              :class="['lang-option', { on: dubbingDefaults.subtitleMode === o.value }]"
              @click="saveDubbing({ subtitleMode: o.value })"
            >{{ o.label }}</button>
          </div>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.fontSize') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.fontSizeHint') }}</div>
          </div>
          <input
            class="input dub-number"
            type="number"
            min="16"
            max="120"
            step="1"
            :value="dubbingDefaults.subtitleFontSize ?? ''"
            :placeholder="t('settings.dubbing.auto')"
            :disabled="dubbingSaving"
            @change="saveNumber('subtitleFontSize', $event, 16, 120, true)"
          >
          <span class="dub-unit">px</span>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.margin') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.marginHint') }}</div>
          </div>
          <input
            class="input dub-number"
            type="number"
            min="0"
            max="600"
            step="1"
            :value="dubbingDefaults.subtitleMargin ?? ''"
            :placeholder="t('settings.dubbing.auto')"
            :disabled="dubbingSaving"
            @change="saveNumber('subtitleMargin', $event, 0, 600, true)"
          >
          <span class="dub-unit">px</span>
        </div>

        <div class="config-row">
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.dubbing.narratorPrefix') }}</span></div>
            <div class="config-sub">{{ t('settings.dubbing.narratorPrefixDesc') }}</div>
          </div>
          <label class="config-switch">
            <input type="checkbox" class="sr-only" :checked="dubbingDefaults.narratorPrefix" @change="saveDubbing({ narratorPrefix: $event.target.checked })">
            <span class="switch" :class="{ on: dubbingDefaults.narratorPrefix }"></span>
          </label>
        </div>
      </section>
    </template>
    <p v-else class="config-empty">{{ t('common.loading') }}</p>

    <section class="card svc-group">
      <div class="svc-group-head">
        <div class="svc-group-heading">
          <span class="svc-group-title">{{ t('settings.dubbing.queueTitle') }}</span>
          <div class="svc-group-sub">{{ t('settings.dubbing.queueSub') }}</div>
        </div>
        <button class="btn btn-sm ml-auto" @click="$emit('navigate', 'queue')">{{ t('settings.dubbing.queueOpen') }}</button>
      </div>
    </section>

    <section class="card svc-group">
      <div class="svc-group-head">
        <div class="svc-group-heading">
          <span class="svc-group-title">{{ t('settings.dubbing.bgmTitle') }}</span>
          <div class="svc-group-sub">{{ t('settings.dubbing.bgmSub', { n: bgmItems.length }) }}</div>
        </div>
        <button class="btn btn-sm ml-auto" :disabled="bgmLoading" @click="loadDubbingBgm">
          <RefreshCw :size="12" :class="{ 'animate-spin': bgmLoading }" /> {{ t('common.refresh') }}
        </button>
      </div>
      <div class="config-row">
        <div class="provider-badge style-badge"><Music :size="15" /></div>
        <div class="config-main">
          <div class="config-line"><span class="config-name">{{ t('settings.dubbing.bgmDir') }}</span></div>
          <div class="config-sub mono truncate">{{ bgmDir || '—' }}</div>
          <div class="config-sub">{{ t('settings.dubbing.bgmHint') }}</div>
        </div>
      </div>
      <div v-for="item in bgmItems" :key="item.name" class="config-row">
        <div class="provider-badge style-badge"><Music :size="14" /></div>
        <div class="config-main">
          <div class="config-line"><span class="config-name">{{ item.name }}</span></div>
          <div class="config-sub mono">{{ formatBytes(item.size) }}</div>
        </div>
        <button class="btn btn-danger btn-icon btn-sm" :title="t('common.delete')" @click="bgmToDelete = item"><Trash2 :size="13" /></button>
      </div>
      <p v-if="!bgmItems.length" class="config-empty">{{ t('settings.dubbing.bgmEmpty') }}</p>
    </section>
    </div>

    <ConfirmDialog
      :open="!!bgmToDelete"
      :title="t('settings.dubbing.bgmDeleteTitle')"
      :message="t('settings.dubbing.bgmDeleteMessage', { name: bgmToDelete?.name })"
      :loading="bgmDeleting"
      @confirm="confirmDeleteBgm"
      @cancel="bgmToDelete = null"
    />
</template>

<script setup>
// ===== 配音默认面板 =====
// 自 settings.vue 组件化迁出（计划点 6b）：挂载即自加载；
// 语音配置数据读 aiConfigs store（activeAudioCfgs/defaultAudioCfg/defaultAudioModel），
// cfgs 写操作仍在 AI 域（AiServiceSettings），本面板只读展示；
// 跳转 AI 服务 / 队列页签以 navigate 事件交回页内（tab 归属页内状态）
import { Mic, RefreshCw, Music, Trash2 } from 'lucide-vue-next'
import BaseSelect from '~/components/BaseSelect.vue'
import { useAiConfigsStore } from '~/stores/aiConfigs'
import { settingsAPI, dubbingAPI, bgmAPI } from '~/composables/useApi'
import { toast } from 'vue-sonner'
import { toastError } from '~/composables/useToast'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'

defineEmits(['navigate'])

const { t } = useI18n()
const { activeAudioCfgs, defaultAudioCfg, defaultAudioModel } = storeToRefs(useAiConfigsStore())

// ===== 配音默认（设置页「配音」） =====
const dubbingDefaults = ref(null)
const dubbingEnabled = ref(false)
const dubbingSaving = ref(false)
const bgmItems = ref([])
const bgmDir = ref('')
const bgmLoading = ref(false)
const bgmDeleting = ref(false)
const bgmToDelete = ref(null)

const voiceLanguageOptions = computed(() => [
  { label: t('settings.dubbing.languageAuto'), value: '' },
  { label: '中文', value: 'zh' },
  { label: 'English', value: 'en' },
  { label: '日本語', value: 'ja' },
  { label: '한국어', value: 'ko' },
])
const videoAudioModeOptions = computed(() => [
  { label: t('settings.dubbing.videoAudioAuto'), value: 'auto' },
  { label: t('settings.dubbing.videoAudioNative'), value: 'native' },
  { label: t('settings.dubbing.videoAudioAmbient'), value: 'ambient' },
  { label: t('settings.dubbing.videoAudioSilent'), value: 'silent' },
])
const originalAudioOptions = computed(() => [
  { label: t('workbench.duck'), value: 'duck' },
  { label: t('workbench.keep'), value: 'keep' },
  { label: t('workbench.mute'), value: 'mute' },
])
const subtitleModeOptions = computed(() => [
  { label: t('workbench.soft'), value: 'soft' },
  { label: t('workbench.burn'), value: 'burn' },
  { label: t('workbench.none'), value: 'none' },
])

async function loadDubbing() {
  try {
    const [res, status] = await Promise.all([
      settingsAPI.dubbing(),
      dubbingAPI.status().catch(() => null),
    ])
    dubbingDefaults.value = res.defaults
    dubbingEnabled.value = Boolean(status?.enabled)
    await loadDubbingBgm()
  } catch (e) {
    toastError(e)
  }
}

async function loadDubbingBgm() {
  bgmLoading.value = true
  try {
    const res = await bgmAPI.list()
    bgmItems.value = res?.items || []
    bgmDir.value = res?.dir || ''
  } catch (e) {
    toastError(e)
  } finally {
    bgmLoading.value = false
  }
}

async function saveDubbing(patch) {
  if (dubbingSaving.value) return
  dubbingSaving.value = true
  try {
    const res = await settingsAPI.saveDubbing(patch)
    dubbingDefaults.value = res.defaults
    toast.success(t('settings.dubbing.saved'))
  } catch (e) {
    toastError(e)
    await loadDubbing()
  } finally {
    dubbingSaving.value = false
  }
}

function saveNumber(field, event, min, max, nullable = false) {
  const raw = event.target.value
  if (nullable && String(raw).trim() === '') {
    saveDubbing({ [field]: null })
    return
  }
  const n = Number(raw)
  if (!Number.isFinite(n)) return
  saveDubbing({ [field]: Math.max(min, Math.min(max, Math.round(n))) })
}

async function toggleDubbing(event) {
  const enabled = Boolean(event.target.checked)
  try {
    await dubbingAPI.setEnabled(enabled)
    dubbingEnabled.value = enabled
    toast.success(t('common.saved'))
  } catch (e) {
    event.target.checked = !enabled
    toastError(e)
  }
}

async function confirmDeleteBgm() {
  if (!bgmToDelete.value) return
  bgmDeleting.value = true
  try {
    await bgmAPI.remove(bgmToDelete.value.name)
    bgmToDelete.value = null
    await loadDubbingBgm()
    toast.success(t('settings.dubbing.bgmDeleted'))
  } catch (e) {
    toastError(e)
  } finally {
    bgmDeleting.value = false
  }
}

// BGM 文件大小展示（StorageAboutSection 同款：页内通用助手按组件各自复制）
function formatBytes(n) {
  if (!Number.isFinite(n)) return '—'
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(0)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${n} B`
}

// 页签入口挂载即自加载（onMounted 深链直达配音页签时经页内委托桩触发）
onMounted(() => { void loadDubbing() })

defineExpose({ loadDubbing })
</script>

<style scoped>
/* 随组件迁出的设置页 scoped 样式：页内通用类在本组件内复制一份（子组件不继承父页 scope）；
   .btn/.card/.tag/.input 等全局类来自 assets/studio.css，无需复制 */

.settings-scroll { height: 100%; overflow-y: auto; padding: 20px 28px 48px; animation: fadeUp 0.3s var(--ease-out); }
.settings-scroll > .card + .card { margin-top: 14px; }
.settings-scroll > * { max-width: 1080px; margin-left: auto; margin-right: auto; }
.settings-head { margin-bottom: 20px; }
.settings-title { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
.settings-desc { font-size: 13px; color: var(--text-2); margin-top: 6px; }

/* ===== 内容语言选择器（配音语音语言/原声/字幕模式复用） ===== */
.lang-picker { display: flex; gap: 2px; padding: 3px; border-radius: var(--radius-pill); background: var(--overlay-track); }
.lang-option {
  min-height: 30px;
  padding: 0 14px;
  border: none;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-2);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: all 0.16s var(--ease-out);
  white-space: nowrap;
}
.lang-option:hover { color: var(--text-0); }
.lang-option.on { background: var(--seg-active-bg); color: var(--text-0); box-shadow: 0 1px 4px rgba(0,0,0,0.1); }
.lang-option:focus-visible { outline: none; box-shadow: 0 0 0 3.5px var(--button-focus); }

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

/* 配音默认 */
.dub-range { width: 150px; accent-color: var(--accent); }
.dub-select { width: 180px; flex: none; }
.dub-number { width: 90px; text-align: right; }
.dub-value { min-width: 48px; text-align: right; font-size: 12px; color: var(--text-2); }
.dub-unit { font-size: 11px; color: var(--text-3); }

@media (max-width: 900px) {
  .settings-scroll { padding: 16px; }
  .config-row { flex-wrap: wrap; }
}
</style>
