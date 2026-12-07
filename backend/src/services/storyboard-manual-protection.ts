import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { cleanupFrameAssetsForEpisode } from './storyboard-frame-assets.js'

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]
export class StoryboardManualContentConflict extends Error {}

export function clearReplaceableEpisodeStoryboards(episodeId: number, ts: string) {
  db.transaction((tx) => {
    const shots = tx.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, episodeId)).all()
    const ids = shots.map(shot => shot.id)
    assertStoryboardReplacementAllowed(tx, episodeId, ids)
    if (!ids.length) return
    tx.delete(schema.storyboardCharacters).where(inArray(schema.storyboardCharacters.storyboardId, ids)).run()
    tx.delete(schema.storyboardProps).where(inArray(schema.storyboardProps.storyboardId, ids)).run()
    tx.update(schema.storyboardLines).set({ deletedAt: ts, updatedAt: ts }).where(and(
      inArray(schema.storyboardLines.storyboardId, ids), isNull(schema.storyboardLines.deletedAt),
    )).run()
    tx.delete(schema.storyboards).where(inArray(schema.storyboards.id, ids)).run()
    cleanupFrameAssetsForEpisode(tx, episodeId, ts)
  })
}

export function assertStoryboardReplacementAllowed(exec: Executor, episodeId: number, storyboardIds: number[]) {
  if (!storyboardIds.length) return
  const shots = exec.select().from(schema.storyboards).where(and(eq(schema.storyboards.episodeId, episodeId),
    inArray(schema.storyboards.id, storyboardIds), isNull(schema.storyboards.deletedAt))).all()
  const ids = shots.map(shot => shot.id)
  if (!ids.length) return
  const lines = exec.select().from(schema.storyboardLines).where(and(
    inArray(schema.storyboardLines.storyboardId, ids), isNull(schema.storyboardLines.deletedAt),
  )).all().filter(line => line.locked || line.voiceLocked || line.source === 'manual')
  const numbers = [...new Set([...shots.filter(shot => shot.finalPromptOverride?.trim()).map(shot => shot.storyboardNumber),
    ...lines.map(line => shots.find(shot => shot.id === line.storyboardId)!.storyboardNumber)])].sort((a, b) => a - b)
  if (numbers.length) throw new StoryboardManualContentConflict(`拒绝替换分镜：镜头 ${numbers.map(number => `#${number}`).join('、')} 有人工覆盖提示词、人工台词或锁定台词；请先确认并处理人工内容，旧镜头与校验草稿已保留。`)
}
