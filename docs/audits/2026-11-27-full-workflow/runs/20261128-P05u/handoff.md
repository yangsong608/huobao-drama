# P05u 批次交接：隔离 ready 工单实机状态复核

## 需求与范围

按单一事实来源要求，确认当前隔离 UI、crew API 和 SQLite 工单状态相互一致。该批次只做服务身份、数据库副本和工单只读核验；不创建工单、不运行摄影、不生成图片、不审核、不采用。

## 事实来源与约束

- API `5679` 的 `%TEMP%/huobao-p05n-isolated/runtime.json` 指定 `dataDir` 为 `C:\Users\Administrator\AppData\Local\Temp\huobao-p05n-isolated`，PID 为 20048；数据库及 WAL/SHM 位于该目录。
- 前端服务 PID 22612 运行 Nuxt dev；浏览器使用 `localhost:3014`。UI 代理读取同一隔离 API。
- 旧服务 `5689/PID 20448` 未触碰。未向真实供应商、付费模型或外部服务发送请求。
- workspace/static 子目录缺失；不执行任何可能写入项目、派发任务或操作媒体的命令。API 请求限定 GET。

## 只读验证

- `GET /api/v1/dramas`：单一隔离项目“隔离工单验证”，集 1 包含明确标记的本地 UI 验证文本；不是正式剧本内容。
- `GET /api/v1/episodes/1/storyboards`：仅分镜 #1，空镜、钟表铺、状态 pending、首帧为空。
- `GET /api/v1/storyboards/1/crew-works` 及 `GET /api/v1/crew-works/1`：工单 #1 `ready`、revision 0、attempt 0/1，指纹版本 v2。
- `GET /api/v1/crew-works/1/readiness`：摄影和场记 readiness 均 ready，能力检查通过；同镜输入额度 0/3，金额预算未配置。
- `GET /api/v1/crew-works/1/events`：空事件列表。
- 浏览器实际工作台截图可见隔离项目/集、视频制作分镜 #1、工单 ready/v0、岗位能力检查、尝试与交付数；未触发任何工单操作。

## 截图证据

- `evidence/01-isolated-ready-crew.jpg`：实际隔离 UI 运行态工作台截图，1280×720，115,445 字节，SHA-256 `B647EA24035E1D8776CF4F3E03D41C0AD8EE684975BB476ACDBCD5FE9DD43936`；归档文件重新计算哈希一致。
- 截图证明 UI 投影与隔离 API 的 ready 工单状态一致，不证明摄影执行、签审、采用、真实供应商可用性/内容质量或恢复语义。

## 偏离与状态

- 真实状态跃迁和图像链未执行：隔离 workspace/static 目录缺失，且 readiness 显示存在真实模型配置。为避免在没有明确受控 stub/执行器隔离时误触可能计费请求，本批保持只读。此为环境与授权门禁，不推断供应商不可用，也不是已验证真实生成阻断。
- 浏览器首次打开落在 AI 剧本页，随后导航至视频制作工作台；无工单命令被触发。
- 本批只读 API 与 UI 截图核对通过；P05/P06 和整体计划未关闭。

## 下一步

先按备份/路径清单证明恢复隔离 workspace/static 的来源和内容，然后使用确定性受控执行器验证摄影、图片候选、审核、退回、重新提交和采用。现有持久队列仅承载 automation/dub，不能视为 crew worker；异步执行必须沿用 `sys_task` 与 `crew_work` 的权威事实及启动恢复语义。
