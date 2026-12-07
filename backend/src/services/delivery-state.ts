import crypto from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'

/** Excludes presentation pointers, which change when a film is made current. */
export function deliveryStateFingerprint(episodeId: number, projectId?: number | null): string {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  const lines = db.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.episodeId, episodeId)).all()
    .filter(row => !row.deletedAt)
    .map(({ createdAt, updatedAt, error, locked, voiceLocked, ...row }) => row)
  const shots = db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, episodeId)).all()
    .map(row => ({ id: row.id, deletedAt: row.deletedAt, videoUrl: row.videoUrl,
      composedVideoUrl: row.composedVideoUrl, contractVersion: row.contractVersion }))
  const exclusions = db.select().from(schema.episodeMixLineExclusions)
    .where(eq(schema.episodeMixLineExclusions.episodeId, episodeId)).all()
  const draft = projectId ? db.select().from(schema.episodeEditDrafts)
    .where(eq(schema.episodeEditDrafts.projectId, projectId)).get() : null
  const takes = db.select().from(schema.lineTakes).where(eq(schema.lineTakes.episodeId, episodeId)).all()
    .filter(row => row.isActive && !row.deletedAt)
  const tracks = db.select().from(schema.episodeAudioTracks).where(eq(schema.episodeAudioTracks.episodeId, episodeId)).all()
  const clips = db.select().from(schema.episodeAudioClips).where(eq(schema.episodeAudioClips.episodeId, episodeId)).all()
  const buses = db.select().from(schema.audioBuses).where(eq(schema.audioBuses.episodeId, episodeId)).all()
  return crypto.createHash('sha256').update(JSON.stringify({
    audioMode: episode?.videoAudioMode, bgmUrl: episode?.bgmUrl, virtualTracks: episode?.mixVirtualTracks,
    lines, shots, exclusions, draft: draft?.planJson, takes, tracks, clips, buses,
  })).digest('hex')
}
