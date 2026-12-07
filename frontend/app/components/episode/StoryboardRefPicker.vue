<!--
  分镜「参考素材」列表：截图里角色(多选)/场景(单选)/道具(多选)这个区域本身。

  点卡片 = 把这个素材选进本镜作为参考图：
  - 资产包只有一张图 → 直接选中；
  - 资产包有多张图 → 弹出预览，挑一张；
  - 没图 → 提示去「资产」生成。
  再点一下已选中的 → 移出。

  选择写在 storyboards.reference_overrides（钉图层），不改分镜计划绑定、
  不重生成计划，符合「提示词能改、参考素材也能自由改」。
-->
<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { assetVariantAPI, storyboardAPI } from '~/composables/useApi'
import { thumbOf } from '~/composables/useMedia'
import { toastError } from '~/composables/useToast'

const props = defineProps({
  storyboardId: { type: Number, default: 0 },
  assets: { type: Array, default: () => [] },
  groups: { type: Array, default: () => [] },
  readonly: { type: Boolean, default: false },
})
const emit = defineEmits(['changed', 'preview'])
const { t } = useI18n()

const overrides = ref({ variants: {}, pinned: [], replacements: {} })
const saving = ref(false)
const loadingPicks = ref(false)
/** kind:id -> 资产包里所有有图的变体 */
const packMap = ref({})
/** 多图时的预览选择弹层 */
const picker = ref({ open: false, asset: null, variants: [] })

function assetKey(kind, id) {
  return `${kind}:${id}`
}

function assetImageSrc(item) {
  const raw = item?.image_url || item?.imageUrl || ''
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw) || raw.startsWith('/')) return raw
  return `/${raw}`
}

function hasImage(asset) {
  return Boolean(asset?.imageUrl || asset?.ready)
}

async function load() {
  if (!props.storyboardId) return
  loadingPicks.value = true
  try {
    const res = await storyboardAPI.referenceOverrides(props.storyboardId)
    overrides.value = {
      variants: { ...(res?.overrides?.variants || {}) },
      pinned: [...(res?.overrides?.pinned || [])],
      replacements: { ...(res?.overrides?.replacements || {}) },
    }
  } catch (e) {
    toastError(e)
  } finally {
    loadingPicks.value = false
  }
}

/** 该素材是否已选进本镜：plan 绑定或我们钉的覆盖图都算已选。 */
function isPicked(asset) {
  if (!asset) return false
  if (overrides.value.pinned.some(pin => pin.kind === asset.kind && pin.asset_id === asset.id)) return true
  if (overrides.value.variants[assetKey(asset.kind, asset.id)] != null) return true
  return Boolean(asset.bound)
}

/** 是否已被本组件覆盖过（换过变体或钉入）；决定再点一下是移出还是选图。 */
function isOverridden(asset) {
  if (overrides.value.pinned.some(pin => pin.kind === asset.kind && pin.asset_id === asset.id)) return true
  return overrides.value.variants[assetKey(asset.kind, asset.id)] != null
}

function makePin(asset, variant) {
  return {
    kind: asset.kind,
    asset_id: asset.id,
    variant_id: variant?.id || null,
    url: variant?.image_url || asset.imageUrl,
    name: variant?.label && !variant.is_primary ? `${asset.name}·${variant.label}` : asset.name,
  }
}

async function applyPick(asset, variant) {
  if (props.readonly) return
  const url = variant?.image_url || asset.imageUrl
  if (!url) return toast.error(t('episode.ref.noImageHint'))
  const key = assetKey(asset.kind, asset.id)
  const pinIdx = overrides.value.pinned.findIndex(pin => pin.kind === asset.kind && pin.asset_id === asset.id)

  // 已被本组件覆盖过 → 再点一下移出，回到计划绑定的图
  if (isOverridden(asset)) {
    if (pinIdx >= 0) overrides.value.pinned.splice(pinIdx, 1)
    delete overrides.value.variants[key]
    await save()
    return
  }

  // 计划已绑定这个素材 → 用变体覆盖（位次不变、不产生第二张图）
  if (asset.bound && variant?.id) {
    overrides.value.variants[key] = variant.id
    await save()
    return
  }

  // 计划未绑定 → 把这张图钉进本镜作为新增参考；场景单选先移除旧的
  if (asset.kind === 'scene') {
    overrides.value.pinned = overrides.value.pinned.filter(pin => pin.kind !== 'scene')
  }
  overrides.value.pinned.push(makePin(asset, variant))
  await save()
}

