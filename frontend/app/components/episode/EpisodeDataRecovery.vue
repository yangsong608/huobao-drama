<template>
  <details class="data-recovery" :open="opened" @toggle="onToggle">
    <summary>{{ label('历史归属与人工冲突恢复') }}</summary>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="loading" role="status">{{ label('加载中') }}</p>
    <template v-if="state">
      <p>{{ label('可自动回填') }} {{ state.migratable }} · {{ label('待人工确认') }} {{ state.ambiguous }}</p>
      <p v-if="state.classification">{{ label('可证') }} {{ state.classification.proven.length }} · {{ label('歧义') }} {{ state.classification.ambiguous.length }} · {{ label('缺来源') }} {{ state.classification.missingSource.length }} · {{ label('孤立台词') }} {{ state.classification.orphanLines.length }}</p>
      <p v-if="state.classification">{{ label('缺文件') }} {{ state.classification.missingMedia.length }} · {{ label('远程或历史来源待确认') }} {{ state.classification.unknownMedia.length }}</p>
      <button type="button" class="btn btn-sm" :disabled="busy" @click="adoptCurrent"><RefreshCw :size="13" />{{ label('保留草稿并采用当前版本') }}</button>
      <button type="button" class="btn btn-sm" :disabled="busy || !state.migratable" @click="submit({ command: 'migrate' })"><RefreshCw :size="13" />{{ label('回填可确定归属') }}</button>
      <form v-if="state.archives?.length" @submit.prevent="submit({ command: 'restore', archiveKey, note: restoreNote })">
        <label>{{ label('归档') }}<select v-model="archiveKey" required><option value="">{{ label('选择归档') }}</option><option v-for="archive in state.archives" :key="archive.key" :value="archive.key">#{{ archive.storyboardId }} · {{ archive.at }} · {{ archive.note }}</option></select></label>
        <label>{{ label('恢复依据') }}<textarea v-model="restoreNote" minlength="5" maxlength="2000" required /></label>
        <button type="submit" class="btn btn-sm" :disabled="busy || !archiveKey || restoreNote.trim().length < 5"><Archive :size="13" />{{ label('恢复归档保护与归属') }}</button>
      </form>
      <div v-for="row in state.rows" :key="row.id" class="recovery-row">
        <strong>#{{ row.number }} {{ row.title }}</strong><span>{{ label('当前段') }}: {{ row.segmentKey || label('未确定') }}</span>
        <span v-if="row.historicalSource">{{ row.historicalSource.origin }} · {{ row.historicalSource.note }}</span>
        <span v-for="media in row.media.filter(item => item.state !== 'absent')" :key="media.kind">{{ media.kind }} · {{ media.state }}</span>
        <label>{{ label('归属段') }}<select v-model="draft(row).segmentKey"><option value="">{{ label('选择场次') }}</option><option v-for="segment in state.segments" :key="segment.key" :value="segment.key">{{ segment.header }}</option></select></label>
        <label>{{ label('处理依据') }}<textarea v-model="draft(row).note" rows="2" minlength="5" maxlength="2000" /></label>
        <button class="btn btn-sm" :disabled="busy || !draft(row).segmentKey || draft(row).note.trim().length < 5" @click="submit({ command: 'bind', storyboardId: row.id, segmentKey: draft(row).segmentKey, note: draft(row).note })"><Link :size="13" />{{ label('确认归属') }}</button>
        <button v-if="!row.source" type="button" class="btn btn-sm" :disabled="busy || draft(row).note.trim().length < 5" @click="submit({ command: 'mark-history', storyboardId: row.id, note: draft(row).note })"><Archive :size="13" />{{ label('记录历史导入与未知来源') }}</button>
        <label>{{ label('资产类别') }}<select v-model="draft(row).assetKind" @change="draft(row).fromId = null; draft(row).toId = null"><option value="characters">{{ label('角色') }}</option><option value="scenes">{{ label('场景') }}</option><option value="props">{{ label('道具 / 动物 / 物品 / 系统') }}</option></select></label>
        <label>{{ label('原关联') }}<select v-model.number="draft(row).fromId"><option :value="null">{{ label('新增关联 / 无场景') }}</option><option v-for="asset in boundAssets(row)" :key="asset.id" :value="asset.id">#{{ asset.id }} {{ asset.name }}</option></select></label>
        <label>{{ label('目标身份') }}<select v-model.number="draft(row).toId"><option :value="null">{{ label('选择目标') }}</option><option v-for="asset in state.assets[draft(row).assetKind]" :key="asset.id" :value="asset.id">#{{ asset.id }} {{ asset.name }}</option></select></label>
        <button type="button" class="btn btn-sm" :disabled="busy || !draft(row).toId || draft(row).note.trim().length < 5" @click="submit({ command: 'rebind-asset', storyboardId: row.id, kind: draft(row).assetKind, fromId: draft(row).fromId, toId: draft(row).toId, note: draft(row).note })"><Link :size="13" />{{ label('归档并确认资产重绑') }}</button>
        <template v-if="row.protectedLines.length">
          <label v-if="row.protectedLines.length"><input type="checkbox" v-model="draft(row).releaseLines" />{{ label('归档并解除人工台词保护') }} ({{ row.protectedLines.length }})</label>
          <button class="btn btn-sm" :disabled="busy || draft(row).note.trim().length < 5 || !draft(row).releaseLines" @click="submit({ command: 'release', storyboardId: row.id, note: draft(row).note, releaseLines: draft(row).releaseLines })"><Archive :size="13" />{{ label('归档并解除台词保护') }}</button>
        </template>
      </div>
    </template>
  </details>
