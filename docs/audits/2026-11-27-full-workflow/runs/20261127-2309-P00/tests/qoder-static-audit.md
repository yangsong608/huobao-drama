# P00/C0 只读调用链审计报告

**方法声明**：本次仅使用 Read/Glob/Grep 静态阅读源码，未启动服务、未调用任何模型或第三方接口、未写入任何文件。下文所有结论均为**静态源码推断（[静态]）**，**无任何运行时证据**。本报告不主张任何问题已修复，只记录当前代码事实与风险。

---

## A. 路径 1：用户操作 → Director D0/D1 草稿

### A1 调用图（每一步标注证据类型）

| # | 环节 | 位置 | 证据 |
|---|---|---|---|
| 1 | 前端按钮 | `episode.vue:290-292`（D0）、`692-696`（D1） | [静态] |
| 2 | 入口函数 | `openDirectorPreview` `episode.vue:5511`、`loadDirectorPreview` `:5466` | [静态] |
| 3 | 生成草稿 | `generateDirectorPlan` `episode.vue:5550-5584`；硬编码中文 prompt `:5564-5566`；`runAgent('director_planner', prompt, …, {requireTool:'save_director_plan'})` `:5584` | [静态] |
| 4 | Agent 客户端 | `useAgent.ts:25-73` → `POST /agent/${type}/chat`（message/drama_id/episode_id/model/config_id） | [静态] |
| 5 | 前端成功判定 | `useAgent.ts:39` 调用 `hasAgentToolCall(data, requireTool)` | [静态] |
| 6 | 成功判定实现 | `utils/agent-save.js:5-12`：只匹配 `data.toolCalls[].toolName`，**不校验 toolResults**；仅 `saveScript` 特判 `saveMode` | [静态] |
| 7 | 路由 | `routes/agent.ts:261-461` `POST /:type/chat`；`mastra.getAgent` `:287`；`script_rewriter` 需已批准 D0 `:309-315`；`buildAgentRequestContext` `:324`；`agent.generate` `:348-357`（maxSteps 20/1）；响应 `toolCalls/toolResults/saved/saveMode` `:443-451` | [静态] |
| 8 | Agent 注册/模型 | `agents/index.ts`：registry `:490-503`、`buildInstructions` `:524-553`、`buildModel` `:557-564`、`getModel` `:444-488`（workspace prompt frontmatter + text config，thinking-off/max_tokens 补丁）；`DEFAULT_PROMPTS.director_planner` `:69-86` | [静态] |
| 9 | 工具 | `tools/director-plan-tools.ts`：`readDirectorSource` `:20-101`；`saveDirectorPlan` `:103-143` → `captureDirectorPlanContext` 后 `createDirectorPlan`（`createdBy: 'director_planner'`） | [静态] |
| 10 | 上下文捕获 | `services/director-plan-context.ts:19-43`：skill hash、knowledge version、asset versions | [静态] |
| 11 | 领域服务 | `services/director-plan.ts:801-912` `createDirectorPlan`：强制 `context.skills.hash`+`knowledge.version`；写 source hash/snapshot；D1 要求已批准且非 stale 的 D0；autofix+validate；**`version = latest+1` 在事务外计算**；插入 draft 行 | [静态] |
| 12 | 校验/批准 | `validateDirectorPlan` `:434-622`；`approveDirectorPlan` `:1266-1313`（supersede 旧 approved，拒 stale/errors，warnings 需 note）；`getApprovedDirectorPlan` `:778-791`（stale 返回 null） | [静态] |
| 13 | 持久化记录 | `storyboardV2Plans`（stage `preproduction`/`production`、status `draft/approved/superseded`、`plan_hash`、source 快照） | [静态] |
| 14 | 路由层 | `routes/storyboardV2.ts:62-91` `POST /director-plans`（`captureDirectorPlanContextForEpisode` + `createDirectorPlan`）；approve/patch/revise/sketches/derive/restore/repair 同文件 | [静态] |
| 15 | 下游消费 | `storyboard-plan-document.ts:372` 取 `getApprovedDirectorPlan('production')`；`storyboard-v3-production.ts:175-177` 要求已批准 D1；`doBreakdown` `episode.vue:5696` 先 `requireDirectorGate('production')` 再 `pipelineChainAPI.createRun` | [静态] |

### A2 路径 1 关键问题

