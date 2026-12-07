<template>
  <div class="settings-scroll">
    <template v-if="section === 'storage'">
      <div class="settings-head">
        <h2 class="settings-title">{{ t('settings.storage.title') }}</h2>
        <p class="settings-desc">{{ t('settings.storage.desc') }}</p>
      </div>
      <section class="card svc-group">
        <div class="svc-group-head">
          <div class="svc-group-heading">
            <span class="svc-group-title">{{ t('settings.storage.currentDir') }}</span>
            <div v-if="storageInfo?.computedAt" class="svc-group-sub">{{ t('settings.storage.computedAt', { time: new Date(storageInfo.computedAt).toLocaleString() }) }}</div>
          </div>
          <button v-if="isDesktopMode" class="btn btn-primary btn-sm ml-auto" :disabled="migrating" @click="pickTarget">
            <HardDrive :size="13" /> {{ t('settings.storage.changeLocation') }}
          </button>
        </div>
        <div class="config-row">
          <div class="provider-badge style-badge"><HardDrive :size="15" /></div>
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.storage.dataDir') }}</span><span class="tag mono">{{ storageInfo?.mode === 'desktop' ? t('settings.storage.desktopMode') : t('settings.storage.serverMode') }}</span></div>
            <div class="config-sub mono truncate">{{ storageInfo?.dataDir || t('common.loading') }}</div>
            <div class="config-sub mono truncate">{{ storageInfo?.sqlitePath || '' }}</div>
          </div>
        </div>
        <div v-if="storageInfo?.usage" class="config-row">
          <div class="provider-badge style-badge"><Database :size="15" /></div>
          <div class="config-main">
            <div class="config-line">
              <span class="config-name">{{ t('settings.storage.totalUsage', { size: formatBytes(storageInfo.usage.total) }) }}</span>
              <span v-if="storageInfo.usageStale" class="tag">{{ t('settings.storage.counting') }}</span>
            </div>
            <div class="storage-breakdown">
              <span class="tag mono">{{ t('settings.storage.breakdown.db') }} {{ formatBytes(storageInfo.usage.db) }}</span>
              <span class="tag mono">{{ t('settings.storage.breakdown.images') }} {{ formatBytes(storageInfo.usage.images) }}</span>
              <span class="tag mono">{{ t('settings.storage.breakdown.videos') }} {{ formatBytes(storageInfo.usage.videos) }}</span>
              <span class="tag mono">{{ t('settings.storage.breakdown.merged') }} {{ formatBytes(storageInfo.usage.merged) }}</span>
              <span class="tag mono">{{ t('settings.storage.breakdown.uploads') }} {{ formatBytes(storageInfo.usage.uploads) }}</span>
              <span v-if="storageInfo.usage.temp" class="tag mono">{{ t('settings.storage.breakdown.temp') }} {{ formatBytes(storageInfo.usage.temp) }}</span>
              <span v-if="storageInfo.usage.other" class="tag mono">{{ t('settings.storage.breakdown.other') }} {{ formatBytes(storageInfo.usage.other) }}</span>
            </div>
            <div v-if="storageInfo.freeBytes != null" class="config-sub">{{ t('settings.storage.diskFree', { size: formatBytes(storageInfo.freeBytes) }) }}</div>
          </div>
        </div>
        <p class="config-empty">{{ t('settings.storage.note') }}</p>
        <p v-if="!isDesktopMode" class="config-empty">{{ t('settings.storage.serverNote') }}</p>
      </section>
      <SettingsSnapshot v-if="!isGuest" />
    </template>
    <template v-else>
      <div class="settings-head">
        <h2 class="settings-title">{{ t('settings.about.title') }}</h2>
        <p class="settings-desc">{{ t('settings.about.desc') }}</p>
      </div>
      <section v-if="!isGuest" class="card svc-group">
        <div class="svc-group-head">
          <div class="svc-group-heading">
            <span class="svc-group-title">{{ t('settings.about.currentVersion', { v: updateState?.currentVersion || '…' }) }}</span>
            <div v-if="updateState?.latestVersion" class="svc-group-sub">{{ t('settings.about.latestVersion', { v: updateState.latestVersion }) }}</div>
          </div>
          <button class="btn btn-primary btn-sm ml-auto" :disabled="updateChecking" @click="checkUpdate">
            <Loader2 v-if="updateChecking" :size="13" class="animate-spin" />
            <RefreshCw v-else :size="13" />
            {{ t('settings.about.check') }}
          </button>
        </div>

        <div v-if="updateState?.status === 'up-to-date'" class="config-row">
          <div class="provider-badge style-badge"><Check :size="15" /></div>
          <div class="config-main"><div class="config-line"><span class="config-name">{{ t('settings.about.upToDate') }}</span></div></div>
        </div>
        <div v-else-if="updateState?.status === 'available' || updateState?.status === 'downloading'" class="config-row">
          <div class="provider-badge style-badge"><Sparkles :size="15" /></div>
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.about.found', { v: updateState.latestVersion }) }}</span></div>
            <div v-if="updateState.notes" class="config-sub">{{ updateState.notes }}</div>
            <div v-if="updateState.status === 'downloading' || updateDownloading" class="update-bar">
              <div class="update-bar-fill" :style="{ width: `${updateProgress}%` }"></div>
            </div>
            <!-- 服务器手动模式：无 Watchtower，给出更新命令 -->
            <div v-if="!desktopBridge && serverUpdateMode === 'manual'" class="config-sub">
              {{ t('settings.about.serverManualHint') }} <span class="mono">docker compose pull && docker compose up -d</span>
            </div>
          </div>
          <!-- 桌面版：下载更新包 -->
          <button v-if="desktopBridge" class="btn btn-primary btn-sm" :disabled="updateDownloading" @click="downloadUpdate">
            <Loader2 v-if="updateDownloading" :size="13" class="animate-spin" />
            <Download v-else :size="13" />
            {{ updateDownloading ? t('settings.about.downloading', { p: updateProgress }) : t('settings.about.download') }}
          </button>
          <!-- 服务器 + Watchtower：一键触发拉镜像重建 -->
          <button v-else-if="serverUpdateMode === 'watchtower'" class="btn btn-primary btn-sm" :disabled="updateApplying" @click="applyUpdate">
            <Loader2 v-if="updateApplying" :size="13" class="animate-spin" />
            <Download v-else :size="13" />
            {{ t('settings.about.serverApply') }}
          </button>
        </div>
        <div v-else-if="updateState?.status === 'downloaded'" class="config-row">
          <div class="provider-badge style-badge"><Download :size="15" /></div>
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.about.ready') }}</span></div>
            <div class="config-sub">{{ t('settings.about.readyDesc') }}</div>
          </div>
          <button class="btn btn-primary btn-sm" :disabled="updateApplying" @click="applyUpdate">
            <Loader2 v-if="updateApplying" :size="13" class="animate-spin" />
            {{ t('settings.about.restartInstall') }}
          </button>
        </div>
        <div v-else-if="updateState?.status === 'error'" class="config-row">
          <div class="provider-badge style-badge"><RefreshCw :size="15" /></div>
          <div class="config-main">
            <div class="config-line"><span class="config-name">{{ t('settings.about.checkFailed') }}</span></div>
            <div class="config-sub">{{ updateState.error }}</div>
          </div>
          <button class="btn btn-ghost btn-sm" @click="checkUpdate">{{ t('settings.about.retry') }}</button>
        </div>
        <p v-else class="config-empty">{{ t('settings.about.empty') }}</p>
      </section>
      <p v-if="desktopBridge" class="config-empty">{{ t('settings.about.note') }}</p>
      <p v-else class="config-empty">{{ t('settings.about.serverNote') }}</p>
    </template>
  </div>
