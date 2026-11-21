/**
 * 分镜流水线共享互斥集合（计划点2 自 storyboard-pipeline.ts 拆出）
 *
 * runningJobs：同一管线任务单飞，不并发重入（runStoryboardPipelineJob 入口去重）。
 * optimizingEpisodes：同一剧集的拆分 / 单镜优化 / 跳镜 / 重跑声音互斥。
 * 仅由主文件（控制面）与 pipeline-shot-ops 取用；Set 语义与拆分前逐字节一致。
 */
export const runningJobs = new Set<number>()
export const optimizingEpisodes = new Set<number>()
