/**
 * 分镜末帧资产 — 抽出的末帧只在本集生效
 *
 * 文件落在项目 storyboards/frames/ep-<剧集>/，资产行写 assets(category=storyboard_frame)。
 * 同一来源和文件指纹重复登记幂等；不同来源保留独立候选，采用项不随抽帧变化。
 * 抽取本身不改写下一镜首帧；延续镜由 continuity-first-frame 在派发前/上一镜出片后自动接上。
 * 来源分镜删除/重建后资产随剧集清理，列表只返回来源仍存活的资产。
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import sharp from 'sharp'
import path from 'node:path'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { getAbsolutePath } from '../utils/storage.js'
import { extractVideoFrame } from './video-frames.js'

export const FRAME_ASSET_CATEGORY = 'storyboard_frame'

export class FrameAssetConflict extends Error {}

function sha(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function liveShot(id: number) {
  const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, id)).get()
  if (!shot || shot.deletedAt) throw new Error('镜头不存在')
  return shot
}

function registerCandidate(storyboardId: number, values: typeof schema.assets.$inferInsert): AssetRow {
  return db.transaction(tx => {
    liveShot(storyboardId)
    const existing = tx.select().from(schema.assets).where(and(
      eq(schema.assets.storyboardId, storyboardId), eq(schema.assets.category, FRAME_ASSET_CATEGORY),
      eq(schema.assets.sourceKind, values.sourceKind!), eq(schema.assets.sourceFingerprint, values.sourceFingerprint!),
      eq(schema.assets.mediaSha256, values.mediaSha256!), isNull(schema.assets.deletedAt),
    )).get()
    if (existing) return existing
    return tx.insert(schema.assets).values(values).returning().get()
  })
}

type AssetRow = typeof schema.assets.$inferSelect
type DbExecutor = Pick<typeof db, 'select' | 'update' | 'insert' | 'delete'>

function requiresCrewAdoption(asset: AssetRow, exec: Pick<typeof db, 'select'>): boolean {
  if (asset.sourceFingerprint?.startsWith('crew:')) return true
  const task = asset.sourceTaskId ? exec.select().from(schema.sysTask).where(eq(schema.sysTask.id, asset.sourceTaskId)).get() : null
  try { return Boolean(JSON.parse(task?.params || '{}').crewWorkId) } catch { return false }
}

export interface ExtractLastFrameResult {
  asset: AssetRow
}

function assetSubDir(episodeId: number): string {
  return `storyboards/frames/ep-${episodeId}`
}

function clearFirstFrameReferences(exec: DbExecutor, episodeId: number, url: string, ts: string): number {
  const rows = exec.select({ id: schema.storyboards.id })
    .from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.episodeId, episodeId),
      eq(schema.storyboards.firstFrameImage, url),
    ))
    .all()
  if (!rows.length) return 0
  exec.update(schema.storyboards)
    .set({ firstFrameImage: null, updatedAt: ts })
    .where(and(
      eq(schema.storyboards.episodeId, episodeId),
      eq(schema.storyboards.firstFrameImage, url),
    ))
    .run()
  return rows.length
}

export async function listEpisodeFrameAssets(episodeId: number): Promise<(AssetRow & { adoptionMode: 'crew' | 'manual' })[]> {
  const rows = await db.select().from(schema.assets)
    .where(and(
      eq(schema.assets.episodeId, episodeId),
      eq(schema.assets.category, FRAME_ASSET_CATEGORY),
      isNull(schema.assets.deletedAt),
    ))
    .orderBy(desc(schema.assets.id))
  const liveShots = await db.select({ id: schema.storyboards.id }).from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.episodeId, episodeId),
      isNull(schema.storyboards.deletedAt),
    ))
  const liveIds = new Set(liveShots.map(row => row.id))
  return rows.filter(row => row.storyboardId != null && liveIds.has(row.storyboardId))
    .map(row => ({ ...row, adoptionMode: requiresCrewAdoption(row, db) ? 'crew' : 'manual' }))
}

export async function extractLastFrameAsset(storyboardId: number): Promise<ExtractLastFrameResult> {
  const [storyboard] = await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, storyboardId))
  if (!storyboard || storyboard.deletedAt) throw new Error('镜头不存在')

  const videoUrl = String(storyboard.videoUrl || '').trim()
  if (!videoUrl) throw new Error('该镜头还没有视频，请先生成镜头视频')

  const [episode] = await db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, storyboard.episodeId))
  if (!episode) throw new Error('剧集不存在')

  const sourceFingerprint = sha(getAbsolutePath(videoUrl))

  const frame = await extractVideoFrame(videoUrl, 'last', {
    dramaId: episode.dramaId,
    label: `sb-${storyboard.id}-${sourceFingerprint.slice(0, 12)}`,
    subDir: assetSubDir(storyboard.episodeId),
  })

  const ts = now()
  if (sha(getAbsolutePath(videoUrl)) !== sourceFingerprint) throw new FrameAssetConflict('源视频已变化，请重新抽帧')
  const taskMatches = db.select().from(schema.sysTask).where(and(eq(schema.sysTask.storyboardId, storyboardId), eq(schema.sysTask.type, 'video'), eq(schema.sysTask.status, 'completed'))).all()
    .filter(task => task.localPath === videoUrl && (task.episodeId == null || task.episodeId === storyboard.episodeId) && (task.dramaId == null || task.dramaId === episode.dramaId))
  const latest = liveShot(storyboardId)
  if (latest.episodeId !== storyboard.episodeId || latest.videoUrl !== videoUrl) throw new FrameAssetConflict('源镜头已变化，请重新抽帧')
  const asset = registerCandidate(storyboardId, {
    dramaId: episode.dramaId, episodeId: storyboard.episodeId, storyboardId, storyboardNum: storyboard.storyboardNumber,
    name: `镜头${storyboard.storyboardNumber}末帧`, description: '仅本集可用', type: 'image', category: FRAME_ASSET_CATEGORY,
    url: frame.relativePath, thumbnailUrl: frame.relativePath, localPath: frame.absolutePath,
    fileSize: fs.statSync(frame.absolutePath).size, width: frame.width, height: frame.height, mimeType: 'image/jpeg', format: 'jpeg',
    sourceKind: 'extracted_tail', sourceTaskId: taskMatches.length === 1 ? taskMatches[0].id : null,
    sourceFingerprint, mediaSha256: sha(frame.absolutePath), createdAt: ts, updatedAt: ts,
  })
  return { asset }
}

export async function registerGeneratedFirstFrameAsset(storyboardId: number, taskId?: number): Promise<AssetRow> {
  const { storyboard, task, episode, url } = validateGeneratedFirstFrameSource(storyboardId, taskId)
  const sourceTaskId = task.id
  const localPath = getAbsolutePath(url)
  if (!fs.existsSync(localPath)) throw new Error('生成图文件不存在，无法登记为本集首帧资产')
  const bytes = fs.readFileSync(localPath)
  const metadata = await sharp(bytes).metadata()
  if (!metadata.width || !metadata.height || !['png', 'jpeg', 'webp'].includes(metadata.format || '')) throw new Error('不支持的首帧图片格式')
  const mediaSha256 = crypto.createHash('sha256').update(bytes).digest('hex')
  const latestTask = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, sourceTaskId)).get()
  if (!latestTask || latestTask.status !== 'completed' || latestTask.localPath !== url || latestTask.storyboardId !== storyboardId || latestTask.type !== 'image' || latestTask.episodeId !== task.episodeId || latestTask.dramaId !== task.dramaId || latestTask.params !== task.params || sha(localPath) !== mediaSha256) throw new FrameAssetConflict('来源任务或文件已变化，请重新登记')
  if (liveShot(storyboardId).episodeId !== storyboard.episodeId) throw new FrameAssetConflict('源镜头已变化，请重新登记')
  const candidateUrl = `static/projects/${episode.dramaId}/${assetSubDir(storyboard.episodeId)}/task-${sourceTaskId}-${mediaSha256}.${metadata.format}`
  const candidatePath = getAbsolutePath(candidateUrl)
  fs.mkdirSync(path.dirname(candidatePath), { recursive: true })
  if (fs.existsSync(candidatePath) && sha(candidatePath) !== mediaSha256) throw new FrameAssetConflict('候选副本已变化，请先核对资产文件')
  if (!fs.existsSync(candidatePath)) fs.writeFileSync(candidatePath, bytes, { flag: 'wx' })
  const ts = now()
  return registerCandidate(storyboardId, {
      dramaId: episode.dramaId,
      episodeId: storyboard.episodeId,
      storyboardId: storyboard.id,
      storyboardNum: storyboard.storyboardNumber,
      name: `镜头${storyboard.storyboardNumber}生成首帧`,
      description: '由本镜描述与绑定参考素材生成，仅本集可用',
      type: 'image',
      category: FRAME_ASSET_CATEGORY,
      url: candidateUrl,
      thumbnailUrl: candidateUrl,
      localPath: candidatePath,
      fileSize: bytes.length,
      mimeType: `image/${metadata.format}`,
      format: metadata.format,
      width: metadata.width, height: metadata.height,
      sourceKind: 'generated_first', sourceTaskId, sourceFingerprint: `task:${sourceTaskId}`, mediaSha256,
      createdAt: ts,
      updatedAt: ts,
    })
}

/**
 * Validate the immutable task-to-shot ownership contract before a workflow
 * gate or any file mutation. Business-state gates must not hide actionable
 * 400/404 errors for stale or malformed task ids.
 */
