import { directorGateStatus, isDirectorGateReady } from '~/utils/director-gate'
import { api } from '~/composables/useApi'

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
    try {
      const prepared = await api.post(`/episodes/${epId.value}/director-auto`, { stage })
      directorGates[stage] = directorGateStatus(prepared)
      return isDirectorGateReady(prepared)
    } catch (error) {
      directorGates[stage] = 'blocked'
      toast.warning(`导演AI自动准备未完成：${error.message}。系统已保留失败证据，当前下游不会消费旧版本。`)
      return false
    }
  }

  return { approvedDirectorView, refreshDirectorGates, requireDirectorGate }
}
