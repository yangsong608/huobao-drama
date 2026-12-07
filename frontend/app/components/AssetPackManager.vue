<!--
  资产包管理（资产页面专用）：稳定身份（如「程铮」）与其下多个资产属性形态（程铮18岁 / 成年）。
  - 素材库按包展示：一个包一张卡，显示代表图与成员数；
  - 点开包 → 详情弹层：顶部包名，底部两列卡片列出全部成员；
  - 支持新建包、新增关联资产、改资产、设主资产、移出资产、改名、删空包。
  资产表结构不动；拍摄 / 分镜 / 参考素材仍按资产 ID 走，不读这里。
-->
<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { assetPackageAPI, characterAPI, sceneAPI, propAPI, uploadAPI } from '~/composables/useApi'
import { thumbOf } from '~/composables/useMedia'
import { toastError } from '~/composables/useToast'
import { checkUploadFile, uploadErrorKey } from '~/utils/upload-guard'

const props = defineProps({
  dramaId: { type: Number, default: 0 },
  tab: { type: String, default: 'all' },
  readonly: { type: Boolean, default: false },
  firstEpisodeId: { type: Number, default: 0 },
})
const emit = defineEmits(['changed'])
const { t } = useI18n()

const loading = ref(false)
const packages = ref([])
const detail = ref(null)
const detailOpen = ref(false)
const detailSaving = ref(false)

const groupFilter = ref('all')
const filtered = computed(() => groupFilter.value === 'all' ? packages.value : packages.value.filter(p => p.asset_kind === groupFilter.value))
const countOf = kind => packages.value.filter(p => p.asset_kind === kind).length

const createOpen = ref(false)
const createKind = ref('character')
const createDraft = ref({})
const createSaving = ref(false)

const memberOpen = ref(false)
const memberEditId = ref(null)
const memberDraft = ref({})
const memberSaving = ref(false)

const renameOpen = ref(false)
const renameDraft = ref('')

/** 成员图片上传 / 生图：按「kind:asset_id」跟踪，避免整卡片禁用 */
const busyImage = ref({})
const busyKey = (member) => `${member.asset_kind}:${member.asset_id}`
function memberApi(member) {
  return member.asset_kind === 'character' ? characterAPI : member.asset_kind === 'scene' ? sceneAPI : propAPI
}
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }

function assetImageSrc(raw) {
  const value = String(raw || '')
  if (!value) return ''
  if (/^https?:\/\//i.test(value) || value.startsWith('/')) return value
  return `/${value}`
}

function kindLabel(kind) {
  return kind === 'character' ? t('common.role') : kind === 'scene' ? t('common.scene') : t('common.prop')
}

/** 成员的属性摘要（年龄/穿着/状态等），取自资产表字段。 */
function memberAttrSummary(member) {
  if (!member) return ''
  const bits = [member.appearance, member.styling, member.prompt, member.lighting, member.description]
    .map(v => String(v || '').trim()).filter(Boolean)
  return bits.join(' · ').slice(0, 120)
}

/** 资产状态（JSON 如 {"age":"二十出头"}）→ 可读文本「二十出头」。 */
function memberState(member) {
  const raw = String(member?.asset_state || '').trim()
  if (!raw || raw === '{}') return ''
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw
    return Object.values(obj || {}).map(v => String(v || '').trim()).filter(Boolean).join(' / ').slice(0, 60)
  } catch {
    return raw.slice(0, 60)
  }
}

async function load() {
  if (!props.dramaId) return
  loading.value = true
  try {
    const res = await assetPackageAPI.list(props.dramaId)
    packages.value = res?.packages || []
  } catch (e) {
    toastError(e)
  } finally {
    loading.value = false
  }
}

async function openDetail(pack) {
  try {
    detail.value = await assetPackageAPI.detail(pack.id)
    detailOpen.value = true
  } catch (e) {
    toastError(e)
  }
}

function closeDetail() {
  detailOpen.value = false
  detail.value = null
}

function resetCreateDraft(kind) {
  createDraft.value = {
    package_name: '', name: '', role: '', appearance: '', styling: '',
    location: '', time: '', prompt: '', lighting: '', type: '', description: '',
    voice_prompt: '', final_prompt: '',
  }
}

