# P05y：摄影构图交付回执保全与受控隔离验证

## 需求和参考

承接 P05x 读取持续冲突可能丢失已生成构图的问题。依据详细修复计划 C2 的持久登记、未知提交不得盲目重发、取消晚到结果归档原则。范围仅摄影构图文本，沿用 sys_task、crew_works 和不可变 crew_work_events，不增加媒体队列。

## 方法与实现

- recordCrewComposition 先校验任务归属及输出协议，再事务保存 composition_received 不可变事件，之后执行异步输入检查与状态结算。
- 同任务重复回执必须逐字段内容一致；不同交付拒绝覆盖。
- 新增本地回执重放方法，worker 调度先检查未结算回执。已结算事件跳过；未知提交只有恢复入口能够结算，普通晚到回调保持归档规则。
- 恢复扫描及领取使用单次调度保护，异步读取超过轮询周期时不会并发启动第二轮扫描。最终该改动后 crew 专项27/27复验通过。
- 执行器遇到已保存回执的 CrewInputReadConflict 不将工单误标 failed；后续周期从本地结果结算，不重复供应商调用。
- 前端新增回执中文显示。截图使用旧构建，尚未验证这条文案。

## 验证

- 后端 crew-profiles、episode-task-center、episode-generation-tasks-clear 最终 36/36 通过。
- 新测试验证持续读取冲突后回执已保存、调用中断标记后本地恢复、零供应商重发、重复恢复不重复登记、取消回执只归档。
- 前端 opening-crew-status 与 task-center-queued-runtime：8/8 通过。
- 后端类型检查与相关文件 diff-check 通过。
- 最初专项 25/27：一个断言未计新增回执，另一项检测出普通未知提交晚到结果错误结算；已修复恢复入口权限边界并复验 27/27，再综合 36/36。

## 隔离实例和截图

- 创建全新 TEMP/huobao-p05y-isolated，独立 SQLite、workspace 副本与 static 目录。沿用 P05n seed，未复制生产数据库或密钥。
- isolated-server.mts 使用当前源码路由与真实 worker/执行器、独立 Hono 5691/PID 27244；没有加载应用 index.ts。后台 worker 不自动启动，通过本地 audit/tick 显式调度。
- fetch 全局替换为受控文本响应，无网络透传。providerCalls 指受控适配器调用数，不是真实供应商调用。
- 页面正常“运行摄影构图”按钮产生 queued 任务。截图 01 显示共1条/进行中1/排队中，清空禁用。身份接口确认 root/PID/providerCalls=0。
- 手动 audit/tick 调用真实摄影执行器，worked=true、受控调用数1；数据库工单 awaiting_media v3，回执与构图结算两条事件。
- 页面刷新显示等待媒体，截图02已落盘并目视核对。验证后停止本批 PID 27244；旧5679/5689/3014服务未操作。
- evidence/01-controlled-queued-task-center.jpg SHA256 195DE8B781ECD9D3DEBE8245328E537C92B7BCE09BF7AF638C1F20F993F60124。
- evidence/02-controlled-awaiting-media.jpg SHA256 0A98927BAD036CB1AA44B9ACAAD9A68D502D8025FE27FE61253BC28965120AAF。

## 偏离与后续

- 前端使用现有 frontend/.output/public；显示 queued 原始工单状态和 composition_received 原始事件名，证明与源码构建不一致。任务中心排队标签和后端活动统计已在受控实例验证；当前前端构建和新增中文标签尚未实机验收。
- 验证服务器仅挂载相关路由，其余只读 API 返回空列表，出现拆分方式回退提示；不能作为全工作台功能验收。
- 截图为真实浏览器消费受控后端的结果，未改写浏览器响应或 DOM。不是供应商、图片、视觉审核、内容质量或完整生产启动验收。
- 重启恢复通过调用恢复函数和中断标记测试，尚未覆盖实际进程崩溃/重启、磁盘写失败、持续竞争下图片/审核交付保全。
- 仍需检查 worker 恢复扫描成本与调度并发、明确失败日志和恢复任务的用户投影。P05/P06及整链计划未完成。
