import {
  assertWorkflowActionEnabled,
  finishWorkflowRecoveryRun,
  workflowRecoveryRun,
  type WorkflowAction,
  type WorkflowRecoveryRun,
} from './episode-workflow-state.js'
import { runWorkflowRecoveryAction } from './automation.js'

const USER_ONLY_ACTIONS = new Set([
  'source.save',
  'source.restart',
  'storyboard.confirm',
])

function workflowAction(state: Awaited<ReturnType<typeof assertWorkflowActionEnabled>>, actionId: string) {
  return Object.values(state.nodes)
    .flatMap(node => [
      ...node.actions,
      ...(node.substages || []).flatMap(stage => stage.actions),
    ])
    .find((item): item is WorkflowAction => item.id === actionId) || null
}

/**
 * Starts one state-machine recovery from the current authoritative input.
 * The caller may only select an exposed action ID. Versions, prompts, role
 * identity and input hashes are always recomputed on the server.
 */
export async function recoverEpisodeWorkflowAction(episodeId: number, actionId: string) {
  if (!/^[a-z][a-z0-9_.-]{2,120}$/i.test(String(actionId || ''))) {
    throw new Error('恢复动作无效')
  }
  if (USER_ONLY_ACTIONS.has(actionId)) {
    throw new Error('该动作只能由用户在当前页面完成，不能进入 AI 自动恢复')
  }

  const state = await assertWorkflowActionEnabled(episodeId, actionId)
  const actionRow = workflowAction(state, actionId)
  if (!actionRow) throw new Error(`当前状态没有动作：${actionId}`)

  const run = workflowRecoveryRun(episodeId, actionId, actionRow.inputFingerprint)
  void (async () => {
    try {
      await runWorkflowRecoveryAction(episodeId, actionId)
      finishWorkflowRecoveryRun(episodeId, run.id, 'succeeded')
    } catch (error) {
      finishWorkflowRecoveryRun(
        episodeId,
        run.id,
        'failed',
        error instanceof Error ? error.message.slice(0, 1000) : String(error).slice(0, 1000),
      )
    }
  })()

  return {
    accepted: true,
    run,
    action: actionRow,
    state,
  }
}

export function isWorkflowRecoveryRunActive(run: WorkflowRecoveryRun | null | undefined) {
  return run?.status === 'running'
}
