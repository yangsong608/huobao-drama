import { crewDirectory } from '../agents/crew-directory.js'
import type { RoleReview } from './crew-role-execution.js'

const aliases: Record<string, string> = {
  writer: 'script_rewriter', director: 'director_planner', storyboard: 'storyboard_director',
  art: 'prompt_generator', action: 'action_director', effects: 'effects_director',
  sound: 'sound_designer', voice: 'voice_designer', editing: 'editor', stage_management: 'extractor',
  编剧: 'script_rewriter', 导演: 'director_planner', 分镜: 'storyboard_director', 美术: 'prompt_generator',
  场务: 'extractor', 场记: 'script_supervisor', 配音: 'voice_designer', 声音: 'sound_designer',
  剪辑: 'editor', 摄影: 'photography', 武术指导: 'action_director', 特效: 'effects_director',
}

export function crewResponsibleExecutor(responsibility: string, fallback: string) {
  const normalized = aliases[responsibility.trim()] || responsibility.trim()
  return crewDirectory.some(role => (role.executors as readonly string[]).includes(normalized)) ? normalized : fallback
}

export function groupCrewIssues(issues: RoleReview['issues'], fallback: string) {
  const groups = new Map<string, RoleReview['issues']>()
  for (const issue of issues) {
    const executor = crewResponsibleExecutor(issue.responsibility, fallback)
    groups.set(executor, [...(groups.get(executor) || []), issue])
  }
  return groups
}