async function save() {
  if (saving.value || !props.storyboardId) return
  saving.value = true
  try {
    const res = await storyboardAPI.saveReferenceOverrides(props.storyboardId, overrides.value)
    overrides.value = {
      variants: { ...(res?.overrides?.variants || {}) },
      pinned: [...(res?.overrides?.pinned || [])],
      replacements: { ...(res?.overrides?.replacements || {}) },
    }
    emit('changed', res)
    toast.success(t('episode.ref.pickSaved'))
  } catch (e) {
    toastError(e)
  } finally {
    saving.value = false
  }
}

async function onCardClick(asset) {
  if (props.readonly) return
  if (!hasImage(asset)) return toast.error(t('episode.ref.noImageHint'))
  const key = assetKey(asset.kind, asset.id)
  try {
    if (!packMap.value[key]) {
      const res = await assetVariantAPI.list(asset.kind, asset.id)
      const images = (res?.variants || []).filter(v => v.image_url)
      packMap.value = { ...packMap.value, [key]: images }
    }
    const images = packMap.value[key] || []
    if (images.length <= 1) {
      await applyPick(asset, images[0] || { image_url: asset.imageUrl })
    } else {
      picker.value = { open: true, asset, variants: images }
    }
  } catch (e) {
    toastError(e)
  }
}

async function chooseVariant(variant) {
  const asset = picker.value.asset
  picker.value = { open: false, asset: null, variants: [] }
  if (asset) await applyPick(asset, variant)
}

function closePicker() {
  picker.value = { open: false, asset: null, variants: [] }
}

function groupAssets(kind) {
  return (props.assets || []).filter(a => a.kind === kind)
}

watch(() => props.storyboardId, load, { immediate: true })
</script>

