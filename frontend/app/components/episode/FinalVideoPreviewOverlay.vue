<!-- 成片预览弹层（计划点7 自 episode.vue 迁出；对应页内 activeMerge） -->
<template>
      <div v-if="open" class="overlay image-viewer-overlay" @click.self="$emit('update:open', false)">
        <div class="dialog image-viewer-dialog merge-viewer-dialog">
          <div class="image-viewer-head">
            <div class="image-viewer-title">{{ activeMerge.title || t('episode.viewer.filmPreview') }}</div>
            <span class="dim" style="font-size:11px">{{ formatHistoryTime(activeMerge.created_at) }}<template v-if="activeMerge.duration"> · {{ activeMerge.duration }}s</template></span>
            <a :href="'/' + activeMerge.merged_url" :download="mergeDownloadName(activeMerge)" class="btn btn-sm" style="margin-left:auto">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              {{ t('episode.viewer.downloadFilm') }}
            </a>
            <button v-if="isTablet" class="btn btn-sm" @click.stop="shareMergeFilm(activeMerge)">
              <Share2 :size="11" />
              {{ t('tablet.share.label') }}
            </button>
            <button class="btn btn-ghost btn-icon" @click="$emit('update:open', false)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
          <p v-if="isTablet && showReviewLandscapeHint" class="tablet-landscape-hint">{{ t('tablet.status.landscapeHint') }}</p>
          <div class="merge-viewer-body">
            <video
              :key="activeMerge.id"
              :src="'/' + activeMerge.merged_url"
              controls
              preload="metadata"
              playsinline
              webkit-playsinline
              class="merge-viewer-video"
              @loadedmetadata="onReviewVideoMetadata"
            />
          </div>
          <p v-if="isTablet" class="tablet-save-hint">{{ t('tablet.share.saveHint') }}</p>
        </div>
      </div>
</template>

<script setup>
import { Share2 } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

defineProps({
  open: { type: Boolean, default: false },
  activeMerge: { type: Object, default: null },
  isTablet: { type: Boolean, default: false },
  showReviewLandscapeHint: { type: Boolean, default: false },
  formatHistoryTime: { type: Function, required: true },
  mergeDownloadName: { type: Function, required: true },
  shareMergeFilm: { type: Function, required: true },
  onReviewVideoMetadata: { type: Function, required: true },
})

defineEmits(['update:open'])
</script>

<style scoped>
/* 页内通用类在本组件内复制一份（子组件不继承父页 scope，样式保持渲染等价） */

.image-viewer-overlay {
  z-index: 120;
  padding: 28px;
}
.image-viewer-dialog {
  width: min(1100px, calc(100vw - 56px));
  max-height: calc(100vh - 56px);
  background: var(--header-bg);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
}
.image-viewer-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 18px;
  border-bottom: 1px solid var(--surface-outline);
}
.image-viewer-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-1);
  font-family: var(--font-display);
}
.image-viewer-body {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  overflow: auto;
  min-height: 0;
}
.image-viewer-img {
  display: block;
  max-width: 100%;
  max-height: calc(100vh - 140px);
  border-radius: 18px;
  box-shadow: var(--shadow-xl);
  background: var(--surface-muted);
}

.merge-viewer-dialog { width: min(1080px, calc(100vw - 56px)); }
.merge-viewer-body {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  min-height: 0;
}
.merge-viewer-video {
  width: 100%;
  max-height: calc(100vh - 220px);
  border-radius: var(--radius);
  background: #000;
  display: block;
}
/* 平板：审片层高度/关闭按钮、横屏与保存提示（原 episode.vue 1180 断点段随组件迁出） */
@media (max-width: 1180px) {
  .image-viewer-dialog,
  .asset-detail-dialog {
    max-width: calc(100vw - 32px);
    max-height: calc(var(--app-vvh, 100dvh) - var(--safe-top) - var(--safe-bottom) - 24px);
  }

  .image-viewer-head, .asset-detail-head { position: sticky; top: 0; z-index: 2; background: var(--panel-bg); }
  .image-viewer-body, .asset-detail-body { min-height: 0; overscroll-behavior: contain; }
  .merge-viewer-video { max-height: calc(var(--app-vvh, 100dvh) - var(--safe-top) - var(--safe-bottom) - 160px); }
  .merge-viewer-dialog .image-viewer-head .btn-icon { width: 44px; height: 44px; }
  .tablet-landscape-hint { margin: 0; padding: 6px 18px 0; font-size: 12px; color: var(--warning); }
  .tablet-save-hint { margin: 0; padding: 2px 18px 12px; font-size: 11px; color: var(--text-3); }
}
@media (max-width: 1080px) {
  .image-viewer-overlay {
    padding: 16px;
  }

  .image-viewer-dialog {
    width: calc(100vw - 32px);
    max-height: calc(var(--app-vvh, 100dvh) - 32px);
  }
}
</style>
