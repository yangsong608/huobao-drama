import { directorGateStatus, isDirectorGateReady } from '~/utils/director-gate'

export function useDirectorGate({
  epId,
  remoteReadonly,
  directorGates,
  directorPlanAPI,
  openDirectorPreview,
  toast,
  t,
}) {
  async function approvedDirectorView(stage) {
    try {
      const views = await directorPlanAPI.list(epId.value, stage)
      return (Array.isArray(views) ? views : []).find(view => view.status === 'approved' && !view.stale) || null
    } catch {
      return null
    }
  }

  async function refreshDirectorGates() {
    if (!epId.value) return
    await Promise.all((['preproduction', 'production']).map(async (stage) => {
      try {
        const approved = await approvedDirectorView(stage)
        const latest = approved || await directorPlanAPI.latest(epId.value, stage)
        directorGates[stage] = directorGateStatus(latest)
      } catch {
        directorGates[stage] = 'missing'
      }
    }))
  }

  async function requireDirectorGate(stage) {
    if (!epId.value || remoteReadonly.value) return false
    let latest = null
    let approved = null
    try {
      approved = await approvedDirectorView(stage)
      latest = approved || await directorPlanAPI.latest(epId.value, stage)
    } catch {}
    directorGates[stage] = directorGateStatus(approved)
    if (isDirectorGateReady(approved)) return true
    await openDirectorPreview(stage, latest)
    toast.info(t(stage === 'preproduction' ? 'storyboardV2.preview.directorGateNeedD0' : 'storyboardV2.preview.directorGateNeedD1'))
    return false
  }

  return { approvedDirectorView, refreshDirectorGates, requireDirectorGate }
}
