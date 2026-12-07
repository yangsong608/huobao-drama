import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getApprovedDirectorPlan } from './director-plan.js'
import { getLatestScriptAdaptation, scriptRewriteInputFingerprint } from './script-adaptation.js'
import { buildSegmentRewriteBrief } from './script-segments.js'

export function captureScriptInput(episodeId: number, segmentKey = '', instruction = '') {
  return db.transaction(() => {
    const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
    if (!episode || episode.deletedAt) throw new Error('剧集不存在')
    const d0 = getApprovedDirectorPlan(episodeId, 'preproduction')
    if (!d0 || d0.stale) throw new Error('剧本改编前必须先批准当前输入的D0导演预演')
    const brief = segmentKey ? buildSegmentRewriteBrief(episode.scriptContent || '', segmentKey, instruction) : null
    const snapshot = { episodeId, dramaId: episode.dramaId, content: episode.content || '', script: episode.scriptContent || '',
      baseVersion: getLatestScriptAdaptation(episodeId)?.version ?? 0,
      inputFingerprint: scriptRewriteInputFingerprint(episodeId), d0, brief }
    return { ...snapshot, hash: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex') }
  })
}