<template>
  <div class="ref-picker">
    <div class="storyboard-ref-list is-embedded">
      <template v-for="g in groups" :key="g.kind">
        <div v-if="groupAssets(g.kind).length" class="storyboard-ref-group">
          <div class="storyboard-ref-group-label">{{ g.label }} <span class="dim">· {{ g.hint }}</span></div>
          <div
            v-for="asset in groupAssets(g.kind)"
            :key="asset.key"
            :class="['storyboard-ref-item', { bound: isPicked(asset), 'is-readonly': readonly }]"
            :title="isPicked(asset) ? t('episode.ref.clickRemove') : t('episode.ref.clickAdd')"
            @click="onCardClick(asset)"
          >
            <button
              type="button"
              class="storyboard-ref-thumb"
              :disabled="!asset.ready"
              @click.stop="asset.ready && emit('preview', assetImageSrc({ imageUrl: asset.imageUrl }), `${asset.name} ${asset.typeLabel}`)"
            >
              <img v-if="asset.ready" :src="thumbOf(assetImageSrc({ imageUrl: asset.imageUrl }))" class="previewable-image" loading="lazy" />
              <span v-else>{{ asset.kind === 'scene' ? t('episode.ref.shortScene') : asset.kind === 'prop' ? t('episode.ref.shortProp') : t('episode.ref.shortChar') }}</span>
            </button>
            <div class="storyboard-ref-main">
              <span class="storyboard-ref-name">
                {{ asset.name }}
                <span class="storyboard-ref-scope">{{ asset.linked ? '' : t('episode.ref.projectAsset') }}</span>
              </span>
              <span class="storyboard-ref-meta">{{ asset.typeLabel }} · {{ asset.meta }}</span>
              <span :class="['storyboard-ref-state', isPicked(asset) ? 'is-ready' : '']">
                {{ isPicked(asset) ? t('episode.ref.picked') : (asset.ready ? t('episode.ref.unbound') : t('episode.ref.notReady')) }}
              </span>
              <button v-if="!asset.ready" type="button" class="storyboard-ref-goto" @click.stop="emit('gotoAssets')">{{ t('episode.ref.gotoGenerate') }}</button>
              <span v-if="(packMap[assetKey(asset.kind, asset.id)] || []).length > 1" class="ref-picker-count">{{ t('episode.ref.packCount', { n: (packMap[assetKey(asset.kind, asset.id)] || []).length }) }}</span>
            </div>
          </div>
        </div>
      </template>
      <div v-if="!assets.length" class="storyboard-ref-empty">{{ t('episode.ref.empty') }}</div>
    </div>

    <!-- 资产包多图：预览挑一张 -->
    <div v-if="picker.open" class="ref-picker-mask" @click.self="closePicker">
      <div class="ref-picker-dialog" role="dialog" :aria-label="t('episode.ref.packTitle')">
        <div class="ref-picker-dialog-head">
          <span class="ref-picker-dialog-title">{{ t('episode.ref.packTitle') }} · {{ picker.asset?.name }}</span>
          <button type="button" class="btn btn-sm btn-ghost" @click="closePicker">{{ t('common.close') }}</button>
        </div>
        <p class="ref-picker-dialog-hint">{{ t('episode.ref.packHint') }}</p>
        <div class="ref-picker-dialog-grid">
          <button
            v-for="v in picker.variants"
            :key="v.id"
            type="button"
            class="ref-picker-variant"
            @click="chooseVariant(v)"
          >
            <img :src="thumbOf(assetImageSrc({ imageUrl: v.image_url }))" class="ref-picker-variant-img" loading="lazy" />
            <span class="ref-picker-variant-label">{{ v.label || t('episode.ref.primary') }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 从 episode.vue 迁移：列表原样式必须随组件一起过来，否则 scoped 下全裸 */
.storyboard-ref-list {
  min-height: 0;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
/* 嵌入中栏时：不自带内边距；高度封顶内部滚动，避免把下方提示词顶出首屏 */
.storyboard-ref-list.is-embedded { overflow: visible; padding: 0; }
.storyboard-ref-group {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
}
.storyboard-ref-group + .storyboard-ref-group {
  margin-top: 4px;
}
.storyboard-ref-group-label {
  grid-column: 1 / -1;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-3);
  letter-spacing: 0.02em;
  padding: 0 2px;
}
.storyboard-ref-scope-hint {
  margin: 2px 0 6px;
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--text-3);
}
.storyboard-ref-scope {
  display: inline-block;
  margin-left: 5px;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--surface-outline);
  color: var(--text-3);
  font-size: 9.5px;
  font-weight: 600;
  vertical-align: 1px;
}
.storyboard-ref-scope:empty { display: none; }
.storyboard-ref-goto {
  flex-shrink: 0;
  align-self: center;
  border: none;
  background: transparent;
  padding: 0 2px;
  border-radius: var(--radius-sm, 6px);
  font-size: 10.5px;
  font-weight: 600;
  color: var(--accent);
  cursor: pointer;
}
.storyboard-ref-goto:hover {
  background: var(--accent-bg);
}
.storyboard-ref-item {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
  padding: 5px 7px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--surface-raised);
  cursor: pointer;
  transition: border-color 0.15s var(--ease-out), opacity 0.15s var(--ease-out);
}
.storyboard-ref-item:not(.is-readonly):hover { border-color: var(--accent); }
.storyboard-ref-item:not(.bound) {
  background: transparent;
  border-color: var(--border);
  opacity: 0.72;
}
.storyboard-ref-item:not(.bound):not(.is-readonly):hover { opacity: 1; border-color: var(--accent); }
.storyboard-ref-item:not(.bound) .storyboard-ref-main .storyboard-ref-name { color: var(--text-2); }
.storyboard-ref-item.bound {
  border-color: var(--accent);
  background: var(--accent-bg);
}
.storyboard-ref-item.bound:not(.is-readonly):hover { border-color: var(--accent); }
.storyboard-ref-item.is-readonly { cursor: default; }
.storyboard-ref-thumb {
  width: 30px;
  aspect-ratio: 1;
  border-radius: var(--radius-sm);
  border: 1px solid var(--surface-outline);
  overflow: hidden;
  background: var(--bg-2);
  color: var(--text-3);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 800;
}
.storyboard-ref-thumb:disabled { cursor: default; }
.storyboard-ref-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.storyboard-ref-main { min-width: 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 6px; }
.storyboard-ref-name {
  flex: none;
  max-width: 42%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 700;
  color: var(--text-0);
}
.storyboard-ref-state {
  flex-shrink: 0;
  margin-left: auto;
  font-size: 10px;
  color: var(--text-3);
}
.storyboard-ref-state.is-ready { color: var(--success); }
.storyboard-ref-meta {
  flex: 1;
  min-width: 0;
  font-size: 10.5px;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.storyboard-ref-empty {
  padding: 14px 10px;
  color: var(--text-3);
  font-size: 12px;
  line-height: 1.5;
  border: 1px dashed var(--surface-outline);
  border-radius: var(--radius);
}

.ref-picker-count { font-size: 10px; color: var(--accent); margin-left: 6px; }
.ref-picker-mask { position: fixed; inset: 0; z-index: 1000; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; padding: 20px; }
.ref-picker-dialog { width: min(680px, 92vw); max-height: 86vh; overflow: auto; background: var(--bg-surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px; }
.ref-picker-dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.ref-picker-dialog-title { font-weight: 600; font-size: 14px; }
.ref-picker-dialog-hint { font-size: 12px; color: var(--text-3); margin: 6px 0 12px; }
.ref-picker-dialog-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; }
.ref-picker-variant { display: flex; flex-direction: column; gap: 6px; padding: 6px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-2); cursor: pointer; }
.ref-picker-variant:hover { border-color: var(--accent); }
.ref-picker-variant-img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 6px; display: block; }
.ref-picker-variant-label { font-size: 11px; text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
