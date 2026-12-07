export const publishedCrewProfileTypes = ['producer', 'sound_designer', 'editor', 'photography', 'script_supervisor', 'script_rewriter', 'director_planner', 'extractor',
  'storyboard_breaker', 'storyboard_director', 'prompt_generator', 'voice_designer', 'storyboard_auditor', 'action_director', 'effects_director'] as const

export function usesPublishedCrewProfile(type: string): boolean {
  return (publishedCrewProfileTypes as readonly string[]).includes(type)
}
