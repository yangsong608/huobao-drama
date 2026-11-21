/** 导演预演上下文快照：Skill、知识库和资产版本，随 D0/D1 计划一起固化。 */
import { createHash } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { loadAgentSkills } from '../agents/skills.js'
import { loadAssignedKnowledge } from '../agents/knowledge.js'

export interface DirectorPlanContextVersions {
  skills: { ids: string[]; hash: string }
  knowledge: { ids: string[]; version: string }
  assets: { hash: string; characters: number; scenes: number; props: number }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function assetHash(rows: Array<{ id: number; updatedAt?: string | null }>): string {
  return sha256(rows
    .map(row => `${row.id}:${row.updatedAt || ''}`)
    .sort()
    .join('|'))
}

export async function captureDirectorPlanContext(
  dramaId: number,
  lang = 'zh',
): Promise<DirectorPlanContextVersions> {
  const skillText = await loadAgentSkills('director_planner', lang)
  if (!skillText.trim()) throw new Error('director_planner Skill 缺失，不能生成导演预演')
  const knowledge = await loadAssignedKnowledge('director_planner', lang)
  const characters = db.select({ id: schema.characters.id, updatedAt: schema.characters.updatedAt })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const scenes = db.select({ id: schema.scenes.id, updatedAt: schema.scenes.updatedAt })
    .from(schema.scenes)
    .where(and(eq(schema.scenes.dramaId, dramaId), isNull(schema.scenes.deletedAt)))
    .all()
  const props = db.select({ id: schema.props.id, updatedAt: schema.props.updatedAt })
    .from(schema.props)
    .where(and(eq(schema.props.dramaId, dramaId), isNull(schema.props.deletedAt)))
    .all()
  return {
    skills: { ids: ['director-planner'], hash: sha256(skillText) },
    knowledge: { ids: knowledge.ids, version: knowledge.version },
    assets: {
      hash: assetHash([...characters, ...scenes, ...props]),
      characters: characters.length,
      scenes: scenes.length,
      props: props.length,
    },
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

