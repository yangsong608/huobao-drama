/**
 * 连续动作合并。
 *
 * 快切不是“越碎越好”：同一机位、同一轴线、同一组人，动作还在连续推进时，
 * 中间每来一刀都会把一次完整的发力断成两截，观众读不到力从哪来、打到哪去。
 * 这里在 D1 映射之后、时长收口之前，把满足条件的相邻动作镜合回一镜，
 * 由视频提示词用时间帧表达内部节拍（起手 → 接触 → 受力），而不是靠剪辑硬切。
 *
 * 只合并“确实连续”的镜头：
 * - 同场、Beat 在剧本里紧邻，中间没有对白/插入；
 * - 两边都是纯动作 Beat，且景别/角度/运镜、画内人物、屏幕左右全部一致；
 * - 合并后不超过该景别的连续动作上限（中景 6s、中近景 5s、全景 7s、特写 4s）；
 * - 导演显式写下的切点（切点理由）与慢镜都不动。
 *
 * 合并后重排镜号，并把 D1 映射表里的 shotId 一起改指向，避免映射悬空。
 */
import type { BeatSheet, ShotPlan, ShotPlanShot } from './beat-shot-plan.js'

export interface ActionContinuityIssue {
  ruleId: string
  severity: 'error' | 'warning'
  shotIds: string[]
  message: string
  evidence: string
  action: string
}

export interface ActionContinuityResult {
  merged: number
  pairs: Array<{ from: string; into: string }>
  issues: ActionContinuityIssue[]
}

export interface ActionContinuityMapping {
  shotId: string
}

const SLOW_RE = /慢镜|慢动作|升格|定格|凝滞|时间凝|放缓|slow\s*motion|slowmo/i

