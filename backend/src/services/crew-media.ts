import fs from 'node:fs'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getAbsolutePath } from '../utils/storage.js'
import { readCrewWork } from './crew-work.js'
import { prepareCrewInput, crewDatabaseRevision } from './crew-input.js'
import { CrewConflict } from './crew-profiles.js'

export async function bindCrewMedia(workId: number, assetId: number, expectedRevision: number) {
  const work = readCrewWork(workId)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('工单版本非法')
  const current = await prepareCrewInput(work.storyboardId)
  if (current.input_fingerprint !== work.inputHash) throw new CrewConflict('工单输入已过期')
  const candidate = db.select().from(schema.assets).where(eq(schema.assets.id, assetId)).get()
  if (!candidate?.url?.startsWith('static/') || candidate.url.includes('..')) throw new Error('候选来源或范围不匹配')
  const candidateBytes = fs.readFileSync(getAbsolutePath(candidate.url))
  const metadata = await sharp(candidateBytes).metadata()
  if (!metadata.width || !metadata.height || !['png', 'jpeg', 'webp'].includes(metadata.format || '')) throw new Error('候选不是有效图片')
  return db.transaction(tx => {
    if (crewDatabaseRevision() !== current.databaseRevision) throw new CrewConflict('图片绑定前数据库已变化，请重试')
    const row = readCrewWork(workId)
    if (row.revision !== expectedRevision || row.status !== 'awaiting_media') throw new CrewConflict('工单状态或版本已变化')
    const asset = tx.select().from(schema.assets).where(eq(schema.assets.id, assetId)).get()
    if (!asset || asset.deletedAt || asset.category !== 'storyboard_frame' || asset.sourceKind !== 'generated_first'
      || asset.storyboardId !== row.storyboardId || asset.episodeId !== row.episodeId || asset.dramaId !== row.dramaId
      || !asset.sourceTaskId || !asset.mediaSha256 || !asset.url?.startsWith('static/') || asset.url.includes('..')) throw new Error('候选来源或范围不匹配')
    const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, asset.sourceTaskId)).get()
    const params = task?.params ? JSON.parse(task.params) : null
    if (!task || task.type !== 'image' || task.status !== 'completed' || task.storyboardId !== row.storyboardId
      || task.episodeId !== row.episodeId || task.dramaId !== row.dramaId || params?.frameType !== 'composed' || params.crewWorkId !== row.id || params.crewInputHash !== row.inputHash) throw new Error('图片任务没有当前工单来源证明')
    const bytes = fs.readFileSync(getAbsolutePath(asset.url))
    if (!bytes.equals(candidateBytes) || createHash('sha256').update(bytes).digest('hex') !== asset.mediaSha256) throw new CrewConflict('候选文件已变化')
    const createdAt = new Date().toISOString()
    const compositionEventId = JSON.parse(row.artifactJson || '{}').eventId
    const composition = compositionEventId ? tx.select().from(schema.crewWorkEvents).where(eq(schema.crewWorkEvents.id, compositionEventId)).get() : null
    if (!composition || composition.workId !== row.id || composition.kind !== 'composition') throw new Error('缺少本工单构图交付')
    const event = tx.insert(schema.crewWorkEvents).values({ workId, taskId: task.id, kind: 'image_candidate',
      eventKey: `image-candidate:${workId}:${assetId}:${asset.mediaSha256}`,
      payloadJson: JSON.stringify({ assetId, mediaSha256: asset.mediaSha256, url: asset.url, compositionEventId, inputHash: row.inputHash }), createdAt }).returning().get()
    tx.update(schema.crewWorks).set({ status: 'awaiting_visual_review', revision: row.revision + 1,
      artifactJson: JSON.stringify({ eventId: event.id }), updatedAt: createdAt }).where(eq(schema.crewWorks.id, workId)).run()
    return event
  })
}
