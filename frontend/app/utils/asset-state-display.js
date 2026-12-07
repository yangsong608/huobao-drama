function identityOf(row) {
  return row.identityKey || row.identity_key || ''
}

function stateOf(row) {
  const raw = row.assetState || row.asset_state || '{}'
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw
    return JSON.stringify(Object.entries(value || {}).filter(([, item]) => String(item ?? '').trim()).sort(([a], [b]) => a.localeCompare(b)))
  } catch {
    return String(raw)
  }
}

function rank(row) {
  return ((row.image_url || row.imageUrl) ? 32 : 0)
    + ((row.final_prompt || row.finalPrompt) ? 16 : 0)
    + ((row.reference_images || row.referenceImages) ? 8 : 0)
    + ((row.voice_audio_url || row.voiceAudioUrl) ? 8 : 0)
    + ((row.in_episode || row.inEpisode) ? 2 : 0)
    - Number(row.id || 0) / 1000000
}

export function groupAssetSubjects(rows) {
  const groups = new Map()
  for (const row of rows) {
    const identity = identityOf(row)
    const key = identity ? `identity:${identity}` : `row:${row.id}`
    groups.set(key, [...(groups.get(key) || []), row])
  }
  return [...groups.values()].map(states => {
    const sorted = [...states].sort((left, right) => rank(right) - rank(left) || Number(left.id) - Number(right.id))
    const representative = sorted[0]
    const uniqueStates = new Set(states.map(stateOf))
    return {
      ...representative,
      assetStates: sorted,
      assetStateCount: uniqueStates.size,
    }
  })
}

export function distinctAssetStates(rows) {
  return groupAssetSubjects(rows)
}