/** 连续动作单镜上限：再长就该换机位，而不是继续跟。 */
const CONTINUOUS_CAP: Record<string, number> = {
  wide: 7,
  medium: 6,
  medium_close: 5,
  close_up: 4,
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function capFor(shot: ShotPlanShot): number {
  return CONTINUOUS_CAP[shot.camera.shotSize] ?? 6
}

function shotText(shot: ShotPlanShot): string {
  return [shot.reason, shot.coverageReason || '', shot.coverageStepCutReason || '', shot.sourceExcerpt]
    .filter(Boolean)
    .join(' ')
}

function sameCamera(left: ShotPlanShot, right: ShotPlanShot): boolean {
  if (left.camera.shotSize !== right.camera.shotSize) return false
  if (left.camera.angle !== right.camera.angle) return false
  if (left.camera.movement === right.camera.movement) return true
  // 固定与跟拍是同一个机位的两种呼吸方式：动作还在继续时，观众看不出这是一刀；
  // 推近则是导演明确的强调（“推到脸上”），必须保留成独立镜头。
  return ['static', 'follow'].includes(left.camera.movement)
    && ['static', 'follow'].includes(right.camera.movement)
}

function sameCast(left: ShotPlanShot, right: ShotPlanShot): boolean {
  const leftCast = [...left.castOnScreen].sort().join('|')
  const rightCast = [...right.castOnScreen].sort().join('|')
  return leftCast === rightCast
}

function sameSides(left: ShotPlanShot, right: ShotPlanShot): boolean {
  return (left.screenLeft || '') === (right.screenLeft || '')
    && (left.screenRight || '') === (right.screenRight || '')
    && (left.axisSide || '') === (right.axisSide || '')
}

function contentSecondsOf(
  left: ShotPlanShot,
  right: ShotPlanShot,
  beatById: Map<string, { estimatedSeconds: number }>,
): number {
  return round1([...left.beatIds, ...right.beatIds]
    .reduce((sum, id) => sum + (Number(beatById.get(id)?.estimatedSeconds) || 0), 0))
}

/**
 * 合并时长的基准是 Beat 内容时长，而不是 D1 声明的镜头时长——D1 常把
 * “这一回合”写成 6 秒，若按声明相加，两镜就是 12 秒，永远合不了。
 */
function mergedSecondsOf(
  left: ShotPlanShot,
  right: ShotPlanShot,
  beatById: Map<string, { estimatedSeconds: number }>,
): number {
  const content = contentSecondsOf(left, right, beatById)
  const declared = (Number(left.durationIntent) || 0) + (Number(right.durationIntent) || 0)
  return round1(Math.min(capFor(left), content > 0 ? content : declared))
}

/** 未截断的内容时长：用来判断“这一段还塞不塞得进一个连续镜头”。 */
function basisSecondsOf(
  left: ShotPlanShot,
  right: ShotPlanShot,
  beatById: Map<string, { estimatedSeconds: number }>,
): number {
  const content = contentSecondsOf(left, right, beatById)
  if (content > 0) return content
  return round1((Number(left.durationIntent) || 0) + (Number(right.durationIntent) || 0))
}

function mergeable(
  left: ShotPlanShot,
  right: ShotPlanShot,
  beatById: Map<string, { kind: string; estimatedSeconds: number }>,
  beatOrder: Map<string, number>,
): boolean {
  if (left.function !== right.function) return false
  if (!['master', 'two_shot'].includes(left.function)) return false
  if (!sameCamera(left, right) || !sameCast(left, right) || !sameSides(left, right)) return false
  // 机位、人物、轴线、左右位全部一致时，这一刀在画面上没有任何变化：
  // D1 写的切点理由只是在描述下一个节拍，不是在要求一次可见的剪辑。
  // 合并后由时间帧承接这个节拍，比“同机位硬切一次”更接近连续动作。
  if (right.axisCrossingReason) return false
  if (SLOW_RE.test(`${shotText(left)} ${shotText(right)}`)) return false

  const leftBeats = left.beatIds.map(id => beatById.get(id))
  const rightBeats = right.beatIds.map(id => beatById.get(id))
  if (leftBeats.some(beat => !beat || beat.kind !== 'action')) return false
  if (rightBeats.some(beat => !beat || beat.kind !== 'action')) return false

  const lastIndex = beatOrder.get(left.beatIds[left.beatIds.length - 1])
  const firstIndex = beatOrder.get(right.beatIds[0])
  if (lastIndex === undefined || firstIndex === undefined) return false
  if (firstIndex !== lastIndex + 1) return false

  return basisSecondsOf(left, right, beatById) <= capFor(left) + 0.05
}

function absorb(left: ShotPlanShot, right: ShotPlanShot, seconds: number): void {
  // 合并后只有一个机位：跟随优先于固定，否则合并会把“镜头跟着人走”变成架死。
  if (right.camera.movement === 'follow') left.camera.movement = 'follow'
  left.beatIds = unique([...left.beatIds, ...right.beatIds])
  left.durationIntent = seconds
  left.blockingEnd = right.blockingEnd || left.blockingEnd
  left.gazeTarget = left.gazeTarget || right.gazeTarget
  left.props = unique([...left.props, ...right.props])
  left.directorShotIds = unique([...(left.directorShotIds || []), ...(right.directorShotIds || [])])
  left.vfxCueIds = unique([...(left.vfxCueIds || []), ...(right.vfxCueIds || [])])
  left.performanceCast = unique([...(left.performanceCast || []), ...(right.performanceCast || [])])
  left.coverageStepBeatIds = unique([...(left.coverageStepBeatIds || []), ...(right.coverageStepBeatIds || [])])
  left.coverageStepSourceRefs = [
    ...(left.coverageStepSourceRefs || []),
    ...(right.coverageStepSourceRefs || []),
  ]
  left.coverageReason = [left.coverageReason, right.coverageReason].filter(Boolean).join('；')
  left.sourceExcerpt = [left.sourceExcerpt, right.sourceExcerpt].filter(Boolean).join(' / ')
  left.reason = `${left.reason}；连续动作合并：吸收 ${right.shotId} 的 ${right.beatIds.length} 个 Beat`
  left.requiredCutEnd = Boolean(right.requiredCutEnd)
  const flags = [...left.flags, ...right.flags]
    .filter(flag => flag !== 'scene_opening' && flag !== 'fast_action_cut' && flag !== 'action_fast_pace')
  left.flags = unique([...flags, 'action_continuity_merge'])
}

/**
 * 在 D1 映射之后调用：此时镜头的景别/人物/左右位都已落定，合并判据才是事实而不是猜测。
 */
export function mergeContinuousActionShots(
  shotPlan: ShotPlan,
  sheet: BeatSheet,
  mappings: ActionContinuityMapping[] = [],
): ActionContinuityResult {
  const beatById = new Map(sheet.beats.map(beat => [beat.beatId, beat]))
  const beatOrderByScene = new Map<string, Map<string, number>>()
  for (const scene of sheet.scenes) {
    beatOrderByScene.set(scene.label, new Map(scene.beats.map((beat, index) => [beat.beatId, index])))
  }

  const pairs: ActionContinuityResult['pairs'] = []
  const absorbedTo = new Map<string, string>()
  for (const scene of shotPlan.scenes) {
    const beatOrder = beatOrderByScene.get(scene.label) || new Map<string, number>()
    const kept: ShotPlanShot[] = []
    for (const shot of scene.shots) {
      const previous = kept[kept.length - 1]
      if (previous && mergeable(previous, shot, beatById, beatOrder)) {
        const seconds = mergedSecondsOf(previous, shot, beatById)
        const into = previous.shotId
        absorb(previous, shot, seconds)
        absorbedTo.set(shot.shotId, into)
        pairs.push({ from: shot.shotId, into })
        continue
      }
      kept.push(shot)
    }
    scene.shots = kept
  }

  if (!pairs.length) return { merged: 0, pairs: [], issues: [] }

  // 镜号必须连续：P2 切片、落镜和后续引用都按“场次-序号”读。
  const renumber = new Map<string, string>()
  for (const scene of shotPlan.scenes) {
    scene.shots.forEach((shot, index) => {
      const next = `${scene.label}-${String(index + 1).padStart(2, '0')}`
      if (shot.shotId !== next) renumber.set(shot.shotId, next)
      shot.shotId = next
    })
  }
  const resolveId = (id: string): string => {
    const target = absorbedTo.get(id) || id
    return renumber.get(target) || target
  }
  for (const mapping of mappings) {
    if (mapping && typeof mapping.shotId === 'string') mapping.shotId = resolveId(mapping.shotId)
  }

  shotPlan.shots = shotPlan.scenes.flatMap(scene => scene.shots)
  let total = 0
  for (const shot of shotPlan.shots) total += Number(shot.durationIntent) || 0
  shotPlan.totalDurationIntent = round1(total)
  shotPlan.averageDuration = shotPlan.shots.length ? round1(total / shotPlan.shots.length) : 0

  const issues: ActionContinuityIssue[] = [{
    ruleId: 'P1-ACTION-CONTINUITY',
    severity: 'warning',
    shotIds: pairs.map(pair => pair.into),
    message: `连续动作合并 ${pairs.length} 处，减少无意义硬切`,
    evidence: pairs.map(pair => `${pair.from} → ${pair.into}`).join('、'),
    action: '确认合并后的镜头用时间帧交代起手/接触/受力；若需要强调节奏，请在 D1 写明切点理由',
  }]
  return { merged: pairs.length, pairs, issues }
}
