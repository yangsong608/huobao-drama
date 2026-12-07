// Local snapshot seeding: only public performed events from this novel's saved chapters.
import { randomUUID } from 'node:crypto'
import { json } from './store.js'
import { normalizeAttitudes } from './attitudes.js'

export function ensureNovelCharacters(store, novelId) {
  const novel = store.getNovel(novelId), db = store.db
  const snapshot = json(novel.world_snapshot, {})
  const characters = Array.isArray(snapshot.characters) ? snapshot.characters : store.worldConfig(novel.world_id).characters
  const saved = new Set(store.readChapters(novelId).map(chapter => chapter.index))
  const scenes = db.prepare('SELECT scene_id,chapter,present FROM scene_specs WHERE evolution_id=?').all(novel.evolution_id)
  const timeline = json(store.getEvolution(novel.evolution_id).timeline, [])
  store.transaction(() => {
    for (const character of characters) {
      const sourceId = character.character_id
      if (!sourceId || !db.prepare('SELECT 1 FROM world_characters WHERE character_id=? AND world_id=?').get(sourceId, novel.world_id)) continue
      const existing = db.prepare('SELECT * FROM novel_characters WHERE novel_id=? AND source_character_id=?').get(novelId, sourceId)
      if (existing?.is_deleted) continue
      const gender = snapshot.meta?.cast_roles?.[character.name]?.gender
      const characterSnapshot = { ...character, ...(gender ? { gender } : {}) }
      const visible = new Set(scenes.filter(scene => saved.has(scene.chapter) && json(scene.present, []).includes(character.name)).map(scene => scene.scene_id))
      const context = timeline.filter(event => visible.has(event.scene_id) && ['dialogue','narration'].includes(event.type) && typeof event.content === 'string' && (!Array.isArray(event.visible_to) || !event.visible_to.length || event.visible_to.includes(character.name)))
        .map(event => `${event.type === 'dialogue' && event.character ? `${event.character}：` : ''}${event.content}`).join('\n')
      if (existing) {
        const prior = json(existing.character_snapshot, {})
        db.prepare('UPDATE novel_characters SET story_context=?,character_snapshot=? WHERE character_id=?')
          .run(context, JSON.stringify({ ...prior, ...(gender && !prior.gender ? { gender } : {}) }), existing.character_id)
      } else db.prepare('INSERT INTO novel_characters(character_id,novel_id,user_id,source_character_id,character_snapshot,story_context,accent_color,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(`nc_${randomUUID().replaceAll('-','').slice(0,16)}`, novelId, novel.user_id, sourceId, JSON.stringify(characterSnapshot), context, character.accent_color || '', Date.now())
    }
  })
  return db.prepare('SELECT * FROM novel_characters WHERE novel_id=? AND is_deleted=0 ORDER BY created_at,rowid').all(novelId).map(row => {
    const character = json(row.character_snapshot, {})
    return { id: row.character_id, name: character.name || '', identity: character.identity || '', personality_traits: (character.personality || '').split('，'), speaking_style: character.speech_style || '', accent_color: row.accent_color, relationships: normalizeAttitudes(character.attitudes), story_context: row.story_context }
  })
}
