# P05aa：视觉审核回执保全与本地恢复

## 需求、参考与约束

依据详细修复实施验证计划 P05/C2 的不可变交付、独立审核、重启与迟到结果规则，承接 P05y/P05z。审核供应商报告已经返回时，读取竞争不得丢失报告；恢复必须重新验证冻结输入、任务归属、图片事件与实际字节。取消结果只归档。沿用 crew_work_events/sys_task，不新增第二套事实来源。

## 实施方法

- recordVisualReview 先验证任务/岗位版本/输入/项目集镜头来源，持久化不可变 visual_review_received，再检查输入新鲜度。重复相同回执幂等，不同内容拒绝。
- executeVisualReview 遇到已保存回执的 CrewInputReadConflict 保留任务，交给 worker 恢复。
- worker 周期调用 recoverReceivedVisualReviews，本地重放报告；只有正常保留的 reviewing_visual/reserved 或显式恢复的 submission_unknown 才可推进工单。取消状态不复活。
- 每次恢复重查候选图片字节和输入指纹，失效报告归档，工单 expired。已结算事件跳过，单项失败隔离。
- 前端事件映射补充“画面审核结果已保存，待状态核对”。

## 验证

- 后端 crew-profiles、episode-task-center、episode-generation-tasks-clear：37/37。日志 backend-tests.log。
- 前端 opening-crew-status、task-center-queued-runtime：8/8。日志 frontend-tests.log。
- 后端 npm run typecheck：通过，日志 typecheck.log。四个本批修改文件 diff-check 通过。
- 扩充真实服务测试：漏审拒绝；冲突后保留回执/任务；不同回执拒绝；图片更换后恢复归档并 expired；模拟重启后本地恢复 signed；取消后恢复只归档；重复恢复0项；网络调用0次。
- 第一次新增测试触发了同镜输入3次额度保护。将恢复用例分配到独立镜头后通过，未放宽业务配额。
- isolated-server.mts 使用 SQLite backup API 从 P05z 夹具建立独立 TEMP/huobao-p05aa-dCSeiJ，复制独立 workspace/static。PID25824、端口5693；冲突→markInterruptedCrewWorks→本地恢复1项→重复0项→signed，networkCalls=0。不是操作系统进程崩溃演练。

## 截图与偏离检查

- evidence/01-recovered-visual-signed.jpg 可见“#1 · 已签审 · v5”、图片候选、回执、画面通过及“采用通过的首帧”入口。未执行采用。
- SHA256：1EAAE70314C90C3B0A1E977841ECA0797314533B85DE849F1AAC027798BFA819。
- 使用既有 frontend/.output/public；截图仍显示原始 visual_review_received，不能证明当前源码新增中文映射已构建生效。
- 审核报告为受控协议夹具，图片是纯色测试图片。signed 仅为恢复协议状态，不是实际画面内容合格或真实 AI 独立签审的证据。
- 隔离 Hono 只挂载所需路由，其他只读 API 返回空列表；不是完整应用 index 启动验收。
- 没有真实供应商请求，因此没有供应商可用或不可用的结论。视觉审核仍同步 HTTP；完整当前构建、实际崩溃重启、真实内容、双集声音/成片与安装候选仍待继续，P05/P06 保持未关闭。
