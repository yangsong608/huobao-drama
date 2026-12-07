import { z } from 'zod'

export const compositionSchema = z.object({ composition: z.string().trim().min(1).max(20000),
  missing: z.array(z.string().trim().min(1).max(1000)).max(100), verdict: z.enum(['ready', 'blocked']) }).strict()
  .refine(value => value.verdict !== 'ready' || value.missing.length === 0, '存在缺件不能声明ready')
  .refine(value => value.verdict !== 'blocked' || value.missing.length > 0, 'blocked交付必须列出缺件')

export const textReviewSchema = z.object({ verdict: z.enum(['pass', 'reject', 'insufficient']),
  checks: z.array(z.object({ field: z.string().min(1).max(100), verdict: z.enum(['pass', 'reject', 'insufficient', 'not_applicable']),
    evidence: z.string().trim().min(1).max(4000) }).strict()).min(1).max(100) }).strict()

export const visualReviewFields = ['identity', 'visible_cast', 'offscreen_cast', 'geography', 'axis', 'starting_state', 'props', 'composition', 'text_overlay'] as const
export function requiredVisualReviewFields(snapshot: {
  contract?: { cast_on_screen?: unknown[]; cast_off_screen?: unknown[]; axis_side?: unknown }
  references?: { kind: string }[]
}) {
  const required = new Set<string>(['geography', 'starting_state', 'composition', 'text_overlay'])
  if (snapshot.contract?.cast_on_screen?.length) { required.add('identity'); required.add('visible_cast') }
  if (snapshot.contract?.cast_off_screen?.length) required.add('offscreen_cast')
  if (snapshot.contract?.axis_side) required.add('axis')
  if (snapshot.references?.some(ref => ref.kind === 'prop')) required.add('props')
  return required
}
export const visualReviewSchema = z.object({ checks: z.array(z.object({ field: z.enum(visualReviewFields),
  verdict: z.enum(['pass', 'reject', 'insufficient', 'not_applicable']), evidence: z.string().trim().min(1).max(4000) }).strict())
  .length(visualReviewFields.length) }).strict().refine(value => new Set(value.checks.map(x => x.field)).size === visualReviewFields.length, '审核量表缺项或重复')

// Identity, scope and versions are attached by the server, never invented by the model.
export function crewOutputContract(agentType: string): string | null {
  if (['action_director', 'effects_director'].includes(agentType)) return 'Return JSON only: {"content":"attachment text, 5 to 6000 characters"}. Preserve frozen shot duration, dialogue, cast, geography and source. Describe timing and continuity. Do not approve your own output; do not write scope or identity fields.'
  if (agentType === 'photography') return `${JSON.stringify(z.toJSONSchema(compositionSchema))}\nready requires missing=[]; blocked requires at least one missing item. composition describes only the opening state. Scope, input hash and producer identity are server-owned.`
  if (agentType === 'script_supervisor') return `Select only the explicitly requested review stage. composition_text: ${JSON.stringify(z.toJSONSchema(textReviewSchema))}\nvisual_image: ${JSON.stringify(z.toJSONSchema(visualReviewSchema))}\nvisual_image requires every field exactly once. geography, starting_state, composition and text_overlay are always required; identity and visible_cast are required with cast_on_screen; offscreen_cast with cast_off_screen; axis with axis_side; props with prop references. Required but unobservable facts are insufficient. For an absent, inapplicable optional requirement use not_applicable and explain the absence, never invent evidence. Text review cannot sign visual checks. The server computes the final visual verdict and attaches scope, media hash and reviewer identity.`
  return null
}
