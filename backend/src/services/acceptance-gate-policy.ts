/**
 * 生成后验收 → 装配/导出门禁的级别判定（纯函数，可回归）。
 *
 * 交付口径（2026-12 调整）：
 * - fail：画面已判不合格，但**不再阻断导出**。验收是质量提示，不是交付闸门；
 *   卡住导出会让整集因为个别镜头拿不到成片，用户明确要求先出片再修。
 *   问题仍以 warning 返回，导出前在界面上可见。
 * - stale：正式导出时当前视频从未被验收（旧报告对不上当前文件），按未验收处理，仍阻断——
 *   这是「没验」不是「不合格」，放行等于把未检查的素材当已验收。
 * - missing：自动验收可能还在跑（生成后延迟 1.5s 入队），装配阶段先告警，
 *   避免与自动验收抢跑。
 * 血缘问题（计划与成片错配）不走本函数，始终是 blocker。
 */

export interface AcceptanceGateItem {
  code: string
  message: string
  storyboard_number: number
}

export interface AcceptanceGateReportLike {
  verdict: string
  checks: Array<{ verdict: string; label: string }>
}

export type AcceptanceGateLevel = 'blocker' | 'warning' | null

/**
 * - fail：画面已判不合格，不能进入交付成片；
 * - stale：正式导出时当前视频从未被验收（旧报告对不上当前文件），按未验收处理；
 *          草稿装配仍放行，方便预览；
 * - missing：自动验收可能还在跑（生成后延迟 1.5s 入队），装配阶段先告警，
 *            避免与自动验收抢跑。
 */
export function acceptanceGateLevel(
  state: { hasReport: boolean; stale?: boolean; verdict?: string | null },
  formal: boolean,
): AcceptanceGateLevel {
  if (!state.hasReport) return 'warning'
  if (state.stale) return formal ? 'blocker' : 'warning'
  // 验收不合格只提示不阻断：用户要求导出不被画面检查卡住，问题在导出前可见即可。
  if (state.verdict === 'fail') return 'warning'
  if (state.verdict === 'warn') return 'warning'
  return null
}

export function acceptanceGateItem(
  storyboardNumber: number,
  report: AcceptanceGateReportLike | null,
  stale: boolean,
): AcceptanceGateItem {
  if (!report) {
    return { code: 'acceptance_missing', storyboard_number: storyboardNumber, message: `第 ${storyboardNumber} 镜还没有生成后验收。` }
  }
  if (stale) {
    return { code: 'acceptance_stale', storyboard_number: storyboardNumber, message: `第 ${storyboardNumber} 镜的验收报告已过期（视频已重生成），需重跑验收。` }
  }
  if (report.verdict === 'fail') {
    const failed = report.checks.filter(check => check.verdict === 'fail').map(check => check.label)
    return {
      code: 'acceptance_failed',
      storyboard_number: storyboardNumber,
      message: `第 ${storyboardNumber} 镜生成后验收未通过${failed.length ? `（${failed.join('、')}）` : ''}。`,
    }
  }
  return { code: 'acceptance_warn', storyboard_number: storyboardNumber, message: `第 ${storyboardNumber} 镜生成后验收有警告。` }
}
