# P05z：已完成图片的读取冲突恢复

## 需求与约束

承接详细修复计划 C2/P05 和 P05y。已下载且 completed 的图片不能因候选登记时的暂时读取冲突被误标生成失败；本地恢复不重发供应商。继续使用 sys_task 的本地图片路径和不可变候选事件，不另建图片队列。

## 实施

- generation 两种图片完成路径在 CrewInputReadConflict 时保留 completed 和本地文件，发出刷新事件后结束，避免进入外层 failTask。
- recoverCompletedCrewImages 扫描 running/submission_unknown 工单，仅处理绑定的 completed 图片，并跳过已有候选事件。单个失败不阻断其他工单。
- worker 在摄影领取前恢复已完成图片，失败项目记录警告。
- 新回归覆盖持续读取冲突、无需重启恢复、缺失文件与成功工单共存、重复恢复不重复登记、零供应商调用。

## 验证

- 后端 crew-profiles / episode-task-center / episode-generation-tasks-clear：37/37 通过。
- 后端 pnpm run typecheck：通过。
- generation.ts diff-check 通过，仅 CRLF 提示。
- verify-image-recovery.mts：全新 TEMP/huobao-p05z-isolated，独立数据库、workspace/static；模拟冲突后图片任务 completed，恢复1项，失败0项，重复恢复0项，networkCalls=0，工单 awaiting_visual_review。

## 截图与偏离

- 5692 独立 Hono 服务先后 PID24512/25992，均为本批建立并在验证后停止。旧服务未操作。
- 使用现有 frontend/.output/public，部分未挂载只读 API 返回空列表；不是完整应用 index 启动验证。图片为320x180绿色测试夹具，不是生产媒体或内容合格证据。
- 页面状态读取显示“待画面审核 v2”，但截图01右栏工单在滚动区域下方，不证明状态行；截图02可见“运行画面审核”控件，但状态行已滚出画面。精确状态行截图仍未补齐，不能把可见控件当作具体状态值证明。
- evidence/01-controlled-image-awaiting-review.jpg SHA256 B59A8ABCEBA7286D53916C981E488EFECE8AD5DC249B9E0AD1CA2A1E5738A5B4。
- evidence/02-recovered-work-visible.jpg SHA256 A8904640EF7FCA392CF4A5E17E34D41C9BCDE232C3FB5641DA3C7A866A260A84。
- 生产图片下载/base64到读取冲突的完整适配器集成尚未覆盖；本批对回调和恢复作直接运行验证。没有真实供应商请求或不可用性结论。审核结果回执、完整当前前端构建、实际崩溃重启、媒体内容及双集安装版仍待实施。
