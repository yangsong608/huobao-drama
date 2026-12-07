import type { RequestContext } from '@mastra/core/request-context'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getDramaId, getEpisodeId } from './context.js'

export function resolveAgentEpisodeScope(requestContext?: RequestContext) {
  const episodeId = getEpisodeId(requestContext)
  const dramaId = getDramaId(requestContext)
  if (!Number.isSafeInteger(episodeId) || !episodeId || episodeId <= 0
    || !Number.isSafeInteger(dramaId) || !dramaId || dramaId <= 0) {
    return { error: '缺少或非法 episodeId/dramaId 请求上下文' } as const
  }
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) return { error: '剧集不存在' } as const
  if (episode.dramaId !== dramaId) return { error: '剧集不属于指定项目' } as const
  const drama = db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId)).get()
  if (!drama || drama.deletedAt) return { error: '项目不存在' } as const
  return { episodeId, dramaId, episode, drama } as const
}
