/**
 * 对话双方是否"隔空"——用于决定能不能用过肩镜头。
 *
 * 过肩（OTS）的前景肩属于镜头近处的人。若原文写明两人相距几十步／隔空喊话，
 * 把远处那人设成近景肩，摄影岗就会按"两人贴在一起"写画面调度，与原文冲突。
 * 这里只认明确的分离措辞，普通对话不误判。纯函数、零依赖。
 */

export const SPATIAL_SEPARATION_RE = /(?:[零一二三四五六七八九十百千万0-9]+\s*步|隔空|隔着|对着.{0,6}喊|朝.{0,6}喊|远处|远距离)/

export function hasSpatialSeparation(texts: Array<string | null | undefined>): boolean {
  return texts.some(text => SPATIAL_SEPARATION_RE.test(String(text ?? '')))
}

/**
 * 隔空对话应当使用的机位：双方各自留在远处原位同时入画，靠后拉全景交代距离。
 * 不用过肩（远处的人不能当近景前景肩），也不做画外单人近景（会把距离藏掉）。
 * 抽成纯函数以便不依赖数据库即可回归测试。
 */
export const SEPARATED_DIALOGUE_CAMERA = Object.freeze({
  shotSize: 'wide',
  angle: 'eye_level',
  movement: 'pull_back',
}) as { shotSize: 'wide'; angle: 'eye_level'; movement: 'pull_back' }

export function cameraForSeparatedDialogue(texts: Array<string | null | undefined>) {
  return hasSpatialSeparation(texts) ? SEPARATED_DIALOGUE_CAMERA : null
}

/** P1 给隔空镜打的标记：机位由原文距离事实锁定为后拉全景，D1 的机位提示不得改成过肩/推近。 */
export const SPATIAL_SEPARATION_FLAG = 'spatial_separation_locked'

export interface CameraHintsForSeparation {
  shotSize?: 'wide' | 'medium' | 'medium_close' | 'close_up' | null
  angle?: 'eye_level' | 'high_angle' | 'low_angle' | 'over_shoulder' | null
  movement?: 'static' | 'follow' | 'push_in' | 'pull_back' | null
}

/**
 * 隔空镜的机位保护：把 D1 提示里任何破坏"后拉全景"的机位值纠正回 wide/eye_level/pull_back。
 * 只处理机位三要素，purpose/表演/左右位等其它提示不受影响，由调用方照常写入。
 * 非隔空镜原样返回。纯函数、零依赖。
 */
export function sanitizeSeparatedCameraHints<T extends CameraHintsForSeparation>(locked: boolean, hints: T): T {
  if (!locked) return hints
  return {
    ...hints,
    shotSize: hints.shotSize ? 'wide' : hints.shotSize,
    angle: hints.angle ? 'eye_level' : hints.angle,
    movement: hints.movement ? 'pull_back' : hints.movement,
  }
}
