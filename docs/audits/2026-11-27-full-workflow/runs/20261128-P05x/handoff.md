# P05x：摄影队列任务中心对齐与坏任务隔离

## 需求、参考与约束

承接 P05w，按详细实施计划 C2/P05 的任务权威和恢复要求处理持久摄影队列。sys_task 是任务状态来源，crew_works 是工单状态来源，前端仅投影。保留现有其他 queued 任务语义、预算限制和视频状态范围；不建立第二套队列。

## 实施及方法

- 集任务中心 tasks_active 纳入 stage=crew_photography、status=queued；其他 queued 不改变计数语义。
- 前端活动数回退计算采用同一条件。视频 pending/failed 仍仅来自 type=video，摄影文本队列不污染逐镜视频状态。
- 按集清理回归覆盖 queued 摄影任务保留及重复清理返回零。
- 摄影领取隔离无效 JSON/工单 ID：任务失败，关联 queued 工单失败并递增版本；后续正常任务仍可领取。坏任务不调用执行器、不释放已预占额度。
- 真实摄影执行器在模型调用前重新验证输入指纹，并在异步读取后重新核对工单归属；入队期间变化拒绝派发。
- 图片完成后输入过期：候选归档，当前 running 工单收敛 expired；重复回调保持版本不变，不自动采用。
- 重启恢复保留 completed/failed/cancelled 任务终态，不能将已下载图片任务改写为 submission_unknown。工单先进入 submission_unknown，再按下述本地图片恢复逻辑核对。

### 同批复查后的追加修复

- 新增 recoverCompletedCrewImages，启动时在标记中断后重放本地 completed 图片的候选登记。只读取本地已完成来源，不请求模型；回归覆盖重复恢复不重复登记，正常工单进入 awaiting_visual_review。来源或文件验证失败保留 submission_unknown 并记录错误。
- 新增 CrewInputReadConflict，将编译期间数据库变化与永久输入错误区分；结果回调最多重读三次，持续读取冲突向调用方抛出，不直接设置 expired。执行器对持续冲突仍会记录 failed；尚缺生成结果的持久待重放存储，不能声称持续竞争下交付零损失。
- 最终后端专项由 34 项增至 35 项，35/35 通过。最终 backend pnpm run typecheck 复验通过。

## 验证与结果

- 后端 crew-profiles、episode-task-center、episode-generation-tasks-clear：最终 34/34，通过。覆盖真实 worker/执行器零供应商派发、过期图片归档收敛、重启终态保护。新增坏任务夹具先后因缺集标题、缺负面合同、同工单一次额度受限失败；补全必填项，并用另一镜头的正常工单验证后续推进，未放宽生产门禁。
- 前端 task-center-queued-runtime、episode-task-center-structure、opening-crew-status：14/14，通过。运行时用例执行真实 composable，验证 queued 活动数、普通 queued 排除、视频集合隔离、终态归零和失败消息。
- backend pnpm run typecheck：通过。
- 相关已跟踪文件 git diff --check：通过，仅 CRLF 提示。
- 截图 evidence/01-baseline-empty-task-center.jpg：实际浏览器 3014 隔离任务中心空态，SHA-256 40E3102E4896854052B389343648E2A2BB54185C4B72871DFF10C0B171AA1DBA。已目视检查；只证明空态布局，不证明 queued 新链路运行。

## 偏离与未验收

- 5679/PID 20048、3014/PID 22612、5689/PID 20448 保留。未结束旧服务、绕过 Nuxt 锁或对旧副本执行命令。
- 本批缺 queued 状态实机截图，不关闭 UI 队列验收；需要新隔离实例加载当前代码并执行正常入口。
- 没有真实供应商调用，不能声称供应商不可用。测试中的供应商失败是受控 stub。
- Qoder DeepSeek-Flash 仅获 Read/Glob/Grep，任务见 qoder-task.md，运行目录 C:/Users/Administrator/.codex/qoder-runs/20261128T070703Z-745a7424。exit_code=0、is_error=false、permission_denials=[]、stderr为空。报告明确观察到复查期间源码变化，因此不当作冻结版本的独立复验。派发前过期、图片归档未收敛、重启终态改写已核实并修复；重启完成图片重放与读取冲突误判永久过期仍未完成。超时/多实例/图片取消复活为待核实风险。
- P05/P06 与完整计划尚未完成；真实图片/独立审核/采用、视频内容、声音、双集与安装候选仍须分项验收。

### 剩余项修订

Qoder 初始结论按追加修复后的结果更新：本批已实现本地 completed 图片恢复并验证零供应商调用；尚缺实际进程重启 UI 截图、文件缺失/持续竞争恢复和最终安装版验证。读取冲突已与永久过期区分，但持续竞争后的交付保全仍未完成。
