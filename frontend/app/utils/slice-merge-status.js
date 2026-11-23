/** Only report a saved outcome; old tasks must not imply successful seamless merging. */
export function sliceMergePresentation(task) {
  let params
  try { params = typeof task?.params === 'string' ? JSON.parse(task.params) : task?.params } catch { return null }
  const result = params?.v3SliceMerge
  const modes = ['none', 'cut', 'seamless']
  if (!result || !modes.includes(result.requested) || !modes.includes(result.actual) || typeof result.fallback !== 'boolean') return null
  return { requested: result.requested, actual: result.actual, fallback: result.fallback,
    reason: result.fallback ? (['transition_failed', 'silent_audio_mode'].includes(result.reason) ? result.reason : 'unknown') : null }
}
