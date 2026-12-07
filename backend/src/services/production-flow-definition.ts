/**
 * The single authoritative order for one episode's production pipeline.
 *
 * Automation progress, the production-flow API, and the UI all consume this
 * definition. Stage-specific gates are attached to their owning stage here so
 * D0, D1, and the plan-pair review cannot become parallel pipeline stages.
 */
export const PRODUCTION_FLOW_STAGES = [
  'rewrite',
  'extract',
  'voices',
  'asset_images',
  'storyboard_plan',
  'sound_plan',
  'plan_pair',
  'storyboards',
  'video_prompts',
  'videos',
  'dub',
] as const

/**
 * Storyboard is the only page with internal execution steps. These identifiers
 * are deliberately shared by the state projection and production-flow evidence
 * so a task cannot be counted against two neighbouring steps.
 */
export const PRODUCTION_FLOW_SUBSTAGES = [
  'plan',
  'specialists',
  'sound_plan',
  'approve_pair',
  'split',
  'first_frames',
  'video_prompts',
  'videos',
  'lines_prepare',
  'voice_assign',
  'sound_generate',
  'dub',
  'mix',
  'subtitles',
  'edit',
  'export',
  'confirm',
] as const

export type ProductionFlowStageId = typeof PRODUCTION_FLOW_STAGES[number]
export type ProductionFlowSubstageId = typeof PRODUCTION_FLOW_SUBSTAGES[number]
export type ProductionFlowGateId = 'd0' | 'd1' | 'planPair'

export interface ProductionFlowStageDefinition {
  id: ProductionFlowStageId
  weight: number
  gate: ProductionFlowGateId | null
}

export const PRODUCTION_FLOW_STAGE_DEFINITIONS: readonly ProductionFlowStageDefinition[] = [
  { id: 'rewrite', weight: 7, gate: 'd0' },
  { id: 'extract', weight: 9, gate: null },
  { id: 'voices', weight: 7, gate: null },
  { id: 'asset_images', weight: 18, gate: null },
  { id: 'storyboard_plan', weight: 18, gate: 'd1' },
  { id: 'sound_plan', weight: 8, gate: null },
  { id: 'plan_pair', weight: 8, gate: 'planPair' },
  { id: 'storyboards', weight: 8, gate: null },
  { id: 'video_prompts', weight: 5, gate: null },
  { id: 'videos', weight: 10, gate: null },
  { id: 'dub', weight: 2, gate: null },
]

export const PRODUCTION_FLOW_STAGE_WEIGHTS = Object.fromEntries(
  PRODUCTION_FLOW_STAGE_DEFINITIONS.map(stage => [stage.id, stage.weight]),
) as Record<ProductionFlowStageId, number>

export const PRODUCTION_FLOW_STAGE_GATES = Object.fromEntries(
  PRODUCTION_FLOW_STAGE_DEFINITIONS.map(stage => [stage.id, stage.gate]),
) as Record<ProductionFlowStageId, ProductionFlowGateId | null>
