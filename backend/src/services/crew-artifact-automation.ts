/**
 * Retired compatibility entry point.
 *
 * Storyboard/video-prompt repair must be performed by the formal plan,
 * specialist-submission and video-prompt revision commands. This service must
 * never write storyboards or prompts directly.
 */
export async function reviewAndRepairEpisodeShots(
  _episodeId: number,
  _onlyStoryboardId?: number,
  _assignedReview?: unknown,
): Promise<never> {
  const error = new Error('旧美术/分镜生成时补派与提示词直写已退役；请使用正式计划镜专业定稿和视频提示修订') as Error & { code: string }
  error.code = 'GONE'
  throw error
}
