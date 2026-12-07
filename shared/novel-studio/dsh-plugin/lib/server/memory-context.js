// Context reads are scoped to one evolution and to its current story position.
// They never mutate memory, checkpoints, decisions, or author instructions.
function parse(value, fallback) {
  if (typeof value !== 'string') return value ?? fallback
  try { return JSON.parse(value) } catch { return fallback }
}
function scenes(store, eid) {
  return store.db.prepare('SELECT scene_id,chapter,seq,present,time_label,place FROM scene_specs WHERE evolution_id=?').all(eid)
}
function present(scene, name) {
  const names = parse(scene.present, [])
  return Array.isArray(names) && names.includes(name)
}
function atOrBefore(scene, spec) {
  return scene.chapter < spec.chapter || (scene.chapter === spec.chapter && scene.seq <= spec.seq)
}
function audience(value, name, publicOnly = false) {
  const list = value === undefined || value === null ? [] : parse(value, null)
  if (!Array.isArray(list)) return false
  return publicOnly ? list.length === 0 : list.includes(name)
}

/** Latest twenty memories actually available to this actor at this story position. */
export function visibleStoryMemories(store, eid, spec, name) {
  const witnessed = new Map(scenes(store, eid).filter(scene =>
    atOrBefore(scene, spec) && present(scene, name),
  ).map(scene => [scene.scene_id, scene]))
  return store.db.prepare('SELECT content,source,certainty,scene_id,chapter,visible_to FROM story_memories WHERE evolution_id=? AND character=? AND chapter<=? ORDER BY seq DESC')
    .all(eid, name, spec.chapter)
    .filter(memory => {
      const scene = witnessed.get(memory.scene_id)
      return scene && memory.chapter === scene.chapter && audience(memory.visible_to, name)
    })
    .slice(0, 20)
    .map(({ content, source, certainty }) => ({ content, source, certainty }))
}

/** Only explicit author instructions; legacy rejection notes retain the handwritten prefix. */
export function directorInstructions(store, eid, chapter, activeSceneIds = []) {
  const active = new Set(activeSceneIds)
  return store.db.prepare("SELECT kind,scope,subject,authority,content FROM work_memories WHERE evolution_id=? AND role='director' AND authority='user' ORDER BY created_at DESC,rowid DESC")
    .all(eid)
    .filter(row => row.scope === 'global' || (row.scope === 'chapter' && String(row.subject) === String(chapter)) || (row.scope === 'scene' && active.has(row.subject)))
    .flatMap(row => {
      if (!['user_instruction', 'rejection'].includes(row.kind)) return []
      let content = String(row.content || '').trim()
      if (row.kind === 'rejection') {
        // Old engine appended an automated failed-gate verdict to author notes.
        content = content.split(/(?:^|\n)上次场末验收缺项[：:]/, 1)[0].trim()
        if (content === '作者要求重演') return []
      }
      return content ? [{ content }] : []
    })
    .slice(0, 12)
}

/** Performed history only. Staff receive public facts, actors only facts they witnessed. */
export function visibleHistoryEvents(store, eid, spec, viewer) {
  const available = new Map(scenes(store, eid).filter(scene =>
    atOrBefore(scene, spec) && (!viewer || present(scene, viewer)),
  ).map(scene => [scene.scene_id, scene]))
  const timeline = parse(store.db.prepare('SELECT timeline FROM world_evolutions WHERE evolution_id=?').get(eid)?.timeline, [])
  if (!Array.isArray(timeline)) return []
  return timeline.filter(event =>
    ['dialogue', 'narration', 'scene_change'].includes(event.type) && available.has(event.scene_id) &&
    (viewer ? (!event.visible_to || audience(event.visible_to, viewer) || audience(event.visible_to, undefined, true)) : audience(event.visible_to, undefined, true)),
  ).slice(-30).map(event => ({
    type: event.type, scene_id: event.scene_id, character: event.character,
    // Legacy scene-change content may contain the director's unobserved opening plan.
    // Actors receive only scene coordinates; staff retain the original card context.
    content: viewer && event.type === 'scene_change'
      ? [available.get(event.scene_id).time_label, available.get(event.scene_id).place].filter(Boolean).join(' ')
      : event.content,
    ...(viewer && event.character === viewer ? { os: event.os || '' } : {}),
  }))
}
