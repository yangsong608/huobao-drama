/**
 * 阶段 5.2：成片验收不合格时，记录「可重生成」建议，由用户确认后再重出。
 *
 * 2026-12-07 起改为「先提示再重生成」。旧实现发现硬伤就直接重出一次，
 * 用户看到的是「点一次生成按钮出了两个视频」，而且每次多烧一份出片额度
 * （实测 21 次自动重生成 = 21 次额外计费）。
 *
 * 设计约束：
 * - 触发项是「可判定的物理事实」：景别 / 运镜 / 人物在场 / 动作 / 道具 / 字幕烧入 / 口型。
 *   真实案例（ep11 前四镜）：insert 镜混入画外人物（presence fail）、弹袋异化成手套
 *   （prop fail）、核心动作缺失（action fail）、提示词正文被烧成字幕（subtitle warn），
 *   旧实现只认景别/运镜，这些问题全部只出报告不重生成，用户看到的就是「没有改善」。
 * - 口型只认 fail：有画内对白时听者跟着动嘴、画外音段有人张嘴，都是可抽帧判定的明确错误；
 *   「看不清嘴部」验收会返回 skipped，不会误触发。音频内容仍需人工听审，不进重生成建议。
 * - 本模块只写标记，不调生成：重出由用户在前端点「重新生成」触发（复用正常生成链路，
 *   门禁、占用、参考图卫生都走同一套，不在验收回调里另开一条旁路）。
 */
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { logTaskWarn } from '../utils/task-logger.js'
import type { AcceptanceReport } from './storyboard-acceptance.js'

/** 验收未达标、等待用户确认重生成的标记。 */
export const PENDING_REGENERATE_CODE = 'acceptance_pending_review'

/** 会触发「建议重新生成」的验收项与对应 issue code。 */
const RETRYABLE_CHECKS: Record<string, { label: string; codes: RegExp }> = {
  shot_size: { label: '景别', codes: /accept_shot_size/ },
  camera_motion: { label: '运镜', codes: /accept_camera_motion/ },
  presence: { label: '人物在场', codes: /accept_presence/ },
  action: { label: '动作', codes: /accept_action/ },
  prop: { label: '道具', codes: /accept_prop/ },
  subtitle: { label: '字幕烧入', codes: /accept_subtitle|accept_text/ },
  // 口型只认 fail：听者跟着动嘴、画外音段有人张嘴，抽帧能判定；
  // 「看不清嘴部」验收会返回 skipped，不会误触发重生成。
  lip: { label: '口型', codes: /accept_lip/ },
}

export interface AcceptanceAdviceInput {
  storyboardId: number
  /** 当前已完成的 sys_task.id，用于写留痕 */
  taskId: number
}

function cameraFactFailed(report: AcceptanceReport): string[] {
  const failed: string[] = []
  for (const check of report.checks || []) {
    const rule = RETRYABLE_CHECKS[check.key]
    if (!rule) continue
    // 字幕烧入在验收里通常是 warn（画面仍可用），但它是明确违规，必须提示重生成。
    const blocking = check.verdict === 'fail' || (check.key === 'subtitle' && check.verdict === 'warn')
    if (!blocking) continue
    failed.push(`${rule.label}：${check.detail || '未达标'}`)
  }
  // 兼容视觉 AI 只把问题写进 issues、checks 未逐项返回的情况。
  for (const issue of report.issues || []) {
    const code = issue.code || ''
    const entry = Object.entries(RETRYABLE_CHECKS).find(([, rule]) => rule.codes.test(code))
    if (!entry) continue
    const blocking = issue.severity === 'error'
      || (entry[0] === 'subtitle' && issue.severity === 'warning')
    if (!blocking) continue
    const detail = `${entry[1].label}：${issue.message || '未达标'}`
    if (!failed.some(item => item.startsWith(entry[1].label))) failed.push(detail)
  }
  return failed
}

/** 写留痕到 sys_task.error_msg（不改 status——成片依然可用，只是未达标）。 */
async function recordValidationFailure(taskId: number, reason: string, code: string): Promise<void> {
  await db.update(schema.sysTask)
    .set({
      errorMsg: safeReason(reason),
      errorCode: code,
      updatedAt: now(),
      // 保留 completed 状态：成片已落盘可用，失败的是验收项，不是生成任务本身。
    })
    .where(eq(schema.sysTask.id, taskId))
    .run()
}

function safeReason(reason: string): string {
  return reason.length > 480 ? `${reason.slice(0, 470)}…` : reason
}

/**
 * 生成一个可传给 queueAcceptance 的 onReport 回调。
 * 只把可重生成的项写进当前任务留痕，不自动重出——前端据此提示「是否重新生成」。
 */
export function makeAcceptanceAdvisor(input: AcceptanceAdviceInput) {
  return async (report: AcceptanceReport): Promise<void> => {
    const failed = cameraFactFailed(report)
    if (!failed.length) return
    const reason = `成片验收未达标（${failed.join('；')}）`
    await recordValidationFailure(
      input.taskId,
      `${reason}；未自动重出，确认后点「重新生成」；多次不达标请先修正提示词或合同`,
      PENDING_REGENERATE_CODE,
    )
    logTaskWarn('PostGenValidation', 'acceptance-pending-review', {
      storyboardId: input.storyboardId, taskId: input.taskId, reason,
    })
  }
}

/** 供测试与审核：判定哪些验收项会触发「建议重新生成」。 */
export function cameraFactFailureReasons(report: AcceptanceReport): string[] {
  return cameraFactFailed(report)
}
