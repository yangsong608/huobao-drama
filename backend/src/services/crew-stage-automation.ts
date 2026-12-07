/**
 * Compatibility surface for read-only production snapshots.
 *
 * The former three-round review/repair loop was retired by the V3 single
 * cutover. Production writes now go through the formal domain commands in
 * production-contracts.ts, crew-script-automation.ts and the plan/prompt
 * services. Keeping the old loop callable would create a second writer.
 */
export {
  crewStageArtifact,
  crewStageContract,
  crewStageInput,
} from './crew-stage-input.js'

function retired(): never {
  const error = new Error('旧通用岗位三轮回修与动态补写已退役；请使用对应正式领域命令') as Error & { code: string }
  error.code = 'GONE'
  throw error
}

export async function dispatchCrewStage(_episodeId: number, _stage: string, _producer: string): Promise<never> {
  return retired()
}

export async function reviewAndRepairCrewStage(
  _episodeId: number,
  _stage: string,
  _producer: string,
  _requestContext?: unknown,
  _assignedIssues?: unknown,
  _assetTarget?: { kind: string; id: number },
): Promise<never> {
  return retired()
}

export async function resumePendingCrewReviews(_episodeId: number, _assertRunning?: () => void): Promise<never> {
  return retired()
}
