# P05ac：视觉审核持久队列

依据详细计划 P05/P06 的任务登记、取消、恢复和正常入口要求。视觉审核端点先保存 sys_task queued 再返回；现有 worker 事务领取 processing，复用审核执行器，不新增第二套任务存储。工单在排队与执行期间均显示 reviewing_visual。

执行前重新核对任务所属项目/集/镜头、冻结岗位/输入、候选事件和图片字节；图片转换后再次检查取消状态。queued 审核重启保留待领取，已执行结果未知仍进入 submission_unknown，不自动重复外发。审核回执恢复仍沿用 P05aa 规则。任务中心后端计数和前端回退计数纳入审核 queued，普通视频 queued 不受影响。

## 验证

- 后端 crew-profiles / episode-task-center / episode-generation-tasks-clear：37/37。
- 新覆盖路由返回 queued 时未调用模型、陈旧重复提交409、queued重启不改未知状态、worker执行一次后再tick不领取、排队取消后不执行。
- 前端全量928/928，frontend-full.log。旧摄影专用结构断言已扩展为双阶段，并通过实际 composable runtime 检查两类queued均计活动、普通queued视频不计活动。
- 当前源码独立Nuxt生成成功：build.log；产物 tmp/p05ab-build-gUy8g4/output/public，未动原开发构建锁。
- 后端类型检查通过；本批相关业务文件 diff-check通过（仅CRLF提示）。
- 隔离SQLite backup副本 TEMP/huobao-p05ac-fsu2sx，独立workspace/static；5693/PID25708，验证后停止。正常UI点击运行画面审核，真实路由入队；/audit/tick 手动调用真实worker和执行器，受控模型响应1次后signed，再tick worked=false且调用数仍1。

## 截图、偏离及下一步

- evidence/01-review-queued.jpg：画面审核中v3；截图只证明工单审核中，具体queued由端点和持久任务测试证明。SHA256 581002ECA8B12B15C3B8E4F70B9648F0A1581F7AFED42989EF3077E233EA18EB。
- evidence/02-worker-review-signed.jpg：已签审v4与回执/画面通过；下方采用按钮未完整框入，不将其计为采用动作证据。SHA256 D926C614135A0C74AF6359054AE8C9BC3E606B276190CA54C816ECA42511F7D4。
- 使用纯色图片、全pass受控响应；没有真实网络供应商请求，没有内容合格或供应商故障结论。networkCalls=1指模型替身调用1次。
- 本次worker由测试端点手动tick，尚非完整index周期worker及实际进程崩溃验证。摄影优先领取可能导致持续摄影流下审核延迟，尚需调度验证；坏参数隔离、派发前过期与审核任务中心清理还需加强专项证据。P05/P06未关闭。
