<template>
  <div class="settings-scroll">
    <div class="settings-head">
      <h2 class="settings-title">{{ t('settings.remote.title') }}</h2>
      <p class="settings-desc">{{ t('settings.remote.desc') }}</p>
    </div>

    <section class="card svc-group remote-card">
      <div class="svc-group-head">
        <div class="svc-group-heading">
          <span class="svc-group-title">{{ t('remote.dialog.title') }}</span>
          <div class="svc-group-sub">{{ remoteStatusLabel }}</div>
        </div>
        <div class="remote-tab-actions">
          <span class="tag" :class="remoteRunning ? 'tag-success' : ''">
            {{ remoteRunning ? t('remote.dialog.status.running') : t('remote.dialog.status.disabled') }}
          </span>
          <button
            v-if="remoteRunning"
            type="button"
            class="btn btn-sm"
            :disabled="remoteState.disabling"
            @click="remoteDisableConfirm = true"
          >{{ t('remote.dialog.disable') }}</button>
          <button
            v-else
            type="button"
            class="btn btn-primary btn-sm"
            :disabled="remoteState.enabling || !remoteState.managementAvailable"
            @click="enableRemoteTab"
          >{{ t('remote.dialog.enable') }}</button>
          <button type="button" class="btn btn-sm" :disabled="!remoteRunning || !remoteState.managementAvailable" @click="openRemoteDialog">
            {{ t('settings.remote.openDialog') }}
          </button>
        </div>
      </div>
      <p class="config-empty">{{ t('settings.remote.hint') }}</p>
      <p v-if="!remoteState.managementAvailable" class="config-empty" role="status">
        {{ t('settings.remote.managementUnavailable') }}
      </p>
      <p v-if="remoteState.actionError" class="remote-tab-error" role="alert">
        <TriangleAlert :size="14" />
        <span>{{ remoteErrorMessage(remoteState.actionError) }}</span>
      </p>
    </section>

    <section class="card svc-group remote-card">
      <div class="svc-group-head">
        <div class="svc-group-heading">
          <span class="svc-group-title">{{ t('remote.dialog.settings') }}</span>
          <div class="svc-group-sub">{{ t('settings.remote.settingsHint') }}</div>
        </div>
        <button class="btn btn-primary btn-sm ml-auto" :disabled="remoteState.saving || !remoteState.managementAvailable" @click="saveRemoteTabSettings">
          <Loader2 v-if="remoteState.saving" :size="13" class="animate-spin" />
          {{ t('remote.dialog.save') }}
        </button>
      </div>
      <div class="remote-settings-grid">
        <label class="field">
          <span class="field-label">{{ t('remote.dialog.deviceName') }}</span>
          <input v-model="remoteForm.deviceName" class="input" maxlength="40" :placeholder="t('remote.dialog.deviceNamePlaceholder')" />
        </label>
        <label class="field">
          <span class="field-label">{{ t('remote.dialog.port') }}</span>
          <input v-model.number="remoteForm.port" class="input" type="number" inputmode="numeric" min="1024" max="65535" :disabled="remoteRunning" />
          <span v-if="remoteRunning" class="field-hint">{{ t('remote.dialog.portLocked') }}</span>
        </label>
        <label class="field">
          <span class="field-label">{{ t('remote.dialog.sessionDays') }}</span>
          <select v-model.number="remoteForm.sessionDays" class="input">
            <option v-for="days in remoteSessionDayOptions" :key="days" :value="days">
              {{ t('remote.dialog.days', { n: days }) }}
            </option>
          </select>
        </label>
        <label class="field">
          <span class="field-label">{{ t('remote.dialog.bindAddress') }}</span>
          <select v-model="remoteForm.bindAddress" class="input" :disabled="remoteRunning || !remoteAddressOptions.length">
            <option v-if="!remoteAddressOptions.length" value="">{{ t('remote.dialog.noAddress') }}</option>
            <option v-for="address in remoteAddressOptions" :key="address" :value="address">{{ address }}</option>
          </select>
          <span class="field-hint">{{ remoteRunning ? t('remote.dialog.bindLocked') : t('remote.dialog.bindHint') }}</span>
        </label>
      </div>
    </section>

    <section class="card svc-group remote-card">
      <div class="svc-group-head">
        <div class="svc-group-heading">
          <span class="svc-group-title">{{ t('settings.remote.devicesTitle') }}</span>
        </div>
        <div class="remote-tab-actions">
          <span class="tag">{{ t('remote.dialog.deviceCount', { n: remoteDevices.length }) }}</span>
          <button
            type="button"
            class="btn btn-sm"
            :disabled="!remoteRevokeAllCount"
            @click="remoteRevokeAllConfirm = true"
          >{{ t('remote.dialog.revokeAll') }}</button>
        </div>
      </div>
      <RemoteDeviceList
        :devices="remoteDevices"
        :presence="presenceState.entries"
        @revoke="askRemoteRevoke"
        @relay="relayRemoteDevice"
      />
    </section>

    <RemoteAccessDialog :open="remoteDialogOpen" :next="route.fullPath" @close="closeRemoteDialog" />
    <ConfirmDialog
      :open="!!remoteRevokeDevice"
      :title="t('remote.confirm.revokeTitle')"
      :message="t('remote.confirm.revokeMessage', { name: remoteRevokeDevice?.name || '' })"
      :loading="remoteRevokeLoading"
      @confirm="confirmRemoteRevoke"
      @cancel="remoteRevokeDevice = null"
    />
    <ConfirmDialog
      :open="remoteDisableConfirm"
      :title="t('remote.confirm.disableTitle')"
      :message="t('remote.confirm.disableMessage')"
      :loading="remoteState.disabling"
      @confirm="confirmRemoteDisable"
      @cancel="remoteDisableConfirm = false"
    />
    <ConfirmDialog
      :open="remoteRevokeAllConfirm"
      :title="t('remote.confirm.revokeAllTitle')"
      :message="t('remote.confirm.revokeAllMessage', { n: remoteRevokeAllCount })"
      :loading="remoteRevokeAllLoading"
      @confirm="confirmRemoteRevokeAll"
      @cancel="remoteRevokeAllConfirm = false"
    />
  </div>
