import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { executeCrewRole } from './crew-role-execution.js'
import { getPlanDocument, planInputFingerprint } from './storyboard-plan-document.js'
import { reconcileSoundPlanSummaryCues, saveSoundPlanFromDocument } from './sound-plan-contract.js'

const cueSchema = z.object({
  unitKey: z.string().trim().min(1).max(120),
  unitLabel: z.string().trim().max(120).optional(),
  kind: z.enum(['bgm', 'ambience', 'crowd', 'sfx', 'silence']),
  fromPlanShotId: z.string().trim().min(1),
  toPlanShotId: z.string().trim().min(1),
  description: z.string().trim().min(1).max(4000),
  intensity: z.string().trim().max(200).optional(),
  entry: z.string().trim().max(500).optional(),
  exit: z.string().trim().max(500).optional(),
  delivery: z.enum(['native', 'post']).optional(),
}).strict()

const soundPlanSchema = z.object({
  summary: z.string().trim().max(2000).optional(),
  delivery: z.enum(['native', 'post']),
  cues: z.array(cueSchema).min(1),
}).strict()

// 自修逻辑已收口到 sound-plan-contract.ts 的落库函数内部（方案阶段 6），
// 这里 re-export 只为兼容既有调用；即使调用方忘记自修，落库函数也会兜底执行。
export { reconcileSoundPlanSummaryCues }

/**
 * AI sound-director draft. The generated cue identities are checked and saved
 * against the exact current plan version; a plan change while the model runs
 * invalidates the result before any formal row is written.
 */
export async function produceCrewSoundPlan(
  episodeId: number,
  storyboardPlanId: number,
  planVersion: number,
  feedback?: unknown,
) {
  const view = getPlanDocument(storyboardPlanId)
  if (!view || view.episode_id !== episodeId) throw new Error('声音计划引用的分镜计划不存在或不属于当前剧集')
  if (view.version !== planVersion) throw new Error('分镜计划版本已变化，声音计划不能跨版本生成')
  if (view.stale || view.document.source.invalidatedReason) throw new Error('分镜计划已过期，不能生成声音计划')
  if (!['draft', 'confirmed'].includes(view.status)) throw new Error('当前分镜计划状态不能生成声音计划')
  if (!view.document.layers.shotPlan.shots.length) throw new Error('分镜计划没有可设计声音的计划镜')
  const expectedInput = planInputFingerprint(episodeId)
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const shotIds = view.document.layers.shotPlan.shots.map(shot => shot.shotId)
  const output = await executeCrewRole({
    type: 'sound_designer',
    episodeId,
    stage: `sound.plan.${view.id}.v${view.version}.${feedback ? 'repair' : 'draft'}`,
    schema: soundPlanSchema,
    prompt: [
      '你是声音导演。只基于当前已发布剧本和这一版分镜计划的稳定 planShotId 设计声音计划。',
      '必须覆盖对白时间窗、环境底声、动作音效、音乐、静默和跨镜声音桥；每个计划镜必须属于且只属于一个声音单元，并且至少有 ambience 或 silence 覆盖。',
      'crowd 线索只有在剧本原文或分镜计划的在场主体明确写出群众/人群/围观者/看客/观众/宾客等在场时才允许；仅有具名角色（如郑铎、陆昭两人）的场次一律不用 crowd，用 ambience 或 silence 表达环境。地点词（街、庙会、广场、摊位）不构成群众在场依据。summary 声明删除或不设的线索，cues 里不得再保留同类条目。',
      '逐字对白由配音环节交付，声音计划的 cue 类型里没有 dialogue。summary 不得声称已交付、改写或保留逐字对白；只能写声音线索在对白窗内如何压低、避让与恢复。',
      'fromPlanShotId/toPlanShotId 只能使用给定计划镜号，不得改写画面、视频提示、计划镜序或对白。',
      '返回严格 JSON {"summary":"...","delivery":"native|post","cues":[{"unitKey":"...","kind":"ambience|bgm|sfx|crowd|silence","fromPlanShotId":"...","toPlanShotId":"...","description":"...","intensity":"...","entry":"...","exit":"...","delivery":"native|post"}]}。',
      JSON.stringify({
        episodeId,
        planId: view.id,
        planVersion: view.version,
        planInputFingerprint: view.document.source.inputFingerprint,
        script: episode.scriptContent,
        shots: view.document.layers.shotPlan.shots,
        previousReview: feedback ?? null,
      }),
    ].join('\n'),
  })
  if (planInputFingerprint(episodeId) !== expectedInput) {
    throw new Error('声音导演生成期间分镜输入已变化，旧声音计划未采用')
  }
  // 系统自修后再落库：summary 声明删除的线索不得残留在 cues，避免自相矛盾的计划进入合审。
  const reconciled = reconcileSoundPlanSummaryCues(output)
  const saved = saveSoundPlanFromDocument({
    planId: view.id,
    planVersion: view.version,
    summary: reconciled.summary,
    delivery: reconciled.delivery,
    cues: reconciled.cues,
  })
  const soundPlan = db.select().from(schema.soundPlans)
    .where(eq(schema.soundPlans.id, saved.planId)).get()
  if (!soundPlan) throw new Error('声音计划保存后无法读取正式版本')
  return {
    storyboardPlanId: view.id,
    storyboardPlanVersion: view.version,
    soundPlan,
    validation: saved,
  }
}
