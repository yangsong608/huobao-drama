# P05v 批次交接：crew 异步执行与恢复合同复核

## 需求与范围
承接 P05u。核对摄影构图与场记视觉审核是否已具备任务中心可见的异步生命周期、受控执行器入口及重启后安全恢复能力。本批为只读代码/界面调查，没有修改应用代码，没有触发工单写操作或模型请求。

## 单一事实来源与约束
- `crew_works` 是工单当前状态、revision 和 activeTaskId 的权威来源；`sys_task` 是执行任务来源；`crew_work_events` 是不可变交付、审核和采用历史。三者需事务对齐，不得另建内存队列状态取代。
- 不调用真实/付费供应商；不触碰旧服务 `5689`；不在无法确认隔离数据库和 storage/workspace 路径时执行 UI 写操作。
- 仅查看隔离页面，没有点击创建、执行、取消、审核、采用或媒体操作。

## 当前合同发现
- `/crew-works/:id/photography` 同步 await `runCrewPhotography`；方法领取尝试后直接调用 Mastra，HTTP 请求生命周期包含模型调用。
- `/crew-works/:id/visual-review` 同步 await `executeVisualReview`；先读取并冻结候选字节、创建 `sys_task(status=reserved)` 和切换工单状态，再在请求内调用视觉模型。
- 这两类 `sys_task` 没有统一的 pending/queued/running/terminal 更新路径，也不由现有 `pipeline_jobs` worker 领取。`queue-worker.ts` 只消费 automation/dub，不能当作 crew worker。
- `markInterruptedCrewWorks()` 将运行中的摄影、构图审核、视觉审核统一标为 `submission_unknown`，但没有更新 task 的错误字段或提供该状态下的人工对账/恢复动作。构图/审核成功路径又要求 task 仍为 `reserved`，取消后任务晚到结果只能归档；异步改造必须保留并测试这些语义。
- 异常路径仅在 task 仍为 `reserved` 时记 `failed`；如果供应商已接单但响应丢失，不能盲目重发。
- 没有可注入执行器的 crew worker/队列合同测试；现有 crew 测试主要覆盖同步领域状态和启动中断状态。

## 界面复核与证据
- 只读观察 `http://localhost:3014/drama/1/episode/1`：页面显示“隔离工单验证”，分镜 1 视频制作工作台。当前视口下首帧工单区域仅部分露出，不能证明运行态可操作或新状态文案。
- 浏览器截图返回到会话，但缓冲在切换工具后重置，未能归档。根目录没有可导入的 `playwright` 包（`Cannot find package 'playwright'`）。因此不把本轮当作可交付截图证据，也不标 UI 验收通过。
- 最近可核验存档为 P05u `evidence/01-isolated-ready-crew.jpg`，SHA-256 `B647EA24035E1D8776CF4F3E03D41C0AD8EE684975BB476ACDBCD5FE9DD43936`；只证明当时 ready/v0 只读投影。

## 偏离、结论与后续
- P05v 完成合同调查，不包含实现；P05/P06 与全流程均未关闭。
- 截图留证偏离：本轮实机图未落盘，不满足每批截图归档门槛；不能挪用 P05u 截图冒充本批状态。后续恢复截图归档后补拍可见工单组件。
- 下一批先定义并测试可注入 crew 执行器与持久任务生命周期，涵盖重复领取、启动恢复、取消、未知提交和迟到回调；使用确定性 stub，确保测试不访问外网。之后再核验隔离副本及 storage/workspace 路径，做 UI 写路径实测并归档截图。
- 首屏 Network/CDP 性能项仍未验；真实供应商没有被探测，不能标为供应商阻断或不可用。