</template>

<script setup>
// ===== 跨端接力（仅主机）：从 settings.vue 迁出的手机接力页签（计划点 5） =====
// 单例组合（useRemotePairing/useRemoteRole/usePresence）与页内共用同一份状态；
// 挂载即自加载，访客不发请求；离开页签即随 v-if 卸载，再次进入重新加载。
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from '#imports'
import { toast } from 'vue-sonner'
import { Loader2, TriangleAlert } from 'lucide-vue-next'
import RemoteAccessDialog from '~/components/RemoteAccessDialog.vue'
import RemoteDeviceList from '~/components/RemoteDeviceList.vue'
import ConfirmDialog from '~/components/ConfirmDialog.vue'
import { useRemoteRole, remoteErrorMessage } from '~/composables/useRemoteGuest'
import { useRemotePairing } from '~/composables/useRemotePairing'
import { presenceState, refreshPresenceEntries, safePresenceRelayPath } from '~/composables/usePresence'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const remoteRole = useRemoteRole()
const isGuest = computed(() => remoteRole.role === 'guest')

const {
  state: remoteState,
  refreshStatus: refreshRemoteStatus,
  enableBridge: enableRemoteBridge,
  disableBridge: disableRemoteBridge,
  updateSettings: updateRemoteSettings,
  revokeDevice: revokeRemoteDevice,
  revokeAllDevices: revokeAllRemoteDevices,
} = useRemotePairing()

const remoteForm = reactive({ deviceName: '', port: 5680, sessionDays: 30, bindAddress: '' })
const remoteDialogOpen = ref(false)
const remoteDisableConfirm = ref(false)
const remoteRevokeDevice = ref(null)
const remoteRevokeLoading = ref(false)
const remoteRevokeAllConfirm = ref(false)
const remoteRevokeAllLoading = ref(false)
const remoteSessionDayOptions = [7, 30, 90]

const remoteRunning = computed(() => remoteState.status?.running === true)
const remoteDevices = computed(() => remoteState.status?.devices ?? [])
const remoteRevokeAllCount = computed(() => remoteDevices.value.filter(device => device.status === 'active').length)
const remoteStatusKey = computed(() => {
  if (!remoteState.managementAvailable) return 'unavailable'
  if (!remoteState.ready && !remoteState.status) return 'loading'
  if (remoteState.enabling) return 'enabling'
  if (remoteState.disabling) return 'disabling'
  if (remoteState.status?.state === 'error') return 'error'
  return remoteRunning.value ? 'running' : 'disabled'
})
const remoteStatusLabel = computed(() => t(`remote.dialog.status.${remoteStatusKey.value}`))
const remoteAddressOptions = computed(() => {
  const list = [...(remoteState.status?.addresses ?? [])]
  const current = remoteForm.bindAddress || remoteState.status?.bindAddress || ''
  if (current && !list.includes(current)) list.unshift(current)
  return list
})