export function validateGeneratedFirstFrameSource(storyboardId: number, taskId?: number) {
  const storyboard = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, storyboardId))
    .get()
  if (!storyboard || storyboard.deletedAt) throw new Error('镜头不存在')
  if (!Number.isSafeInteger(taskId) || !taskId || taskId <= 0) throw new Error('必须指定来源 task_id')
  const task = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
  if (!task || task.storyboardId !== storyboardId || task.type !== 'image' || task.status !== 'completed') throw new Error('来源必须是本镜已完成的图片任务')
  if (task.episodeId != null && task.episodeId !== storyboard.episodeId) throw new Error('来源任务不属于当前剧集')
  let params: any = {}
  try { params = JSON.parse(task.params || '{}') } catch { /* Invalid legacy metadata cannot prove frame type. */ }
  if (params.crewWorkId) throw new FrameAssetConflict('剧组图片候选请在工单中审核并采用，不能通过旧入口重新登记')
  if (!['composed', 'first_frame'].includes(params.frameType)) throw new Error('来源任务不是生成首帧候选')
  const url = String(task.localPath || '').trim()
  if (!url || !url.startsWith('static/') || url.includes('..')) throw new Error('来源任务缺少有效本地文件')
  const episode = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, storyboard.episodeId))
    .get()
  if (!episode) throw new Error('剧集不存在')
  if (task.dramaId != null && task.dramaId !== episode.dramaId) throw new Error('来源任务不属于当前项目')
  return { storyboard, task, episode, url }
}

