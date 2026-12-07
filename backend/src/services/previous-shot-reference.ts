/**
 * 同场切镜的画面承接
 *
 * 同场景里从 master 切到正反打、从全景切到中近景时，不该把上一镜末帧当首帧
 * （首帧是 Picture 1 硬引导，会把景别和视点拉回上一镜），但也不该完全断开：
 * 上一镜的结束画面是同一空间、同一光位、同一人物站位的直接证据。
 *
 * 这里把上一镜末帧作为**普通参考图**带进本镜，只用于对齐空间/光位/人物位置，
 * 不参与首帧构图；提示词定稿不动，发送时由「参考图用途」段点名。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import { and, desc, eq, isNull, lt } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { FRAME_ASSET_CATEGORY, extractLastFrameAsset } from './storyboard-frame-assets.js'
import { getAbsolutePath } from '../utils/storage.js'
import { decidePreviousShotReference } from './previous-shot-reference-rule.js'

export type { PreviousShotReferenceDecision } from './previous-shot-reference-rule.js'
export { decidePreviousShotReference, isSameShotScene } from './previous-shot-reference-rule.js'

export interface PreviousShotReferenceResult {
  status: 'attached' | 'skipped' | 'failed'
  url?: string
  name?: string
  token?: string
  previousStoryboardId?: number
  reason: string
}

function fingerprintOf(relativePath: string): string {
  const absolute = getAbsolutePath(relativePath)
  if (!fs.existsSync(absolute)) throw new Error('上一镜成片文件不存在')
  return crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex')
}

/** cast_on_screen 存的是 JSON 数组（角色 ID）；解析失败按「无人物」处理，绝不猜。 */
function parseIdList(value: string | null | undefined): Array<number | string> {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(item => typeof item === 'number' || typeof item === 'string')
  } catch {
    return []
  }
}

/**
 * 找到（或抽出）上一镜当前成片的末帧资产。只认与当前成片指纹一致的那一张，
 * 换片后旧帧不会被当成新帧用。
 */
async function resolvePreviousTailAsset(previousShotId: number, videoUrl: string) {
  const fingerprint = fingerprintOf(videoUrl)
  const [existing] = await db.select().from(schema.assets)
    .where(and(
      eq(schema.assets.storyboardId, previousShotId),
      eq(schema.assets.category, FRAME_ASSET_CATEGORY),
      eq(schema.assets.sourceKind, 'extracted_tail'),
      eq(schema.assets.sourceFingerprint, fingerprint),
      isNull(schema.assets.deletedAt),
    ))
    .orderBy(desc(schema.assets.id))
    .limit(1)
  if (existing?.url) return existing
  const { asset } = await extractLastFrameAsset(previousShotId)
  return asset
}

export async function resolvePreviousShotTailReference(
  storyboardId: number,
  referenceUrls: string[],
  referenceLimit = 9,
): Promise<PreviousShotReferenceResult> {
  const [shot] = await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, storyboardId))
  if (!shot || shot.deletedAt) return { status: 'skipped', reason: '镜头不存在或已删除' }

  const [previous] = await db.select().from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.episodeId, shot.episodeId),
      isNull(schema.storyboards.deletedAt),
      lt(schema.storyboards.storyboardNumber, shot.storyboardNumber),
    ))
    .orderBy(desc(schema.storyboards.storyboardNumber))
    .limit(1)
  if (!previous) return { status: 'skipped', reason: '没有上一镜' }

  const precheck = decidePreviousShotReference({
    currentSceneId: shot.sceneId,
    previousSceneId: previous.sceneId,
    previousVideoUrl: previous.videoUrl,
    currentFirstFrame: shot.firstFrameImage,
    referenceCount: referenceUrls.length,
    referenceLimit,
    alreadyBound: false,
    currentCastOnScreen: parseIdList(shot.castOnScreen),
    previousCastOnScreen: parseIdList(previous.castOnScreen),
    previousShotType: previous.shotType,
  })
  if (!precheck.attach) {
    return { status: 'skipped', previousStoryboardId: previous.id, reason: precheck.reason }
  }

  let asset
  try {
    asset = await resolvePreviousTailAsset(previous.id, String(previous.videoUrl || ''))
  } catch (error) {
    return {
      status: 'failed',
      previousStoryboardId: previous.id,
      reason: error instanceof Error ? error.message : String(error),
    }
  }
  if (!asset?.url) return { status: 'failed', previousStoryboardId: previous.id, reason: '没有取到上一镜末帧' }

  if (referenceUrls.includes(asset.url)) {
    return {
      status: 'skipped',
      url: asset.url,
      name: asset.name || '上一镜末帧',
      previousStoryboardId: previous.id,
      reason: '本镜参考图里已经有这张末帧',
    }
  }

  return {
    status: 'attached',
    url: asset.url,
    name: asset.name || '上一镜末帧',
    token: `镜头${previous.storyboardNumber}末帧`,
    previousStoryboardId: previous.id,
    reason: '同场切镜，带上一镜末帧承接空间、光位与人物位置',
  }
}
