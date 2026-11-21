export function directorGateStatus(view) {
  if (!view) return 'missing'
  if (view.stale || view.status === 'superseded') return 'stale'
  if (view.status === 'approved') return 'approved'
  return 'draft'
}

export function isDirectorGateReady(view) {
  return directorGateStatus(view) === 'approved'
}