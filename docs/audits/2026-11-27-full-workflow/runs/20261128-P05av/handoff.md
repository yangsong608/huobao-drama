# P05av：场记单请求约束与任务模型字段对齐

## 需求及实施

一次岗位任务必须能追溯实际模型，不能在未登记新尝试的情况下隐含增加请求。新增VisionCallOptions.singleRequest；场记审核显式启用。该模式既不因模型文本JSON解析失败再调用，也不因max_tokens兼容参数拒绝自动重发。其他视觉调用保留现有默认兼容行为。

reserveVisualReview创建任务时将configId/provider/model写入sys_task列，与已冻结params使用同一解析结果。仅新任务写入，不用当前配置回填历史任务。

## 验证及留证

- 后端全量2162/2162、岗位专项33/33、typecheck及修改文件diff-check通过，日志归档本目录。新增专项分别模拟非法JSON和max_tokens参数400拒绝，singleRequest下都只调用一次；已有场记503专项验证任务列与冻结params一致。
- 完整index隔离TEMP/huobao-p05am-uPFVJB，5694/PID30120，队列任务8由周期worker领取；受控非法JSON仅输出controlledVisualCalls:1，工单失败v15。未调用真实供应商，进程已停止且会话回收。
- verify-runtime.mts只读确认任务provider=openai、model=gpt-4o、config_id=1，与params一致；摄影2/3、任务8项、事件10项不变，没有新增签审。runtime-results.json已留存。
- 实际截图01-single-request-failed-v15.jpg显示失败v15和保留额度，SHA256 43434B853FF2F5FF6CAD9A34A82C3A109407F6675FA03FBF28138DE61BE7FCDE。前端无修改，复用P05as源码构建rdPeNQ。

## 偏离及未完成

任务元数据对齐由数据库验证，当前失败页面未展示全部任务模型列。singleRequest不提供替代参数选择UI；需要max_completion_tokens的模型将明确失败，后续应在能力/配置中确定参数协议。场记自身总尝试预算及失败定向重试尚未完成，当前UI仍展示摄影重跑，需按责任节点修复。摄影Agent的SDK重试、网络不确定性与任务模型快照仍待审计。人工核对UI、全岗迁移、真实双集、声音导出和安装验收均未关闭。
