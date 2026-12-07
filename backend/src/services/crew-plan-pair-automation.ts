import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { executeCrewRole } from './crew-role-execution.js'
import { produceCrewSoundPlan } from './crew-sound-plan-automation.js'
import {
  assertPlanShotSpecialistsComplete,
  contractHash,
  reviewPlanPairWithDirector,
} from './production-contracts.js'
import {
  flattenPlanIssues,
  getPlanDocument,
  planInputFingerprint,
  preparePlanDocumentForPairReview,
} from './storyboard-plan-document.js'
import { latestSoundPlanForStoryboardPlan } from './sound-plan-contract.js'

const shotUpdateSchema = z.object({
  planShotId: z.string().trim().min(1),
  function: z.string().trim().min(1).max(120).optional(),
  camera: z.object({
    shotSize: z.string().trim().min(1).max(120),
    angle: z.string().trim().min(1).max(120),
    movement: z.string().trim().min(1).max(200),
  }).strict().optional(),
  blockingStart: z.string().trim().max(2000).optional(),
  blockingEnd: z.string().trim().max(2000).optional(),
  gazeTarget: z.string().trim().max(1000).optional(),
  axisSide: z.string().trim().max(200).optional(),
  screenLeft: z.array(z.string()).optional(),
  screenRight: z.array(z.string()).optional(),
  foregroundShoulder: z.string().trim().max(500).nullable().optional(),
  durationIntent: z.number().min(1).max(60).optional(),
  reason: z.string().trim().min(1).max(4000).optional(),
  coverageReason: z.string().trim().max(2000).optional(),
}).strict()

const pairCorrectionSchema = z.object({
  shotUpdates: z.array(shotUpdateSchema).min(1),
  revisionNote: z.string().trim().min(5).max(4000),
}).strict()

function issueNote(issues: Array<{ message: string; evidence: string }>) {
  return issues.map(issue => `${issue.message}；依据：${issue.evidence}`).join('；').slice(0, 3900)
}

async function repairPlanFromPairReview(
  episodeId: number,
  planId: number,
  planVersion: number,
  issues: Array<{ message: string; evidence: string }>,
) {
  const view = getPlanDocument(planId)
  if (!view || view.version !== planVersion || view.status !== 'confirmed') {
    throw new Error('导演合审退稿时，分镜计划已变化，不能直接改定')
  }
  const inputBefore = planInputFingerprint(episodeId)
  const beforeHash = contractHash(view.document.layers.shotPlan)
  const askCorrection = (feedback?: string) => executeCrewRole({
    type: 'storyboard_director',
    episodeId,
    stage: `plan.pair.${view.id}.v${view.version}.storyboard_takeover`,
    schema: pairCorrectionSchema,
    prompt: [
      '导演合审退回分镜稿。你作为分镜导演直接改定本轮问题，但不得改计划镜序、稳定 planShotId、Beat、逐字对白、文本来源或剧本事实。',
      '只提交需要改变的镜头字段；必须保存真实差异。不要修改声音计划，不要写视频提示。',
      feedback ? `上一次提交与当前计划完全一致，未保存任何差异。${feedback}` : '',
      '返回 {"shotUpdates":[{"planShotId":"...","camera":{"shotSize":"...","angle":"...","movement":"..."},"blockingStart":"...","blockingEnd":"...","reason":"..."}],"revisionNote":"..."}。',
      JSON.stringify({
        planId: view.id,
        planVersion: view.version,
        issues,
        shots: view.document.layers.shotPlan.shots,
      }),
    ].filter(Boolean).join('\n'),
  })
  const applyCorrection = (correction: { shotUpdates: Array<Record<string, unknown> & { planShotId: string }> }) => {
    const next = structuredClone(view.document)
    const byId = new Map(next.layers.shotPlan.shots.map(shot => [shot.shotId, shot]))
    for (const update of correction.shotUpdates) {
      const shot = byId.get(update.planShotId)
      if (!shot) throw new Error(`分镜导演改定引用了不存在的计划镜 ${update.planShotId}`)
      const target = shot as unknown as Record<string, unknown>
      if (update.function !== undefined) target.function = update.function
      if (update.camera !== undefined) target.camera = update.camera
      if (update.blockingStart !== undefined) target.blockingStart = update.blockingStart
      if (update.blockingEnd !== undefined) target.blockingEnd = update.blockingEnd
      if (update.gazeTarget !== undefined) target.gazeTarget = update.gazeTarget
      if (update.axisSide !== undefined) target.axisSide = update.axisSide
      if (update.screenLeft !== undefined) target.screenLeft = update.screenLeft
      if (update.screenRight !== undefined) target.screenRight = update.screenRight
      if (update.foregroundShoulder !== undefined) target.foregroundShoulder = update.foregroundShoulder
      if (update.durationIntent !== undefined) target.durationIntent = update.durationIntent
      if (update.reason !== undefined) target.reason = update.reason
      if (update.coverageReason !== undefined) target.coverageReason = update.coverageReason
    }
    return next
  }
  let correction = await askCorrection()
  let next = applyCorrection(correction)
  if (contractHash(next.layers.shotPlan) === beforeHash) {
    // 一次无差异不直接判死：模型可能只是重复了现状，给一次带反馈的真实改定机会。
    correction = await askCorrection('若某一镜确实无需改动，就不要提交它；至少要改一个真实有问题的镜。')
    next = applyCorrection(correction)
  }
  if (planInputFingerprint(episodeId) !== inputBefore) {
    throw new Error('分镜导演改定期间剧本或导演输入已变化，结果未采用')
  }
  if (contractHash(next.layers.shotPlan) === beforeHash) {
    // 仍然无差异：保留原计划进入第二次合审，让导演基于未改动稿给出最终结论，
    // 不能因为「改不动」在合审前就抛错，把整条链路卡死。
    return { plan: view, revisionNote: correction.revisionNote, unchanged: true }
  }
  const at = new Date().toISOString()
  db.update(schema.storyboardV2Plans).set({
    planJson: JSON.stringify(next),
    issuesJson: JSON.stringify(flattenPlanIssues(next)),
    approvalNote: JSON.stringify({
      kind: 'plan_pair_storyboard_takeover',
      revisionNote: correction.revisionNote,
      issues,
      at,
    }),
    updatedAt: at,
  }).where(eq(schema.storyboardV2Plans.id, view.id)).run()
  return { plan: getPlanDocument(view.id)!, revisionNote: correction.revisionNote }
}

