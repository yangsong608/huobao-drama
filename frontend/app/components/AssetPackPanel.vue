<!--
  资产包面板：同一主体（人物 / 场景 / 道具）的不同年龄、穿着、状态。

  设计要点：
  - 主资产永远存在：主体自身的图片就是主资产，删掉其他变体不影响任何镜头。
  - 「设为主资产」会同步主体图片，因此未指定变体的镜头立刻跟着换。
  - 手动添加的变体默认不是主资产，避免误改默认引用。
-->
<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { assetVariantAPI, uploadAPI } from '~/composables/useApi'
import { toastError } from '~/composables/useToast'

const props = defineProps({
  kind: { type: String, required: true },
  assetId: { type: Number, required: true },
  assetName: { type: String, default: '' },
})

const emit = defineEmits(['changed'])
const { t } = useI18n()

const variants = ref([])
const loading = ref(false)
const busyId = ref(0)
const adding = ref(false)
const uploading = ref(false)
const newLabel = ref('')
const newAge = ref('')
const newOutfit = ref('')
const newState = ref('')
const newImageUrl = ref('')
const fileInput = ref(null)

const hasVariants = computed(() => variants.value.length > 0)
const nonPrimaryCount = computed(() => variants.value.filter(item => !item.is_primary).length)

async function load() {
  if (!props.assetId) return
  loading.value = true
  try {
    const res = await assetVariantAPI.list(props.kind, props.assetId)
    variants.value = res?.variants || []
  } catch (e) {
    variants.value = []
    toastError(e)
  } finally {
    loading.value = false
  }
}

watch(() => [props.kind, props.assetId], load, { immediate: true })

function resetForm() {
  newLabel.value = ''
  newAge.value = ''
  newOutfit.value = ''
  newState.value = ''
  newImageUrl.value = ''
  adding.value = false
}

async function submitAdd() {
  const label = newLabel.value.trim()
  const imageUrl = newImageUrl.value.trim()
  if (!label) return toast.error(t('assetPack.labelRequired'))
  if (!imageUrl) return toast.error(t('assetPack.imageRequired'))
  busyId.value = -1
  try {
    const attributes = {}
    if (newAge.value.trim()) attributes.age = newAge.value.trim()
    if (newOutfit.value.trim()) attributes.outfit = newOutfit.value.trim()
    if (newState.value.trim()) attributes.state = newState.value.trim()
    await assetVariantAPI.create(props.kind, props.assetId, {
      label,
      image_url: imageUrl,
      attributes: Object.keys(attributes).length ? attributes : undefined,
      source_kind: 'manual',
    })
    toast.success(t('assetPack.added'))
    resetForm()
    await load()
    emit('changed')
  } catch (e) {
    toastError(e)
  } finally {
    busyId.value = 0
  }
}

async function onFileChange(event) {
  const file = event.target?.files?.[0]
  if (!file) return
  uploading.value = true
  try {
    const res = await uploadAPI.image(file)
    newImageUrl.value = res?.url || res?.path || ''
    if (!newImageUrl.value) toast.error(t('assetPack.uploadFailed'))
  } catch (e) {
    toastError(e)
  } finally {
    uploading.value = false
    if (fileInput.value) fileInput.value.value = ''
  }
}

async function promote(variant) {
  busyId.value = variant.id
  try {
    await assetVariantAPI.promote(props.kind, props.assetId, variant.id)
    toast.success(t('assetPack.promoted', { label: variant.label }))
    await load()
    emit('changed')
  } catch (e) {
    toastError(e)
  } finally {
    busyId.value = 0
  }
}

async function remove(variant) {
  if (variant.is_primary) return toast.error(t('assetPack.primaryNotRemovable'))
  busyId.value = variant.id
  try {
    await assetVariantAPI.remove(props.kind, props.assetId, variant.id)
    toast.success(t('assetPack.removed', { label: variant.label }))
    await load()
    emit('changed')
  } catch (e) {
    toastError(e)
  } finally {
    busyId.value = 0
  }
}

function attributeText(variant) {
  const attrs = variant.attributes || {}
  return Object.values(attrs).filter(Boolean).join(' · ')
}
</script>

