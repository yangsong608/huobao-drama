/**
 * 延续镜自动首帧 — 只在「同场、同机位、同主体、中间没有切点」的延续镜上，
 * 把上一镜成片的末帧抽出来接成本镜首帧。
 *
 * 边界（都是为了不让系统自动动作改变用户已有的东西）：
 * - 只认当前计划版本里判定为延续镜的镜头；正反打、插入、换场、快切一律不碰。
 * - 本镜已有首帧时绝不覆盖（用户选过的就是用户的）；唯一例外是本镜首帧正是
 *   系统自己从上一镜抽来的末帧，且上一镜成片被重新生成过 —— 这时刷新成新末帧。
 * - 上一镜还没有成片时跳过，不阻断生成；等它出片后再补。
 * - 只改 first_frame_image / first_frame_revision，不动提示词、不动已有视频。
 */
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { logTaskProgress, logTaskWarn } from '../utils/task-logger.js'
import { getLatestPlanDocument } from './storyboard-plan-document.js'
import {
  FRAME_ASSET_CATEGORY,
  FrameAssetConflict,
  extractLastFrameAsset,
  setStoryboardFirstFrame,
} from './storyboard-frame-assets.js'
import { explainShotFirstFrameDecision, type ContinuityShotShape } from './shot-continuity.js'

export type ContinuityFirstFrameOutcome = {
  status: 'adopted' | 'skipped' | 'failed'
  storyboardId: number
  reason: string
  previousStoryboardId?: number
  assetId?: number
  url?: string
}

export type AdoptFirstFrameOptions = {
  /**
   * 上一镜刚出片时使用：本镜首帧若正是系统从上一镜抽来的末帧，
   * 允许换成新成片的末帧；用户自己选的首帧仍然不动。
   */
  refreshAuto?: boolean
}

type StoryboardRow = typeof schema.storyboards.$inferSelect
type AssetRow = typeof schema.assets.$inferSelect

function loadShot(storyboardId: number): StoryboardRow | null {
  const row = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()
  return row && !row.deletedAt ? row : null
}

function planShotsFor(shot: StoryboardRow): ContinuityShotShape[] | null {
  const plan = getLatestPlanDocument(shot.episodeId)
  if (!plan) return null
  if (Number(shot.planId) !== Number(plan.id) || Number(shot.planVersion) !== Number(plan.version)) return null
  return ((plan.document?.layers?.shotPlan?.shots || []) as unknown as ContinuityShotShape[])
}

function findStoryboard(shot: StoryboardRow, planShotId: string): StoryboardRow | null {
  const row = db.select().from(schema.storyboards).where(and(
    eq(schema.storyboards.episodeId, shot.episodeId),
    eq(schema.storyboards.planId, shot.planId as number),
    eq(schema.storyboards.planVersion, shot.planVersion as number),
    eq(schema.storyboards.planUnitId, planShotId),
    isNull(schema.storyboards.deletedAt),
  )).get()
  return row || null
}

function findFrameAsset(url: string): AssetRow | null {
  const row = db.select().from(schema.assets).where(and(
    eq(schema.assets.url, url),
    eq(schema.assets.category, FRAME_ASSET_CATEGORY),
    isNull(schema.assets.deletedAt),
  )).get()
  return row || null
}

/**
 * 给指定镜头补首帧：判定为延续镜但还没设首帧时，自动抽上一镜末帧并采用。
 * 幂等：已有首帧直接跳过；同一成片重复抽帧会复用同一份资产。
 */
