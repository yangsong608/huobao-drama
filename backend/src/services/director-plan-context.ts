/** 导演预演上下文快照：Skill、知识库和资产版本，随 D0/D1 计划一起固化。 */
import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { loadAgentSkills } from '../agents/skills.js'
import { loadAssignedKnowledge } from '../agents/knowledge.js'
import { currentDirectorAssetVersions } from './director-asset-versions.js'

export interface DirectorPlanContextVersions {
  skills: { ids: string[]; hash: string }
  knowledge: { ids: string[]; version: string }
  assets: { hash: string; characters: number; scenes: number; props: number }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export async function captureDirectorPlanContext(
  dramaId: number,
  lang = 'zh',
): Promise<DirectorPlanContextVersions> {
  const skillText = await loadAgentSkills('director_planner', lang)
  if (!skillText.trim()) throw new Error('director_planner Skill 缺失，不能生成导演预演')
  const knowledge = await loadAssignedKnowledge('director_planner', lang)
  return {
    skills: { ids: ['director-planner'], hash: sha256(skillText) },
    knowledge: { ids: knowledge.ids, version: knowledge.version },
    assets: currentDirectorAssetVersions(dramaId),
  }
}

export async function captureDirectorPlanContextForEpisode(
  episodeId: number,
  lang = 'zh',
): Promise<DirectorPlanContextVersions> {
  const episode = db.select({ dramaId: schema.episodes.dramaId, deletedAt: schema.episodes.deletedAt })
    .from(schema.episodes)
    .where(eq(schema.episodes.id, episodeId))
    .get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  return captureDirectorPlanContext(episode.dramaId, lang)
}

