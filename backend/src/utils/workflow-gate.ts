import type { Context } from 'hono'
import {
  assertWorkflowActionEnabled,
  assertWorkflowActionReady,
  isWorkflowActionBlockedError,
} from '../services/episode-workflow-state.js'

/**
 * 所有剧集主链写入口共用的门禁。
 *
 * 通过时返回 null；业务状态不允许时直接返回 409，调用方不得再把该错误降级成 400。
 */
export async function workflowGate(
  c: Context,
  episodeId: number,
  actionId: string,
): Promise<Response | null> {
  try {
    await assertWorkflowActionEnabled(episodeId, actionId)
    return null
  } catch (error) {
    if (!isWorkflowActionBlockedError(error)) throw error
    return c.json({
      code: 409,
      error_code: error.code,
      message: error.message,
      data: { action_id: actionId },
    }, 409)
  }
}

/**
 * 只校验输入合同是否就绪，不看节点是否正在执行。
 *
 * 用于“动作的产物本身就是这段工作”的写入口：例如拼接导出必须在全部镜头视频就绪后
 * 就能用，不能被它自己所在节点的执行状态拦住。
 */
export async function workflowGateReady(
  c: Context,
  episodeId: number,
  actionId: string,
): Promise<Response | null> {
  try {
    await assertWorkflowActionReady(episodeId, actionId)
    return null
  } catch (error) {
    if (!isWorkflowActionBlockedError(error)) throw error
    return c.json({
      code: 409,
      error_code: error.code,
      message: error.message,
      data: { action_id: actionId },
    }, 409)
  }
}
