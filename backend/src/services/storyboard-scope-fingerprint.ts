import { createHash } from 'node:crypto'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]

export function storyboardScopeFingerprint(exec: Executor, episodeId: number, storyboardIds: number[]): string {
  const episode = exec.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  const ids = [...new Set(storyboardIds)].sort((a, b) => a - b)
  const shots = ids.length ? exec.select().from(schema.storyboards).where(and(
    eq(schema.storyboards.episodeId, episodeId), inArray(schema.storyboards.id, ids), isNull(schema.storyboards.deletedAt),
  )).all() : []
  const lines = ids.length ? exec.select().from(schema.storyboardLines).where(and(
    inArray(schema.storyboardLines.storyboardId, ids), isNull(schema.storyboardLines.deletedAt),
  )).all() : []
  const characters = ids.length ? exec.select().from(schema.storyboardCharacters)
    .where(inArray(schema.storyboardCharacters.storyboardId, ids)).all() : []
  const props = ids.length ? exec.select().from(schema.storyboardProps)
    .where(inArray(schema.storyboardProps.storyboardId, ids)).all() : []
  const assets = ids.length ? exec.select().from(schema.assets).where(and(
    inArray(schema.assets.storyboardId, ids), isNull(schema.assets.deletedAt),
  )).all() : []
  // Sort complete rows, including composite-key links, so DB query order cannot change the token.
  const stable = (rows: unknown[]) => rows.map(row => JSON.stringify(row)).sort()
  return createHash('sha256').update(JSON.stringify({ version: 1, episodeId, ids,
    script: episode?.scriptContent, content: episode?.content,
    shots: stable(shots), lines: stable(lines), characters: stable(characters), props: stable(props), assets: stable(assets),
  })).digest('hex')
}
