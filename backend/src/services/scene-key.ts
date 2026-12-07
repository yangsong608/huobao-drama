/**
 * 场次键解析与跨命名空间解析。
 *
 * D0/D1 可能写 S1_street / SC01 / EP02-SC01，而 V3 BeatSheet 的 label 来自剧本场头
 * （通常是 S01）。这里集中处理“集号 + 场号”的契约：
 * - 带 EPnn 前缀的键只在同一集（或未提供集号且候选唯一）时匹配；
 * - 序号多候选时判定为歧义，绝不静默取第一个；
 * - 地点只在唯一匹配时兜底。
 */
import { canonicalSceneKey } from './scene-canonical.js'

export interface ParsedSceneKey {
  raw: string
  /** 解析出的集号；没有 EP 前缀时为 null */
  episode: number | null
  /** 归一化场号，如 S01；无法解析时为空串 */
  ordinal: string
}

export interface SceneLabelCandidate {
  label: string
  location?: string | null
}

export type SceneResolveReason = 'exact' | 'ordinal' | 'location' | 'none' | 'ambiguous' | 'episode_mismatch'

export interface SceneLabelResolution {
  label: string | null
  reason: SceneResolveReason
  candidates: string[]
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseSceneKey(value: unknown): ParsedSceneKey {
  const raw = text(value)
  const match = /^(?:EP\s*0*(\d+)\s*[-_])?(?:SC|S)\s*0*(\d+)(?=$|[-_\s])/i.exec(raw)
  if (!match) return { raw, episode: null, ordinal: '' }
  return {
    raw,
    episode: match[1] == null ? null : Number(match[1]),
    ordinal: `S${String(Number(match[2])).padStart(2, '0')}`,
  }
}

export function sceneOrdinal(value: unknown): string {
  return parseSceneKey(value).ordinal
}

function ordinalCandidates(sceneKey: string, scenes: SceneLabelCandidate[]): SceneLabelCandidate[] {
  const parsed = parseSceneKey(sceneKey)
  if (!parsed.ordinal) return []
  return scenes.filter(scene => parseSceneKey(scene.label).ordinal === parsed.ordinal)
}

/**
 * 把一个 D0/D1 场次键解析到 V3/BeatSheet 的 label。
 *
 * `expectedEpisode` 为当前导演计划所属集号；生产路径会传入，单元夹具可省略。
 * 省略时只有“不产生跨集歧义”的唯一候选才会匹配。
 */
export function resolveSceneLabel(
  sceneKey: unknown,
  location: unknown,
  scenes: SceneLabelCandidate[],
  expectedEpisode?: number | null,
): SceneLabelResolution {
  const raw = text(sceneKey)
  const parsed = parseSceneKey(raw)
  if (parsed.episode != null && expectedEpisode != null && parsed.episode !== expectedEpisode) {
    return {
      label: null,
      reason: 'episode_mismatch',
      candidates: ordinalCandidates(raw, scenes).map(scene => scene.label),
    }
  }

  const exact = scenes.find(scene => scene.label === raw)
  if (exact) return { label: exact.label, reason: 'exact', candidates: [exact.label] }

  const ordinalMatches = ordinalCandidates(raw, scenes)
  if (ordinalMatches.length) {
    const withEpisode = ordinalMatches.filter(scene => parseSceneKey(scene.label).episode != null)
    let pool: SceneLabelCandidate[]
    if (parsed.episode != null) {
      if (withEpisode.length) {
        pool = withEpisode.filter(scene => parseSceneKey(scene.label).episode === parsed.episode)
      } else if (expectedEpisode != null) {
        // 当前集即解析集时，剧本里未带集号的 S01 属于本集。
        pool = parsed.episode === expectedEpisode ? ordinalMatches : []
      } else {
        // 没有集上下文时，未带集号的 label 只默认属于第 1 集；
        // 这样 EP02-SC01 不会静默落到单集脚本的 S01。
        pool = parsed.episode === 1 ? ordinalMatches : []
      }
    } else if (withEpisode.length) {
      // 裸 S01 面对多个带集号的 label 时，必须靠当前集号消歧；没有集上下文则判定歧义。
      if (expectedEpisode == null) {
        return {
          label: null,
          reason: 'ambiguous',
          candidates: withEpisode.map(scene => scene.label),
        }
      }
      pool = ordinalMatches.filter(scene => {
        const episode = parseSceneKey(scene.label).episode
        return episode == null || episode === expectedEpisode
      })
    } else {
      pool = ordinalMatches
    }
    if (pool.length === 1) return { label: pool[0].label, reason: 'ordinal', candidates: [pool[0].label] }
    if (pool.length > 1) {
      return {
        label: null,
        reason: 'ambiguous',
        candidates: pool.map(scene => scene.label),
      }
    }
    return {
      label: null,
      reason: 'episode_mismatch',
      candidates: ordinalMatches.map(scene => scene.label),
    }
  }

  const place = text(location)
  if (place) {
    const key = canonicalSceneKey(place)
    const byLocation = scenes.filter(scene => {
      const sceneLocation = text(scene.location)
      return sceneLocation === place || (key && canonicalSceneKey(sceneLocation) === key)
    })
    if (byLocation.length === 1) return { label: byLocation[0].label, reason: 'location', candidates: [byLocation[0].label] }
    if (byLocation.length > 1) {
      return { label: null, reason: 'ambiguous', candidates: byLocation.map(scene => scene.label) }
    }
  }

  return { label: null, reason: 'none', candidates: ordinalMatches.map(scene => scene.label) }
}
