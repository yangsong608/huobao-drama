import { computed, getCurrentInstance, onBeforeUnmount, reactive, ref } from 'vue'

export function isScriptVersionConflict(error) {
  return error?.errorCode === 'SCRIPT_VERSION_CONFLICT' || error?.status === 409
}

export function useScriptVersionConflict({ episodeId, onReload }) {
  const state = reactive({ open: false, scriptVersion: 0, currentVersion: 0, currentScript: '', source: '' })
  const retry = ref(null)

  function onAgentConflict(event) {
    const detail = event.detail || {}
    if (Number(detail.episodeId) !== Number(episodeId.value)) return
    state.source = 'agent'
    show(detail)
  }

  function show(detail, retrySave = null) {
    state.scriptVersion = Number(detail.base_version || 0)
    state.currentVersion = Number(detail.current_version || 0)
    state.currentScript = String(detail.current_script || '')
    if (!state.source) state.source = retrySave ? 'manual' : 'agent'
    retry.value = retrySave
    state.open = true
  }

  function close() {
    state.open = false
    retry.value = null
    state.source = ''
  }

  function reload() {
    close()
    return onReload()
  }

  function overwrite() {
    const action = retry.value
    close()
    return action?.()
  }

  if (typeof window !== 'undefined') window.addEventListener('huobao:script-version-conflict', onAgentConflict)
  if (getCurrentInstance()) onBeforeUnmount(() => {
    if (typeof window !== 'undefined') window.removeEventListener('huobao:script-version-conflict', onAgentConflict)
  })

  return {
    conflict: state,
    canOverwrite: computed(() => typeof retry.value === 'function'),
    showScriptConflict: show,
    closeScriptConflict: close,
    reloadScriptVersion: reload,
    overwriteScriptVersion: overwrite,
  }
}