function syncRemoteForm() {
  const current = remoteState.status
  if (!current) return
  remoteForm.deviceName = current.deviceName
  remoteForm.port = current.port
  remoteForm.sessionDays = current.sessionDays
  remoteForm.bindAddress = current.bindAddress || current.addresses[0] || ''
}

function notifyRemoteError() {
  if (!remoteState.actionError) return
  toast.error(remoteErrorMessage(remoteState.actionError))
}

async function loadRemoteTab() {
  if (isGuest.value) return
  await refreshRemoteStatus()
  if (isGuest.value) return
  syncRemoteForm()
  void refreshPresenceEntries()
}

async function enableRemoteTab() {
  const address = remoteForm.bindAddress || remoteState.status?.addresses[0] || ''
  const ok = await enableRemoteBridge(address || undefined)
  if (!ok) {
    notifyRemoteError()
    return
  }
  syncRemoteForm()
  toast.success(t('remote.dialog.actionDone'))
}

function openRemoteDialog() {
  remoteDialogOpen.value = true
}

function closeRemoteDialog() {
  remoteDialogOpen.value = false
  void loadRemoteTab()
}

async function saveRemoteTabSettings() {
  const deviceName = remoteForm.deviceName.trim()
  if (!deviceName) {
    toast.error(t('remote.dialog.deviceNameRequired'))
    return
  }
  const ok = await updateRemoteSettings({
    deviceName,
    port: Number(remoteForm.port),
    sessionDays: remoteForm.sessionDays,
  })
  if (!ok) {
    notifyRemoteError()
    return
  }
  syncRemoteForm()
  toast.success(t('remote.dialog.saved'))
}

function askRemoteRevoke(device) {
  remoteRevokeDevice.value = device
}

async function confirmRemoteRevoke() {
  const device = remoteRevokeDevice.value
  if (!device || remoteRevokeLoading.value) return
  remoteRevokeLoading.value = true
  try {
    const ok = await revokeRemoteDevice(device.id)
    if (ok) toast.success(t('remote.dialog.actionDone'))
    else notifyRemoteError()
  } finally {
    remoteRevokeLoading.value = false
    remoteRevokeDevice.value = null
  }
}

async function confirmRemoteRevokeAll() {
  if (remoteRevokeAllLoading.value) return
  remoteRevokeAllLoading.value = true
  try {
    const ok = await revokeAllRemoteDevices()
    if (ok) toast.success(t('remote.dialog.actionDone'))
    else notifyRemoteError()
  } finally {
    remoteRevokeAllLoading.value = false
    remoteRevokeAllConfirm.value = false
  }
}

async function confirmRemoteDisable() {
  const ok = await disableRemoteBridge()
  remoteDisableConfirm.value = false
  if (ok) toast.success(t('remote.dialog.actionDone'))
  else notifyRemoteError()
}

/** 反向接力：电脑端跳到手机当前所在页面；只接受站内路径 */
function relayRemoteDevice(path) {
  const safe = safePresenceRelayPath(path)
  if (!safe) {
    toast.error(t('remote.errors.badPath'))
    return
  }
  void router.push(safe)
}

onMounted(() => {
  if (remoteRole.ready && !isGuest.value) void loadRemoteTab()
})

defineExpose({ loadRemoteTab })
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
.field { display: flex; flex-direction: column; gap: 5px; }
.field-label { font-size: 12px; font-weight: 550; color: var(--text-1); }
.field-hint { font-size: 11px; color: var(--text-3); margin-top: 2px; }

/* ===== 手机接力 ===== */
.remote-card .svc-group-head { flex-wrap: wrap; }
.remote-tab-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.remote-tab-actions .btn { min-height: 36px; }
.remote-settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px 16px;
  padding: 12px 20px;
}
.remote-tab-error { display: flex; align-items: center; gap: 8px; margin: 8px 0 0; color: var(--error); font-size: 12px; }
@media (max-width: 900px) {
  .remote-tab-actions { width: 100%; justify-content: flex-start; }
  .remote-tab-actions .btn { min-height: var(--tap-min, 44px); }
  .remote-settings-grid { grid-template-columns: 1fr; padding: 12px 16px; }
}
</style>
