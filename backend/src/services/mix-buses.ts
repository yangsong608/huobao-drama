import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'

export const MIX_BUS_KEYS = ['dialogue', 'original', 'sfx', 'bgm', 'master'] as const
export type MixBusKey = typeof MIX_BUS_KEYS[number]
const presets = {
  dialogue: { name: '对白', volume: 1, ducking: false, lufsTarget: -16, limiterCeiling: null },
  original: { name: '原声', volume: 0.85, ducking: true, lufsTarget: null, limiterCeiling: null },
  sfx: { name: '音效', volume: 1, ducking: false, lufsTarget: null, limiterCeiling: null },
  bgm: { name: '配乐', volume: 0.18, ducking: true, lufsTarget: null, limiterCeiling: null },
  master: { name: '主输出', volume: 1, ducking: false, lufsTarget: -16, limiterCeiling: -1.5 },
}

// Shared by review fingerprints and mix compilation without importing their dependency graphs.
export function ensureEpisodeBuses(episodeId: number) {
  const rows = db.select().from(schema.audioBuses).where(eq(schema.audioBuses.episodeId, episodeId)).all()
  return MIX_BUS_KEYS.map(key => rows.find(row => row.key === key) || db.insert(schema.audioBuses).values({
    episodeId, key, ...presets[key], muted: false, solo: false, duckRatio: 6, duckAttackMs: 20, duckReleaseMs: 250,
    createdAt: now(), updatedAt: now(),
  }).returning().get())
}