function openCreate(kind = 'character') {
  createKind.value = kind
  resetCreateDraft(kind)
  createOpen.value = true
}

/** 新建包 + 首个资产。一次提交建包、建资产行、建关联。 */
async function saveCreate() {
  if (props.readonly || createSaving.value) return
  const d = createDraft.value
  const nameField = createKind.value === 'scene' ? 'location' : 'name'
  if (!String(d.package_name || '').trim()) return toast.error(t('assetPack.nameRequired'))
  if (!String(d[nameField] || '').trim()) return toast.error(t('assetPack.assetNameRequired'))
  createSaving.value = true
  try {
    await assetPackageAPI.create({
      drama_id: props.dramaId,
      kind: createKind.value,
      package_name: d.package_name.trim(),
      name: d.name, role: d.role, appearance: d.appearance, styling: d.styling,
      location: d.location, time: d.time, prompt: d.prompt, lighting: d.lighting,
      type: d.type, description: d.description,
      voice_prompt: d.voice_prompt, final_prompt: d.final_prompt,
    })
    createOpen.value = false
    toast.success(t('assetPack.created'))
    await load()
    emit('changed')
  } catch (e) {
    toastError(e)
  } finally {
    createSaving.value = false
  }
}

function openMemberCreate() {
  memberEditId.value = null
  const d = detail.value
  memberDraft.value = {
    name: '', role: '', appearance: '', styling: '',
    location: '', time: '', prompt: '', lighting: '', type: '', description: '',
    voice_prompt: '', final_prompt: '',
  }
  // 新资产名默认带包名前缀，如「程铮18岁」
  memberDraft.value[d.asset_kind === 'scene' ? 'location' : 'name'] = `${d.name}`
  memberOpen.value = true
}

function openMemberEdit(member) {
  memberEditId.value = member.id
  memberDraft.value = {
    name: member.name || '', role: member.role || '',
    appearance: member.appearance || '', styling: member.styling || '',
    location: member.name || '', time: member.time || '',
    prompt: member.prompt || '', lighting: member.lighting || '',
    type: member.type || '', description: member.description || '',
    voice_prompt: member.voice_prompt || '', final_prompt: member.final_prompt || '',
  }
  if (detail.value?.asset_kind === 'scene') memberDraft.value.location = member.name || ''
  memberOpen.value = true
}

async function saveMember() {
  if (props.readonly || memberSaving.value || !detail.value) return
  const d = detail.value
  const nameField = d.asset_kind === 'scene' ? 'location' : 'name'
  if (!String(memberDraft.value[nameField] || '').trim()) return toast.error(t('assetPack.assetNameRequired'))
  memberSaving.value = true
  try {
    const payload = {
      name: memberDraft.value.name, role: memberDraft.value.role,
      appearance: memberDraft.value.appearance, styling: memberDraft.value.styling,
      location: memberDraft.value.location, time: memberDraft.value.time,
      prompt: memberDraft.value.prompt, lighting: memberDraft.value.lighting,
      type: memberDraft.value.type, description: memberDraft.value.description,
      voice_prompt: memberDraft.value.voice_prompt, final_prompt: memberDraft.value.final_prompt,
    }
    if (memberEditId.value) await assetPackageAPI.updateMember(d.id, memberEditId.value, payload)
    else await assetPackageAPI.addMember(d.id, payload)
    memberOpen.value = false
    detail.value = await assetPackageAPI.detail(d.id)
    toast.success(t('common.saved'))
    await load()
    emit('changed')
  } catch (e) {
    toastError(e)
  } finally {
    memberSaving.value = false
  }
}

