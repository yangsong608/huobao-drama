import { z } from 'zod'
import { and, desc, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import type { ShotPlan, ShotPlanShot } from './beat-shot-plan.js'
import type { EditorialTransition } from './editorial-plan.js'
import {
  buildPlanDocumentForEpisode,
  flattenPlanIssues,
  getPlanDocument,
  planDocumentHash,
  type PlanDocumentView,
  type StoryboardPlanDocument,
} from './storyboard-plan-document.js'
import { reviewStoryboardPlan } from './crew-plan-automation.js'

const transition = z.enum([
  'cut', 'match_cut', 'action_cut', 'dissolve', 'fade_in', 'fade_out', 'seamless',
])

const camera = z.object({
  shotSize: z.enum(['wide', 'medium', 'medium_close', 'close_up']).optional(),
  angle: z.enum(['eye_level', 'high_angle', 'low_angle', 'over_shoulder']).optional(),
  movement: z.enum(['static', 'follow', 'push_in', 'pull_back']).optional(),
}).strict()

const shotChange = z.object({
  shot_id: z.string().trim().min(1),
  camera: camera.optional(),
  subject: z.string().nullable().optional(),
  cast_on_screen: z.array(z.string()).optional(),
  cast_off_screen: z.array(z.string()).optional(),
  screen_left: z.string().nullable().optional(),
  screen_right: z.string().nullable().optional(),
  axis_side: z.string().nullable().optional(),
  foreground_shoulder: z.string().nullable().optional(),
  blocking_start: z.string().nullable().optional(),
  blocking_end: z.string().nullable().optional(),
  gaze_target: z.string().nullable().optional(),
  props: z.array(z.string()).optional(),
  duration_intent: z.number().min(1).max(60).optional(),
  reason: z.string().optional(),
  coverage_reason: z.string().optional(),
}).strict()

const revisionInput = z.object({
  base_version: z.number().int().positive(),
  base_hash: z.string().trim().min(1),
  reason: z.string().trim().min(1, '修订原因必填'),
  shot_changes: z.array(shotChange).min(1),
  editorial_transitions: z.record(z.string(), transition).default({}),
  revised_by: z.string().trim().min(1).default('storyboard_director'),
}).strict()

export type StoryboardPlanRevisionInput = z.input<typeof revisionInput>

function normalizedStrings(value: string[]): string[] {
  return [...new Set(value.map(item => String(item || '').trim()).filter(Boolean))]
}

function optionalText(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  return value.trim() || null
}

function applyShotChange(shot: ShotPlanShot, change: z.infer<typeof shotChange>): void {
  if (change.camera) shot.camera = { ...shot.camera, ...change.camera }
  if (change.subject !== undefined) shot.subject = optionalText(change.subject) ?? null
  if (change.cast_on_screen !== undefined) shot.castOnScreen = normalizedStrings(change.cast_on_screen)
  if (change.cast_off_screen !== undefined) shot.castOffScreen = normalizedStrings(change.cast_off_screen)
  if (change.screen_left !== undefined) shot.screenLeft = optionalText(change.screen_left) ?? null
  if (change.screen_right !== undefined) shot.screenRight = optionalText(change.screen_right) ?? null
  if (change.axis_side !== undefined) shot.axisSide = optionalText(change.axis_side) ?? null
  if (change.foreground_shoulder !== undefined) shot.foregroundShoulder = optionalText(change.foreground_shoulder) ?? null
  if (change.blocking_start !== undefined) shot.blockingStart = optionalText(change.blocking_start) ?? null
  if (change.blocking_end !== undefined) shot.blockingEnd = optionalText(change.blocking_end) ?? null
  if (change.gaze_target !== undefined) shot.gazeTarget = optionalText(change.gaze_target) ?? null
  if (change.props !== undefined) shot.props = normalizedStrings(change.props)
  if (change.duration_intent !== undefined) shot.durationIntent = Math.round(change.duration_intent * 10) / 10
  if (change.reason !== undefined) shot.reason = change.reason.trim()
  if (change.coverage_reason !== undefined) shot.coverageReason = change.coverage_reason.trim()
}

function assertPlanIdentity(current: PlanDocumentView, revised: StoryboardPlanDocument): void {
  const before = current.document.layers.shotPlan
  const after = revised.layers.shotPlan
  const beforeIds = before.shots.map(shot => shot.shotId)
  const afterIds = after.shots.map(shot => shot.shotId)
  if (beforeIds.length !== afterIds.length || beforeIds.some((id, index) => id !== afterIds[index])) {
    throw new Error('计划修订不得新增、删除、重排或改变计划镜身份')
  }
  const beforeById = new Map(before.shots.map(shot => [shot.shotId, shot]))
  for (const shot of after.shots) {
    const original = beforeById.get(shot.shotId)
    if (!original) throw new Error(`计划镜 ${shot.shotId} 不存在`)
    if (original.sceneId !== shot.sceneId || original.sceneLabel !== shot.sceneLabel
      || original.beatIds.join('|') !== shot.beatIds.join('|')) {
      throw new Error(`计划镜 ${shot.shotId} 的场景、Beat 归属或源覆盖不得改变`)
    }
  }
  const beforeBeats = current.document.layers.beatSheet.beats
  const afterBeats = revised.layers.beatSheet.beats
  const beforeBeatIds = beforeBeats.map(beat => beat.beatId)
  const afterBeatIds = afterBeats.map(beat => beat.beatId)
  if (beforeBeatIds.length !== afterBeatIds.length
    || beforeBeatIds.some((id, index) => id !== afterBeatIds[index])) {
    throw new Error('计划修订不得新增、删除、重排或改变 Beat 身份')
  }
  const afterBeatById = new Map(afterBeats.map(beat => [beat.beatId, beat]))
  for (const original of beforeBeats) {
    const beat = afterBeatById.get(original.beatId)
    if (!beat
      || beat.kind !== original.kind
      || beat.speaker !== original.speaker
      || beat.text !== original.text
      || beat.dialogueText !== original.dialogueText
      || beat.os !== original.os
      || beat.sourceStart !== original.sourceStart
      || beat.sourceEnd !== original.sourceEnd) {
      throw new Error(`Beat ${original.beatId} 的内容、说话人或源文范围不得改变`)
    }
  }
}

function updatedShotPlan(plan: ShotPlan): ShotPlan {
  const total = plan.shots.reduce((sum, shot) => sum + Number(shot.durationIntent || 0), 0)
  return {
    ...plan,
    totalDurationIntent: Math.round(total * 10) / 10,
    averageDuration: plan.shots.length ? Math.round(total / plan.shots.length * 10) / 10 : 0,
  }
}

function revisionDiff(
  current: PlanDocumentView,
  revisedDocument: StoryboardPlanDocument,
  changes: Array<z.infer<typeof shotChange>>,
  transitions: Record<string, EditorialTransition>,
) {
  const beforeShots = new Map(current.document.layers.shotPlan.shots.map(shot => [shot.shotId, shot]))
  const afterShots = new Map(revisedDocument.layers.shotPlan.shots.map(shot => [shot.shotId, shot]))
  const shotDiffs = changes.map(change => ({
    shotId: change.shot_id,
    fields: Object.keys(change).filter(key => key !== 'shot_id'),
    before: beforeShots.get(change.shot_id) || null,
    after: afterShots.get(change.shot_id) || null,
  }))
  const transitionDiffs = Object.entries(transitions).map(([shotId, transitionIn]) => ({
    shotId,
    before: current.document.layers.editorialPlan?.shots.find(shot => shot.shotId === shotId)?.transitionIn || null,
    after: transitionIn,
  }))
  return {
    basePlanId: current.id,
    baseVersion: current.version,
    baseDocumentHash: planDocumentHash(current.document),
    shotDiffs,
    transitionDiffs,
    invalidates: ['storyboard', 'specialists', 'sound_plan', 'approve_pair', 'split', 'first_frames',
      'video_prompts', 'videos', 'lines_prepare', 'voice_assign', 'sound_generate', 'dub', 'mix',
      'subtitles', 'edit', 'export', 'confirm'],
  }
}

function parseRevisionInput(raw: unknown) {
  const parsed = revisionInput.safeParse(raw)
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || '计划修订参数无效')
  }
  return parsed.data
}