- **M1 假成功（前端判据弱）**：`agent-save.js:5-12` 仅看 `toolCalls` 名称。`saveDirectorPlan` 失败时返回 `{error}` 对象（`director-plan-tools.ts:103-143`），但调用名仍在 `toolCalls` 中 → 前端可能显示"已保存"而数据库中无草稿。需同时校验 `toolResults`/`saved`。
- **M2 版本竞态**：`createDirectorPlan` 的 `version = latest+1` 在事务外读取（`director-plan.ts:801-912`），并发保存可产生重复 version 或覆盖。
- **M3 指令未纳入版本**：`captureDirectorPlanContext`（`director-plan-context.ts:19-43`）只捕获 skill hash + knowledge version，**不捕获实际生效的 workspace prompt/instruction 文本**；而 prompt 文件是运行时可改的（见 F 节）。同一 `plan_hash` 可能对应不同指令。
- **M4 硬编码内容（路径 1）**：`episode.vue:5564-5566` 的 D0/D1 提示词为写死中文，不随剧种/语言切换。

---

## B. 路径 2：generateSelectedShotFirstFrame（首帧 → 成片）

### B1 调用图

| # | 环节 | 位置 | 证据 |
|---|---|---|---|
| 1 | 前端入口 | `episode.vue:6210-6238` `generateSelectedShotFirstFrame` | [静态] |
| 2 | 契约读取（断裂点） | `:6215` `const contract = sb.contract_json \|\| sb.contractJson \|\| {}`；`:6216` 回退硬编码 `'陆昭'`；`:6228` 硬编码 prompt（"rifle is lowered… creature on the upper slope"）；refs 取自 scene/characters/props | [静态] |
| 3 | Wan3 首帧策略 | `getFirstFrameImageForGeneration` `:6173-6177`：Wan3 返回 `''` | [静态] |
| 4 | API 客户端 | `useFrameAssets.js:220-238` `generateShotFirstFrame` → `taskAPI.generate({type:'image', frame_type:'composed', size:'1920x1080', reference_images})`；`taskAPI.generate` = `useApi.ts:1583` `POST /tasks` | [静态] |
| 5 | 路由 | `routes/tasks.ts:153-447` `POST /`：type image/video、视频去重/失败守卫、gate、config 选择、adapter 校验、style/visual 注入；`generateImage` `:399-411` / `generateVideo` `:412-437` | [静态] |
| 6 | 领域服务 | `generation.ts:128-178` `generateImage` → `createTask` `:348`（`sysTask` insert `:366`，status `processing`）→ `runBackground(id, processTask)` `:381` | [静态] |
| 7 | 任务执行/适配器 | `processTask` `:394` → `runTask`；图片 adapter 调用 `:521-544`；`adapters/registry.ts` `getImageAdapter` | [静态]（实际外部请求无运行时证据） |
| 8 | 完成回写 | `handleImageComplete` `:682-694`、base64 `:696-707` → `writeBackImageAssets` `:727-751`，**默认写 `composedImage`** `:733` | [静态] |
| 9 | 帧登记 | `useFrameAssets.js:239-255` `registerGeneratedShotFrame` → `frameAssetAPI.registerGenerated`（`routes/storyboardFrameAssets.ts:37`）→ `registerGeneratedFirstFrameAsset` `services/storyboard-frame-assets.ts:146-202`：**只读 `storyboard.composedImage`**，复用同一 (episode, storyboard, category) 行，硬编码 `mimeType:'image/jpeg'`、`format:'jpeg'`，无 source-task/fingerprint/幂等 | [静态] |
| 10 | 显式采用 | `registerGeneratedShotFrame` 继续调用 `setFirstFrame`（路由 `storyboardFrameAssets.ts:61-79`）→ `setStoryboardFirstFrame` `:204-225` 写 `firstFrameImage`，**无 expectedRevision，不失效 preflight/L2/L3** | [静态] |
| 11 | 视频提交 | `useVideoGeneration.js:562-601` `buildVideoGenerationParams`：有显式 `firstFrameImage` 才带 `first_frame_url`；Wan3 强制 `''`（当参考图）；`duration` 最小 6；`:659-699` `genVid` → `taskAPI.generate({type:'video'})` | [静态] |

### B2 路径 2 关键问题