export async function registerCrewFirstFrameAsset(storyboardId: number, taskId: number, crewWorkId: number, inputHash: string): Promise<AssetRow> {
  const [storyboard] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
  if (!storyboard || storyboard.deletedAt) throw new Error('镜头不存在')
  const task = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
  let params: any = {}
  try { params = JSON.parse(task?.params || '{}') } catch { /* Invalid metadata cannot prove candidate ownership. */ }
  if (!task || task.type !== 'image' || task.status !== 'completed' || task.storyboardId !== storyboardId
    || params.frameType !== 'composed' || params.crewWorkId !== crewWorkId || params.crewInputHash !== inputHash) throw new Error('图片任务没有当前剧组工单来源证明')
  const url = String(task.localPath || '').trim()
  if (!url.startsWith('static/') || url.includes('..')) throw new Error('来源任务缺少有效本地图片')
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, storyboard.episodeId))
  if (!episode || episode.dramaId !== task.dramaId || task.episodeId !== storyboard.episodeId) throw new Error('图片任务不属于当前项目和剧集')
  const bytes = fs.readFileSync(getAbsolutePath(url))
  const metadata = await sharp(bytes).metadata()
  if (!metadata.width || !metadata.height || !['png', 'jpeg', 'webp'].includes(metadata.format || '')) throw new Error('候选不是有效图片')
  const mediaSha256 = crypto.createHash('sha256').update(bytes).digest('hex')
  const candidateUrl = `static/projects/${episode.dramaId}/${assetSubDir(storyboard.episodeId)}/crew-${crewWorkId}-task-${taskId}-${mediaSha256}.${metadata.format}`
  const candidatePath = getAbsolutePath(candidateUrl)
  fs.mkdirSync(path.dirname(candidatePath), { recursive: true })
  if (fs.existsSync(candidatePath) && sha(candidatePath) !== mediaSha256) throw new FrameAssetConflict('剧组候选副本已变化')
  if (!fs.existsSync(candidatePath)) fs.writeFileSync(candidatePath, bytes, { flag: 'wx' })
  const latest = db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId)).get()
  if (!latest || latest.status !== 'completed' || latest.params !== task.params || latest.localPath !== url
    || sha(candidatePath) !== mediaSha256 || sha(getAbsolutePath(url)) !== mediaSha256) throw new FrameAssetConflict('图片任务或候选文件已变化')
  const ts = now()
  return registerCandidate(storyboardId, {
    dramaId: episode.dramaId, episodeId: storyboard.episodeId, storyboardId,
    storyboardNum: storyboard.storyboardNumber, name: `镜头${storyboard.storyboardNumber}剧组候选`,
    description: `摄影工单 #${crewWorkId} 生成；待独立审核，不自动采用`, type: 'image', category: FRAME_ASSET_CATEGORY,
    url: candidateUrl, thumbnailUrl: candidateUrl, localPath: candidatePath, fileSize: bytes.length,
    width: metadata.width, height: metadata.height, mimeType: `image/${metadata.format}`, format: metadata.format,
    sourceKind: 'generated_first', sourceTaskId: taskId, sourceFingerprint: `crew:${crewWorkId}:task:${taskId}:${inputHash}`,
    mediaSha256, createdAt: ts, updatedAt: ts,
  })
}