/** 上传图片：走项目详情页同一条上传链路，写回资产表 image_url。 */
function uploadMemberImage(member) {
  if (props.readonly) return
  const key = busyKey(member)
  if (busyImage.value[key]) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return toast.error(t('tablet.status.needServer'))
  }
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    const check = checkUploadFile(file, 'image')
    if (!check.ok) return toast.error(t(uploadErrorKey(check, 'image')))
    busyImage.value = { ...busyImage.value, [key]: 'upload' }
    try {
      const res = await uploadAPI.image(file, props.dramaId)
      const path = res?.path || res?.url
      await memberApi(member).update(member.asset_id, { image_url: path, local_path: path })
      toast.success(t('assetPack.imageUploaded'))
      await refreshDetail()
    } catch (e) {
      toastError(e)
    } finally {
      const next = { ...busyImage.value }; delete next[key]; busyImage.value = next
    }
  }
  input.click()
}

/** AI 生图：异步任务，轮询到资产出图。 */
async function generateMemberImage(member) {
  if (props.readonly) return
  const epId = firstEpisodeId.value
  if (!epId) return toast.error(t('detail.mat.needEpisodeForImage'))
  const key = busyKey(member)
  if (busyImage.value[key]) return
  busyImage.value = { ...busyImage.value, [key]: 'generate' }
  try {
    await memberApi(member).generateImage(member.asset_id, epId)
    toast.success(t('detail.mat.generating', { kind: kindLabel(member.asset_kind), name: member.name }))
    // 异步任务：轮询详情直到该成员出图（最多 ~100 秒）
    for (let i = 0; i < 40; i++) {
      await sleep(2500)
      await refreshDetail()
      const fresh = (detail.value?.members || []).find(m => m.asset_id === member.asset_id)
      if (fresh?.image_url) { toast.success(t('assetPack.imageReady')); break }
    }
  } catch (e) {
    toastError(e)
  } finally {
    const next = { ...busyImage.value }; delete next[key]; busyImage.value = next
  }
}

async function refreshDetail() {
  if (!detail.value?.id) return
  const id = detail.value.id
  detail.value = await assetPackageAPI.detail(id)
  await load()
}

async function setPrimary(member) {
  if (props.readonly || member.is_primary) return
  try {
    detail.value = await assetPackageAPI.updateMember(detail.value.id, member.id, { is_primary: true })
    toast.success(t('assetPack.primarySet'))
    await load()
    emit('changed')
  } catch (e) {
    toastError(e)
  }
}

async function removeMember(member) {
  if (props.readonly) return
  if (!window.confirm(t('assetPack.removeMemberConfirm'))) return
  try {
    const packageId = detail.value.id
    await assetPackageAPI.removeMember(packageId, member.id)
    detail.value = await assetPackageAPI.detail(packageId)
    toast.success(t('assetPack.removed'))
    await load()
    emit('changed')
  } catch (e) {
    toastError(e)
  }
}

function openRename() {
  renameDraft.value = detail.value?.name || ''
  renameOpen.value = true
}

async function saveRename() {
  if (props.readonly || !String(renameDraft.value).trim()) return
  try {
    detail.value = await assetPackageAPI.update(detail.value.id, { name: renameDraft.value.trim() })
    renameOpen.value = false
    toast.success(t('common.saved'))
    await load()
    emit('changed')
  } catch (e) {
    toastError(e)
  }
}

async function removePackage() {
  if (props.readonly) return
  if (!window.confirm(t('assetPack.removePackageConfirm'))) return
  try {
    await assetPackageAPI.remove(detail.value.id)
    closeDetail()
    toast.success(t('assetPack.removed'))
    await load()
    emit('changed')
  } catch (e) {
    toastError(e)
  }
}

watch(() => props.dramaId, load, { immediate: true })
// 素材库顶部 tab 切换时同步图库筛选（'all' 表示全部）
watch(() => props.tab, (value) => { groupFilter.value = value || 'all' }, { immediate: true })
</script>