function reviewRecordValue(
  view: PlanDocumentView,
  review: Awaited<ReturnType<typeof reviewStoryboardPlan>>,
  revision: { basedOn: number; reason: string; revisedBy: string },
) {
  const approved = review.verdict === 'pass' && view.document.gates.combined.passed
  return {
    approved,
    value: JSON.stringify({
      planId: view.id,
      planVersion: view.version,
      planHash: view.document.source.inputFingerprint,
      documentHash: planDocumentHash(view.document),
      producer: 'storyboard_director',
      reviewer: 'director',
      status: approved ? 'approved' : 'blocked',
      reviewRounds: [review],
      evidence: [{
        producer: 'storyboard_director',
        stage: 'storyboard.plan.direct_revision',
        revisionOfPlanId: revision.basedOn,
        revisionReason: revision.reason,
        revisedBy: revision.revisedBy,
      }],
      specialistError: null,
      at: now(),
    }),
  }
}

/**
 * Storyboard-director direct revision. The old row is immutable and becomes
 * superseded; the new row owns a fresh review, specialist, sound, pair and
 * storyboard lineage. No old approval is copied.
 */
export async function reviseStoryboardPlan(planId: number, raw: unknown) {
  const input = parseRevisionInput(raw)
  const current = getPlanDocument(planId)
  if (!current) throw new Error('V3 计划不存在')
  if (current.status === 'superseded') throw new Error('已退役计划不能继续修订，请从最新计划建立修订')
  if (input.base_version !== current.version) throw new Error('计划版本已变化，请刷新后重新修订')
  const currentDocumentHash = planDocumentHash(current.document)
  const currentInputHash = String(current.document.source.inputFingerprint || '')
  if (input.base_hash !== currentDocumentHash && input.base_hash !== currentInputHash) {
    throw new Error('计划基线已变化，请刷新最新计划后再修订')
  }

  const knownShotIds = new Set(current.document.layers.shotPlan.shots.map(shot => shot.shotId))
  const unknownShotIds = [...new Set(input.shot_changes.map(change => change.shot_id))].filter(id => !knownShotIds.has(id))
  if (unknownShotIds.length) throw new Error(`修订包含不存在的计划镜：${unknownShotIds.join('、')}`)
  if (new Set(input.shot_changes.map(change => change.shot_id)).size !== input.shot_changes.length) {
    throw new Error('同一计划镜不能在一次修订中重复提交')
  }
  const unknownTransitions = Object.keys(input.editorial_transitions).filter(id => !knownShotIds.has(id))
  if (unknownTransitions.length) throw new Error(`转场修订包含不存在的计划镜：${unknownTransitions.join('、')}`)

  const revisedShotPlan = structuredClone(current.document.layers.shotPlan) as ShotPlan
  const shots = new Map(revisedShotPlan.shots.map(shot => [shot.shotId, shot]))
  for (const change of input.shot_changes) applyShotChange(shots.get(change.shot_id)!, change)
  const nextShotPlan = updatedShotPlan(revisedShotPlan)

  const currentTransitions = Object.fromEntries(
    (current.document.layers.editorialPlan?.shots || []).map(shot => [shot.shotId, shot.transitionIn]),
  ) as Record<string, EditorialTransition>
  const transitionOverrides = { ...currentTransitions, ...input.editorial_transitions }
  const shortShotReasons = Object.fromEntries(
    (current.document.layers.editorialPlan?.shots || [])
      .filter(shot => shot.shortReason)
      .map(shot => [shot.shotId, shot.shortReason!]),
  )
  const built = await buildPlanDocumentForEpisode({
    episodeId: current.episode_id,
    options: {
      baseShotPlan: nextShotPlan,
      profile: current.document.layers.generationProfile || undefined,
      p2: current.document.layers.editorialPlan?.policy,
      editorial: { shotOrder: nextShotPlan.shots.map(shot => shot.shotId), transitionOverrides, shortShotReasons },
      requireDirectorPlan: true,
    },
  })
  assertPlanIdentity(current, built.document)
  if (planDocumentHash(built.document) === currentDocumentHash) {
    throw new Error('计划修订未产生任何内容变化，请修改受控镜头字段或取消')
  }
  const diff = revisionDiff(current, built.document, input.shot_changes, input.editorial_transitions)
  const ts = now()

  const row = db.transaction(() => {
    const base = db.select().from(schema.storyboardV2Plans).where(eq(schema.storyboardV2Plans.id, planId)).get()
    if (!base || base.planKind !== 'v3') throw new Error('V3 计划不存在')
    if (base.version !== input.base_version) throw new Error('计划版本已变化，请刷新后重新修订')
    const latest = db.select({ version: schema.storyboardV2Plans.version })
      .from(schema.storyboardV2Plans)
      .where(and(
        eq(schema.storyboardV2Plans.episodeId, current.episode_id),
        eq(schema.storyboardV2Plans.planKind, 'v3'),
      ))
      .orderBy(desc(schema.storyboardV2Plans.version))
      .get()
    const version = Number(latest?.version || 0) + 1
    const inserted = db.insert(schema.storyboardV2Plans).values({
      episodeId: current.episode_id,
      dramaId: current.drama_id,
      planKind: 'v3',
      version,
      status: 'draft',
      planJson: JSON.stringify(built.document),
      issuesJson: JSON.stringify(flattenPlanIssues(built.document)),
      revisionOfPlanId: base.id,
      revisionOfPlanVersion: base.version,
      revisionReason: input.reason,
      revisionDiffJson: JSON.stringify(diff),
      revisedBy: input.revised_by,
      revisedAt: ts,
      createdAt: ts,
      updatedAt: ts,
    }).returning().get()
    db.update(schema.storyboardV2Plans)
      .set({ status: 'superseded', updatedAt: ts })
      .where(eq(schema.storyboardV2Plans.id, planId))
      .run()
    return inserted
  }, { behavior: 'immediate' })

  let view = getPlanDocument(row.id)!
  const review = await reviewStoryboardPlan(view.episode_id, view, 2)
  const recorded = reviewRecordValue(view, review, {
    basedOn: current.id,
    reason: input.reason,
    revisedBy: input.revised_by,
  })
  const key = `crew.plan.review.${view.id}`
  db.insert(schema.appSettings).values({ key, value: recorded.value, updatedAt: now() })
    .onConflictDoUpdate({
      target: schema.appSettings.key,
      set: { value: recorded.value, updatedAt: now() },
    }).run()
  view = getPlanDocument(view.id)!
  return {
    view,
    revision: {
      fromPlanId: current.id,
      fromVersion: current.version,
      reason: input.reason,
      revisedBy: input.revised_by,
      directorReview: review,
      approved: recorded.approved,
      reviewKey: key,
      invalidates: diff.invalidates,
    },
  }
}

