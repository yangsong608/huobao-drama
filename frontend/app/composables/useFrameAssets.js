// 计划点8（2026-11）：episode.vue「末帧资产 / 画面校验 / 参考素材绑定」域下沉为独立 composable。
// 只读契约：sbs / selectedSb / previewVideoUrl 等共享状态一律作为只读入参传入，函数体自页面原样搬移，
// 未改任何时序与 API 调用顺序；写共享状态的 setStoryboardFirstFrameLocal / linkBoundAssetToEpisode
// 与最终提示词覆盖三函数（finalPromptOverrideValue / autoFinalPromptFor / finalGenerationPrompt）
// 按契约留在主文件，此处以函数句柄注入。
// 注：frameAssetAPI 以 '~/composables/useApi' 别名导入（护航测试对导入路径串有断言）。
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { storyboardAPI, frameAssetAPI } from '~/composables/useApi'
import { thumbOf } from './useMedia'
import { toastError } from './useToast'

export function useFrameAssets({
  epId, sbs, selectedSb, isComfyVideoMode, previewVideoUrl, isLocalH3Video,
  bindableChars, bindableScenes, bindableProps,
  episodeCharacterIdSet, episodeSceneIdSet, episodePropIdSet,
  isPendingCharImage, isPendingSceneImage, isPendingPropImage,
  assetImageSrc, videoSourceUrl,
  getPreviousStoryboard, getPreviousShotFrameRef, getAutoFrameReference,
  getFirstFrameImageForGeneration, getPromptReferenceEntries,
  injectFrameReferenceIntoBlocking,
  getStoryboardCharacterIds, getStoryboardPropIds, getStoryboardScene,
  getStoryboardCharacters, getStoryboardProps,
  updateField, toggleStoryboardCharacter, toggleStoryboardProp,
  setStoryboardFirstFrameLocal, linkBoundAssetToEpisode,
}) {
  const { t } = useI18n()

  const preflightReport = ref(null)
  const preflightStale = ref(false)
  const preflightBusy = ref(false)
  const acceptanceReport = ref(null)
  const acceptanceStale = ref(false)
  const acceptanceBusy = ref(false)

  // ===== 分镜末帧资产：只在本集生效，可设为镜头首帧作为下一镜转场开头 =====
  const frameAssets = ref([])
  const frameAssetExtracting = ref(false)
  const frameAssetBusyId = ref(null)

  const currentShotFirstFrame = computed(() => {
    const sb = selectedSb.value
    return sb?.first_frame_image || sb?.firstFrameImage || ''
  })
  const previousStoryboardForSelected = computed(() => getPreviousStoryboard(selectedSb.value))
  // 当前镜只关心上一镜有没有尾帧，不展示其他分镜的资产
  const episodeFrameAssets = computed(() => {
    const previous = previousStoryboardForSelected.value
    if (!previous) return []
    return frameAssets.value.filter(asset =>
      Number(asset?.storyboard_id ?? asset?.storyboardId) === Number(previous.id))
  })
  const previousShotFrameRef = computed(() => getPreviousShotFrameRef(selectedSb.value))

  function visualVerdictLabel(verdict) {
    const key = String(verdict || '')
    const labels = {
      pass: t('episode.visualCheck.verdictPass'),
      warn: t('episode.visualCheck.verdictWarn'),
      block: t('episode.visualCheck.verdictBlock'),
      fail: t('episode.visualCheck.verdictFail'),
      skipped: t('episode.visualCheck.verdictSkipped'),
    }
    return labels[key] || key
  }

  async function loadVisualReports(storyboardId) {
    preflightReport.value = null
    preflightStale.value = false
    acceptanceReport.value = null
    acceptanceStale.value = false
    if (!storyboardId) return
    try {
      const pre = await storyboardAPI.preflight(storyboardId)
      preflightReport.value = pre?.report || null
      preflightStale.value = Boolean(pre?.stale)
    } catch { /* 旧数据无报告 */ }
    try {
      const acc = await storyboardAPI.acceptance(storyboardId)
      acceptanceReport.value = acc?.report || null
      acceptanceStale.value = Boolean(acc?.stale)
    } catch { /* 旧数据无报告 */ }
  }

  watch(() => selectedSb.value?.id, (id) => { loadVisualReports(id) }, { immediate: true })

  async function runShotPreflight(sb) {
    if (!sb?.id || preflightBusy.value) return
    preflightBusy.value = true
    try {
      const report = await storyboardAPI.runPreflight(sb.id)
      preflightReport.value = report || null
      preflightStale.value = false
      toast.success(t('episode.visualCheck.preflightDone'))
    } catch (e) {
      toastError(e, { fallback: 'episode.visualCheck.preflightFailed' })
    } finally {
      preflightBusy.value = false
    }
  }

  async function runShotAcceptance(sb) {
    if (!sb?.id || acceptanceBusy.value) return
    acceptanceBusy.value = true
    try {
      const report = await storyboardAPI.runAcceptance(sb.id)
      acceptanceReport.value = report || null
      acceptanceStale.value = false
      toast.success(t('episode.visualCheck.acceptanceDone'))
    } catch (e) {
      toastError(e, { fallback: 'episode.visualCheck.acceptanceFailed' })
    } finally {
      acceptanceBusy.value = false
    }
  }
  const AUDIO_REVIEW_ACTIONS = {
    pending: { status: 'pending' },
    accepted: { status: 'accepted' },
    rejected: { status: 'rejected' },
    speaker_mismatch: { status: 'rejected', speaker_status: 'mismatch' },
    content_mismatch: { status: 'rejected', content_status: 'mismatch' },
    timing_mismatch: { status: 'rejected', timing_status: 'mismatch' },
    overlap_mismatch: { status: 'rejected', overlap_status: 'mismatch' },
    retry: { status: 'retry' },
  }

  function audioCueAction(cue) {
    if (cue?.status === 'retry') return 'retry'
    if (cue?.status === 'accepted') return 'accepted'
    if (cue?.speakerStatus === 'mismatch') return 'speaker_mismatch'
    if (cue?.contentStatus === 'mismatch') return 'content_mismatch'
    if (cue?.timingStatus === 'mismatch') return 'timing_mismatch'
    if (cue?.overlapStatus === 'mismatch') return 'overlap_mismatch'
    if (cue?.status === 'rejected') return 'rejected'
    return 'pending'
  }

  async function reviewAudioCue(cue, action, event) {
    const report = acceptanceReport.value
    const patch = AUDIO_REVIEW_ACTIONS[action]
    if (!report?.id || !cue?.cueKey || !patch) {
      if (event?.target) event.target.value = audioCueAction(cue)
      return
    }
    let note = ''
    if (['speaker_mismatch', 'content_mismatch', 'timing_mismatch', 'overlap_mismatch', 'rejected', 'retry'].includes(action)) {
      const entered = window.prompt(t('episode.visualCheck.audioReviewNotePrompt'), cue.note || '')
      if (entered === null) {
        if (event?.target) event.target.value = audioCueAction(cue)
        return
      }
      note = entered.trim()
    }
    try {
      const result = await storyboardAPI.reviewAcceptanceAudio(report.storyboard_id || selectedSb.value?.id, {
        report_id: report.id,
        cue_key: cue.cueKey,
        ...patch,
        note,
      })
      if (acceptanceReport.value && result?.audio) {
        acceptanceReport.value = { ...acceptanceReport.value, audio: result.audio }
      }
      toast.success(t('episode.visualCheck.audioReviewSaved'))
    } catch (e) {
      if (event?.target) event.target.value = audioCueAction(cue)
      toastError(e, { fallback: 'episode.visualCheck.audioReviewFailed' })
    }
  }

  const canExtractLastFrame = computed(() => {
    if (isComfyVideoMode.value || previewVideoUrl.value) return false
    const url = String(selectedSb.value?.video_url || selectedSb.value?.videoUrl || '')
    return !!url && !/^https?:\/\//i.test(url)
  })

  function isCurrentShotAsset(asset) {
    return Number(asset?.storyboard_id ?? asset?.storyboardId ?? 0) === Number(selectedSb.value?.id || 0)
  }
  function frameAssetSource(asset) {
    return videoSourceUrl(asset?.url || '')
  }
  function frameAssetShotNumber(asset) {
    const sourceId = Number(asset?.storyboard_id ?? asset?.storyboardId ?? 0)
    const index = sbs.value.findIndex(item => item.id === sourceId)
    return index >= 0 ? index + 1 : (asset?.storyboard_num ?? asset?.storyboardNum ?? '')
  }
  async function loadFrameAssets() {
    if (!epId.value) { frameAssets.value = []; return }
    try {
      frameAssets.value = (await frameAssetAPI.list(epId.value)) || []
    } catch {
      frameAssets.value = []
    }
  }
  async function extractShotLastFrame(sb = selectedSb.value) {
    if (!sb?.id || frameAssetExtracting.value) return
    frameAssetExtracting.value = true
    try {
      const result = await frameAssetAPI.extractLast(sb.id)
      const asset = result?.asset
      const previousUrl = frameAssets.value.find(item => item.id === asset?.id)?.url
      // 重新抽帧后地址会变：本集手工引用旧地址的首帧同步换新
      if (previousUrl && asset?.url && previousUrl !== asset.url) {
        for (const item of sbs.value) {
          if ((item.first_frame_image || item.firstFrameImage) === previousUrl) {
            setStoryboardFirstFrameLocal(item.id, asset.url)
          }
        }
      }
      await loadFrameAssets()
      toast.success(t('episode.frameAssets.extracted'))
    } catch (e) {
      toastError(e, { fallback: 'episode.frameAssets.extractFailed' })
    } finally {
      frameAssetExtracting.value = false
    }
  }
  async function setShotFirstFrame(asset) {
    const sb = selectedSb.value
    if (!sb?.id || !asset?.id || frameAssetBusyId.value) return
    frameAssetBusyId.value = asset.id
    try {
      const result = await frameAssetAPI.setFirstFrame(sb.id, asset.id)
      setStoryboardFirstFrameLocal(sb.id, result?.first_frame_image || asset.url)
      toast.success(t('episode.frameAssets.firstFrameSet'))
    } catch (e) {
      toastError(e, { fallback: 'episode.frameAssets.firstFrameSetFailed' })
    } finally {
      frameAssetBusyId.value = null
    }
  }
  async function clearShotFirstFrame(sb = selectedSb.value) {
    if (!sb?.id) return
    try {
      await frameAssetAPI.setFirstFrame(sb.id, null)
      setStoryboardFirstFrameLocal(sb.id, null)
      toast.success(t('episode.frameAssets.firstFrameCleared'))
    } catch (e) {
      toastError(e, { fallback: 'episode.frameAssets.firstFrameClearFailed' })
    }
  }
  async function removeFrameAsset(asset) {
    if (!asset?.id || !epId.value) return
    if (!window.confirm(t('episode.frameAssets.deleteConfirm'))) return
    try {
      await frameAssetAPI.del(epId.value, asset.id)
      frameAssets.value = frameAssets.value.filter(item => item.id !== asset.id)
      for (const item of sbs.value) {
        if ((item.first_frame_image || item.firstFrameImage) === asset.url) {
          setStoryboardFirstFrameLocal(item.id, null)
        }
      }
      toast.success(t('episode.frameAssets.deleted'))
    } catch (e) {
      toastError(e, { fallback: 'episode.frameAssets.deleteFailed' })
    }
  }

  // 右侧参考素材面板：本集全部可绑定素材（场景单选、角色/道具多选），bound 标记是否已绑定
  // kind 为英文 code（逻辑值）；typeLabel 为显示名（渲染时求值）
  function shotBindableAssets(sb) {
    const out = []
    for (const char of bindableChars.value) {
      const imageUrl = char.image_url || char.imageUrl || ''
      out.push({
        key: `character-${char.id}`,
        id: char.id,
        kind: 'character',
        typeLabel: t('common.role'),
        name: char.name || t('episode.asset.unnamedChar'),
        meta: char.role || t('episode.asset.charPortrait'),
        imageUrl,
        ready: !!imageUrl,
        thumb: thumbOf(assetImageSrc(char)),
        pending: isPendingCharImage(char.id),
        linked: episodeCharacterIdSet.value.has(char.id),
        bound: getStoryboardCharacterIds(sb).includes(char.id),
      })
    }
    for (const scene of bindableScenes.value) {
      const imageUrl = scene.image_url || scene.imageUrl || ''
      out.push({
        key: `scene-${scene.id}`,
        id: scene.id,
        kind: 'scene',
        typeLabel: t('common.scene'),
        name: `${scene.location} · ${scene.time || t('episode.asset.noTime')}`,
        meta: scene.time || t('episode.asset.sceneImage'),
        imageUrl,
        ready: !!imageUrl,
        thumb: thumbOf(assetImageSrc(scene)),
        pending: isPendingSceneImage(scene.id),
        linked: episodeSceneIdSet.value.has(scene.id),
        bound: (sb?.scene_id || sb?.sceneId) === scene.id,
      })
    }
    for (const prop of bindableProps.value) {
      const imageUrl = prop.image_url || prop.imageUrl || ''
      out.push({
        key: `prop-${prop.id}`,
        id: prop.id,
        kind: 'prop',
        typeLabel: t('common.prop'),
        name: prop.name || t('episode.asset.unnamedProp'),
        meta: prop.type || t('episode.asset.propSingleImage'),
        imageUrl,
        ready: !!imageUrl,
        thumb: thumbOf(assetImageSrc(prop)),
        pending: isPendingPropImage(prop.id),
        linked: episodePropIdSet.value.has(prop.id),
        bound: getStoryboardPropIds(sb).includes(prop.id),
      })
    }
    // 固定顺序（角色→场景→道具，按资产原顺序）：点击绑定/解绑不重排，避免跳动
    return out
  }

  // 右侧参考素材面板渲染用：当前分镜可绑定的全部素材
  const refBindableAssets = computed(() => {
    const sb = selectedSb.value
    return sb ? shotBindableAssets(sb) : []
  })

  // 右栏「绑定参考图」：当前分镜已绑定素材（生成时作为参考图提交），按分组顺序平铺展示
  const boundRefAssets = computed(() => refBindableAssets.value.filter(a => a.bound))

  // 参考面板分组顺序（kind code 驱动，label 渲染时求值）
  const REF_KINDS = computed(() => ([
    { kind: 'character', label: t('common.role'), hint: t('episode.ref.multiSelect') },
    { kind: 'scene', label: t('common.scene'), hint: t('episode.ref.singleSelect') },
    { kind: 'prop', label: t('common.prop'), hint: t('episode.ref.multiSelect') },
  ]))

  // 右侧面板切换绑定：场景单选（切换/解绑），角色/道具多选（kind code 判断，不依赖显示文案）
  function toggleShotBind(sb, asset) {
    const bound = asset.kind === 'scene'
      ? Number(sb?.scene_id || sb?.sceneId) === Number(asset.id)
      : asset.kind === 'character'
        ? getStoryboardCharacterIds(sb).includes(asset.id)
        : getStoryboardPropIds(sb).includes(asset.id)
    if (!bound) linkBoundAssetToEpisode(asset)
    if (asset.kind === 'scene') {
      updateField(sb, 'scene_id', bound ? null : asset.id)
      return
    }
    if (asset.kind === 'character') {
      toggleStoryboardCharacter(sb, asset.id)
      return
    }
    toggleStoryboardProp(sb, asset.id)
  }

  // 视频提示词 @ 引用候选：仅当前分镜已绑定的角色与道具（按名字引用）、场景（按地点引用），展示顺序：角色 → 场景 → 道具
  // kind 为逻辑值（MentionTextarea 按 kind 着色/选图标），group 为显示文案
  const mentionOptions = computed(() => {
    const sb = selectedSb.value
    if (!sb) return []
    const scene = getStoryboardScene(sb)
    const previous = previousShotFrameRef.value
    return [
      ...(previous ? [{
        label: previous.token,
        value: previous.token,
        kind: 'frame',
        group: t('episode.frameAssets.previousRef'),
        image: thumbOf(videoSourceUrl(previous.url)),
      }] : []),
      ...getStoryboardCharacters(sb).map(c => ({
        label: c.name,
        value: c.name,
        kind: 'character',
        group: t('common.role'),
        image: thumbOf(assetImageSrc(c)),
      })),
      ...getStoryboardCharacters(sb).filter(c => c.voice_audio_url || c.voiceAudioUrl).map(c => ({
        label: c.name,
        value: c.name,
        aliases: [`${c.name}音色`],
        trigger: '#',
        kind: 'voice',
        group: t('characterVoice.title'),
      })),
      ...(scene ? [{
        label: `${scene.location} · ${scene.time || t('episode.asset.noTime')}`,
        value: scene.location,
        kind: 'scene',
        group: t('common.scene'),
        image: thumbOf(assetImageSrc(scene)),
      }] : []),
      ...getStoryboardProps(sb).map(p => ({
        label: p.name,
        value: p.name,
        kind: 'prop',
        group: t('common.prop'),
        image: thumbOf(assetImageSrc(p)),
      })),
    ]
  })

  // 本地 H3 首帧占 @图片1；普通参考图从 @图片2 起编号
  function getShotReferenceIndexMap(sb) {
    const nameToIndex = {}
    getPromptReferenceEntries(sb).forEach((entry, i) => {
      if (entry.name && !(entry.name in nameToIndex)) nameToIndex[entry.name] = i + 1
    })
    return nameToIndex
  }

  // 上一镜末帧：作为首帧时只写承接说明；作为普通参考图时才写 @镜头N末帧
  function appendPreviousFramePrompt(sb, prompt) {
    const previous = getPreviousShotFrameRef(sb)
    if (!previous) return prompt
    if (getFirstFrameImageForGeneration(sb) === previous.url) {
      const line = t('episode.frameAssets.firstFrameContinuation')
      if (prompt.includes(line)) return prompt
      return prompt.trim() ? `${line}\n${prompt}` : line
    }
    // 本地 H3 没有显式首帧时，不能再用上一镜末帧做隐式锚点。
    if (isLocalH3Video.value) return prompt
    const token = `@${previous.token}`
    if (prompt.includes(token)) return prompt
    const line = t('episode.frameAssets.promptLine', { token: previous.token })
    return prompt.trim() ? `${line}\n${prompt}` : line
  }

  // 将视频提示词里的 @名字 替换为 @图片N名字（N 为实际普通参考图序号，1 起），生成时使用
  function resolveVideoPromptRefs(sb) {
    const previous = getPreviousShotFrameRef(sb)
    let prompt = sb.video_prompt || sb.videoPrompt || ''
    const autoFrame = getAutoFrameReference(sb)
    if (autoFrame && !getFirstFrameImageForGeneration(sb)) {
      prompt = injectFrameReferenceIntoBlocking(prompt, autoFrame.token)
    }
    prompt = appendPreviousFramePrompt(sb, prompt)
    if (previous && getFirstFrameImageForGeneration(sb) === previous.url) {
      // 旧提示词可能把上一镜末帧写成 @镜头N末帧；首帧只通过承接说明和 Picture 1 引用，必须移除旧 token
      prompt = prompt.split(`@${previous.token}`).join('')
    }
    const map = getShotReferenceIndexMap(sb)
    const names = Object.keys(map).sort((a, b) => b.length - a.length)
    if (!names.length) return prompt
    return prompt.replace(/@([^\s@#，,、；;｜|：:]+)/g, (m, raw) => {
      for (const name of names) {
        if (raw.startsWith(name)) {
          // 图片编号和素材名之间必须有分隔，否则 @图片1 + 317宿舍 会被解析成 @图片1317。
          return `@图片${map[name]} ${name}${raw.slice(name.length)}`
        }
      }
      return m
    })
  }

  return {
    // 状态
    frameAssets, frameAssetExtracting, frameAssetBusyId,
    preflightReport, preflightStale, preflightBusy,
    acceptanceReport, acceptanceStale, acceptanceBusy,
    // 计算属性
    currentShotFirstFrame, previousStoryboardForSelected, episodeFrameAssets, previousShotFrameRef,
    canExtractLastFrame, refBindableAssets, boundRefAssets, REF_KINDS, mentionOptions,
    // 动作
    visualVerdictLabel, loadVisualReports, runShotPreflight, runShotAcceptance, audioCueAction, reviewAudioCue,
    isCurrentShotAsset, frameAssetSource, frameAssetShotNumber,
    loadFrameAssets, extractShotLastFrame, setShotFirstFrame, clearShotFirstFrame, removeFrameAsset,
    toggleShotBind, getShotReferenceIndexMap, appendPreviousFramePrompt, resolveVideoPromptRefs,
  }
}