export async function adoptContinuityFirstFrame(
  storyboardId: number,
  options: AdoptFirstFrameOptions = {},
): Promise<ContinuityFirstFrameOutcome> {
  const skip = (reason: string): ContinuityFirstFrameOutcome =>
    ({ status: 'skipped', storyboardId, reason })

  const shot = loadShot(storyboardId)
  if (!shot) return skip('镜头不存在或已删除')
  const currentFirst = String(shot.firstFrameImage || '').trim()
  if (currentFirst && !options.refreshAuto) return skip('本镜已有首帧，保持用户选择')
  // 版本号只在首帧真的变化时递增；空值 + 版本>0 = 用户主动清掉过，不再自动替他接回去。
  if (!currentFirst && Number(shot.firstFrameRevision || 0) > 0) return skip('本镜首帧已被清除，不再自动接上一镜末帧')
  if (!shot.planUnitId) return skip('这一镜没有落镜记录，无法判断是否延续镜')

  const shots = planShotsFor(shot)
  if (!shots) return skip('这一镜不在当前分镜计划版本上')

  const decision = explainShotFirstFrameDecision(shots, String(shot.planUnitId))
  if (!decision.required) return skip(decision.reason)

  const index = shots.findIndex(item => String(item.shotId) === String(shot.planUnitId))
  const previousPlanShot = index > 0 ? shots[index - 1] : null
  if (!previousPlanShot) return skip('没有上一镜可接')
  const previousShot = findStoryboard(shot, String(previousPlanShot.shotId || ''))
  if (!previousShot) return skip(`上一镜 ${previousPlanShot.shotId} 还没有落镜`)
  if (!String(previousShot.videoUrl || '').trim()) {
    return skip(`上一镜 ${previousPlanShot.shotId} 还没有成片，等它出片后自动补`)
  }

  // 已有首帧时，只刷新「系统从上一镜抽出来的末帧」；用户手选的任何图都不动。
  let previousAsset: AssetRow | null = null
  if (currentFirst) {
    previousAsset = findFrameAsset(currentFirst)
    const systemOwned = Boolean(previousAsset)
      && previousAsset!.storyboardId === previousShot.id
      && previousAsset!.sourceKind === 'extracted_tail'
    if (!systemOwned) return skip('本镜已有首帧（非系统抽取），保持不动')
  }

  let assetId: number
  let url: string
  try {
    const { asset } = await extractLastFrameAsset(previousShot.id)
    assetId = asset.id
    url = String(asset.url || '')
  } catch (error) {
    const reason = error instanceof Error ? error.message : '抽取上一镜末帧失败'
    logTaskWarn('ContinuityFirstFrame', 'extract-failed', { storyboardId, previousStoryboardId: previousShot.id, reason })
    return { status: 'failed', storyboardId, previousStoryboardId: previousShot.id, reason: `抽取上一镜末帧失败：${reason}` }
  }

  // 同一份成片抽帧幂等：拿到的还是本镜正在用的那张，说明上一镜没换过片。
  if (previousAsset && previousAsset.id === assetId) {
    return {
      status: 'skipped',
      storyboardId,
      previousStoryboardId: previousShot.id,
      assetId,
      reason: '上一镜成片未变化，首帧保持',
    }
  }

  // 抽帧期间用户可能自己选了首帧，或首帧版本被别的动作推进；两种都重读一次再定。
  const latest = loadShot(storyboardId) || shot
  const latestFirst = String(latest.firstFrameImage || '').trim()
  if (latestFirst && latestFirst !== currentFirst) {
    return { status: 'skipped', storyboardId, previousStoryboardId: previousShot.id, assetId, reason: '抽帧期间本镜已设置首帧，保持用户选择' }
  }
  try {
    const saved = await setStoryboardFirstFrame(
      storyboardId,
      assetId,
      latest.firstFrameImage || null,
      latest.firstFrameRevision ?? 0,
    )
    logTaskProgress('ContinuityFirstFrame', previousAsset ? 'auto-refreshed' : 'auto-adopted', {
      storyboardId,
      planShotId: String(shot.planUnitId),
      previousStoryboardId: previousShot.id,
      assetId,
      reason: decision.reason,
    })
    return {
      status: 'adopted',
      storyboardId,
      previousStoryboardId: previousShot.id,
      assetId,
      url: String(saved.firstFrameImage || url),
      reason: previousAsset ? `${decision.reason}；上一镜已重新出片，首帧同步换成新末帧` : decision.reason,
    }
  } catch (error) {
    if (error instanceof FrameAssetConflict) {
      return { status: 'skipped', storyboardId, previousStoryboardId: previousShot.id, assetId, reason: '首帧选择在抽帧期间被改动，已跳过本次自动采用' }
    }
    const reason = error instanceof Error ? error.message : '设置首帧失败'
    logTaskWarn('ContinuityFirstFrame', 'apply-failed', { storyboardId, assetId, reason })
    return { status: 'failed', storyboardId, previousStoryboardId: previousShot.id, assetId, reason: `设置首帧失败：${reason}` }
  }
}

/**
 * 该镜若是延续镜，返回它要承接的上一镜 storyboard.id；否则 null。
 * 批量调度用：同一批里上一镜还在跑时，先不派这一镜，等它出片再把末帧接过来。
 */
export function continuitySourceStoryboardId(storyboardId: number): number | null {
  const shot = loadShot(storyboardId)
  if (!shot || !shot.planUnitId) return null
  const shots = planShotsFor(shot)
  if (!shots) return null
  if (!explainShotFirstFrameDecision(shots, String(shot.planUnitId)).required) return null
  const index = shots.findIndex(item => String(item.shotId) === String(shot.planUnitId))
  if (index <= 0) return null
  const previous = findStoryboard(shot, String(shots[index - 1].shotId || ''))
  return previous?.id ?? null
}

/** 某镜出片后，为「下一镜是延续镜」的情况补首帧；上一镜换片时同步刷新下一镜首帧。 */
export async function adoptContinuityFirstFrameForNextShot(storyboardId: number): Promise<ContinuityFirstFrameOutcome | null> {
  const shot = loadShot(storyboardId)
  if (!shot || !shot.planUnitId) return null
  const shots = planShotsFor(shot)
  if (!shots) return null
  const index = shots.findIndex(item => String(item.shotId) === String(shot.planUnitId))
  const nextPlanShot = index >= 0 ? shots[index + 1] : null
  if (!nextPlanShot) return null
  const nextShot = findStoryboard(shot, String(nextPlanShot.shotId || ''))
  if (!nextShot) return null
  return adoptContinuityFirstFrame(nextShot.id, { refreshAuto: true })
}
