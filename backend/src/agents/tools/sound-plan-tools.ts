import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { saveSoundPlanFromDocument } from '../../services/sound-plan-contract.js'

const cueFields = z.object({
  unit_key: z.string().trim().min(1).max(120),
  unit_label: z.string().trim().max(120).optional(),
  kind: z.enum(['bgm', 'ambience', 'crowd', 'sfx', 'silence']),
  from_plan_shot_id: z.string().trim().min(1),
  to_plan_shot_id: z.string().trim().min(1),
  description: z.string().trim().min(1).max(4000),
  intensity: z.string().trim().max(200).optional(),
  entry: z.string().trim().max(500).optional(),
  exit: z.string().trim().max(500).optional(),
  delivery: z.enum(['native', 'post']).optional(),
}).strict()

export const saveSoundPlan = createTool({
  id: 'save_sound_plan',
  description: 'Save the complete sound plan against stable storyboard plan-shot IDs. This command never edits video prompts.',
  inputSchema: z.object({
    plan_id: z.number().int().positive(),
    plan_version: z.number().int().positive(),
    summary: z.string().trim().max(2000).optional(),
    delivery: z.enum(['native', 'post']),
    cues: z.array(cueFields).min(1),
  }).strict(),
  execute: async ({ plan_id, plan_version, summary, delivery, cues }) => saveSoundPlanFromDocument({
    planId: plan_id,
    planVersion: plan_version,
    summary,
    delivery,
    cues: cues.map(cue => ({
      unitKey: cue.unit_key,
      unitLabel: cue.unit_label,
      kind: cue.kind,
      fromPlanShotId: cue.from_plan_shot_id,
      toPlanShotId: cue.to_plan_shot_id,
      description: cue.description,
      intensity: cue.intensity,
      entry: cue.entry,
      exit: cue.exit,
      delivery: cue.delivery,
    })),
  }),
})

export const soundDesignerTools = { saveSoundPlan }
