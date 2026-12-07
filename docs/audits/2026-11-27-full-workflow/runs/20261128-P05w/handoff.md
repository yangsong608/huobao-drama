# P05w 批次交接：摄影构图持久队列首段

## 需求和描述

将摄影构图文本步骤从同步 HTTP 等待改为 `sys_task` 持久排队，由应用启动的 crew worker 领取执行；保持 `crew_works` 作为当前状态权威、`sys_task` 作为任务权威、`crew_work_events` 作为不可变交付历史。图片生成、文字审核与视觉审核不属于本批 worker 范围。

## 参考与约束

- 按计划 C2：外部执行前先持久登记工单、尝试和输入版本；未知提交不自动重发；取消后晚到结果只能归档。
- 不新增第二套内存队列；worker 仅从数据库读取 `stage=crew_photography,status=queued`。
- 不调用真实/付费供应商；不触碰旧服务 `5689`；不对隔离服务执行摄影入口写请求。
- 不终止持有 Nuxt dev lock 的隔离服务 PID 22612，不绕过锁覆盖构建产物。

## 实施

- `reserveCrewAttempt` 增加 queued 预占模式，事务内预占尝试、创建 queued `sys_task`、更新工单为 queued。
- 新增 `claimNextCrewPhotographyTask()`，事务性领取并将 task 置 processing、work 置 running；不匹配/过期的排队任务会被取消。
- 新增 `crew-worker.ts` 单并发调度，只领取摄影文本任务；应用启动时启动 worker。重启时旧 running 仍收敛为 submission_unknown，queued 可继续领取，避免未知外部提交盲目重发。
- 摄影完成回调接受 reserved/processing 任务状态，取消/失效结果仍归档；摄影按钮路由现在只登记队列并立即返回 work/task/status/revision。
- 工作台把 queued 显示为“排队中”并纳入现有可见页面轮询；视觉审核仍同步执行，保留其冻结图片字节语义，待后续实现可靠图片快照存储后再迁移。

## 验证

- `backend/tests/crew-profiles.test.ts`：23/23 通过，新增队列任务唯一领取、processing 任务完成结算、取消 queued 后 worker 不领取、正常路由入队并返回、注入 stub worker 只执行一次。
- 后端 `pnpm run typecheck`：通过。
- 前端 `opening-crew-status` 与 `refactor-budget-guard`：12/12 通过。
- 变更文件 `git diff --check`：通过，仅有 `backend/src/index.ts` CRLF 转换提示。
- `pnpm exec nuxi generate`：未运行成功；已有 Nuxt dev server `PID 22612` 持有 `.nuxt` 构建锁。没有结束服务或绕过锁。
- 本次没有真实供应商/模型请求。worker 受控测试注入 stub；供应商不可用性未探测。

## 截图和偏离

- `evidence/01-isolated-ready-workbench-full.png`：隔离页面只读整页截图，119,233 字节，SHA-256 `119c85b459ef078458e34def0277e68cc1c8f8af24e25bfc5d1dab33e7af30b1`。它证明隔离工作台可见，不证明新代码已由 5679 进程加载、queued 实机状态、摄影执行或供应商结果。
- 当前 5679/3014 进程早于本批代码，不能重启或热更新其服务进行写路径验证；P05w 没有 queued 状态 UI 实机截图，本批截图仅为基线/布局证据，不计队列 UI 通过。
- 服务端实际 worker 入口尚未在本地重新启动的隔离进程中验证；没有明确阻断真实供应商的证据。

## 后续

- 重新启动时先建立并确认独立 SQLite 与 workspace/static 目录的完整副本，确认 AI 配置不会向真实服务派发；然后用受控执行器/网络拦截在 UI 正常入口实测 queued→running→awaiting_media、取消、失败和重启未知提交，并归档每个状态截图。
- 视觉审核需先持久化审核输入媒体快照/字节引用，再异步化，不能依赖内存 buffer。
- P05/P06 与整链计划继续 active；尚未验收图片候选、独立视觉审核、退回、采用、下游视频及双集交付。
