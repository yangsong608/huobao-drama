# P05ak：同工单退回修订与版本对照

## 需求与修复

依据计划第175/499/501行与专业剧组首个演示要求：退回后的摄影需要收到旧构图及具体意见，同工单保留新旧交付，并受总尝试预算限制。发现默认包maxAttempts=1且重新摄影只收到原始合同。

新捕获的摄影工作包默认maxAttempts=3（首轮加两次返修），已有发布版及工单预算不迁移。退回领取事务验证审核/对象/构图属于本工单与当前输入，将reviewEventId、targetEventId、compositionEventId、previousComposition、checks冻结进任务revisionContext。执行器实际请求带该上下文及保留未受影响构图的要求。重复领取和跨工单范围三次门禁保留。readiness返回有效剩余次数；页面耗尽禁用按钮，退回按钮明确为按意见修订。版本对照从事件读取两版构图与退回依据。

## 验证

- 后端最终全量2158/2158，前端最终全量928/928，0失败/跳过；backend-full.log、frontend-tests.log。后端typecheck通过。
- 增强退回专项：冻结审核依据和旧构图、实际摄影请求包含两者、重复入队拒绝、两版不可变交付均保留，次数变为2。现有跨工单三次额度测试仍通过。
- 最终独立Nuxt构建tmp/p05ab-build-Q5IzaL/output/public成功，build.log。
- 受控完整index运行：full-ui-runtime.mts新增AUDIT_REVISION模式；SQLite副本TEMP/huobao-p05ai-q3gQ8b。夹具先创建A版构图并文字退回，明确将该测试工单预算设3，未改已有发布包。页面点击修订→周期worker交付B→生成图片/实际适配器回调→独立视觉审核→显式采用，同工单2从rejected v4到adopted v12、reservedAttempts=2。
- 首次运行PID10688使用中间构建yg6zvc，验证按钮全链；随后PID28260重启同库并使用最终Q5IzaL构建，页面展开版本对照及读取采用状态。两个本批进程均已停止。
- 01-revision-comparison.jpg显示A版钟摆摆动、B版钟摆静止及退回依据，SHA256 B6F6A015C26D4999B2C301AEDD44BA96F2ED7AEFED903BF0E13436A544B3BC97。
- 04-adopted-status.jpg显示已采用v12、尝试2/3，SHA256 3DEAF0E2E0ED597D0C8EA5244251AAF5599ED9D39DAFB947B94342BC8C6738F0。02/03仅中间滚动截图，不作为完整状态证据。

## 偏离检查

本批是用户点击返修，不是自动两轮返修调度。只有构图文字退回→修订路径实机验证；图片视觉退回的关联解析已实现但尚无独立实机负例。图片为纯色PNG、审核为全通过替身，不作内容合格结论。既有maxAttempts=1发布包仍按原预算耗尽，需设置中明确发布新预算；本批没有静默升级用户预算。

新增对照为两版原文及审核依据，不是逐字符差异高亮。图片责任节点单独返修、用户人工锁、自动返修/成本预占、未知提交人工核对仍待实施。P05/P06不关闭，真实供应商、双集、声音导出和安装版未验收。
