<template>
  <section class="snapshot-section">
    <h3>{{ t('settings.snapshot.title') }}</h3>
    <div class="snapshot-actions">
      <button class="btn btn-sm" :disabled="busy" @click="download"><Download :size="14" />{{ t('settings.snapshot.export') }}</button>
      <label class="btn btn-sm"><Upload :size="14" />{{ t('settings.snapshot.import') }}<input type="file" accept="application/json,.json" :disabled="busy" @change="selectFile" /></label>
    </div>
    <div v-if="preview" class="snapshot-preview">
      <p>{{ t('settings.snapshot.changes', { preferences: preview.preferences.length, drafts: preview.crewDrafts.length }) }}</p>
      <ul><li v-for="(key, index) in [...preview.preferences, ...preview.crewDrafts, ...(preview.workspaceFiles || []), ...(preview.serviceProfiles || []), ...(preview.resetPreferences || [])]" :key="index">{{ key }}</li></ul>
      <p v-if="preview.resetBindings?.length" role="status">{{ t('settings.snapshot.resetBindings', { n: preview.resetBindings.length }) }}</p>
      <ul v-if="preview.resetBindings?.length"><li v-for="item in preview.resetBindings" :key="`${item.agentType}-${item.binding}`">{{ item.agentType }} · {{ item.binding }} · #{{ item.configId }}</li></ul>
      <p>{{ t('settings.snapshot.scope') }}</p>
      <div class="snapshot-actions">
        <button class="btn btn-sm" :disabled="busy" @click="preview = null">{{ t('common.cancel') }}</button>
        <button class="btn btn-primary btn-sm" :disabled="busy || ![...preview.preferences, ...preview.crewDrafts, ...(preview.workspaceFiles || []), ...(preview.serviceProfiles || [])].length" @click="restore"><Check :size="14" />{{ t('settings.snapshot.restore') }}</button>
      </div>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="done" role="status">{{ t('settings.snapshot.done') }}</p>
    <div v-if="bridge" class="recovery-section">
      <h3>{{ t('settings.snapshot.recoveryTitle') }}</h3>
      <div class="snapshot-actions"><button class="btn btn-sm" :disabled="busy" @click="loadRecovery"><RefreshCw :size="14" />{{ t('settings.snapshot.recoveryList') }}</button><button class="btn btn-sm" :disabled="busy" @click="createRecovery"><Plus :size="14" />{{ t('settings.snapshot.recoveryCreate') }}</button></div>
      <p>{{ t('settings.snapshot.recoveryScope') }}</p>
      <label v-if="recoveryPoints.length"><select v-model="recoveryId" :disabled="busy"><option value="">{{ t('settings.snapshot.recoveryChoose') }}</option><option v-for="point in recoveryPoints" :key="point.id" :value="point.id">{{ point.version }} · {{ new Date(point.createdAt).toLocaleString() }} · {{ point.reason }}</option></select></label>
      <label v-if="recoveryId"><input v-model="recoveryConfirmed" type="checkbox" :disabled="busy" />{{ t('settings.snapshot.recoveryConfirm') }}</label>
      <label v-if="recoveryPoints.find(point => point.id === recoveryId)?.applicationIncluded"><input v-model="launchPrevious" type="checkbox" :disabled="busy" />{{ t('settings.snapshot.recoveryApplication') }}</label>
      <button v-if="recoveryId" class="btn btn-sm" :disabled="busy || !recoveryConfirmed" @click="restoreRecovery"><RotateCcw :size="14" />{{ t('settings.snapshot.recoveryRestore') }}</button>
    </div>
  </section>
</template>
<script setup>
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Download, Upload, Check, RefreshCw, Plus, RotateCcw } from 'lucide-vue-next'
import { useDesktopBridge } from '~/composables/useDesktopBridge'
import { settingsAPI } from '~/composables/useApi'
import { mapError } from '~/composables/useToast'
const { t } = useI18n()
const busy = ref(false)
const preview = ref(null)
const error = ref('')
const done = ref(false)
const bridge = useDesktopBridge(), recoveryPoints = ref([]), recoveryId = ref(''), recoveryConfirmed = ref(false)
const launchPrevious = ref(false)
async function loadRecovery() { await run(async () => { recoveryPoints.value = await bridge.listRecovery() }) }
async function createRecovery() { await run(async () => { await bridge.createRecovery(); recoveryPoints.value = await bridge.listRecovery() }) }
async function restoreRecovery() { if (!recoveryConfirmed.value) return; await run(async () => { await bridge.restoreRecovery(recoveryId.value, launchPrevious.value && !!recoveryPoints.value.find(point => point.id === recoveryId.value)?.applicationIncluded); window.location.reload() }) }
let snapshot = null
async function run(action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  done.value = false
  try { await action() } catch (err) { error.value = mapError(err?.message || String(err)) }
  finally { busy.value = false }
}
async function download() {
  await run(async () => {
    const data = await settingsAPI.snapshot()
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'huobao-settings.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
}
async function selectFile(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  preview.value = null
  await run(async () => {
    if (file.size > 5 * 1024 * 1024) throw new Error(t('settings.snapshot.tooLarge'))
    snapshot = JSON.parse(await file.text())
    preview.value = await settingsAPI.previewRestore(snapshot)
  })
}
async function restore() {
  await run(async () => {
    await settingsAPI.restoreSnapshot(snapshot, preview.value.expectedState, preview.value.snapshotHash)
    preview.value = null
    done.value = true
  })
}
</script>
<style scoped>
.snapshot-section { margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--border); }
h3 { font-size: 15px; margin: 0 0 12px; }
.snapshot-actions { display: flex; flex-wrap: wrap; gap: 8px; }
input[type=file] { width: 1px; height: 1px; position: absolute; opacity: 0; }
select { max-width: 100%; width: 100%; padding: 8px; color: var(--text-0); background: var(--bg-1); border: 1px solid var(--border); border-radius: 4px; }
.recovery-section { margin-top: 20px; } .recovery-section label { display: flex; align-items: center; gap: 8px; margin: 10px 0; }
label { cursor: pointer; }
label:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
p, li { font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.snapshot-preview { margin-top: 12px; }
ul { max-height: 180px; overflow-y: auto; padding-left: 20px; }
</style>
