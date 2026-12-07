/**
 * 动作门禁的纯代数：把「输入合同是否就绪」与「此刻是否被占用」分开。
 *
 * 这是流程能自洽推进的前提：
 * - 一个动作正在执行时，它必须还能创建自己的子任务、写自己的产物；
 * - 如果子操作也按「可发起（enabled）」判定，动作会把自己锁死
 *   （视频动作运行中去建视频任务 → 被自己的门禁 409 拒绝）。
 *
 * 所以：
 * - ready   = 输入依据齐备，子操作据此放行；
 * - enabled = ready 且节点空闲，只有动作入口（页面恢复/整集自动化）据此判定。
 *
 * 本模块不依赖数据库，便于直接回归。
 */
import type { WorkflowAction } from './episode-workflow-state.js'

export const WORKFLOW_BUSY_REASON = '当前步骤正在执行，请等待完成后再操作'

export function withOccupancy(actions: WorkflowAction[], idle: boolean): WorkflowAction[] {
  if (idle) return actions
  return actions.map(item => item.ready
    ? { ...item, enabled: false, busy: true, reason: WORKFLOW_BUSY_REASON }
    : { ...item, enabled: false, busy: false })
}

/**
 * 按动作判定占用：只有「自己这个子阶段正在执行」的动作才被锁。
 *
 * 节点级判定（withOccupancy）会把同一节点下互不依赖的子阶段一起锁死：
 * 视频出片（videos）用的是已定稿提示词，生成提示词（video_prompts）是给还没定稿的镜用的，
 * 两者没有共享状态，却因为同属 storyboard 节点被一起禁用——出片验收期间
 * 用户点「AI 生成」毫无反应（ep14 第三镜）。
 *
 * 子操作仍按 ready 放行（见 assertWorkflowActionReady），并发安全由各服务自己的幂等保证。
 */
export function withSubstageOccupancy(
  actions: WorkflowAction[],
  isBusy: (action: WorkflowAction) => boolean,
): WorkflowAction[] {
  return actions.map(item => {
    if (!isBusy(item)) return item
    return item.ready
      ? { ...item, enabled: false, busy: true, reason: WORKFLOW_BUSY_REASON }
      : { ...item, enabled: false, busy: false }
  })
}