</template>
<script setup>
import { ref, watch } from 'vue'
import { RefreshCw, Link, Archive } from 'lucide-vue-next'
import { api } from '~/composables/useApi'
import { useRepairLabels } from '~/composables/useRepairLabels'
const label = useRepairLabels()
const props = defineProps({ episodeId: { type: Number, required: true } })
const emit = defineEmits(['changed'])
const state = ref(null), drafts = ref({}), busy = ref(false), error = ref('')
const archiveKey = ref(''), restoreNote = ref('')
const opened = ref(false)
const loading = ref(false)
let draftOwner = 0
const expectedToken = ref('')
function draft(row) {
  const saved = drafts.value[row.id] ||= { segmentKey: row.segmentKey || '', note: '', releaseLines: false, token: state.value.token, assetKind: 'characters', fromId: null, toId: null }
  if (!saved.assetKind) { saved.assetKind = 'characters'; saved.fromId = null; saved.toId = null }
  return saved
}
function boundAssets(row) { const kind = draft(row).assetKind || 'characters'; const ids = kind === 'scenes' ? [row.sceneId] : kind === 'characters' ? row.characterIds : row.propIds; return state.value.assets[kind].filter(asset => ids.includes(asset.id)) }
async function onToggle(event) {
  opened.value = event.target.open
  if (opened.value) await load()
}
async function load() {
  const id = props.episodeId
  loading.value = true
  try { const data = await api.get(`/episodes/${id}/data-recovery`); if (id === props.episodeId) { state.value = data; if (!expectedToken.value) expectedToken.value = data.token } }
  catch (err) { if (id === props.episodeId) error.value = err.message }
  finally { if (id === props.episodeId) loading.value = false }
}
async function adoptCurrent() { await load(); if (state.value) { expectedToken.value = state.value.token; for (const row of Object.values(drafts.value)) row.token = state.value.token } }
async function submit(command) {
  if (busy.value) return
  busy.value = true; error.value = ''
  const id = props.episodeId
  try { const result = await api.post(`/episodes/${id}/data-recovery`, { ...command, token: command.storyboardId ? drafts.value[command.storyboardId]?.token || expectedToken.value : expectedToken.value }); if (id === props.episodeId) { state.value = result.state; expectedToken.value = result.state.token; if (command.storyboardId) delete drafts.value[command.storyboardId]; emit('changed') } }
  catch (err) { if (id === props.episodeId) error.value = err.message }
  finally { busy.value = false }
}
watch(() => props.episodeId, id => {
  draftOwner = 0
  state.value = null; error.value = ''
  archiveKey.value = ''; restoreNote.value = ''
  expectedToken.value = ''
  try { const saved = typeof localStorage === 'undefined' ? {} : JSON.parse(localStorage.getItem(`huobao:data-recovery:${id}`) || '{}'); drafts.value = saved.drafts || saved; archiveKey.value = saved.archiveKey || ''; restoreNote.value = saved.restoreNote || ''; expectedToken.value = saved.expectedToken || '' } catch { drafts.value = {} }
  draftOwner = id
  if (opened.value) load()
}, { immediate: true })
watch([drafts, archiveKey, restoreNote, expectedToken], () => { if (draftOwner === props.episodeId && typeof localStorage !== 'undefined') localStorage.setItem(`huobao:data-recovery:${draftOwner}`, JSON.stringify({ drafts: drafts.value, archiveKey: archiveKey.value, restoreNote: restoreNote.value, expectedToken: expectedToken.value })) }, { deep: true, flush: 'sync' })
</script>
<style scoped>
.data-recovery { border-top: 1px solid var(--border); padding: 12px 0; font-size: 12px; }
.recovery-row, label { display: grid; gap: 6px; margin-top: 10px; }
.recovery-row { padding-bottom: 10px; border-bottom: 1px solid var(--border); }
select, textarea { width: 100%; min-width: 0; box-sizing: border-box; background: var(--bg-1); color: var(--text-0); border: 1px solid var(--border); border-radius: 4px; padding: 7px; }
p, strong, span { overflow-wrap: anywhere; }
.btn { max-width: 100%; white-space: normal; overflow-wrap: anywhere; } summary { cursor: pointer; }
</style>
