import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { db, schema } from '../../db/index.js'
import { eq } from 'drizzle-orm'
import { resolveAgentEpisodeScope } from '../episode-scope.js'
import { ensureEpisodeBuses } from '../../services/mix-buses.js'
import { saveMixBuses } from '../../services/mix-plan.js'

const snapshots = new WeakMap<object, string>()
const fingerprint = (buses: Array<{ id: number }>) => JSON.stringify([...buses].sort((a, b) => a.id - b.id))
export const readCrewMix = createTool({ id: 'read_crew_mix', description: 'Read the current episode mix buses before changing sound levels. No media content is heard by this tool.',
  inputSchema: z.object({}), execute: async (_input, context) => {
    const scope = resolveAgentEpisodeScope(context?.requestContext)
    if ('error' in scope) return scope
    const buses = ensureEpisodeBuses(scope.episodeId)
    snapshots.set(context!.requestContext!, fingerprint(buses))
    return { episodeId: scope.episodeId, buses }
  } })
export const saveCrewMix = createTool({ id: 'save_crew_mix', description: 'Save sound-role bus levels from the prior read. Retains all clips, source media and dialogue. Rejects concurrent changes.',
  inputSchema: z.object({ buses: z.array(z.object({ key: z.enum(['dialogue', 'original', 'sfx', 'bgm', 'master']),
    volume: z.number().min(0).max(4).optional(), ducking: z.boolean().optional(),
    lufsTarget: z.number().min(-40).max(-5).nullable().optional(), limiterCeiling: z.number().min(-6).max(0).nullable().optional() })) }),
  execute: async ({ buses }, context) => {
    const scope = resolveAgentEpisodeScope(context?.requestContext)
    if ('error' in scope) return scope
    return db.transaction(tx => {
      const current = tx.select().from(schema.audioBuses).where(eq(schema.audioBuses.episodeId, scope.episodeId)).all()
      if (snapshots.get(context!.requestContext!) !== fingerprint(current)) return { error: '混音已变化或尚未读取，未覆盖当前值' }
      const result = saveMixBuses(scope.episodeId, buses)
      snapshots.set(context!.requestContext!, fingerprint(result))
      return { saved: true, buses: result }
    })
  } })
