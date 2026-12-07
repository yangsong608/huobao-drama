/**
 * 按 D1 段级拍摄方案划分大分镜。
 *
 * 设计基线：docs/说明.md 3.2「分镜划分的硬规则」。
 *
 * - 一个 D1 镜头 = 一个大分镜，位置 / 调度 / 朝向 / 机位全部原样继承；
 * - **不做任何切分**。D1 校验（`D1-SEG-SHOT-LENGTH`）已经保证单镜不超时长上限，
 *   超上限的镜必须在 D1 就被拆成「有画面变化」的多个镜。
 *
 * 为什么删掉「超时长按时间切」这条路径：它切出来的镜机位、站位、朝向、调度与原镜
 * 完全一样，只是把一个连续画面按秒数剁成几段——切点理由自己都写着「仅按时间追加切点；
 * 机位/站位/朝向/调度不变」。实测 ep14 的 S01 段因此出现连续 5 个镜、63.5 秒同一机位，
 * 观众看到的是一个人站着发呆。这类镜没有画面变化，不该由分镜层凭空造出来。
 *
 * 所有输入都是已校验的段级方案（director-segment-plan.ts 的 validateSegmentPlans
 * 必须零 error），本模块不重新推导位置或机位，只做「按节拍归属投影成可执行镜」。
 * 纯函数、零依赖数据库，便于回归。
 */
import type { BeatSheet } from './beat-shot-plan.js'
import type { SegmentCutType, SegmentPlan, SegmentShot, SegmentShotFunction } from './director-segment-plan.js'

export const SEGMENT_SHOT_LIMIT_SECONDS = 15

/** 从段级方案继承下来的镜：只补 beat 事实（说话人/台词/时长），不改位置与机位。 */
export interface SegmentDerivedShot {
  shotId: string
  segmentLabel: string
  segmentShotId: string
  beatIds: string[]
  /** 导演声明的画内人物；null = D1 没写，由分镜层按确定性规则兜底并留痕 */
  castOnScreen: string[] | null
  /** 导演声明的画面内道具资产；null = D1 没写，只用节拍 prop 兜底 */
  propsOnScreen: string[] | null
  /** 导演声明的镜型；空串 = D1 没写，落镜按机位兜底并留痕 */
  shotFunction: SegmentShotFunction
  /** 导演声明的切换点类型；空串 = D1 没写 */
  cutType: SegmentCutType
  /** 继承 D1 的机位三要素，不允许查表覆盖 */
  camera: { shotSize: string; angle: string; movement: string }
  /** 继承 D1 的画面调度 */
  blocking: string
  purpose: string
  cutReason: string
  /** 真实时长（按 beat 估算累加） */
  durationIntent: number
  /** 本镜覆盖的节拍累计是否超过单镜时长上限（应由 D1 校验拦在前面，这里只留痕） */
  oversize: boolean
}

function numeric(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * 按段级方案划分大分镜。
 *
 * @param sheet BeatSheet（提供 beat 文本、说话人、时长等事实）
 * @param plans D1 段级方案（已通过 validateSegmentPlans）
 * @param limitSeconds 单镜时长上限，默认 15 秒
 */
export function deriveSegmentShots(
  sheet: BeatSheet,
  plans: SegmentPlan[],
  limitSeconds = SEGMENT_SHOT_LIMIT_SECONDS,
): SegmentDerivedShot[] {
  const beatById = new Map<string, { text: string; estimatedSeconds: number; speaker: string }>()
  for (const beat of sheet.beats) {
    beatById.set(beat.beatId, {
      text: String(beat.text || ''),
      estimatedSeconds: numeric((beat as any).estimatedSeconds),
      speaker: String((beat as any).speaker || ''),
    })
  }

  const result: SegmentDerivedShot[] = []
  for (const plan of plans) {
    for (const shot of plan.shots) {
      const beats = shot.beatIds.map(id => beatById.get(id)).filter(Boolean) as Array<{
        text: string; estimatedSeconds: number; speaker: string
      }>
      const duration = Math.round(beats.reduce((sum, beat) => sum + beat.estimatedSeconds, 0) * 10) / 10
      // 一个 D1 镜 = 一个大分镜，不切。超上限只留痕，由 P1-G8 阻断出片——
      // 阻断指向可执行的上游（回 D1 拆该段），而不是由分镜层造出同机位连镜。
      result.push({
        shotId: shot.shotId,
        segmentLabel: plan.segmentLabel,
        segmentShotId: shot.shotId,
        beatIds: [...shot.beatIds],
        castOnScreen: Array.isArray(shot.castOnScreen) ? [...shot.castOnScreen] : null,
        propsOnScreen: Array.isArray(shot.propsOnScreen) ? [...shot.propsOnScreen] : null,
        shotFunction: shot.shotFunction,
        cutType: shot.cutType,
        camera: { ...shot.camera },
        blocking: shot.blocking,
        purpose: shot.purpose,
        cutReason: shot.cutReason,
        durationIntent: duration,
        oversize: duration > limitSeconds,
      })
    }
  }
  return result
}

/**
 * 把段级方案编译成 Shot Plan 需要的站位 / 机位 / 调度文本，供下游直接继承。
 * 不重新推导，只做结构化到文本的投影。
 */
export function describeSegmentPosition(plan: SegmentPlan): string {
  const positions = plan.space.positions
    .map(p => `${p.name}（${p.side}，纵深层=${p.depth}）`)
    .join('／')
  return [
    plan.space.location ? `地点=${plan.space.location}` : '',
    plan.space.time ? `时间=${plan.space.time}` : '',
    positions ? `位置=${positions}` : '',
    plan.space.axisSide ? `轴线=${plan.space.axisSide}` : '',
    plan.space.screenLeft ? `画左=${plan.space.screenLeft}` : '',
    plan.space.screenRight ? `画右=${plan.space.screenRight}` : '',
  ].filter(Boolean).join('；')
}

/** 给单个 D1 镜生成可直接写进 ShotPlan 的调度起点文本。 */
export function describeSegmentBlocking(shot: SegmentShot): string {
  return shot.blocking || ''
}