/**
 * Runs sound-plan production and the paired director review. A rejected pair
 * gets exactly one repair round: storyboard issues are directly corrected by
 * the storyboard director and sound issues directly by the sound director.
 */
export async function produceCrewPlanPair(episodeId: number, planId: number, planVersion: number) {
  let plan = getPlanDocument(planId)
  if (!plan || plan.episode_id !== episodeId || plan.version !== planVersion) {
    throw new Error('计划对引用的 V3 计划不存在或版本已变化')
  }
  if (plan.stale || plan.document.source.invalidatedReason) throw new Error('分镜计划已过期，不能合审')
  if (plan.status === 'draft') {
    plan = preparePlanDocumentForPairReview(planId)
  }
  if (plan.status !== 'confirmed') throw new Error('分镜计划尚未达到计划对合审的内部就绪条件')
  assertPlanShotSpecialistsComplete(planId, planVersion)

  let sound = latestSoundPlanForStoryboardPlan(planId, planVersion)
  if (!sound) {
    const generated = await produceCrewSoundPlan(episodeId, planId, planVersion)
    sound = generated.soundPlan
  }
  let result = await reviewPlanPairWithDirector({
    planId,
    planVersion,
    soundPlanId: sound.id,
    soundPlanVersion: sound.version,
  })
  if (result.approved) return result
  const firstReview = result.ai

  const storyboardIssues = firstReview.issues.filter(issue => issue.responsibility === 'storyboard')
  const soundIssues = firstReview.issues.filter(issue => issue.responsibility === 'sound')
  if (!storyboardIssues.length && !soundIssues.length) {
    throw new Error(`导演合审未通过但未定位责任岗：${firstReview.summary}`)
  }
  let storyboardRepair: { revisionNote: string } | null = null
  let soundRepair: { soundPlanId: number; soundPlanVersion: number } | null = null
  if (storyboardIssues.length) {
    storyboardRepair = await repairPlanFromPairReview(
      episodeId,
      planId,
      planVersion,
      storyboardIssues,
    )
    plan = getPlanDocument(planId)!
  }
  if (soundIssues.length) {
    const repaired = await produceCrewSoundPlan(episodeId, planId, planVersion, {
      summary: firstReview.summary,
      issues: soundIssues,
      previousSoundPlanId: sound.id,
      previousSoundPlanVersion: sound.version,
    })
    sound = repaired.soundPlan
    soundRepair = { soundPlanId: sound.id, soundPlanVersion: sound.version }
  }
  result = await reviewPlanPairWithDirector({
    planId,
    planVersion,
    soundPlanId: sound!.id,
    soundPlanVersion: sound!.version,
  }, { acceptOpenIssues: true })
  if (!result.approved) {
    const detail = result.ai.issues.length ? issueNote(result.ai.issues) : result.ai.summary
    throw new Error(`导演合审一次改定后仍未通过，相关下游保持阻断：${detail}`)
  }
  return {
    ...result,
    repair: { storyboardRepair, soundRepair },
    firstReview,
  }
}
