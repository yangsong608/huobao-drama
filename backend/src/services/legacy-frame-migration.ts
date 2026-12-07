import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getAbsolutePath } from '../utils/storage.js'
import { FrameAssetConflict, registerGeneratedFirstFrameAsset } from './storyboard-frame-assets.js'

export function previewLegacyFrames(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const shots = db.select().from(schema.storyboards).where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt))).all()
  const tasks = db.select().from(schema.sysTask).where(eq(schema.sysTask.type, 'image')).all()
  const assets = db.select().from(schema.assets).where(and(eq(schema.assets.episodeId, episodeId), isNull(schema.assets.deletedAt))).all()
  const rows = shots.flatMap(shot => [...new Set([shot.firstFrameImage, shot.composedImage].filter((url): url is string => Boolean(url)))].map(url => {
    let hash: string | null = null
    if (url.startsWith('static/') && !url.includes('..')) {
      try { hash = createHash('sha256').update(fs.readFileSync(getAbsolutePath(url))).digest('hex') } catch { /* Missing local files stay visible in the preview. */ }
    }
    const matches = tasks.filter(task => {
      if (task.storyboardId !== shot.id || task.episodeId !== episodeId || task.dramaId !== episode.dramaId || task.status !== 'completed' || task.localPath !== url) return false
      try { const params = JSON.parse(task.params || '{}'); return !params.crewWorkId && ['composed', 'first_frame'].includes(params.frameType) } catch { return false }
    })
    const registered = matches.length === 1 && hash && assets.find(asset => asset.storyboardId === shot.id && asset.sourceTaskId === matches[0].id && asset.sourceKind === 'generated_first' && asset.mediaSha256 === hash)
    const classification = !url.startsWith('static/') || url.includes('..') ? 'unknown' : !hash ? 'missing_file' : registered ? 'registered' : matches.length === 1 ? 'proven' : matches.length > 1 ? 'ambiguous' : 'unknown'
    return { storyboardId: shot.id, url, mediaSha256: hash, classification, taskIds: matches.map(task => task.id),
      firstFrameRevision: shot.firstFrameRevision, firstFrameImage: shot.firstFrameImage, composedImage: shot.composedImage }
  }))
  const token = createHash('sha256').update(JSON.stringify(rows)).digest('hex')
  return { episodeId, token, rows, migratable: rows.filter(row => row.classification === 'proven').length }
}

export async function migrateLegacyFrames(episodeId: number, token: string) {
  const preview = previewLegacyFrames(episodeId)
  if (typeof token !== 'string' || token !== preview.token) throw new FrameAssetConflict('历史首帧来源已变化，请重新预览')
  const registered: number[] = []
  // The preview token covers all input rows; each registration also rechecks task/file ownership.
  for (const row of preview.rows.filter(row => row.classification === 'proven')) {
    const current = previewLegacyFrames(episodeId).rows.find(item => item.storyboardId === row.storyboardId && item.url === row.url)
    if (!current || JSON.stringify(current) !== JSON.stringify(row)) throw new FrameAssetConflict('历史首帧来源已变化，请重新预览')
    const asset = await registerGeneratedFirstFrameAsset(row.storyboardId, row.taskIds[0])
    registered.push(asset.id)
  }
  return { registered, preview: previewLegacyFrames(episodeId) }
}
