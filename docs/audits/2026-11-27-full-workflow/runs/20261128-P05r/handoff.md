# P05r 批次交接：工单状态投影与刷新并发语义

## 需求与描述

承接 P05q。长任务轮询期间可能同时发生定时 quiet GET、页面可见恢复、用户手动刷新或镜头切换。所有读取应单飞、只合并一次后续读取；若其中有显式用户刷新，排队读取不得降为 quiet，否则错误提示会丢失。命令异常恢复提示必须等待权威 GET 完成。真实服务端 GET 投影还需与工单事务状态及迟到回调归档保持一致。

## 参考与约束

- 修复计划 P05 状态转换、scope、expectedRevision、取消/过期只归档要求；R05/R07/R09。
- 单一事实来源为 crewWorks 状态/revision、sysTask 任务和 crewWorkEvents；UI 状态是投影。
- 不将供应商/付费任务用于轮询压力测试；不向运行态隔离库发摄影、生图、审核、采用命令；不触碰旧服务 `5689/PID 20448`。
- UI 受控 fixture 截图仅证明轮询渲染；不能冒充真实后端跃迁或 AI 交付。

## 方法与实现

- `OpeningCrewWork.vue` 对 `load()` 执行单飞；并发调用排入一次后续 GET，调用方等待该读取 settle。队列内只要有一项非 quiet 请求，合并读取就保持非 quiet，确保刷新指示和错误语义不丢失。
- 切镜/卸载使旧序列响应失效；卸载时释放排队等待者。watch、可见性和定时器后台入口消费 rejection；quiet 读取失败沿用停止轮询和手动刷新恢复。
- 前端运行期测试覆盖延迟 GET 的合并/等待、排队错误拒绝、显式刷新不被 quiet 轮询降级。
- 后端隔离 SQLite + Hono 路由测试读取 list/detail/events，验证 `ready -> running -> awaiting_media` 投影、`running -> cancelled` 后晚到首次构图仅登记 `archived_composition`，不改变 cancelled 工单事实。

## 验证结果

- `frontend node --test tests/opening-crew-status.test.mjs`：7/7 通过。
- `backend pnpm exec tsx --test tests/crew-profiles.test.ts`：20/20 通过（新增 GET 投影/晚到归档用例）。
- `backend pnpm exec tsc --noEmit`：通过，无诊断。
- `frontend NUXT_IGNORE_LOCK=1 pnpm exec nuxi generate`：通过；有既有重复导入、chunk size 与 Nitro 外部依赖警告。
- `git diff --check`（本批目标文件）：通过。
- 前端全量 `node --test tests/*.test.mjs`：922/924。失败 1：`refactor-budget-guard.test.mjs`，`episode.vue` 9451 行，高于冻结上限 9438 共 13 行；未调整门槛、未做无关大抽取。失败 2：`tablet-acceptance.test.mjs` 把当前 `.output/public/index.html` 当成旧 P0 构建结构审计，发现预取重路由块 `/_nuxt/BaJMIxlA.js`；该项在构建后单独重跑仍失败，属于现有构建/预取门槛不匹配，未修改测试来放行。

## 截图、运行态与偏离

- `evidence/01-controlled-running.jpg`：Playwright API stub 返回工单 #1 `running / v1`；SHA-256 `E87E2021B0A34B32F48506A306BDB44546A33B50F7EBF29CBA8668B5511C0CA3`。
- `evidence/02-controlled-awaiting-media.jpg`：2.5 秒轮询后 stub 返回 `awaiting_media / v2`；SHA-256 `70FDC0F2EBA7C5224F7B7F95CBFB61F3865294B516B8C7E2C1A001A88CD6C583`。
- Playwright 对所有非 GET 请求直接 abort；非工单 GET 放行，工单 list/readiness/events 用 fixture 回答。截图复核通过。此受控变化证明前端轮询可以把服务端型快照投影到 UI，不证明隔离 API 的真实跨状态跃迁，也不证明真实供应商行为。
- 真实隔离 API 只读状态仍为 P05q 记录的工单 #1 `ready`、双岗位 readiness ready、额度 0/3、events 为空。本批没有改变该数据库。
- P05n 临时运行目录配置的 `workspace` 与 `static` 子目录缺失；由于本批没有运行该库的摄影/媒体动作，不擅自创建，也不影响 SQLite/Hono 路由测试夹具。其对完整 UI/媒体链的影响仍需核验。
- 未调用真实付费供应商；视觉/内容质量、真实数据库跨状态页面轮询、页面隐藏/恢复实测、重启后真实环境对账仍未测。P05/P06/整链不关闭。

## 后续唯一动作

先拆解并修复全量回归两个未通过门槛（episode 页面预算超 13 行；旧预取审计对当前产物过期），保持截图和本 handoff；之后在完整隔离 workspace/media 环境进行非收费、可控执行器与真实后端同页状态追踪，再评估供应商恢复协议。不得用受控 UI 截图关闭这些未测项。