</template>

<script setup>
// ===== 存储位置 / 关于更新：从 settings.vue 迁出（计划点 5） =====
// 一份组件、两个实例（section="storage" / "about"）：存储面板只读展示 + 触发迁移
// （迁移状态与 usagePoll 留在设置页，经 props/emit 互通）；关于面板自持应用内更新逻辑。
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Check, Database, Download, HardDrive, Loader2, RefreshCw, Sparkles } from 'lucide-vue-next'
import { serverUpdateAPI } from '~/composables/useApi'
import { toastError } from '~/composables/useToast'
import { useDesktopBridge } from '~/composables/useDesktopBridge'
import { useRemoteRole } from '~/composables/useRemoteGuest'
import SettingsSnapshot from './SettingsSnapshot.vue'

const props = defineProps({
  section: { type: String, default: 'storage' },
  storageInfo: { type: Object, default: null },
  migrating: { type: Boolean, default: false },
})
const emit = defineEmits(['pick'])

const { t } = useI18n()
const desktopBridge = useDesktopBridge()
const remoteRole = useRemoteRole()
const isGuest = computed(() => remoteRole.role === 'guest')
const isDesktopMode = computed(() => props.storageInfo?.mode === 'desktop' && !!desktopBridge)

// 存储面板的「更换位置」按钮：页内沿用 pickTarget 命名，动作经 emit 交给设置页
// （迁移状态机 migrateDialog/pickTarget/startMigrate 留在 settings.vue）
function pickTarget() {
  emit('pick')
}