<template>
  <section class="asset-pack">
    <div class="asset-pack-head">
      <span class="asset-pack-title">{{ t('assetPack.title') }}</span>
      <span class="dim">{{ t('assetPack.sub', { n: nonPrimaryCount }) }}</span>
      <button class="btn btn-sm" :disabled="loading" @click="adding ? resetForm() : (adding = true)">
        {{ adding ? t('common.cancel') : t('assetPack.add') }}
      </button>
    </div>

    <p class="asset-pack-hint">{{ t('assetPack.hint') }}</p>

    <div v-if="adding" class="asset-pack-form">
      <div class="asset-pack-form-row">
        <input v-model="newLabel" class="input" :placeholder="t('assetPack.labelPlaceholder')" />
        <input v-model="newAge" class="input" :placeholder="t('assetPack.agePlaceholder')" />
        <input v-model="newOutfit" class="input" :placeholder="t('assetPack.outfitPlaceholder')" />
        <input v-model="newState" class="input" :placeholder="t('assetPack.statePlaceholder')" />
      </div>
      <div class="asset-pack-form-row">
        <input v-model="newImageUrl" class="input" :placeholder="t('assetPack.imagePlaceholder')" />
        <input ref="fileInput" type="file" accept="image/*" class="asset-pack-file" @change="onFileChange" />
        <button class="btn btn-sm" :disabled="uploading" @click="fileInput?.click()">
          {{ uploading ? t('assetPack.uploading') : t('assetPack.upload') }}
        </button>
        <button class="btn btn-sm btn-primary" :disabled="busyId === -1" @click="submitAdd">
          {{ busyId === -1 ? t('assetPack.saving') : t('assetPack.confirmAdd') }}
        </button>
      </div>
    </div>

    <div v-if="loading" class="asset-pack-empty">{{ t('common.loading') }}…</div>
    <div v-else-if="!hasVariants" class="asset-pack-empty">{{ t('assetPack.empty') }}</div>
    <div v-else class="asset-pack-grid">
      <figure
        v-for="variant in variants"
        :key="variant.id"
        class="asset-pack-item"
        :class="{ 'is-primary': variant.is_primary }"
      >
        <img v-if="variant.image_url" :src="variant.image_url" :alt="variant.label" class="asset-pack-img" />
        <div v-else class="asset-pack-img asset-pack-img--empty">{{ t('assetPack.noImage') }}</div>
        <figcaption>
          <div class="asset-pack-item-head">
            <strong>{{ variant.label }}</strong>
            <span v-if="variant.is_primary" class="tag tag-primary">{{ t('assetPack.primary') }}</span>
          </div>
          <div v-if="attributeText(variant)" class="dim asset-pack-attrs">{{ attributeText(variant) }}</div>
          <div class="asset-pack-actions">
            <button
              v-if="!variant.is_primary"
              class="btn btn-sm"
              :disabled="busyId === variant.id"
              @click="promote(variant)"
            >
              {{ t('assetPack.promote') }}
            </button>
            <button
              v-if="!variant.is_primary"
              class="btn btn-sm btn-ghost"
              :disabled="busyId === variant.id"
              @click="remove(variant)"
            >
              {{ t('assetPack.remove') }}
            </button>
            <span v-else class="dim">{{ t('assetPack.primaryHint') }}</span>
          </div>
        </figcaption>
      </figure>
    </div>
  </section>
</template>

<style scoped>
.asset-pack { border: 1px solid var(--border); border-radius: 10px; padding: 12px; margin-top: 14px; }
.asset-pack-head { display: flex; align-items: center; gap: 8px; }
.asset-pack-title { font-weight: 600; font-size: 13px; }
.asset-pack-head .dim { flex: 1; font-size: 12px; }
.asset-pack-hint { margin: 6px 0 10px; font-size: 12px; color: var(--text-3); }
.asset-pack-form { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
.asset-pack-form-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.asset-pack-form-row .input { flex: 1; min-width: 120px; }
.asset-pack-file { display: none; }
.asset-pack-empty { font-size: 12px; color: var(--text-3); padding: 10px 0; }
.asset-pack-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
.asset-pack-item { margin: 0; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--bg-surface); }
.asset-pack-item.is-primary { border-color: var(--accent); }
.asset-pack-img { width: 100%; aspect-ratio: 1; object-fit: cover; display: block; background: var(--bg-2); }
.asset-pack-img--empty { display: flex; align-items: center; justify-content: center; font-size: 12px; color: var(--text-3); }
.asset-pack-item figcaption { padding: 8px; }
.asset-pack-item-head { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.asset-pack-attrs { font-size: 11px; margin-top: 2px; }
.asset-pack-actions { display: flex; gap: 6px; margin-top: 6px; align-items: center; font-size: 11px; }
.tag-primary { background: var(--accent); color: var(--on-accent); }
</style>
