/**
 * 剪辑作业对象归一（纯逻辑，不依赖数据库，可单独回归）。
 *
 * 剪辑的作业对象是「拼接成片」；剪辑导出的成片（kind=edit）只是产出。
 * 如果拿产出成片去开剪辑工程，会得到一个新的单片段工程：原有片段、转场、字幕全部丢失，
 * 并且打开动作会把 episodes.edit_project_id 指向新工程，导出与交付血缘随即失配
 * （整条链路被判“未导出”，确认动作被门禁拦住）。
 */

export interface BasisFilmLike {
  id: number
  kind?: string | null
  sourceMergeId?: number | null
  exportId?: number | null
}

export interface BasisSourceLike {
  id: number
  episodeId?: number | null
  mergedUrl?: string | null
  deletedAt?: string | null
}

export interface BasisLookup {
  /** 按 id 取成片行（已删除的也要返回，由归一逻辑判断） */
  sourceFilm: (filmId: number) => BasisSourceLike | null | undefined
  /** 按导出 id 取该次导出的剪辑工程源成片 id；没有可追溯工程时返回空 */
  exportBasisFilm: (exportId: number) => number | null | undefined
}

/**
 * 归一到实际作业成片：
 * 1. 只有剪辑产出（kind=edit）需要归一，拼接/混音成片本身就是作业对象；
 * 2. 优先用成片自带的来源合片（source_merge_id），它记录了这次剪辑渲染基于哪个拼接成片；
 * 3. 来源缺失时退回该次导出所属剪辑工程的源成片；
 * 4. 都追溯不到时保持原成片，避免把可编辑的成片直接判死。
 */
export function resolveBasisFilmId(
  episodeId: number,
  film: BasisFilmLike,
  lookup: BasisLookup,
): number {
  if (String(film.kind || '') !== 'edit') return film.id
  if (film.sourceMergeId) {
    const source = lookup.sourceFilm(film.sourceMergeId)
    if (
      source
      && !source.deletedAt
      && String(source.mergedUrl || '').trim()
      && (!source.episodeId || Number(source.episodeId) === Number(episodeId))
    ) {
      return Number(source.id)
    }
  }
  if (film.exportId) {
    const basis = lookup.exportBasisFilm(film.exportId)
    if (basis && Number.isSafeInteger(Number(basis)) && Number(basis) > 0) return Number(basis)
  }
  return film.id
}

/**
 * 剪辑计划是否「整段直通」：单片段、整段使用、原速、无前置留白。
 *
 * 判断用途：混音版本可能早于剪辑工程创建（历史数据没有 edit_sync_hash）。
 * 只要剪辑没有改动时间轴（就是把拼接成片整段放进去），混音的对齐关系就仍然成立，
 * 不应仅凭「没有哈希」判定混音已过期 —— 那会让用户白重做一次混音。
 * 反过来，只要片段数、入出点、速度、留白有任何变化，就照旧按过期处理。
 */
export function isPassThroughPlan(
  plan: { clips?: Array<Record<string, any>> } | null | undefined,
  sourceMergeId: number | null | undefined,
): boolean {
  const clips = Array.isArray(plan?.clips) ? plan!.clips! : []
  if (clips.length !== 1 || !sourceMergeId) return false
  const clip = clips[0]
  const source = clip?.source
  if (!source || String(source.kind) !== 'merge') return false
  if (Number(source.id) !== Number(sourceMergeId)) return false
  if (Number(clip.speed ?? 1) !== 1) return false
  if (Number(clip.gapBeforeMs ?? 0) !== 0) return false
  const duration = Number(source.durationMs ?? 0)
  if (!(duration > 0)) return false
  const used = Number(clip.sourceOutMs ?? 0) - Number(clip.sourceInMs ?? 0)
  return Math.abs(used - duration) <= 50
}