// ===== 应用内更新（桌面版走 Electron 桥；服务器/Docker 走后端 server-update 路由） =====
const updateState = ref(null)
const updateChecking = ref(false)
const updateDownloading = ref(false)
const updateProgress = ref(0)
const updateApplying = ref(false)
const serverUpdateMode = ref('manual') // 'watchtower' | 'manual'，仅服务器模式有意义

async function refreshUpdateState() {
  try {
    if (desktopBridge) {
      updateState.value = await desktopBridge.getUpdateState()
    } else {
      const s = await serverUpdateAPI.state()
      serverUpdateMode.value = s.updateMode || 'manual'
      updateState.value = s
    }
  } catch { /* 静默 */ }
}

async function checkUpdate() {
  updateChecking.value = true
  try {
    if (desktopBridge) {
      updateState.value = await desktopBridge.checkUpdate()
    } else {
      const s = await serverUpdateAPI.check()
      serverUpdateMode.value = s.updateMode || 'manual'
      updateState.value = s
    }
    if (updateState.value?.status === 'up-to-date') toast.success(t('settings.about.upToDate'))
  } catch (e) {
    toastError(e, { fallback: 'settings.about.checkFailedToast' })
    refreshUpdateState()
  } finally { updateChecking.value = false }
}

async function downloadUpdate() {
  if (!desktopBridge) return
  updateDownloading.value = true
  updateProgress.value = 0
  const unProgress = desktopBridge.onUpdateProgress((p) => { updateProgress.value = p })
  try {
    updateState.value = await desktopBridge.downloadUpdate()
    toast.success(t('settings.about.downloadDone'))
  } catch (e) {
    toastError(e, { fallback: 'settings.about.downloadFailed' })
    refreshUpdateState()
  } finally {
    unProgress()
    updateDownloading.value = false
  }
}

async function applyUpdate() {
  updateApplying.value = true
  try {
    if (desktopBridge) {
      await desktopBridge.applyUpdate()
      // 成功路径：应用退出并由更新后的版本接管，不会走到这里
    } else {
      await serverUpdateAPI.apply()
      // Watchtower 异步拉镜像重建容器，本进程随后被替换
      toast.success(t('settings.about.serverApplyStarted'), { duration: 8000 })
      updateApplying.value = false
    }
  } catch (e) {
    updateApplying.value = false
    toastError(e, { fallback: desktopBridge ? 'settings.about.installFailed' : 'settings.about.serverApplyFailed' })
    refreshUpdateState()  // 桌面端 apply 失败会把具体原因写进 updateState.error，刷新显示在错误行
  }
}

function formatBytes(n) {
  if (!Number.isFinite(n)) return '—'
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(0)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${n} B`
}

// 「关于」实例挂载即刷新更新状态；角色未就绪时由设置页就绪 watch 委托触发，避免重复请求
onMounted(() => {
  if (props.section !== 'about') return
  if (remoteRole.ready && !isGuest.value) refreshUpdateState()
})

defineExpose({ refreshUpdateState })
</script>

<style scoped>
/* 随组件迁出的设置页 scoped 样式：页内通用类在本组件内复制一份（子组件不继承父页 scope） */
.settings-head { margin-bottom: 20px; }
.settings-title { font-size: 22px; font-weight: 800; letter-spacing: 0; }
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

/* 存储位置 */
.storage-breakdown {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}
.update-bar {
  width: min(220px, 100%);
  height: 5px;
  border-radius: 3px;
  background: var(--overlay-track);
  overflow: hidden;
  margin-top: 6px;
}
.update-bar-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--accent);
  transition: width 0.2s ease;
}
@media (max-width: 900px) {
  .config-row { flex-wrap: wrap; }
}
</style>
