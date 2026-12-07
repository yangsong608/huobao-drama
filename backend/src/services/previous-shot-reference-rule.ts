/**
 * 同场切镜承接判定 — 纯函数，不碰数据库，便于单测。
 *
 * 判的是「要不要把上一镜末帧作为普通参考图带进本镜」，不是首帧判定：
 * 首帧只给真正的延续镜（同机位、同主体、无切点），同场换机位的切镜靠参考图承接空间。
 */

export interface PreviousShotReferenceDecision {
  attach: boolean
  reason: string
}

/**
 * 「同场」判定的唯一口径：两边都有 sceneId 且相等才算同场。
 * 提示词承接（shot-scene-anchor）、末帧参考（本文件）、批量排序（video-batch）
 * 必须共用这一条；否则会出现提示词要求承接空间、参考图却不带末帧的自相矛盾。
 * 缺 sceneId 时按不同场处理，宁可少承接，也不要把两个同名地点误判成同一现场。
 */
export function isSameShotScene(
  currentSceneId?: number | null,
  previousSceneId?: number | null,
): boolean {
  const current = String(currentSceneId ?? '')
  const previous = String(previousSceneId ?? '')
  return Boolean(current && previous && current === previous)
}

export function decidePreviousShotReference(input: {
  currentSceneId?: number | null
  previousSceneId?: number | null
  previousVideoUrl?: string | null
  currentFirstFrame?: string | null
  referenceCount: number
  referenceLimit: number
  alreadyBound: boolean
  /** 本镜画面内人物（角色 ID）。空表示 insert/establishing/narration 这类无人物镜。 */
  currentCastOnScreen?: Array<number | string> | null
  /** 上一镜画面内人物（角色 ID）。 */
  previousCastOnScreen?: Array<number | string> | null
  /** 上一镜镜型；insert 是道具/细节特写，末帧不能用来承接人物镜的空间。 */
  previousShotType?: string | null
}): PreviousShotReferenceDecision {
  if (!isSameShotScene(input.currentSceneId, input.previousSceneId)) {
    return { attach: false, reason: '与上一镜不同场，空间不连续，不带上一镜画面' }
  }
  if (!String(input.previousVideoUrl || '').trim()) {
    return { attach: false, reason: '上一镜还没有成片，出片后自动带上' }
  }
  if (String(input.currentFirstFrame || '').trim()) {
    return { attach: false, reason: '本镜已有首帧，开场构图已由首帧承担' }
  }
  // 无人物镜（insert/establishing/narration）不带上一镜末帧：末帧里的人会被模型带进本镜，
  // 合同写明「画面内无人物」时这就是 presence 违规（真实案例：ep11 S01-03 裂背兽特写里出现陆昭后脑勺）。
  // 字段缺省（undefined）表示旧数据没有在场信息，按原行为处理，不猜。
  const current = (input.currentCastOnScreen || []).map(value => String(value)).filter(Boolean)
  if (input.currentCastOnScreen != null && !current.length) {
    return { attach: false, reason: '本镜画面内无人物，带上一镜末帧会把上一镜的人物带进画面' }
  }
  // 主体不同也不带：末帧只用来对齐同一批主体的站位，主体换了它只会污染构图。
  const previous = (input.previousCastOnScreen || []).map(value => String(value)).filter(Boolean)
  if (input.currentCastOnScreen != null && input.previousCastOnScreen != null) {
    if (previous.length && !current.some(id => previous.includes(id))) {
      return { attach: false, reason: '本镜与上一镜没有共同的画面内人物，末帧无法用于站位对齐' }
    }
    // 上一镜没有画面内人物时，只有 establishing 这类空间镜的末帧才值得承接；
    // insert 是道具/细节特写，带进来会把它的主体（真实案例：裂背兽）拉进本镜画面中央。
    if (!previous.length && String(input.previousShotType || '').trim().toLowerCase() === 'insert') {
      return { attach: false, reason: '上一镜是 insert 道具/细节特写，末帧不能用于本镜空间承接' }
    }
  }
  if (input.alreadyBound) return { attach: false, reason: '本镜参考图里已经有这张末帧' }
  if (input.referenceCount >= input.referenceLimit) {
    return { attach: false, reason: `参考图已占满 ${input.referenceLimit} 位，本次不追加` }
  }
  return { attach: true, reason: '同场切镜，带上一镜末帧承接空间、光位与人物位置' }
}
