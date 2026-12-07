import { db, schema } from '../db/index.js'
import { eq } from 'drizzle-orm'
import { getConfigByIdSnapshot, type AIConfig } from './ai.js'

// Credentials stay in process memory, outside serializable request/tool context.
const snapshots = new WeakMap<object, Map<number, AIConfig | null>>()

export function freezeCrewRequestModels(request: object) {
  const configs = db.transaction(() => new Map(db.select({ id: schema.aiServiceConfigs.id })
    .from(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.serviceType, 'text')).all()
    .map(row => [row.id, getConfigByIdSnapshot(row.id)])))
  snapshots.set(request, configs)
}

export function requestCrewModel(request: object | undefined, id: number): AIConfig | null | undefined {
  const configs = request ? snapshots.get(request) : undefined
  return configs ? structuredClone(configs.get(id) ?? null) : undefined
}
