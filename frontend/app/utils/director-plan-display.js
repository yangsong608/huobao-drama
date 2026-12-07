function text(value) {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function list(value) {
  return Array.isArray(value) ? value.map(text).filter(Boolean) : []
}

export function actionEvents(chain) {
  return Array.isArray(chain?.events) ? chain.events.filter(Boolean) : []
}

export function actionCoverageItems(chain) {
  return Array.isArray(chain?.coverage) ? chain.coverage.filter(Boolean) : []
}

export function actionEventSummary(event) {
  const stateBefore = text(event?.stateBefore ?? event?.state_before)
  const stateAfter = text(event?.stateAfter ?? event?.state_after)
  return {
    phase: text(event?.phase ?? event?.stage),
    description: text(event?.description ?? event?.text ?? event?.action),
    participants: list(event?.participants ?? event?.cast).join('、'),
    blocking: [
      text(event?.positions ?? event?.blocking ?? event?.position),
      text(event?.direction ?? event?.movement),
      text(event?.speed ?? event?.tempo),
      text(event?.landmark ?? event?.geography),
    ].filter(Boolean).join(' · '),
    props: list(event?.props ?? event?.prop).join('、'),
    state: [stateBefore, stateAfter].filter(Boolean).join(' → '),
    cutPoint: text(event?.cuttableAt ?? event?.cuttable_at ?? event?.cutPoint),
  }
}

export function actionCoverageSummary(item) {
  return {
    type: text(item?.type ?? item?.coverageType ?? item?.coverage_type).toLowerCase(),
    shotRef: text(item?.shotRef ?? item?.shot_ref ?? item?.shotId ?? item?.directorShotId ?? item?.beatId),
    participant: text(item?.participant ?? item?.character),
    purpose: text(item?.purpose ?? item?.reason),
  }
}

export function sourceRefText(ref) {
  if (typeof ref === 'string') return text(ref)
  if (!ref || typeof ref !== 'object') return ''
  return [text(ref.start), text(ref.end), text(ref.text)].filter(Boolean).join(' → ')
    || text(ref.id || ref.sourceId)
}

export function changeSourceText(change) {
  return (Array.isArray(change?.sourceRefs) ? change.sourceRefs : [])
    .map(sourceRefText)
    .filter(Boolean)
    .join('；')
}

export function chainFacts(chain) {
  return {
    equipment: list(chain?.equipment).join('、'),
    boundary: text(chain?.boundary),
    sfx: list(chain?.sfx).join('、'),
    vfx: list(chain?.vfx).join('、'),
    safety: text(chain?.safety ?? chain?.safetyBoundary ?? chain?.safety_boundary),
  }
}