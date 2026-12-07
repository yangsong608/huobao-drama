/**
 * The only product-role matrix. Executors are implementation bindings; writes
 * and reviews are the business permissions consumed by scheduling and routes.
 */
export const crewDirectory = [
  {
    id: 'producer', name: '制片', executors: ['producer'], required: false, reviewer: 'script_supervisor',
    writes: ['character_and_animal_extraction', 'asset_identity_candidates', 'delivery_manifest'],
    reviews: [], forbidden: ['creative_final_approval', 'user_delivery_confirmation'],
  },
  {
    id: 'writer', name: '编剧', executors: ['script_rewriter'], required: true, reviewer: 'director',
    writes: ['script_draft', 'script_repair_once', 'dialogue'],
    reviews: [], forbidden: ['script_approval', 'professional_need', 'approved_plan_edit', 'user_delivery_confirmation'],
  },
  {
    id: 'director', name: '导演', executors: ['director_planner'], required: true, reviewer: 'script_supervisor',
    writes: ['d0_final', 'script_direct_revision', 'segment_candidate_review', 'plan_pair_review'],
    reviews: ['script', 'segment_candidate', 'segment_takeover', 'plan_pair'],
    forbidden: ['bulk_shot_video_prompt', 'sound_prompt', 'mix', 'user_delivery_confirmation'],
  },
  {
    id: 'storyboard', name: '分镜导演', executors: ['storyboard_director', 'storyboard_breaker'], required: true, reviewer: 'director',
    writes: ['stable_plan_shots', 'storyboard_plan', 'segment_candidate_takeover', 'shot_specialist_assignment', 'storyboard_direct_revision', 'video_prompt_review'],
    reviews: ['plan_shot_specialist', 'video_prompt'],
    forbidden: ['sound_plan', 'sound_prompt', 'user_delivery_confirmation'],
  },
  {
    id: 'photography', name: '摄影（摄像）', executors: ['photography'], required: true, reviewer: 'storyboard',
    writes: ['d0_camera_proposal', 'opening_frame', 'video_prompt_candidate', 'video_prompt_repair_once'],
    reviews: [],
    forbidden: ['plan_shot_order', 'specialist_content', 'request_body_prompt_override', 'user_delivery_confirmation'],
  },
  {
    id: 'stage_management', name: '场务', executors: ['extractor'], required: true, reviewer: 'script_supervisor',
    writes: ['scene_prop_equipment_system_extraction', 'physical_asset_state'],
    reviews: [], forbidden: ['character_animal_ownership', 'script_or_plan_edit', 'delivery_approval'],
  },
  {
    id: 'script_supervisor', name: '场记', executors: ['script_supervisor'], required: true, reviewer: 'director',
    writes: ['continuity_records', 'continuity_issue_locations'],
    reviews: ['continuity'],
    forbidden: ['creative_final_approval', 'plan_body_edit', 'delivery_approval'],
  },
  {
    id: 'art', name: '美术', executors: ['prompt_generator'], required: true, reviewer: 'director',
    writes: ['director_sketches', 'asset_visual_design', 'asset_reference_prompt'],
    reviews: [], forbidden: ['video_prompt', 'storyboard_plan', 'specialist_timing', 'user_delivery_confirmation'],
  },
  {
    id: 'action', name: '武术指导', executors: ['action_director'], required: false, reviewer: 'director',
    writes: ['action_segment_candidate', 'action_plan_shot_description'],
    reviews: [],
    forbidden: ['segment_candidate_final_approval', 'video_prompt', 'camera', 'plan_approval'],
  },
  {
    id: 'effects', name: '特效', executors: ['effects_director'], required: false, reviewer: 'director',
    writes: ['effects_segment_candidate', 'effects_plan_shot_description'],
    reviews: [],
    forbidden: ['segment_candidate_final_approval', 'video_prompt', 'sound_plan', 'plan_approval'],
  },
  {
    id: 'voice', name: '配音', executors: ['voice_designer'], required: true, reviewer: 'sound',
    writes: ['voice_design_prompt', 'shot_sound_prompt_candidate', 'take_candidate'],
    reviews: [],
    forbidden: ['video_prompt', 'sound_plan', 'mix', 'delivery_signoff'],
  },
  {
    id: 'sound', name: '声音导演', executors: ['sound_designer'], required: true, reviewer: 'director',
    writes: ['sound_plan', 'sound_prompt_final', 'sound_direct_revision', 'music_and_mix_design'],
    reviews: ['voice_prompt', 'sound_prompt'],
    forbidden: ['storyboards.video_prompt', 'visual_plan', 'user_delivery_confirmation'],
  },
  {
    id: 'editing', name: '剪辑', executors: ['editor'], required: true, reviewer: 'director',
    writes: ['edit_decisions', 'edit_revision', 'export_file'],
    reviews: [],
    forbidden: ['storyboard_plan_rewrite', 'video_prompt_final', 'sound_mix_ownership', 'user_delivery_confirmation'],
  },
  {
    id: 'quality_control', name: '质检', executors: ['storyboard_auditor'], required: true, reviewer: null,
    writes: ['quality_hint'],
    reviews: [],
    forbidden: ['block_user_confirmation', 'automatic_repair', 'paid_resubmission', 'delivery_signoff', 'file_identity_change'],
  },
] as const

