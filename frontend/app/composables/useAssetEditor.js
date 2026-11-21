// 计划点8（2026-11）：episode.vue 资产编辑域下沉为独立 composable（详情弹层 / 手动新增 / 删除确认 /
// 最终提示词生成 / 参考图与图片上传）。函数体自页面原样搬移，未改时序与 API 调用顺序。
// 只读契约：chars / scenes / propItems / epId / dramaId 作为只读入参；refresh / ensureOnline /
// chatModelOverride / chatConfigId / isPending*Image 以句柄注入；写共享数组条目的
// applyFinalPrompt / persistAssetRefs（含 saveAssetDetail / updateCharacterVoice）按契约留在主文件。
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { characterAPI, sceneAPI, propAPI, uploadAPI } from './useApi'
import { toastError } from './useToast'
import { checkUploadFile, uploadErrorKey } from '~/utils/upload-guard'

export function useAssetEditor({
  chars, scenes, propItems, epId, dramaId,
  refresh, ensureOnline, chatModelOverride, chatConfigId,
  isPendingCharImage, isPendingSceneImage, isPendingPropImage,
  applyFinalPrompt, persistAssetRefs,
}) {
  const { t } = useI18n()

  // 弹窗只保存资产 id，item 由当前数组派生：refresh 替换数组后弹窗自动拿到新数据
  const assetDetail = ref({ open: false, type: '', id: null })
  const assetDetailItem = computed(() => {
    if (!assetDetail.value.open || assetDetail.value.id === null) return null
    const list = assetDetail.value.type === 'character'
      ? chars.value
      : assetDetail.value.type === 'scene'
        ? scenes.value
        : propItems.value
    return (list || []).find(item => item.id === assetDetail.value.id) || null
  })
  const assetDetailRefs = computed(() => assetRefs(assetDetailItem.value))
  const assetDetailDraft = ref({ appearance: '', styling: '', prompt: '', lighting: '', description: '' })
  // 最终提示词手动编辑：dirty 时才随保存提交，避免无修改保存误清空 Agent 生成的提示词
  const assetPromptDraft = ref('')
  const assetPromptDirty = ref(false)
  const savingAssetDetail = ref(false)

  function openAssetDetail(type, item) {
    if (!item) return
    assetDetail.value = { open: true, type, id: item.id }
    assetDetailDraft.value = {
      appearance: item.appearance || '',
      styling: item.styling || '',
      prompt: item.prompt || (type === 'prop' ? '' : item.description) || '',
      lighting: item.lighting || '',
      description: item.description || '',
    }
    assetPromptDraft.value = item.final_prompt || item.finalPrompt || ''
    assetPromptDirty.value = false
  }

  function closeAssetDetail() {
    assetDetail.value = { open: false, type: '', id: null }
    assetDetailDraft.value = { appearance: '', styling: '', prompt: '', lighting: '', description: '' }
    assetPromptDraft.value = ''
    assetPromptDirty.value = false
  }

  // ─── 手动新增资产 ────────────────────────────────────────────
  // 类型短显示名渲染时求值（不模块级固化），逻辑判断一律用 kind code
  const assetKindLabelMap = computed(() => ({
    character: t('common.role'),
    scene: t('common.scene'),
    prop: t('common.prop'),
  }))
  function assetKindLabel(type) {
    return assetKindLabelMap.value[type] || t('episode.asset.fallbackType')
  }
  const assetCreate = ref({ open: false, type: 'character', saving: false })
  const assetCreateDraft = ref({})
  const assetCreateTypeLabel = computed(() => assetKindLabel(assetCreate.value.type))

  function openAssetCreate(type) {
    assetCreateDraft.value = { name: '', role: '', appearance: '', styling: '', location: '', time: '', prompt: '', lighting: '', type: '', description: '' }
    assetCreate.value = { open: true, type, saving: false }
  }

  async function saveAssetCreate() {
    const d = assetCreateDraft.value
    const type = assetCreate.value.type
    if (assetCreate.value.saving) return
    if (type === 'scene' ? !d.location?.trim() : !d.name?.trim()) {
      toast.warning(type === 'scene' ? t('episode.create.locationRequired') : t('episode.create.nameRequired'))
      return
    }
    assetCreate.value.saving = true
    try {
      const base = { drama_id: dramaId, episode_id: epId.value }
      if (type === 'character') await characterAPI.create({ ...base, name: d.name, role: d.role, appearance: d.appearance, styling: d.styling })
      else if (type === 'scene') await sceneAPI.create({ ...base, location: d.location, time: d.time, prompt: d.prompt, lighting: d.lighting })
      else await propAPI.create({ ...base, name: d.name, type: d.type, description: d.description })
      toast.success(t('episode.create.created', { type: assetCreateTypeLabel.value }))
      assetCreate.value.open = false
      await refresh()
    } catch (e) {
      toastError(e)
    } finally {
      assetCreate.value.saving = false
    }
  }

  // ─── 删除资产 ────────────────────────────────────────────────
  const assetDelete = ref({ open: false, type: '', item: null, loading: false })
  const assetDeleteTypeLabel = computed(() => assetKindLabel(assetDelete.value.type))
  const assetDeleteName = computed(() => assetDelete.value.item?.name || assetDelete.value.item?.location || '')

  function askDeleteAsset(type, item) {
    assetDelete.value = { open: true, type, item, loading: false }
  }

  async function confirmDeleteAsset() {
    const { type, item } = assetDelete.value
    if (!item || assetDelete.value.loading) return
    assetDelete.value.loading = true
    try {
      if (type === 'character') await characterAPI.del(item.id)
      else if (type === 'scene') await sceneAPI.del(item.id)
      else await propAPI.del(item.id)
      toast.success(t('episode.delete.deleted', { type: assetDeleteTypeLabel.value }))
      assetDelete.value.open = false
      if (assetDetail.value.open && assetDetail.value.type === type && assetDetail.value.id === item.id) closeAssetDetail()
      await refresh()
    } catch (e) {
      toastError(e)
    } finally {
      assetDelete.value.loading = false
    }
  }

  function onAssetPromptInput(event) {
    assetPromptDraft.value = event.target.value
    assetPromptDirty.value = true
  }

  const assetFinalPrompt = computed(() => {
    const item = assetDetailItem.value
    return item?.final_prompt || item?.finalPrompt || ''
  })

  const generatingPromptKeys = ref([])

  function isGeneratingPrompt(type, id) {
    return generatingPromptKeys.value.includes(`${type}:${id}`)
  }

  /** 该资产图片是否在外层「生成」流程中（含提示词阶段与生图阶段） */
  function isAssetImagePending(type, id) {
    return type === 'character' ? isPendingCharImage(id) : type === 'scene' ? isPendingSceneImage(id) : isPendingPropImage(id)
  }

  /**
   * 生成最终提示词（弹窗按钮与外层两段式生图共用同一 key 状态，避免重复触发）
   * force=true 时忽略已有提示词强制重新生成
   * 返回最终提示词；生成失败由接口抛错，Agent 返回空时返回 ''
   */
  async function ensureAssetPrompt(type, id, force = false) {
    const key = `${type}:${id}`
    if (generatingPromptKeys.value.includes(key)) return ''
    generatingPromptKeys.value.push(key)
    try {
      const res = type === 'character'
        ? await characterAPI.generatePrompt(id, epId.value, force, chatModelOverride(), chatConfigId())
        : type === 'scene'
          ? await sceneAPI.generatePrompt(id, epId.value, force, chatModelOverride(), chatConfigId())
          : await propAPI.generatePrompt(id, epId.value, force, chatModelOverride(), chatConfigId())
      const fp = res?.final_prompt || res?.finalPrompt || ''
      if (fp) applyFinalPrompt(type, id, fp)
      return fp
    } finally {
      generatingPromptKeys.value = generatingPromptKeys.value.filter(k => k !== key)
    }
  }

  /** 弹窗内生成最终提示词（不生图）；已有最终提示词时重新生成（force） */
  async function genAssetFinalPrompt() {
    const detail = assetDetail.value
    const item = assetDetailItem.value
    if (!detail.open || !item) return
    const force = !!assetFinalPrompt.value
    try {
      const fp = await ensureAssetPrompt(detail.type, item.id, force)
      if (!fp) throw new Error(t('episode.asset.promptGenFailedRetry'))
      assetPromptDraft.value = fp
      assetPromptDirty.value = false
      toast.success(force ? t('episode.asset.promptRegenerated') : t('episode.asset.promptGenerated'))
    } catch (e) {
      toastError(e, { fallback: 'episode.asset.promptGenFailed' })
    }
  }

  async function copyAssetFinalPrompt() {
    const text = assetPromptDraft.value || assetFinalPrompt.value
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('episode.asset.promptCopied'))
    } catch {
      toast.error(t('episode.asset.copyFailed'))
    }
  }

  function assetImageSrc(item) {
    const raw = item?.image_url || item?.imageUrl || ''
    if (!raw) return ''
    if (/^https?:\/\//i.test(raw) || raw.startsWith('/')) return raw
    return `/${raw}`
  }

  function assetDetailTitle(type, item) {
    if (!item) return ''
    if (type === 'character') return item.name || t('episode.asset.unnamedChar')
    if (type === 'prop') return item.name || t('episode.asset.unnamedProp')
    return item.location || t('episode.asset.unnamedScene')
  }

  /** 资产详情弹窗 kicker / aria-label 用长标签 */
  function assetTypeLabel(type) {
    return { character: t('episode.asset.typeChar'), scene: t('episode.asset.typeScene'), prop: t('episode.asset.typeProp') }[type] || t('episode.asset.fallbackType')
  }

  /** 资产详情预览图标题（角色形象/场景图/道具图） */
  function assetDetailImageTitle(type, item) {
    if (!item) return ''
    const kindLabel = type === 'character' ? t('episode.asset.charPortrait') : type === 'scene' ? t('episode.asset.sceneImage') : t('common.prop')
    return `${assetDetailTitle(type, item)} ${kindLabel}`
  }

  function characterAppearanceValue(char) {
    return char?.appearance || t('episode.asset.appearanceTodo')
  }

  function characterStylingValue(char) {
    return char?.styling || t('episode.asset.stylingTodo')
  }

  function characterVisualSummary(char) {
    return `${t('episode.asset.appearance')}${characterAppearanceValue(char)} · ${t('episode.asset.styling')}${characterStylingValue(char)}`
  }

  function sceneDescriptionValue(scene) {
    return scene?.prompt || scene?.description || t('episode.asset.sceneDescTodo')
  }

  function sceneLightingValue(scene) {
    return scene?.lighting || t('episode.asset.sceneLightTodo')
  }

  function pickFile(accept, cb) {
    if (!ensureOnline()) return
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.onchange = () => {
      const f = input.files?.[0]
      if (!f) return
      const check = checkUploadFile(f, 'image')
      if (!check.ok) { toast.error(t(uploadErrorKey(check, 'image'))); return }
      cb(f)
    }
    input.click()
  }

  function pickFiles(accept, cb) {
    if (!ensureOnline()) return
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = true
    input.onchange = () => {
      const files = Array.from(input.files || [])
      const valid = []
      const notified = new Set()
      for (const f of files) {
        const check = checkUploadFile(f, 'image')
        if (check.ok) { valid.push(f); continue }
        const key = uploadErrorKey(check, 'image')
        if (notified.has(key)) continue
        notified.add(key)
        toast.error(t(key))
      }
      if (valid.length) cb(valid)
    }
    input.click()
  }

  // ===== 资产参考图（生成条件图：参与生成，但不替换资产成图）=====
  const MAX_ASSET_REFS = 6

  function parseAssetRefs(value) {
    if (Array.isArray(value)) return value.map(String).filter(Boolean)
    if (typeof value === 'string' && value.trim()) {
      try {
        const parsed = JSON.parse(value)
        return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : []
      } catch {
        return []
      }
    }
    return []
  }

  function assetRefs(item) {
    return parseAssetRefs(item?.reference_images ?? item?.referenceImages)
  }

  function assetRefSrc(value) {
    const raw = String(value || '')
    if (!raw) return ''
    // data URL 不能被当成站内相对路径再拼一次 /
    if (/^(https?:\/\/|data:)/i.test(raw) || raw.startsWith('/')) return raw
    return `/${raw}`
  }

  const uploadingRefKeys = ref([])
  function isUploadingAssetRef(kind, id) {
    return uploadingRefKeys.value.includes(`${kind}:${id}`)
  }

  function addAssetReferences(type, item) {
    if (!item?.id) return
    const key = `${type}:${item.id}`
    const existing = assetRefs(item)
    const room = MAX_ASSET_REFS - existing.length
    if (room <= 0) {
      toast.info(t('episode.asset.refLimit'))
      return
    }
    pickFiles('image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp', async (files) => {
      if (uploadingRefKeys.value.includes(key)) return
      uploadingRefKeys.value.push(key)
      try {
        const uploaded = []
        for (const file of files.slice(0, room)) {
          try {
            const res = await uploadAPI.image(file, dramaId)
            uploaded.push(res.path)
          } catch (error) {
            toastError(error)
          }
        }
        if (!uploaded.length) return
        await persistAssetRefs(type, item, [...existing, ...uploaded])
        toast.success(t('episode.asset.refAdded'))
      } catch (error) {
        toastError(error)
      } finally {
        uploadingRefKeys.value = uploadingRefKeys.value.filter(entry => entry !== key)
      }
    })
  }

  async function removeAssetReference(type, item, index) {
    if (!item?.id) return
    const next = assetRefs(item).filter((_, i) => i !== index)
    try {
      await persistAssetRefs(type, item, next)
      toast.success(t('episode.asset.refRemoved'))
    } catch (error) {
      toastError(error)
    }
  }

  // ===== 资产图片手动上传（角色形象 / 场景图 / 道具图）=====
  // 上传类型显示名渲染时求值
  const assetUploadLabelMap = computed(() => ({
    character: t('episode.asset.charPortrait'),
    scene: t('episode.asset.sceneImage'),
    prop: t('episode.asset.propImage'),
  }))
  const uploadingAssetKeys = ref([])
  function isUploadingAsset(kind, id) { return uploadingAssetKeys.value.includes(`${kind}:${id}`) }
  function uploadAssetImage(kind, id) {
    pickFile('image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp', async (file) => {
      const key = `${kind}:${id}`
      if (!uploadingAssetKeys.value.includes(key)) uploadingAssetKeys.value.push(key)
      try {
        const res = await uploadAPI.image(file, dramaId)
        // 与生图回写保持一致：存相对路径（static/...），前端展示时补前导斜杠
        const payload = { image_url: res.path, local_path: res.path }
        if (kind === 'character') await characterAPI.update(id, payload)
        else if (kind === 'scene') await sceneAPI.update(id, payload)
        else await propAPI.update(id, payload)
        toast.success(t('episode.upload.assetDone', { type: assetUploadLabelMap.value[kind] || '' }))
        await refresh()
      } catch (e) {
        toastError(e)
      } finally {
        uploadingAssetKeys.value = uploadingAssetKeys.value.filter(k => k !== key)
      }
    })
  }

  return {
    // 状态
    assetDetail, assetDetailItem, assetDetailRefs, assetDetailDraft,
    assetPromptDraft, assetPromptDirty, savingAssetDetail,
    assetCreate, assetCreateDraft, assetCreateTypeLabel,
    assetDelete, assetDeleteTypeLabel, assetDeleteName,
    assetFinalPrompt,
    // 动作
    openAssetDetail, closeAssetDetail, openAssetCreate, saveAssetCreate,
    askDeleteAsset, confirmDeleteAsset, onAssetPromptInput,
    isGeneratingPrompt, isAssetImagePending, ensureAssetPrompt,
    genAssetFinalPrompt, copyAssetFinalPrompt,
    addAssetReferences, removeAssetReference, isUploadingAssetRef, isUploadingAsset, uploadAssetImage,
    pickFile, pickFiles,
    // 工具与标签
    assetRefs, assetRefSrc, MAX_ASSET_REFS,
    assetImageSrc, assetDetailTitle, assetTypeLabel, assetDetailImageTitle,
    characterAppearanceValue, characterStylingValue, characterVisualSummary,
    sceneDescriptionValue, sceneLightingValue,
  }
}
