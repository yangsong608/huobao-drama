/**
 * 落镜期的资产解析：同名主体在本项目里往往有多条「状态记录」（例如有图的标记桩主体
 * 与只描述白漆旧划痕的关联状态）。这些是同一主体，不该让用户逐条确认身份。
 *
 * 原则：
 * - 只读，不写 binding。app_settings 里的 asset.binding.* 会进入计划失效指纹，
 *   自动补写会让用户什么都没改就被迫重新生成计划（见项目约定）。
 * - 解析完全确定性：本集已关联 > 有参考图 > 有定稿 > 较早记录。
 * - 解析不到也不抛「请先确认身份」：落镜不能因为资产元数据的历史形态卡死。
 */
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { episodeAssetBinding, type AssetKind } from './asset-resolution.js'
import {
  choosePlanAsset,
  normalizePlanAssetName,
  type PlanAssetCandidate,
  type PlanAssetKind,
  type PlanAssetResolution,
} from './plan-asset-choice.js'

export type { PlanAssetKind, PlanAssetCandidate, PlanAssetResolution } from './plan-asset-choice.js'
export { choosePlanAsset, normalizePlanAssetName, planAssetScore } from './plan-asset-choice.js'

const PROP_BINDING_KINDS: AssetKind[] = ['props', 'animals', 'items', 'systems']

function usedAssetIds(episodeId: number, kind: PlanAssetKind): Set<number> {
  const list = kind === 'characters'
    ? db.select({ id: schema.episodeCharacters.characterId }).from(schema.episodeCharacters)
      .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
    : db.select({ id: schema.episodeProps.propId }).from(schema.episodeProps)
      .where(eq(schema.episodeProps.episodeId, episodeId)).all()
  return new Set(list.map(row => Number(row.id)))
}

export function resolvePlanAsset(
  episodeId: number,
  kind: PlanAssetKind,
  rawName: string | null | undefined,
  rows: PlanAssetCandidate[],
  planUnitId?: string | null,
): PlanAssetResolution {
  const name = normalizePlanAssetName(rawName)
  if (!name) return { candidates: [], ambiguity: false, source: 'none', note: '名称为空，跳过资产绑定' }
  const bindingKinds: AssetKind[] = kind === 'characters' ? ['characters'] : PROP_BINDING_KINDS
  const boundIds = bindingKinds
    .map(item => episodeAssetBinding(episodeId, item, name, planUnitId))
    .filter((id): id is number => typeof id === 'number')
  return choosePlanAsset(rows, usedAssetIds(episodeId, kind), boundIds, name)
}
