import { and, desc, eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { isSoundPlanRunning, SoundPlanError } from './sound-plan-generation.js'
import { buildShotSoundDelta, type ShotSoundCue } from './storyboard-sound.js'
import { contractHash } from './production-contracts.js'
import { getPlanDocument } from './storyboard-plan-document.js'

interface StoredSoundCue {
  unit_key?: string
  unit_label?: string
  kind: string
  from_plan_shot_id?: string | null
  to_plan_shot_id?: string | null
  description: string
  intensity?: string
  entry?: string
  exit?: string
  delivery?: string
}

interface StoredSoundPlan {
  planId?: number
  planVersion?: number
  delivery?: 'native' | 'post'
  summary?: string
  cues?: StoredSoundCue[]
  [key: string]: unknown
}

/** Explicitly retire one cue by publishing a new plan; historical rows stay immutable. */
export function retireSoundCue(episodeId: number, cueId: number, expectedPlanId: number, reason: string) {
  const note = typeof reason === 'string' ? reason.trim() : ''
  if (!Number.isSafeInteger(expectedPlanId) || expectedPlanId <= 0 || !note || note.length > 1000) {
    throw new SoundPlanError('请提供当前声音计划ID及1–1000字停用原因', 400)
  }
  return db.transaction(tx => {
    const episode = tx.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
    if (!episode || episode.deletedAt) throw new SoundPlanError('剧集不存在', 404)
    const plan = tx.select().from(schema.soundPlans).where(eq(schema.soundPlans.episodeId, episodeId))
      .orderBy(desc(schema.soundPlans.id)).get()
    if (!plan || plan.id !== expectedPlanId) throw new SoundPlanError('声音计划已更新，请刷新后确认', 409)
    const cues = tx.select().from(schema.soundCues).where(eq(schema.soundCues.planId, plan.id))
      .orderBy(schema.soundCues.sortOrder).all()
    const removedIndex = cues.findIndex(cue => cue.id === cueId)
    if (removedIndex < 0) throw new SoundPlanError('声音线索不属于当前计划', 404)
    const running = tx.select().from(schema.dubbingJobs).where(and(eq(schema.dubbingJobs.episodeId, episodeId),
      eq(schema.dubbingJobs.kind, 'sound-plan'), inArray(schema.dubbingJobs.status, ['pending', 'running']))).get()
    if (isSoundPlanRunning(episodeId) || running || ['pending', 'running'].includes(plan.status)
      || cues.some(cue => cue.generationStatus === 'running')) {
      throw new SoundPlanError('声音生成尚未结束，请先处理在途任务', 409)
    }
    const attached = tx.select().from(schema.episodeAudioClips)
      .where(inArray(schema.episodeAudioClips.soundCueId, cues.map(cue => cue.id))).get()
    if (attached) throw new SoundPlanError('当前计划已有混音片段，请先在混音页处理引用后再停用', 409)

    let source: StoredSoundPlan
    try {
      const parsed = JSON.parse(plan.planJson || '{}')
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error()
      source = parsed as StoredSoundPlan
    } catch {
      throw new SoundPlanError('声音计划内容损坏，请先修复计划', 409)
    }
    const sourceCues = Array.isArray(source.cues) ? source.cues : []
    if (sourceCues.length !== cues.length) {
      throw new SoundPlanError('声音计划正文与线索记录不一致，请先重新生成声音计划', 409)
    }
    const remainingCues = cues.filter((_cue, index) => index !== removedIndex)
    const remainingSource = sourceCues.filter((_cue, index) => index !== removedIndex)
    const ts = now()
    const nextJson = JSON.stringify({
      ...source,
      cues: remainingSource,
      revision: {
        operation: 'retire-cue',
        sourcePlanId: plan.id,
        retiredCueId: cueId,
        reason: note,
        confirmedAt: ts,
      },
    })
    const { id: _id, ...planValues } = plan
    const next = tx.insert(schema.soundPlans).values({
      ...planValues,
      version: plan.version + 1,
      status: 'done',
      planJson: nextJson,
      fingerprint: contractHash(nextJson),
      validationJson: null,
      createdAt: ts,
      updatedAt: ts,
    }).returning().get()

    remainingCues.forEach((cue, index) => {
      const sourceCue = remainingSource[index]
      const { id: _cueId, ...values } = cue
      tx.insert(schema.soundCues).values({
        ...values,
        planId: next.id,
        planShotId: sourceCue.from_plan_shot_id ?? cue.planShotId,
        toPlanShotId: sourceCue.to_plan_shot_id ?? cue.toPlanShotId,
        sortOrder: index,
        createdAt: ts,
        updatedAt: ts,
      }).run()
    })

    const planView = source.planId ? getPlanDocument(Number(source.planId)) : null
    const planShots = planView?.document.layers.shotPlan.shots || []
    const shotOrder = new Map(planShots.map((shot, index) => [shot.shotId, index + 1]))
    const mappings = planView
      ? tx.select().from(schema.planStoryboardMappings).where(and(
        eq(schema.planStoryboardMappings.planId, planView.id),
        eq(schema.planStoryboardMappings.planVersion, planView.version),
        eq(schema.planStoryboardMappings.status, 'active'),
      )).all()
      : []
    for (const mapping of mappings) {
      const previewNumber = shotOrder.get(mapping.planShotId)
      if (!previewNumber) continue
      const covering = remainingSource.filter(cue => {
        const from = shotOrder.get(String(cue.from_plan_shot_id || '')) || 0
        const to = shotOrder.get(String(cue.to_plan_shot_id || '')) || 0
        return from <= previewNumber && to >= previewNumber
      })
      const soundCues: ShotSoundCue[] = covering.map(cue => ({
        kind: cue.kind as ShotSoundCue['kind'],
        from_shot_number: shotOrder.get(String(cue.from_plan_shot_id || '')) || previewNumber,
        to_shot_number: shotOrder.get(String(cue.to_plan_shot_id || '')) || previewNumber,
        description: cue.description,
        intensity: cue.intensity,
        entry: cue.entry,
        exit: cue.exit,
      }))
      const section = buildShotSoundDelta({
        shotNumber: previewNumber,
        delivery: source.delivery || 'native',
        cues: soundCues,
      })
      tx.update(schema.storyboards).set({
        soundUnitKey: covering[0]?.unit_key || null,
        soundCue: JSON.stringify({
          plan_id: next.id,
          plan_shot_id: mapping.planShotId,
          cue_ids: covering.map(cue => `${cue.kind}:${cue.from_plan_shot_id}-${cue.to_plan_shot_id}`),
          delta_text: [section.bgm, section.ambience, section.crowd, section.sfx, section.silence].filter(Boolean).join('；'),
        }),
        bgmPrompt: covering.find(cue => cue.kind === 'bgm' && cue.from_plan_shot_id === mapping.planShotId)?.description || null,
        soundEffect: (covering.find(cue => cue.kind === 'silence' && cue.from_plan_shot_id === mapping.planShotId)
          || covering.find(cue => cue.kind === 'ambience' && cue.from_plan_shot_id === mapping.planShotId))?.description || null,
        updatedAt: ts,
      }).where(eq(schema.storyboards.id, mapping.storyboardId)).run()
    }

    return { planId: next.id, version: next.version, sourcePlanId: plan.id, retiredCueId: cueId }
  }, { behavior: 'immediate' })
}