<template>
  <div class="apm">
    <div class="apm-toolbar">
      <div class="apm-filters">
        <button
          v-for="g in ['all', 'character', 'scene', 'prop']"
          :key="g"
          class="btn btn-sm btn-ghost apm-filter"
          :class="{ active: groupFilter === g }"
          @click="groupFilter = g"
        >
          {{ g === 'all' ? t('assetPack.filterAll') : `${kindLabel(g)} ${countOf(g)}` }}
        </button>
      </div>
      <button class="btn btn-sm btn-primary" :disabled="readonly" @click="openCreate('character')">
        {{ t('assetPack.newPackage') }}
      </button>
    </div>

    <div v-if="loading" class="apm-empty">{{ t('common.loading') }}…</div>
    <div v-else-if="!filtered.length" class="apm-empty">{{ t('assetPack.empty') }}</div>
    <div v-else class="apm-grid">
      <button
        v-for="pack in filtered"
        :key="pack.id"
        type="button"
        class="apm-pack-card"
        @click="openDetail(pack)"
      >
        <div class="apm-pack-img">
          <img v-if="pack.primary_image_url" :src="thumbOf(assetImageSrc(pack.primary_image_url))" :alt="pack.name" loading="lazy" />
          <span v-else class="apm-pack-noimg">{{ kindLabel(pack.asset_kind) }}</span>
        </div>
        <div class="apm-pack-meta">
          <span class="apm-pack-name">{{ pack.name }}</span>
          <span class="apm-pack-count">{{ t('assetPack.memberCount', { n: pack.member_count }) }}</span>
        </div>
      </button>
    </div>

    <!-- 包详情：底部两列卡片列出全部资产 -->
    <div v-if="detailOpen && detail" class="apm-mask" @click.self="closeDetail">
      <div class="apm-dialog" role="dialog" :aria-label="detail.name">
        <header class="apm-dialog-head">
          <div>
            <div class="apm-dialog-kicker">{{ kindLabel(detail.asset_kind) }} · {{ t('assetPack.title') }}</div>
            <h2 class="apm-dialog-title">{{ detail.name }}</h2>
          </div>
          <div class="apm-dialog-actions">
            <button class="btn btn-sm" :disabled="readonly" @click="openRename">{{ t('assetPack.rename') }}</button>
            <button class="btn btn-sm btn-ghost" @click="closeDetail">{{ t('common.close') }}</button>
          </div>
        </header>

        <div class="apm-dialog-body">
          <div class="apm-section-head">
            <span class="apm-section-title">{{ t('assetPack.membersTitle') }}</span>
            <button class="btn btn-sm btn-primary" :disabled="readonly" @click="openMemberCreate">
              {{ t('assetPack.addMember') }}
            </button>
          </div>
          <div class="apm-member-grid">
            <div v-for="member in detail.members" :key="member.id" class="apm-member-card" :class="{ primary: member.is_primary }">
              <div class="apm-member-img">
                <img v-if="member.image_url" :src="thumbOf(assetImageSrc(member.image_url))" :alt="member.name" loading="lazy" />
                <span v-else class="apm-member-noimg">{{ t('assetPack.noImage') }}</span>
                <span v-if="member.is_primary" class="apm-member-badge">{{ t('assetPack.primary') }}</span>
                <div v-if="!readonly" class="apm-member-img-ops">
                  <button type="button" class="apm-img-op" :disabled="!!busyImage[busyKey(member)]" :title="t('assetPack.uploadImage')" @click="uploadMemberImage(member)">
                    {{ busyImage[busyKey(member)] === 'upload' ? '…' : '↑' }}
                  </button>
                  <button type="button" class="apm-img-op" :disabled="!!busyImage[busyKey(member)]" :title="t('assetPack.generateImage')" @click="generateMemberImage(member)">
                    {{ busyImage[busyKey(member)] === 'generate' ? '…' : '✦' }}
                  </button>
                </div>
              </div>
              <div class="apm-member-main">
                <div class="apm-member-name">{{ member.name }}</div>
                <div class="apm-member-sub">{{ member.type || member.role || t('assetPack.member') }}<template v-if="memberState(member)"> · {{ memberState(member) }}</template></div>
                <div class="apm-member-attrs" v-if="memberAttrSummary(member)">{{ memberAttrSummary(member) }}</div>
                <div class="apm-member-ops">
                  <button class="btn btn-sm btn-ghost" :disabled="readonly" @click="openMemberEdit(member)">{{ t('common.edit') }}</button>
                  <button class="btn btn-sm btn-ghost" :disabled="readonly || member.is_primary" @click="setPrimary(member)">{{ t('assetPack.setPrimary') }}</button>
                  <button class="btn btn-sm btn-ghost" :disabled="readonly" @click="removeMember(member)">{{ t('common.delete') }}</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <footer class="apm-dialog-foot">
          <button class="btn btn-sm btn-ghost" :disabled="readonly || detail.member_count > 0" :title="detail.member_count > 0 ? t('assetPack.emptyFirst') : ''" @click="removePackage">
            {{ t('assetPack.removePackage') }}
          </button>
          <span class="apm-foot-spacer" />
          <button class="btn btn-sm" @click="closeDetail">{{ t('common.close') }}</button>
        </footer>
      </div>
    </div>

    <!-- 新建资产包弹层（参考现有新增资产页面字段） -->
    <div v-if="createOpen" class="apm-mask" @click.self="createOpen = false">
      <div class="apm-form-dialog" role="dialog">
        <header class="apm-dialog-head">
          <h2 class="apm-dialog-title">{{ t('assetPack.newPackage') }}</h2>
          <button class="btn btn-sm btn-ghost" @click="createOpen = false">{{ t('common.close') }}</button>
        </header>
        <div class="apm-form-body">
          <label class="apm-field">
            <span>{{ t('assetPack.packageNameLabel') }}</span>
            <input v-model="createDraft.package_name" class="input" :placeholder="t('assetPack.packageNamePlaceholder')" />
          </label>
          <div class="apm-form-divider">{{ t('assetPack.firstMember') }}</div>
          <template v-if="createKind === 'character'">
            <label class="apm-field"><span>{{ t('episode.create.name') }}</span><input v-model="createDraft.name" class="input" /></label>
            <label class="apm-field"><span>{{ t('episode.create.roleField') }}</span><input v-model="createDraft.role" class="input" /></label>
            <label class="apm-field"><span>{{ t('episode.asset.appearanceField') }}</span><textarea v-model="createDraft.appearance" class="textarea" rows="3" /></label>
            <label class="apm-field"><span>{{ t('episode.asset.stylingField') }}</span><textarea v-model="createDraft.styling" class="textarea" rows="2" /></label>
          </template>
          <template v-else-if="createKind === 'scene'">
            <label class="apm-field"><span>{{ t('episode.create.location') }}</span><input v-model="createDraft.location" class="input" /></label>
            <label class="apm-field"><span>{{ t('episode.create.time') }}</span><input v-model="createDraft.time" class="input" /></label>
            <label class="apm-field"><span>{{ t('episode.asset.sceneDescField') }}</span><textarea v-model="createDraft.prompt" class="textarea" rows="3" /></label>
            <label class="apm-field"><span>{{ t('episode.asset.sceneLightField') }}</span><input v-model="createDraft.lighting" class="input" /></label>
          </template>
          <template v-else>
            <label class="apm-field"><span>{{ t('episode.create.name') }}</span><input v-model="createDraft.name" class="input" /></label>
            <label class="apm-field"><span>{{ t('episode.create.typeField') }}</span><input v-model="createDraft.type" class="input" /></label>
            <label class="apm-field"><span>{{ t('episode.asset.appearanceOfObject') }}</span><textarea v-model="createDraft.description" class="textarea" rows="3" /></label>
          </template>
          <label v-if="createKind === 'character'" class="apm-field"><span>{{ t('assetPack.voicePrompt') }}</span><textarea v-model="createDraft.voice_prompt" class="textarea" rows="2" /></label>
          <label class="apm-field"><span>{{ t('assetPack.finalPrompt') }}</span><textarea v-model="createDraft.final_prompt" class="textarea" rows="4" /></label>
        </div>
        <footer class="apm-dialog-foot">
          <button class="btn btn-sm" @click="createOpen = false">{{ t('common.cancel') }}</button>
          <button class="btn btn-sm btn-primary" :disabled="createSaving" @click="saveCreate">{{ createSaving ? t('common.saving') : t('common.add') }}</button>
        </footer>
      </div>
    </div>

    <!-- 新增/编辑关联资产弹层 -->
    <div v-if="memberOpen && detail" class="apm-mask" @click.self="memberOpen = false">
      <div class="apm-form-dialog" role="dialog">
        <header class="apm-dialog-head">
          <h2 class="apm-dialog-title">{{ memberEditId ? t('assetPack.editMember') : t('assetPack.addMember') }} · {{ detail.name }}</h2>
          <button class="btn btn-sm btn-ghost" @click="memberOpen = false">{{ t('common.close') }}</button>
        </header>
        <div class="apm-form-body">
          <template v-if="detail.asset_kind === 'character'">
            <label class="apm-field"><span>{{ t('episode.create.name') }}</span><input v-model="memberDraft.name" class="input" :placeholder="`${detail.name}18岁`" /></label>
            <label class="apm-field"><span>{{ t('episode.create.roleField') }}</span><input v-model="memberDraft.role" class="input" /></label>
            <label class="apm-field"><span>{{ t('episode.asset.appearanceField') }}</span><textarea v-model="memberDraft.appearance" class="textarea" rows="3" /></label>
            <label class="apm-field"><span>{{ t('episode.asset.stylingField') }}</span><textarea v-model="memberDraft.styling" class="textarea" rows="2" /></label>
          </template>
          <template v-else-if="detail.asset_kind === 'scene'">
            <label class="apm-field"><span>{{ t('episode.create.location') }}</span><input v-model="memberDraft.location" class="input" /></label>
            <label class="apm-field"><span>{{ t('episode.create.time') }}</span><input v-model="memberDraft.time" class="input" /></label>
            <label class="apm-field"><span>{{ t('episode.asset.sceneDescField') }}</span><textarea v-model="memberDraft.prompt" class="textarea" rows="3" /></label>
            <label class="apm-field"><span>{{ t('episode.asset.sceneLightField') }}</span><input v-model="memberDraft.lighting" class="input" /></label>
          </template>
          <template v-else>
            <label class="apm-field"><span>{{ t('episode.create.name') }}</span><input v-model="memberDraft.name" class="input" /></label>
            <label class="apm-field"><span>{{ t('episode.create.typeField') }}</span><input v-model="memberDraft.type" class="input" /></label>
            <label class="apm-field"><span>{{ t('episode.asset.appearanceOfObject') }}</span><textarea v-model="memberDraft.description" class="textarea" rows="3" /></label>
          </template>
          <label v-if="detail.asset_kind === 'character'" class="apm-field"><span>{{ t('assetPack.voicePrompt') }}</span><textarea v-model="memberDraft.voice_prompt" class="textarea" rows="2" /></label>
          <label class="apm-field"><span>{{ t('assetPack.finalPrompt') }}</span><textarea v-model="memberDraft.final_prompt" class="textarea" rows="4" /></label>
        </div>
        <footer class="apm-dialog-foot">
          <button class="btn btn-sm" @click="memberOpen = false">{{ t('common.cancel') }}</button>
          <button class="btn btn-sm btn-primary" :disabled="memberSaving" @click="saveMember">{{ memberSaving ? t('common.saving') : (memberEditId ? t('common.save') : t('common.add')) }}</button>
        </footer>
      </div>
    </div>

    <!-- 改名弹层 -->
    <div v-if="renameOpen" class="apm-mask" @click.self="renameOpen = false">
      <div class="apm-form-dialog apm-form-small" role="dialog">
        <header class="apm-dialog-head">
          <h2 class="apm-dialog-title">{{ t('assetPack.rename') }}</h2>
          <button class="btn btn-sm btn-ghost" @click="renameOpen = false">{{ t('common.close') }}</button>
        </header>
        <div class="apm-form-body">
          <label class="apm-field"><span>{{ t('assetPack.packageNameLabel') }}</span><input v-model="renameDraft" class="input" /></label>
        </div>
        <footer class="apm-dialog-foot">
          <button class="btn btn-sm" @click="renameOpen = false">{{ t('common.cancel') }}</button>
          <button class="btn btn-sm btn-primary" @click="saveRename">{{ t('common.save') }}</button>
        </footer>
      </div>
    </div>
  </div>