export type CrewRoleId = typeof crewDirectory[number]['id']
export const crewRoleIds = crewDirectory.map(role => role.id)

export const crewProductionStages = [
  { id: 'script', owners: ['writer'], reviewers: ['director'], dependsOn: [] },
  { id: 'assets', owners: ['producer', 'stage_management'], reviewers: ['script_supervisor'], dependsOn: ['script'] },
  { id: 'sound_setup', owners: ['sound', 'voice'], reviewers: ['director'], dependsOn: ['script'] },
  { id: 'plan', owners: ['storyboard', 'action', 'effects'], reviewers: ['director'], dependsOn: ['script', 'assets'] },
  { id: 'sound_plan', owners: ['sound'], reviewers: ['director'], dependsOn: ['plan'] },
  { id: 'storyboard', owners: ['storyboard'], reviewers: ['director'], dependsOn: ['plan', 'sound_plan'] },
  { id: 'video_prompt', owners: ['photography'], reviewers: ['storyboard'], dependsOn: ['storyboard'] },
  { id: 'video', owners: ['photography'], reviewers: ['quality_control', 'script_supervisor'], dependsOn: ['video_prompt'] },
  { id: 'audio', owners: ['voice', 'sound'], reviewers: ['sound'], dependsOn: ['storyboard'] },
  { id: 'delivery', owners: ['editing'], reviewers: ['quality_control'], dependsOn: ['video', 'audio'] },
] as const

export type CrewProductionStage = typeof crewProductionStages[number]['id']

export interface CrewAssignment {
  roleId: CrewRoleId
  enabled: boolean
  humanAssignee: string | null
  reviewer: CrewRoleId | null
  /** Scheduling dependencies, distinct from review relationships. */
  dependsOn: CrewRoleId[]
}

export interface CrewValidationIssue {
  roleId: string
  field: string
  code: 'UNKNOWN_ROLE' | 'DUPLICATE_ROLE' | 'MISSING_ROLE' | 'REQUIRED_ROLE_DISABLED' | 'SELF_REVIEW' | 'REVIEWER_UNAVAILABLE' | 'DEPENDENCY_UNAVAILABLE' | 'DEPENDENCY_CYCLE'
}

/** Validate a complete proposed directory before publication; no writes or provider calls. */
export function validateCrewAssignments(assignments: readonly CrewAssignment[]): CrewValidationIssue[] {
  const issues: CrewValidationIssue[] = []
  const definitions = new Map<string, typeof crewDirectory[number]>(crewDirectory.map(role => [role.id, role]))
  const selected = new Map<string, CrewAssignment>()
  const available = (role: CrewAssignment | undefined) => Boolean(role && (role.enabled || role.humanAssignee?.trim()))
  for (const role of assignments) {
    if (!definitions.has(role.roleId)) {
      issues.push({ roleId: role.roleId, field: 'roleId', code: 'UNKNOWN_ROLE' })
      continue
    }
    if (selected.has(role.roleId)) issues.push({ roleId: role.roleId, field: 'roleId', code: 'DUPLICATE_ROLE' })
    selected.set(role.roleId, role)
  }
  for (const definition of crewDirectory) {
    const role = selected.get(definition.id)
    if (!role) {
      issues.push({ roleId: definition.id, field: 'roleId', code: 'MISSING_ROLE' })
      continue
    }
    if (definition.required && !available(role)) issues.push({ roleId: role.roleId, field: 'enabled', code: 'REQUIRED_ROLE_DISABLED' })
    if (!available(role)) continue
    if (role.reviewer === role.roleId) issues.push({ roleId: role.roleId, field: 'reviewer', code: 'SELF_REVIEW' })
    else if (role.reviewer && !available(selected.get(role.reviewer))) issues.push({ roleId: role.roleId, field: 'reviewer', code: 'REVIEWER_UNAVAILABLE' })
    for (const dependency of role.dependsOn) {
      if (!available(selected.get(dependency))) issues.push({ roleId: role.roleId, field: 'dependsOn', code: 'DEPENDENCY_UNAVAILABLE' })
    }
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const visit = (id: string) => {
    if (visiting.has(id)) {
      issues.push({ roleId: id, field: 'dependsOn', code: 'DEPENDENCY_CYCLE' })
      return
    }
    if (visited.has(id)) return
    const role = selected.get(id)
    if (!available(role)) return
    visiting.add(id)
    for (const dependency of role!.dependsOn) visit(dependency)
    visiting.delete(id)
    visited.add(id)
  }
  for (const id of selected.keys()) visit(id)
  return issues
}
