# P07j：跨段声音依赖暂停及可恢复草稿

需求：P07i 外层异常清理缺口。原 finalize 异常均 rollback staging，任务 failed/scopeRolledBack，迫使重新拆分；且 runRepairStage 已把阶段写成 sound，若只保留草稿而不重置阶段，续跑会跳过合并。

实现：定义 SegmentSoundDependencyConflict。合并抛出此类型时，外层保留 staging、不标记 scopeRolledBack，任务 interrupted、stage=repair、soundStatus=none，并持久化具体错误。其它异常沿用既有回滚规则。复用既有继续修补/校验入口，无前端代码改动。

验证：扩展 storyboard-v3-segment.test.ts；通过真实 runStoryboardPipelineJob 触发冲突，任务暂停于 repair，旧镜头/声音及 staging 全行不变，修补/声音执行器调用均0。resume 保持 repair；测试中明确删除冲突cue后续跑完成合并，已校验镜头不重跑repair，sound执行一次，旧目标被替换、草稿成为pending，segmentCommitted=true。删除cue仅为隔离测试解除依赖，非产品端用户流程或历史审核保全方案。专项3/3、后端全量2179/2179、typecheck、相关diff-check通过。

完整index：dependency-pause-runtime.mts，TEMP/huobao-p05am-ZzAY7d、5694/PID7260；实际外层管线暂停，calls=0，旧镜头/声音/草稿保留。runtime.log留证。脚本首次因docs目录解析drizzle-orm失败，启动前退出；改用backend的createRequire解析后成功。最终进程已停止，无外部模型/付费请求。

01-dependency-paused.png/ui-ax.txt 实际显示跨段线索#4、S02、旧镜头尚未替换和继续修补/校验入口。界面骨架2/2包含基础夹具旧骨架+新增草稿骨架，并非本批真实生成2镜。截图沿用yWjWxp构建；UI按钮未点击，正向解除依赖恢复由专项执行器验证。

偏离检查：本批把已知依赖冲突变成可恢复暂停，不扩大其它异常恢复语义。用户如何安全编辑/分割/停用跨段cue、历史缺端点迁移、重启恢复暂停草稿及真实双集/声音交付仍待完成；未宣称整链完成。
