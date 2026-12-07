import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { directorPlanAPI } from '~/composables/useApi'

const ACTIVE_SKETCH_STATUSES = ['pending', 'generating']

export function useDirectorSketches({
  directorPreview,
  directorKeyShots,
  remoteReadonly,
  loadDirectorSketches,
  requireWorkflowAction,
}) {
  const { t } = useI18n()

  async function generateDirectorSketches(directorShotId) {
    const view = directorPreview.view
    if (!view || directorPreview.sketching || remoteReadonly.value) return
    if (requireWorkflowAction && !requireWorkflowAction()) return
    const single = typeof directorShotId === 'string' ? directorShotId.trim() : ''
    const ids = single
      ? [single]
      : (directorKeyShots.value || []).map(shot => shot.directorShotId).filter(Boolean).slice(0, 8)
    if (!ids.length) return
    if (single) {
      const busy = (directorPreview.sketches || []).some(sketch =>
        sketch.director_shot_id === single && ACTIVE_SKETCH_STATUSES.includes(sketch.status),
      )
      if (busy) {
        toast.info(t('storyboardV2.preview.directorSketchBusyShot'))
        return
      }
    } else if (!window.confirm(t('storyboardV2.preview.directorSketchConfirm', { n: ids.length }))) {
      return
    }
    directorPreview.sketching = true
    try {
      const result = await directorPlanAPI.createSketches(view.id, { director_shot_ids: ids })
      await loadDirectorSketches()
      if (result?.errors?.length) {
        toast.warning(result.errors.map(item => `${item.directorShotId}: ${item.error}`).join('；'))
      } else if (single) {
        toast.success(t('storyboardV2.preview.directorSketchSingleStarted'))
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('storyboardV2.preview.directorSketchGenerateFailed'))
    } finally {
      directorPreview.sketching = false
    }
  }

  return { generateDirectorSketches }
}
