# P05n 批次交接：摄影构图执行与开场图片任务绑定

## 需求与依据

承接 P05m，摄影岗位必须消费工单冻结的岗位发布版与文本模型配置，生成符合结构合同的构图交付；开场图片任务必须从同一冻结工单取得构图、prompt、参考素材与图片配置，且任务与工单状态原子绑定。供应商失败时任务与工单应收敛失败；成功图片只能登记为候选，不能自动审核或采用。依据修复计划 P05/P06、专业剧组实施交接及前序 P05k-P05m 状态约束。

## 实施与单一事实来源

- `backend/src/services/crew-execution.ts` 实现 `runCrewPhotography` 与 `generateCrewOpeningImage`。
- 摄影执行从工单冻结的摄影 profile 与文本配置运行 `mastra.getAgent('photography')`，解析结构化 JSON 后登记构图事件；异常路径收敛任务与工单状态。
- 开场图片只消费当前工单构图、冻结 prompt/参考素材及发布版图片配置。冻结图片配置不可用时拒绝执行，不回退到活动配置。
- `generation.ts` 支持工单绑定参数；创建图片 task 与工单 `running/activeTaskId/revision` 在同一数据库事务中绑定。失败回调仅在 task 仍为该工单 active task 且状态为 running 时收敛。
- `crewWorks.ts` 增加摄影与开场图片 routes；`OpeningCrewWork.vue` 增加显式入口。图片完成仍只登记候选，不自动采用。

## 验证

- 后端 `pnpm exec tsx --test tests/crew-profiles.test.ts`：19/19 通过，覆盖冻结岗位/模型、结构化构图、冻结图片配置、受控供应商 503 失败收敛及不自动采用。
- 后端 `pnpm exec tsc --noEmit`：通过，无诊断。
- 前端 `node --test tests/opening-crew-status.test.mjs`：3/3 通过；当前包含 P05o 显式采用入口合同断言。
- 前端 `NUXT_IGNORE_LOCK=1 pnpm exec nuxi generate`：通过；有重复导入与 chunk 大小警告。
- 全仓 `git diff --check` 有两个无关的既有尾随空白：`shared/novel-studio/dsh-plugin/lib/server/data-schema.js:248`、`engine.js:985`。未改动这两处；本批定向检查通过。
- 隔离服务为 `127.0.0.1:5679` 与 `localhost:3014`，SQLite 位于 `%TEMP%\\huobao-p05n-isolated\\db.sqlite3`。没有调用真实供应商；自动化用 `.invalid` 与受控 fetch。

## UI 验证与偏离

- 初次打开隔离 episode 时显示“尚未准备就绪 / 请先完成剧本编写”；确认隔离种子缺 `script_content`，不是产品门禁错误。只对临时数据库 episode 1 写入明确标记的本地验证文本后，页面正常挂载。
- `evidence/01-opening-crew-visible.jpg` 是实际浏览器截图并已复核，可见分镜 #01、待领取工单 #1、摄影/场记能力读数和摄影执行入口。截图仅证明 UI 挂载与入口可见；按钮未点击。
- 旧服务 `5689/PID 20448` 未触碰。没有证明真实供应商可用性、配额、图片质量或部署环境；这批不涉及真实付费调用。

## 状态与下一步

P05n 的代码、自动化合同验证、隔离 UI 和截图留证通过；这只是子批，不代表 P05/P06 或整体计划完成。继续检查异步长任务/轮询语义，并实机验证签审状态下显式采用入口，再推进 P06-P10。每批分别记录受控测试、隔离 UI、真实供应商、内容与安装版验证。
