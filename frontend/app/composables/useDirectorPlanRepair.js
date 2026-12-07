import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { directorPlanAPI } from '~/composables/useApi'
import { directorGateStatus } from '~/utils/director-gate'

export function useDirectorPlanRepair({
  directorPreview,
  directorGates,
  remoteReadonly,
  loadDirectorSketches,
  loadDirectorVersions,
  requireWorkflowAction,
  onChanged,
}) {
  const { t } = useI18n()
  const sceneBeatsRepairing = ref(false)

  async function deriveSceneBeats() {
    const view = directorPreview.view
    if (!view || view.stage !== 'production' || remoteReadonly.value || sceneBeatsRepairing.value) return
    if (requireWorkflowAction && !requireWorkflowAction()) return
    sceneBeatsRepairing.value = true
    try {
      const result = await directorPlanAPI.deriveSceneBeats(view.id)
      const next = result?.view || result
      if (!next?.id) throw new Error(t('storyboardV2.preview.directorSceneBeatsRepairFailed'))
      directorPreview.view = next
      directorGates.production = directorGateStatus(next)
      await Promise.all([loadDirectorSketches(), loadDirectorVersions()])
      if (onChanged) await onChanged()
      if (Number(result?.repaired || 0) > 0) toast.success(t('storyboardV2.preview.directorSceneBeatsRepaired'))
      else toast.info(t('storyboardV2.preview.directorSceneBeatsNone'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('storyboardV2.preview.directorSceneBeatsRepairFailed'))
    } finally {
      sceneBeatsRepairing.value = false
    }
  }

  return { deriveSceneBeats, sceneBeatsRepairing }
}
