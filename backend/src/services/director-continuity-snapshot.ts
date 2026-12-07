/**
 * D1 连续性快照：按分镜绑定的 directorShotId 从已批准 D1 派生 entry/exit/changes。
 * 快照不改写计划，只带 planId/version/hash 供提示词、Agent 和验收共同引用。
 */
import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getApprovedDirectorPlan } from './director-plan.js'
import {
  CONTINUITY_STATE_FIELDS,
  normalizeDirectorContinuityStates,
  type DirectorShotContinuity,
} from './director-plan-continuity.js'

export interface StoryboardContinuitySnapshot {
  schemaVersion: 1
  planId: number
  planVersion: number
  planHash: string
  storyboardId: number
  storyboardNumber: number
  directorShotIds: string[]
  states: DirectorShotContinuity[]
  missingDirectorShotIds: string[]
  hash: string
}

function parseIds(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.map(item => String(item || '').trim()).filter(Boolean) : []
  } catch {
    return []
  }
}

function snapshotHash(input: Omit<StoryboardContinuitySnapshot, 'hash'>): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex')
}

export async function buildStoryboardContinuitySnapshot(storyboardId: number): Promise<StoryboardContinuitySnapshot | null> {
  const row = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()
  if (!row) return null
  const directorShotIds = parseIds(row.directorShotIdsJson)
  if (!directorShotIds.length) return null
  const plan = getApprovedDirectorPlan(row.episodeId, 'production')
  if (!plan) return null
  const document = plan.document.plan as Record<string, any>
  const states = normalizeDirectorContinuityStates(document.continuityStates ?? document.continuity?.shots)
  const byShot = new Map(states.map(state => [state.shotRef, state]))
  const selected = directorShotIds
    .map(id => byShot.get(id))
    .filter((state): state is DirectorShotContinuity => Boolean(state))
  const missingDirectorShotIds = directorShotIds.filter(id => !byShot.has(id))
  const base = {
    schemaVersion: 1 as const,
    planId: plan.id,
    planVersion: plan.version,
    planHash: plan.plan_hash,
    storyboardId: row.id,
    storyboardNumber: row.storyboardNumber,
    directorShotIds,
    states: selected,
    missingDirectorShotIds,
  }
  return { ...base, hash: snapshotHash(base) }
}

function stateText(state: DirectorShotContinuity['entry'], provided: boolean): string {
  if (!provided) return '未提供'
  const values = CONTINUITY_STATE_FIELDS
    .map(field => state[field] ? `${field}=${state[field]}` : '')
    .filter(Boolean)
  return values.length ? values.join('；') : '已提供但为空'
}

export function formatStoryboardContinuitySnapshot(snapshot: StoryboardContinuitySnapshot | null): string {
  if (!snapshot) return ''
  const lines = [
    `## 本镜连续性快照（D1 #${snapshot.planId} v${snapshot.planVersion}，hash ${snapshot.hash.slice(0, 12)}）`,
    '以下入/出状态与变化来自已批准 D1，优先级高于剧本推测；不得静默改写。',
  ]
  for (const state of snapshot.states) {
    lines.push(
      `- ${state.shotRef}${state.sceneKey ? `（${state.sceneKey}）` : ''}`,
      `  入镜：${stateText(state.entry, state.entryProvided)}`,
      `  出镜：${stateText(state.exit, state.exitProvided)}`,
    )
    if (!state.changes.length) {
      lines.push('  变化：未声明状态变化')
    } else {
      for (const change of state.changes) {
        const source = change.sourceRefs
          .map(ref => [ref.start, ref.end, ref.text, ref.id].filter(value => value !== undefined && value !== null && value !== '').join(' → '))
          .filter(Boolean)
          .join('；')
        lines.push(
          `  变化：${change.changedFields.join('/') || '未写字段'}@${change.eventRef || '未写事件'}；理由：${change.reason || '未写'}；处理：${change.resolution || '未写'}${source ? `；依据：${source}` : ''}`,
        )
      }
    }
  }
  if (snapshot.missingDirectorShotIds.length) {
    lines.push(`- 缺失快照：${snapshot.missingDirectorShotIds.join('、')}；不得声称连续性已通过。`)
  }
  return lines.join('\n')
}