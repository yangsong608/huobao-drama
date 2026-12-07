/**
 * 分镜流水线共享互斥集合（计划点2 自 storyboard-pipeline.ts 拆出）
 *
 * runningJobs：同一管线任务单飞，不并发重入（runStoryboardPipelineJob 入口去重）。
 * optimizingEpisodes：同一剧集的拆分 / 单镜优化 / 跳镜 / 重跑声音互斥。
 * V3 落镜命令的进程内单飞锁。
 */
export const runningJobs = new Set<number>()
export const optimizingEpisodes = new Set<number>()
/** 创建/收尾拆分任务期间按集互斥；覆盖“检查活动任务 → 等待 V3/声音 → 写库”的 await 间隙。 */
export const splittingEpisodes = new Set<number>()
