# P05o 批次交接：签审后显式采用首帧

## 需求

已通过独立场记视觉审核的首帧候选，必须由用户显式采用后才写入分镜当前首帧。采用操作须同时检查工单 revision、分镜当前首帧 URL 和首帧 revision；任何并发变化返回冲突，不得静默覆盖。非 `signed` 状态不得采用。

## 实施与单一事实来源

- `POST /crew-works/:id/adopt` 只委托给 `adoptCrewMedia` 事务服务；路由把工单状态冲突映射 409 `CREW_WORK_CHANGED`，分镜首帧并发冲突映射 409 `FIRST_FRAME_CHANGED`。
- `OpeningCrewWork.vue` 仅在 `signed` 显示“采用通过的首帧”，提交当前工单 revision 与父页面传入的当前首帧 URL/revision。
- `episode.vue` 是分镜首帧 UI 投影的所有者，收到采用结果后同时更新 snake_case 与 camelCase 字段，避免局部画面与后续请求不一致。
- 候选/审核/采用事实留在 crew work 事件与工单状态；分镜的当前首帧只在采用事务成功后更新。没有新增第二套候选真相。

## 验证

- `backend/tests/crew-profiles.test.ts` 19/19：受控图片候选绑定、受控视觉审核、经 Hono route POST 采用成功、当前首帧 URL/revision 更新、工单转 adopted；重复旧 revision 请求返回 409；非签审工单采用被拒绝。
- `backend pnpm exec tsc --noEmit`：通过，无诊断。
- `frontend node --test tests/opening-crew-status.test.mjs`：3/3，覆盖只有 `signed` 状态提供显式采用、并发版本字段进入请求负载。
- P05n/P05o 共用归档实机截图 `../20261128-P05n/evidence/01-opening-crew-visible.jpg`；图中是 ready 工单与摄影入口，不是 signed 状态。没有为了截图改造或伪装真实工单状态。

## 偏离、约束与待验证

- API 成功/冲突来自测试内的隔离数据库与受控 fetch，不是浏览器点击，也不是真实视觉供应商签审。真实供应商可用性、价格/配额、内容质量和真实剧集交付均未验证。
- 当前隔离 UI 的工单 #1 为 ready，故 `signed` 才出现的按钮不能在实机页面触发；截图仅作为当前工单区域和执行入口的 UI 证据，不得作为签审采用按钮的正向 UI 证据。
- 旧服务 5689/PID 20448 未触碰；没有连接正式数据库或真实供应商。

## 结论与下一步

P05o 服务路由、事务调用合同、并发冲突与前端结构合同通过；签审状态真实 UI 操作留待具备可追溯的受控 fixture 后验证。下一批先核实摄影/视觉审核的长任务是否阻塞请求、前端是否依赖同步返回及刷新/轮询如何收敛，再完善异步状态一致性。不得把 P05o 描述为 P05 或 P06 完成。