export async function setStoryboardFirstFrame(storyboardId: number, assetId: number | null, expected: string | null, expectedRevision: number): Promise<{ firstFrameImage: string | null; firstFrameRevision: number }> {
  return db.transaction(tx => {
    if (assetId != null) {
      const asset = tx.select().from(schema.assets).where(eq(schema.assets.id, assetId)).get()
      if (asset && requiresCrewAdoption(asset, tx)) {
        throw new FrameAssetConflict('剧组图片候选必须通过当前工单签审并采用')
      }
    }
    return selectStoryboardFirstFrame(tx, storyboardId, assetId, expected, expectedRevision)
  })
}

export function selectStoryboardFirstFrame(tx: DbExecutor, storyboardId: number, assetId: number | null, expected: string | null, expectedRevision: number): { firstFrameImage: string | null; firstFrameRevision: number } {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('首帧选择版本非法')
    const current = liveShot(storyboardId)
    if ((current.firstFrameImage || null) !== expected || current.firstFrameRevision !== expectedRevision) throw new FrameAssetConflict('首帧选择已变化，请刷新后重试')
    let url: string | null = null
    if (assetId != null) {
      const asset = tx.select().from(schema.assets).where(eq(schema.assets.id, assetId)).get()
      if (!asset || asset.deletedAt || asset.category !== FRAME_ASSET_CATEGORY) throw new Error('分镜资产不存在')
      if (asset.episodeId !== current.episodeId) throw new Error('该资产不属于当前剧集')
      const source = asset.storyboardId ? liveShot(asset.storyboardId) : null
      if (!source || source.episodeId !== current.episodeId || asset.deletedAt) throw new Error('候选来源镜头无效')
      if (!asset.url || !asset.url.startsWith('static/') || asset.url.includes('..') || !fs.existsSync(getAbsolutePath(asset.url))) throw new Error('候选文件不存在或地址无效')
      if (asset.mediaSha256 && sha(getAbsolutePath(asset.url)) !== asset.mediaSha256) throw new Error('候选文件已变化，请重新登记')
      url = asset.url
    }
    tx.update(schema.storyboards)
    .set({ firstFrameImage: url, updatedAt: now() })
    .where(eq(schema.storyboards.id, storyboardId)).run()
    const saved = tx.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()!
    return { firstFrameImage: saved.firstFrameImage, firstFrameRevision: saved.firstFrameRevision }
}