- **N1 缺失契约链路（最严重）**：`sb.contract_json` / `contractJson` 在 schema 与后端中**不存在**；真实契约在 `routes/storyboards.ts:148-152` `GET /:id/contract`，字段为 `screen_left/screen_right/action_start/action_end`（`storyboard-contract.ts:373-410`），且 `generateSelectedShotFirstFrame` **从未请求该接口** → 契约恒为空，回退到硬编码 `'陆昭'` 与固定镜头描述（`episode.vue:6216/6228`）。首帧可能与本镜实际构图不符。
- **N2 无"显式采用"环节**：生成完成即写入 `firstFrameImage`（第 9-10 步），没有 candidate→adopt 的独立状态，用户无法拒绝一次不合格的首帧而不污染帧资产；`setStoryboardFirstFrame` 也无 revision 校验与下游失效（preflight/L2/L3 仍在）。
- **N3 帧资产互相覆盖（F02）**：`registerGeneratedFirstFrameAsset` 仅依据 `composedImage`、且每个 (episode, storyboard, category) 复用一个行；`extractLastFrameAsset` `:65-144` 也复用之，尾帧与生成首帧会互相改写（含在 URL 变化时改写 `firstFrameImage`）。
- **N4 硬编码媒体元数据**：`mimeType:'image/jpeg'`、`format:'jpeg'`（`storyboard-frame-assets.ts:146-202`）对所有图片来源强行假定 JPEG。
- **N5 Wan3 语义漂移**：采用的首帧在 Wan3 下被强制从 `first_frame_url` 移除（`useVideoGeneration.js:562-601`、`episode.vue:6173-6177`），首帧降级为参考图，成片与用户"采用"的意图不一致。
- **N6 图片任务无持久恢复**：`runBackground` 为进程内异步（`generation.ts:381`），`resumeInterruptedTasks` `:1219-1229` **只恢复视频**，图片一律标 `failed/interrupted`；`queue-worker.ts` 只领 `resource:'episode'`（`:43`），只处理 `automation`/`dub`（`:59/:86`），图片/视频**不进入** `pipeline_jobs`，因此崩溃后首帧生成不可重试。
- **N7 前端恢复缺口**：`onMounted` `episode.vue:6334` 只恢复拆分任务/视频批次，不恢复正在生成的首帧图片任务，刷新后 UI 可能永久等待。
- **N8 其他硬编码**：`useFrameAssets.js:220-238` 固定 `frame_type:'composed'`、`size:'1920x1080'`；`episode.vue:6228` 固定英文提示词。

---

## C. 启动恢复任务清单（隔离启动前需知晓）

| 启动钩子 | 位置 | 作用 |
|---|---|---|
| `resumeInterruptedTasks()` | `index.ts:218` → `generation.ts:1219` | 仅恢复视频；图片标失败 |
| `markInterrupted*` 系列 | `index.ts:219-233` | 各子系统中断标记 |
| `recoverInterruptedVideoSwapRuns` | `index.ts`（同上段） | 视频替换运行恢复 |
| `startQueueWorker()` | `index.ts:292` → `queue-worker.ts:25` | 调用 `markOrphanedJobs()`（`job-queue.ts:170`）把 `running` 的 `pipeline_jobs` 重新排队；2s tick（`:29`，注释仍写 3s） |
| `resumeVideoBatches` + `startVideoBatchWorker` | `index.ts:294-295` | 视频批次恢复 |
| `recoverStaleJobs` | `job-queue.ts:141` | 心跳超时重排 |
| 前端 `onMounted` 恢复 | `episode.vue:6334` | 拆分任务 / 视频批次 |

隔离启动注意：`pipeline_jobs` 中 `running` 会在启动时被重排重跑，**同一 SQLite 文件被两个实例打开会重复执行**。

## D. 隔离启动相关可变路径

| 环境变量/路径 | 来源 | 说明 |
|---|---|---|
| `SQLITE_PATH` | `db/index.ts:21` | 缺省仓内 `data/huobao.sqlite3`；必须隔离 |
| `HUOBAO_DATA_DIR` / `STORAGE_PATH` | `utils/paths.ts:18-23` | 派生 DATA_ROOT/STORAGE_ROOT |
| `WORKSPACE_PATH` | `agents/skills.ts:20-22` | 缺省 `backend/workspace`；skills 与 `knowledge/index.json`（`knowledge.ts:268-269`）为运行时可变 |
| `FRONTEND_DIST` / `HOST` / `PORT` | `index.ts` 启动段 | 隔离端口（建议 127.0.0.1） |
| `runtime.json` | `runtime-descriptor.ts:25-45` | 写入 DATA_ROOT，隔离后需核对 |
| MySQL 自动导入 | `db/mysql-import.ts` | 设置 `MYSQL_AUTO_IMPORT=false` 关闭；条件为显式 MySQL + 空库 + 无标记 |
| Desktop 注入 | `desktop/src/main.ts:209-232` | 注入上述 env 并以 data 目录为 cwd fork |

> workspace 下 prompt/skills 是运行时可变文件，而 D0/D1 上下文只记录 skill hash + knowledge version（M3），隔离启动时若复制了不同 workspace 内容，`plan_hash` 无法反映差异。

---

## E. 结论（均为静态推断，未修复任何问题）

- 路径 1 主链完整可静态贯通，但存在**前端假成功判据（M1）**、**版本竞态（M2）**、**指令版本缺失（M3）**。
- 路径 2 存在**明确断裂**：契约字段 `contract_json` 不存在导致回退硬编码（N1），以及**无独立采纳态**（N2）、**帧资产复用覆盖**（N3）、**图片任务不可恢复**（N6）。
- 以上均需运行时验证（隔离启动 + 抓取 `/agent/director_planner/chat`、`/tasks`、`/storyboards/:id/contract` 的实际请求/响应与 DB 行）才能确认影响面；本报告不提供该证据。
