# P07u / 第111批：分段提交的输入指纹保护

需求 R02/R07/P07：旧任务ID/目标仍存在不代表内容没变。新增 storyboard-scope-fingerprint 服务，在标准分段任务 scope 及 V3 scope 保存 expectedFingerprint，提交SQLite事务内重新计算，不一致抛 SegmentDependencyConflict。目标行、活动台词、角色/道具绑定、活动资产、集原文与剧本参与SHA256；完整行JSON排序保证复合键关系查询顺序稳定。空目标仍含剧本指纹。当前包括审计字段，采取保守拒绝策略。

专项21/21、typecheck通过。新增用例依次更改目标字段、台词、角色绑定、道具绑定、资产、剧本，每次检查旧token失效、提交拒绝、七表不变；外集新增不影响token。六轮双集交替提交helper同步使用指纹，正例与旧任务重放回归通过。

完整index version-pause-runtime.mts 先运行带指纹的六轮服务提交，再新建repair任务/validated草稿；采集scope后修改目标title。实际runStoryboardPipelineJob停在interrupted/repair，错误明确较新版本，五表逐行不变、repair/sound执行器0调用。version-conflict.png/AX来自实际视频制作页面，显示暂停原因和#2000校验草稿。TEMP/huobao-p05am-ID9iRI、5694/PID23756已停止，前端沿用LzLTGS。非真实模型或媒体生成，无付费调用。

全量初次2189通过，但mix-render after hook清理tone.wav再次遇Windows EBUSY，整轮2190项中1失败，失败日志保留；最终重跑2189/2189通过，backend-tests.log已归档。未修改混音实现或清理规则。不以业务项通过替代整轮通过。

偏离及剩余：旧scope缺token时兼容旧流程，不能宣称历史任务受完整版本保护。标准scope在目标选择后采集，V3在计划生成后采集，V3计划生成期间上游版本仍可能漂移；本批没有实际V3异步故障注入。V3异常仍按原catch回滚staging并failed，不与标准暂停保留合同混为一谈。fingerprint包含更新时间/生成状态导致保守暂停，尚未细分真实依赖。目标外前镜参考、批准D1/计划版本及其它外部依赖不在token内，非全链CAS。字段恢复为相同值可能得到同token，非单调revision。冲突不提供重新确认并重建scope的UI，本批不允许自动更新token后强行续跑。真实供应商、全岗发布、声音导出及安装候选继续未完成。
