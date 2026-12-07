/** 本镜实际绑定（因此会进参考图）的资产名：场景 + 画内角色 + 道具 */
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

export function collectShotAssetNames(storyboardId: number): string[] {
  const shot = db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.id, storyboardId), isNull(schema.storyboards.deletedAt)))
    .get()
  if (!shot) return []
  const names: string[] = []
  if (shot.sceneId) {
    const scene = db.select({ location: schema.scenes.location })
      .from(schema.scenes)
      .where(eq(schema.scenes.id, shot.sceneId))
      .get()
    if (scene?.location) names.push(scene.location)
  }
  const charIds = db.select({ id: schema.storyboardCharacters.characterId })
    .from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboardId))
    .all()
    .map(row => row.id)
    .filter(Boolean)
  if (charIds.length) {
    for (const row of db.select({ name: schema.characters.name }).from(schema.characters)
      .where(and(inArray(schema.characters.id, charIds), isNull(schema.characters.deletedAt)))
      .all()) {
      if (row.name) names.push(row.name)
    }
  }
  const propIds = db.select({ id: schema.storyboardProps.propId })
    .from(schema.storyboardProps)
    .where(eq(schema.storyboardProps.storyboardId, storyboardId))
    .all()
    .map(row => row.id)
    .filter(Boolean)
  if (propIds.length) {
    for (const row of db.select({ name: schema.props.name }).from(schema.props)
      .where(and(inArray(schema.props.id, propIds), isNull(schema.props.deletedAt)))
      .all()) {
      if (row.name) names.push(row.name)
    }
  }
  return names
}