</template>

<style scoped>
.apm-toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; flex-wrap: wrap; }
.apm-filters { display: flex; gap: 4px; flex-wrap: wrap; flex: 1; }
.apm-filter { font-size: 11px; padding: 2px 8px; }
.apm-filter.active { border-color: var(--accent); color: var(--accent); }
.apm-empty { font-size: 12px; color: var(--text-3); padding: 20px 0; text-align: center; }
.apm-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
.apm-pack-card { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg-surface); cursor: pointer; text-align: left; }
.apm-pack-card:hover { border-color: var(--accent); }
.apm-pack-img { width: 100%; aspect-ratio: 1; border-radius: 8px; overflow: hidden; background: var(--bg-2); display: flex; align-items: center; justify-content: center; }
.apm-pack-img img { width: 100%; height: 100%; object-fit: cover; }
.apm-pack-noimg { font-size: 12px; color: var(--text-3); }
.apm-pack-meta { display: flex; flex-direction: column; gap: 2px; }
.apm-pack-name { font-size: 13px; font-weight: 600; }
.apm-pack-count { font-size: 11px; color: var(--text-3); }
.apm-mask { position: fixed; inset: 0; z-index: 1000; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; padding: 20px; }
.apm-dialog, .apm-form-dialog { width: min(760px, 94vw); max-height: 88vh; overflow: auto; background: var(--bg-surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px; }
.apm-form-dialog { width: min(460px, 94vw); }
.apm-form-small { width: min(380px, 94vw); }
.apm-dialog-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.apm-dialog-kicker { font-size: 11px; color: var(--text-3); }
.apm-dialog-title { font-size: 16px; font-weight: 600; margin: 2px 0 0; }
.apm-dialog-actions { display: flex; gap: 6px; }
.apm-dialog-body { min-height: 120px; }
.apm-section-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.apm-section-title { font-size: 13px; font-weight: 600; }
.apm-member-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.apm-member-card { display: flex; gap: 10px; padding: 8px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-2); }
.apm-member-card.primary { border-color: var(--accent); }
.apm-member-img { position: relative; width: 72px; height: 72px; flex-shrink: 0; border-radius: 6px; overflow: hidden; background: var(--bg-surface); display: flex; align-items: center; justify-content: center; }
.apm-member-img img { width: 100%; height: 100%; object-fit: cover; }
.apm-member-noimg { font-size: 10px; color: var(--text-3); }
.apm-member-badge { position: absolute; bottom: 0; left: 0; right: 0; font-size: 10px; text-align: center; background: var(--accent); color: var(--on-accent, #fff); padding: 1px 0; }
.apm-member-img-ops { position: absolute; top: 0; left: 0; right: 0; display: flex; justify-content: center; gap: 4px; padding: 3px; background: linear-gradient(180deg, rgba(0,0,0,.55), transparent); opacity: 0; transition: opacity .15s; }
.apm-member-img:hover .apm-member-img-ops { opacity: 1; }
.apm-img-op { width: 22px; height: 22px; border: none; border-radius: 4px; background: rgba(0,0,0,.6); color: #fff; font-size: 12px; line-height: 1; cursor: pointer; padding: 0; }
.apm-img-op:disabled { opacity: .5; cursor: default; }
.apm-member-attrs { font-size: 10.5px; color: var(--text-3); line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.apm-member-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.apm-member-name { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.apm-member-sub { font-size: 11px; color: var(--text-3); }
.apm-member-ops { display: flex; gap: 4px; flex-wrap: wrap; margin-top: auto; }
.apm-member-ops .btn { font-size: 11px; padding: 1px 6px; }
.apm-dialog-foot { display: flex; align-items: center; gap: 8px; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); }
.apm-foot-spacer { flex: 1; }
.apm-form-body { display: flex; flex-direction: column; gap: 10px; }
.apm-field { display: flex; flex-direction: column; gap: 5px; }
.apm-field > span { font-size: 12px; font-weight: 500; color: var(--text-1); }
.apm-form-divider { font-size: 11px; color: var(--text-3); border-top: 1px solid var(--border); padding-top: 8px; margin-top: 2px; }
</style>