export async function deleteEpisodeFrameAsset(episodeId: number, assetId: number) {
  const ts = now()
  return db.transaction((tx) => {
    const asset = tx.select().from(schema.assets)
      .where(and(
        eq(schema.assets.id, assetId),
        eq(schema.assets.episodeId, episodeId),
        eq(schema.assets.category, FRAME_ASSET_CATEGORY),
        isNull(schema.assets.deletedAt),
      ))
      .get()
    if (!asset) throw new Error('分镜资产不存在')

    tx.update(schema.assets).set({ deletedAt: ts, updatedAt: ts })
      .where(eq(schema.assets.id, assetId))
      .run()
    const affected = asset.url ? tx.select().from(schema.storyboards).where(and(eq(schema.storyboards.episodeId, episodeId), eq(schema.storyboards.firstFrameImage, asset.url))).all() : []
    const cleared = asset.url ? clearFirstFrameReferences(tx, episodeId, asset.url, ts) : 0
    return { cleared, selections: affected.map(shot => {
      const saved = tx.select().from(schema.storyboards).where(eq(schema.storyboards.id, shot.id)).get()!
      return { id: saved.id, first_frame_image: saved.firstFrameImage, first_frame_revision: saved.firstFrameRevision }
    }) }
  })
}

export function cleanupFrameAssetsForStoryboard(exec: DbExecutor, storyboardId: number, ts: string): number {
  const rows = exec.select({ id: schema.assets.id, episodeId: schema.assets.episodeId, url: schema.assets.url })
    .from(schema.assets)
    .where(and(
      eq(schema.assets.storyboardId, storyboardId),
      eq(schema.assets.category, FRAME_ASSET_CATEGORY),
      isNull(schema.assets.deletedAt),
    ))
    .all()
  for (const row of rows) {
    exec.update(schema.assets).set({ deletedAt: ts, updatedAt: ts })
      .where(eq(schema.assets.id, row.id))
      .run()
    if (row.episodeId && row.url) clearFirstFrameReferences(exec, row.episodeId, row.url, ts)
  }
  return rows.length
}

/** 重建/重做整集分镜后清空本集分镜资产，避免来源已消失的孤儿资产继续出现在列表 */
export function cleanupFrameAssetsForEpisode(exec: DbExecutor, episodeId: number, ts: string): number {
  const rows = exec.select({ id: schema.assets.id, url: schema.assets.url })
    .from(schema.assets)
    .where(and(
      eq(schema.assets.episodeId, episodeId),
      eq(schema.assets.category, FRAME_ASSET_CATEGORY),
      isNull(schema.assets.deletedAt),
    ))
    .all()
  for (const row of rows) {
    exec.update(schema.assets).set({ deletedAt: ts, updatedAt: ts })
      .where(eq(schema.assets.id, row.id))
      .run()
    if (row.url) clearFirstFrameReferences(exec, episodeId, row.url, ts)
  }
  return rows.length
}
