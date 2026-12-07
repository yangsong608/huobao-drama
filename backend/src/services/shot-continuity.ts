/**
 * 延续镜判定 — 只有「不换场、不换机位、不换主体、中间没有切点」的相邻镜，
 * 才适合把上一镜末帧接成本镜首帧。其余镜（正反打、插入、换场、快切）都是切镜，
 * 用上一镜画面起头会把两个视点糊成一个。
 *
 * 这里只放纯判定，不碰数据库，便于单测与前端/服务端共用同一套理由。
 */

export interface ContinuityShotShape {
  shotId?: string | number
  sceneId?: number | null
  sceneLabel?: string | null
  function?: string | null
  flags?: string[] | null
  requiredCutStart?: boolean | null
  requiredCutEnd?: boolean | null
  camera?: { shotSize?: string | null; angle?: string | null; movement?: string | null } | null
  axisSide?: string | null
  subject?: string | null
  speaker?: string | null
  blockingStart?: string | null
  blockingEnd?: string | null
}

export interface FirstFrameDecision {
  /** 是否需要把上一镜末帧接成本镜首帧 */
  required: boolean
  /** 判定理由，直接可读；required=false 时说明为什么不需要 */
  reason: string
}

/** 连续 5 个以上汉字相同，视为同一动作/对白在两镜间延续。 */
export function hasContinuationText(left: string | null | undefined, right: string | null | undefined): boolean {
  const clean = (value: string | null | undefined) => String(value || '')
    .replace(/[\s，,。；;：:、（）()"'"“”‘’《》<>\[\]{}]/g, '')
  const a = clean(left)
  const b = clean(right)
  for (let i = 0; i + 5 <= b.length; i += 1) {
    const fragment = b.slice(i, i + 5)
    if (/[\u4e00-\u9fa5]{5}/.test(fragment) && a.includes(fragment)) return true
  }
  return false
}

function cameraKey(shot: ContinuityShotShape): string {
  return [shot.camera?.shotSize || '', shot.camera?.angle || '', shot.camera?.movement || ''].join('|')
}

function describeCamera(shot: ContinuityShotShape): string {
  const parts = [shot.camera?.shotSize, shot.camera?.angle, shot.camera?.movement].filter(Boolean)
  return parts.length ? parts.join('/') : '未标机位'
}

/**
 * 首帧只用于「同场景、同位置、同一主体的行动/对白延续镜」接上一镜尾帧。
 * 转场首镜、场景首镜、硬切点、改机位/改主体的镜头切换都不需要首帧。
 */
export function explainShotFirstFrameDecision(
  shots: ContinuityShotShape[],
  shotId: string | number,
): FirstFrameDecision {
  const index = shots.findIndex(shot => String(shot.shotId) === String(shotId))
  if (index < 0) return { required: false, reason: '当前分镜计划里找不到这一镜' }
  if (index === 0) return { required: false, reason: '全片第一镜，没有上一镜可接' }
  const current = shots[index]
  const previous = shots[index - 1]
  const label = String(current.shotId || '')
  const sceneId = (shot: ContinuityShotShape) => String(shot.sceneId ?? '')
  const sceneLabel = (shot: ContinuityShotShape) => String(shot.sceneLabel || '')
  if (sceneId(current) !== sceneId(previous) || sceneLabel(current) !== sceneLabel(previous)) {
    return { required: false, reason: `换场（${previous.sceneLabel || '-'} → ${current.sceneLabel || '-'}）` }
  }
  if (!sceneId(current) && !sceneLabel(current)) {
    // 计划缺场次信息时无法确认是同一场景，按切镜处理，不拿上一镜画面起头。
    return { required: false, reason: '计划缺少场次信息，无法确认与上一镜同场' }
  }
  // scene_opening 只描述「本镜是不是本场第一个画面」。上一镜是本场建立镜，
  // 不代表本镜也是——把两侧 flag 合并会把紧接建立镜的下一镜误判成建立镜。
  if ((current.flags || []).includes('scene_opening')) return { required: false, reason: '本场建立镜，由场景本身起画面' }
  if ((current.flags || []).includes('fast_action_cut')) return { required: false, reason: '本镜是动作快切，接上一镜画面会拖慢节奏' }
  if ((previous.flags || []).includes('fast_action_cut')) return { required: false, reason: '上一镜是动作快切，接上一镜画面会把快切拖成连续镜' }
  if (current.requiredCutStart) return { required: false, reason: '本镜是硬切起幅（计划标了切点）' }
  if (previous.requiredCutEnd) return { required: false, reason: '上一镜是硬切收尾（计划标了切点）' }
  if (current.function !== previous.function) {
    const cameraMoved = cameraKey(current) !== cameraKey(previous)
    const cameraNote = cameraMoved ? `，机位由 ${describeCamera(previous)} 改为 ${describeCamera(current)}` : ''
    const subjectChanged = String(current.subject || '') !== String(previous.subject || '')
    const subjectNote = subjectChanged
      ? `，画面主体由 ${previous.subject || '-'} 换成 ${current.subject || '-'}（正反打）`
      : ''
    return { required: false, reason: `镜头功能变化（${previous.function || '-'} → ${current.function || '-'}）${cameraNote}${subjectNote}` }
  }
  if (cameraKey(current) !== cameraKey(previous)) {
    return { required: false, reason: `机位变化（${describeCamera(previous)} → ${describeCamera(current)}）` }
  }
  if (String(current.axisSide || '') !== String(previous.axisSide || '')) {
    return { required: false, reason: `轴线变化（${previous.axisSide || '-'} → ${current.axisSide || '-'}）` }
  }
  if (String(current.subject || '') !== String(previous.subject || '')) {
    return { required: false, reason: `画面主体切换（${previous.subject || '-'} → ${current.subject || '-'}），是正反打/换人` }
  }
  const speaker = String(current.speaker || '')
  if (speaker && speaker === String(previous.speaker || '')) {
    return { required: true, reason: `${label} 与上一镜同场、同机位、同主体、同一说话人（${speaker}），对白连续，接上一镜末帧` }
  }
  if (hasContinuationText(previous.blockingEnd, current.blockingStart)) {
    return { required: true, reason: `${label} 与上一镜同场、同机位、同主体，且动作描述连续，接上一镜末帧` }
  }
  return { required: false, reason: '同机位但没有连续的对白或动作，按独立镜头处理' }
}

export function planShotNeedsContinuityFirstFrame(
  shots: ContinuityShotShape[],
  shotId: string | number,
): boolean {
  return explainShotFirstFrameDecision(shots, shotId).required
}
