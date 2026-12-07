import { ref } from 'vue'

export function useOpeningFrame({ generateShotFirstFrame, modelOptions, sbs, chars, scenes, propItems, bindableChars, bindableScenes, bindableProps }) {
  function setStoryboardFirstFrameLocal(storyboardId, url) {
    const sb = sbs.value.find(item => item.id === storyboardId)
    if (!sb) return
    sb.first_frame_image = url
    sb.firstFrameImage = url
  }
  function linkBoundAssetToEpisode(asset) {
    if (asset.linked) return
    const target = asset.kind === 'character' ? chars.value : asset.kind === 'scene' ? scenes.value : propItems.value
    if (target.some(item => item.id === asset.id)) return
    const source = asset.kind === 'character' ? bindableChars.value : asset.kind === 'scene' ? bindableScenes.value : bindableProps.value
    const raw = source.find(item => item.id === asset.id)
    if (raw) target.push(raw)
  }
  const firstFrameGenerating = ref(false)
  async function generateSelectedShotFirstFrame(sb) {
    if (!sb?.id) return
    await generateShotFirstFrame(sb, { ...modelOptions(), busy: firstFrameGenerating })
  }
  return { firstFrameGenerating, generateSelectedShotFirstFrame, setStoryboardFirstFrameLocal, linkBoundAssetToEpisode }
}
