# P07i：删除旧镜头前保护跨段声音端点

需求：单段重拆保全其它段声音，延续 P07h 仅存活端点检查的边界。源码确认 finalizeScopedSegmentSplit 先物理删除旧镜头，再进入声音阶段，跨段 cue 的目标端点会先消失。新增合并事务内预检查：按最新声音计划、存活非 staging 镜头 ID 映射范围；线索同时覆盖待替换旧镜头与保留镜头时，在任何删除前拒绝，并指明线索和段键。

方法与约束：不自动改绑旧音频到新镜头，不按旧显示编号猜测新身份。完全位于目标段内的线索不触发本门禁；现有正常单段合并测试继续通过。本批未修改 DDL、UI 或模型调用。

验证：storyboard-v3-segment.test.ts 新增旧端点+staging草稿+跨段配乐矩阵；调用合并被拒绝，episodes/storyboards/storyboardCharacters/storyboardProps/storyboardLines/soundPlans/soundCues/storyboardPipelineJobs 八表逐行不变。相关专项 4/4、后端全量 2179/2179、typecheck、相关 diff-check 通过。

完整 index 隔离复验：sound-commit-runtime.mts，TEMP/huobao-p05am-JDDq3E、5694/PID30544。旧镜头2、草稿6，合并拒绝，八表 counts=2/5/0/0/0/2/4/1 全行不变；runtime.log 留证。01-old-shots-preserved.png/ui-ax.txt 显示原3镜，staging未进入当前列表。截图不是UI异常反馈证据；背景pending任务等待投影来自受控夹具，非实际模型执行。隔离进程已停止，前端沿用yWjWxp，无外部模型/付费请求。

偏离与未完成：本批证明直接合并调用事务拒绝时旧镜头与草稿均保留；未证明外层管线捕获异常后不清理 staging。历史已缺端点的cue迁移、跨界自动分割/重绑定、用户处理冲突入口、非空人工资产/台词保护及全岗快照仍待完善。整体计划未完成。
