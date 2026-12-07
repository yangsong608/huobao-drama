<template>
  <section class="video-inspector-section">
    <div class="video-inspector-section-head">
      <span class="video-inspector-label">{{ t('episode.frameAssets.title') }}</span>
      <span class="tag mono">{{ t('episode.frameAssets.onlyThisEpisode') }}</span>
    </div>
    <p class="voice-reference-hint">{{ t('episode.frameAssets.scopeHint') }}</p>
    <div v-if="previousShotFrameRef" class="frame-asset-current">
      <img :src="videoSourceUrl(previousShotFrameRef.url)" class="frame-asset-current-thumb" alt="" loading="lazy" />
      <div class="frame-asset-current-meta">
        <span>{{ t('episode.frameAssets.previousRef') }}</span>
        <span class="dim">@{{ previousShotFrameRef.token }}</span>
      </div>
    </div>
    <div class="frame-asset-current">
      <template v-if="currentShotFirstFrame">
        <img :src="videoSourceUrl(currentShotFirstFrame)" class="frame-asset-current-thumb" alt="" loading="lazy" />
        <div class="frame-asset-current-meta">
          <span>{{ t('episode.frameAssets.current') }}</span>
          <button type="button" class="btn btn-sm" @click="$emit('clear', storyboard)">
            {{ t('episode.frameAssets.clearFirstFrame') }}
          </button>
        </div>
      </template>
      <span v-else class="dim">{{ t('episode.frameAssets.noFirstFrame') }}</span>
    </div>
    <CrewWorkflowStatus :episode-id="Number(storyboard.episode_id || storyboard.episodeId)" />
    <OpeningFrameActions
      :storyboard="storyboard"
      :generating="generating"
      :busy-id="busyId"
      @generate="$emit('generate', $event)"
      @register="$emit('register', $event)"
    />
    <div class="frame-asset-bind-hint">{{ t('episode.frameAssets.bindHint') }}</div>
    <div v-if="frameAssets.length" class="frame-asset-grid">
      <div v-for="asset in frameAssets" :key="asset.id" class="frame-asset-card">
        <img :src="frameAssetSource(asset)" :alt="asset.name || ''" loading="lazy" role="button" tabindex="0" @click="$emit('view-image', frameAssetSource(asset), asset.name)" @keydown.enter="$emit('view-image', frameAssetSource(asset), asset.name)" />
        <div class="frame-asset-card-foot">
          <span class="frame-asset-shot">{{ t('episode.frameAssets.sourceShot', { n: frameAssetShotNumber(asset) }) }}</span>
          <span v-if="asset.adoption_mode === 'crew'" class="tag mono">{{ t('episode.frameAssets.crewAdoption') }}</span>
          <button
            v-else-if="!isCurrentShotAsset(asset) || asset.source_kind === 'generated_first'"
            type="button"
            class="btn btn-sm"
            :disabled="busyId === asset.id"
            @click="$emit('set-first-frame', asset)"
          >
            <Loader2 v-if="busyId === asset.id" :size="11" class="animate-spin" />
            {{ t('episode.frameAssets.useAsFirstFrame') }}
          </button>
          <span v-else-if="isCurrentShotAsset(asset)" class="tag mono">{{ t('episode.frameAssets.fromCurrentShot') }}</span>
          <button type="button" class="frame-asset-del" :title="t('episode.frameAssets.delete')" :aria-label="t('episode.frameAssets.delete')" @click.stop="$emit('remove', asset)">×</button>
        </div>
      </div>
    </div>
    <div v-else-if="!previousShotFrameRef" class="video-bound-refs-empty">
      {{ previousStoryboard ? t('episode.frameAssets.empty') : t('episode.frameAssets.firstShot') }}
    </div>
  </section>
</template>

<script setup>
import { Loader2 } from 'lucide-vue-next'
import CrewWorkflowStatus from './CrewWorkflowStatus.vue'
import { useI18n } from 'vue-i18n'
import OpeningFrameActions from './OpeningFrameActions.vue'

defineProps({
  storyboard: { type: Object, required: true },
  previousStoryboard: { type: Object, default: null },
  previousShotFrameRef: { type: Object, default: null },
  currentShotFirstFrame: { type: String, default: '' },
  frameAssets: { type: Array, default: () => [] },
  generating: { type: Boolean, default: false },
  busyId: { type: [String, Number], default: null },
  videoSourceUrl: { type: Function, required: true },
  frameAssetSource: { type: Function, required: true },
  frameAssetShotNumber: { type: Function, required: true },
  isCurrentShotAsset: { type: Function, required: true },
})

defineEmits(['clear', 'adopted', 'generate', 'register', 'view-image', 'set-first-frame', 'remove'])

const { t } = useI18n()
</script>

<style scoped>
.video-inspector-section { flex-shrink: 0; display: flex; flex-direction: column; gap: 7px; min-width: 0; }
.video-inspector-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.video-inspector-label { color: var(--text-0); font-size: 12px; font-weight: 700; }
.voice-reference-hint { margin: 0; font-size: 11px; line-height: 1.6; color: var(--text-3); }
.frame-asset-current { display: flex; align-items: center; gap: 8px; margin-top: 8px; min-width: 0; }
.frame-asset-current-thumb { display: block; width: 96px; height: 54px; flex: 0 0 96px; object-fit: contain; background: var(--bg-2); border-radius: 6px; border: 1px solid var(--surface-outline); }
.frame-asset-current-meta { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; min-width: 0; overflow-wrap: anywhere; font-size: 11px; color: var(--text-2); }
.frame-asset-bind-hint { margin-top: 8px; font-size: 11px; line-height: 1.5; color: var(--text-3); }
.frame-asset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(132px, 100%), 1fr)); gap: 8px; margin-top: 8px; }
.frame-asset-card { display: flex; flex-direction: column; min-width: 0; overflow: hidden; border: 1px solid var(--surface-outline); border-radius: 6px; background: var(--bg-2); }
.frame-asset-card > img { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: contain; }
.frame-asset-card-foot { display: flex; align-items: center; gap: 4px; padding: 0 6px 6px; flex-wrap: wrap; }
.frame-asset-shot { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; color: var(--text-3); }
.frame-asset-del { border: none; background: transparent; color: var(--text-3); cursor: pointer; font-size: 14px; line-height: 1; padding: 2px 4px; }
.frame-asset-del:hover { color: var(--error); }
</style>
