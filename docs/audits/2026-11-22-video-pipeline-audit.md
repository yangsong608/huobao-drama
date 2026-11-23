# 短剧单集制作全链路审计：待完成清单和 AI 执行计划

## 需求说明

本任务审查的是**短剧项目中的单集创作与制作全流程**。用户提出的目标为：

1. 核查剧本/分镜生成流程，以及导演预演流程是否正确。
2. 核查导演调度、画面调度、镜头调度是否正确生成并正确展示。
3. 核查剧情、动作、对白、人物、场景之间的一致性与连贯性。
4. 按电影/电视剧镜头语言核查同一场戏内不同镜头角度及其切换设计。
5. 核查打斗、比赛、比拼等动作戏的特效镜头和多镜头覆盖。
6. 核查台词、背景声音、环境声音的设计与衔接。
7. 核查 AI 剧本页和制作页的 UI 布局与样式。
8. 核查短剧剪辑/配音工作台的功能和页面。
9. 核查短剧视频生成全流程能否有机衔接，并评估生成结果在场景、人物、对白、声音、动作连续性及导演多镜头切换上的一致性。

本文把上述目标拆成可由其他 AI 执行的待办、依赖顺序和验收条件。审计需要判断现有实现能否支持这些目标；除非有真实成片和人工视听证据，不把“保证一致性/连续性”写成已实现的绝对保证。

- 审计日期：2026-11-22
- 范围：短剧单集内的原始剧本/AI 剧本、资产与分镜制作、D0/D1 导演预演、V3 五层计划与落镜、逐镜视频提示词/生成/验收、配音混音、剪辑与导出。核心入口是 `/drama/:id/episode/:episodeNumber`，剪辑入口是其 `/edit` 子路由。
- 非目标：`/videos/:id` 是独立视频换人项目页，不是短剧单集制作页，不纳入本次功能审计；仅在必要时用于确认入口边界，不以它的页面或截图证明短剧全流程可用。
- 目的：交给另一个 AI 按依赖次序完成检查和修复。本文是实施任务书；检查框只有在执行者完成代码、测试和证据核对后才能勾选。
- 基线说明：本次审计时工作区在 `main` 上存在大量与导演、分镜、生成和页面有关的已修改文件及新增文件。执行者必须先保存并审阅任务开始时的 `git status`/diff，将该快照作为输入基线；不得覆盖或回滚用户工作。报告中的实现描述对应审计当时的工作区，不等同于已提交、已发布或已通过实际模型成片验证。

## 结论

短剧单集工作台已具有剧本、D0/D1 计划及审批、V3 五层分镜计划、逐镜视频生成与验收、配音时间轴、剪辑工程和导出等部件。当前工作区代码与对应测试已修复若干关键合同问题，但“部件存在”不等于“短剧全流程已打通”。2026-11-23 独立复核确认 P0-1..5 与 P1 已标注的部分完成主干成立；复核发现的 P0-1 打包边界回归已修复，并通过隔离目录构建验收。剩余风险集中在剧作因果与 stale 传播、同场多镜头选择及动作覆盖、跨镜状态连续性、音频内容人工验收、各短剧阶段页面之间的交接，以及素材内容变化如何使混音/剪辑/导出失效。

因此，不能仅以“页面有 D0/D1”“计划门禁通过”或“FFmpeg 导出成功”断言生成片已保证人物、场景、动作、对白、声音和镜头切换连续。需要按下列 P0→P1→P2 阶段建立统一合同、确定性门禁和代表性端到端测试；之后才能由人工检查真实模型成片的电影语言和视听质量。

## 审计依据与边界

- 代码：短剧剧集工作台 `frontend/app/views/drama/episode.vue`、`frontend/app/components/episode/*`、`frontend/app/components/DirectorShotBoard.vue`、`frontend/app/components/episode/DirectorPreviewDialog.vue`、`frontend/app/views/drama/edit.vue`、`frontend/app/components/edit/*`；后端 `director-plan*`、`storyboard-plan-document.ts`、`storyboard-v3-production.ts`、`director-shot-map.ts`、`director-shot-hints.ts`、`storyboard-generation-gate.ts`、`storyboard-acceptance.ts`、`generation.ts`、`video-slice-plan.ts`、`ffmpeg-merge.ts`、`dubbing.ts`、`timeline.ts`、`edit-*` 和音频混合模块。
- 路由和 UI 文案、独立五层计划/导演计划/剪辑配音设计文档、对应自动化测试。
- 隔离浏览器样例：虚构短剧“短剧工作台隔离样例”，检查 `/drama/1/episode/1` 的 AI 剧本场景，数据位于 `/tmp/huobao-video-audit-20261122`。在 390、1024、1440px 视口检查了结构与横向溢出；本轮仅审查剧本页，不代表已审查 D0/D1 弹窗、视频制作、配音、剪辑与导出工作区。截图：[`01-short-drama-script-390.png`](2026-11-22-video-pipeline/evidence/01-short-drama-script-390.png)、[`02-short-drama-script-1024.png`](2026-11-22-video-pipeline/evidence/02-short-drama-script-1024.png)、[`03-short-drama-script-1440.png`](2026-11-22-video-pipeline/evidence/03-short-drama-script-1440.png)。
- 验证记录：前端全量测试的最新记录为 822/822 通过；后端记录包括多轮定向测试及全量 TypeScript 测试通过，最终 P0-4 收尾针对 `director-plan.test.ts`、`line-takes.test.ts`、`storyboard-gate.test.ts`、`video-recovery.test.ts` 的集中回归为 45/45 通过；`backend/npm run typecheck` 通过。Node 24 与工作区 `better-sqlite3` ABI 不匹配，后端测试使用项目现有 Node 22，未重编任何用户原生依赖。以上均为已有执行记录，不表示本次文档修改重新运行了这些测试。2026-11-23 的独立复核在 Node 22.16.0 下重新运行了定向与全量测试，结果见“执行记录”；该轮未运行 Docker 构建。
- 审计当时未运行全量后端测试、未发起真实付费视频/语音生成、未把隔离样例接入真实生成 API、未评估自然语言模型输出的真实画面质量，也未检查实际设备/屏幕阅读器；2026-11-23 复核已补跑全量与定向测试，但仍未运行 Docker 构建。自动化单测通过不能替代以下验收。

## 已确认的正向能力

- D0 绑定源材料，D1 绑定已批准 D0 和剧本；审批、版本、来源 hash、stale 标志均有服务层逻辑。剧本适配要求先批准 D0；V3 落镜检查批准 D1。
- V3 分镜计划按 P1 Beat/Shot、P2 编辑覆盖、P3 模型切片、P4 连续性构造；写入有确认状态、剧本 hash 检查及版本回指。
- 镜头合同涵盖画内外角色、左右屏幕、轴线、动作起终点、视线、背景地标和负面约束；单镜生成有审计/预检调用；生成后有抽帧及音轨检查；整集拼接有样片验收门禁。
- 生成切片复用记录首段/续段、以已下载末帧作为续段首帧；FFmpeg 支持视频接缝、音频 acrossfade 与响度正规化路径。
- 台词按台词条、角色音色和真实合片时长建立整集时间线，并提供字幕、对话轨和混音；剪辑工程有草稿版本、修订、预览和异步导出。
- 主要剧集 UI 把剧本、资产/视频制作、配音、导出按流程分区；导演预演可视化站位/摄影机，并可载入角色 3D 模型；导演修改记录版本和差异。

## 待完成清单（执行时逐项打勾）

状态口径：`已完成`仅表示该条列明的代码、测试和验收证据均已具备；`部分完成`表示已有局部代码或测试，但仍有明确的未覆盖项；`未开始`表示尚无足以支持该项结论的实现/验收证据。页面或服务存在、单测通过、计划文档写有规则，均不能单独视为端到端完成。以下范围只指短剧项目内的单集创作与制作链路。

### P0：先消除生成错误和错误信任信号

- [x] **P0-1 统一 D1 镜头语言解析。** 后端与导演预演调用同一个纯 coverage 合同解析器；保留旧箭头文本兼容和 V1 每步机位、beat/source、左右屏幕与轴线字段。落镜检查逐步 Beat 是否属于本场、sourceRefs 是否已在该 D1 镜头或其 Beat 声明，且将逐步引用与空间/越轴理由写入映射后的 ShotPlan；未识别机位仍警告，镜头数不足仍阻断。

  2026-11-23 打包边界修复：`Dockerfile` 前端构建阶段显式复制 `backend/src/services/director-coverage-contract.ts` 到相对导入路径；新增 `frontend/tests/build-context-boundary.test.mjs` 守卫所有前端跨包 backend 导入均被复制；本地 `npm run generate` 与仅含 `frontend/` + 合同文件的隔离目录构建均通过。未实际执行 Docker build，隔离目录构建作为其等价验收。
- [x] **P0-2 修正生成切片首尾帧语义。** 每段先按 `timelineSeconds` 编码规范化裁切文件，续段尾帧从该文件抽取，最终合片直接消费同一文件，生成时长超过时间线的多余画面不再参与续段。4 秒生成/2 秒 timeline 的本地合成回归覆盖规范化文件时长和合片复用；没有调用视频生成服务。
- [x] **P0-3 阻止人机审批时静默变更导演计划。** `approveDirectorPlan` 现在只校验当前计划，不在审批时自动修复或写回 JSON/hash；结构性修复须经显式保存形成新草稿。存在警告时 UI 展示规则 ID 与具体问题，并要求操作者输入非空例外理由；取消或留空不提交。回归覆盖审批前后 JSON/hash 不变及警告理由。
- [x] **P0-4 补齐生产入口的版本/陈旧校验。** `getStoryboardPlanLineageIssues()` 是 V3 分镜来源/版本校验的唯一规则实现，`getStoryboardPlanLineageError()` 统一生产入口错误聚合；生成门禁与验收继续读取结构化 issues。已接入单镜 `/tasks` 视频门禁、后台实际提交前复查、成片回写前复查、整集验收、五层混音计划、旧式整集导出（创建及异步执行/登记产物）、剪辑导出（创建及异步执行/登记产物）、批量视频创建与派发前检查、视频提示词批处理、整集配音、逐句合成/Take、ComfyUI 整集生成、声音素材任务（启动、逐 cue 派发及素材落库）、字幕构建/独立渲染入口、旧导出重试和多切片续段。已提交的上游任务仍可做不产生新生成费用的查询/下载恢复；标记 `plan_stale` 的续段任务不能恢复为新提交。D0/D1 计划视图与上下文捕获共用 `currentDirectorAssetVersions()`；哈希包含角色/场景/道具 ID、更新时间、imageUrl、localPath、referenceImages 指针，并对本地 `static/` 引用计算内容 SHA-256。V3 lineage 校验拒绝缺失计划、未确认/跨集计划、计划版本不匹配及剧本/D1 依赖过期；无 V3 来源的 legacy 镜头保持兼容。

P0-4 依赖矩阵（生产门禁与副作用边界）：

| 上游事实/变化 | 受影响对象 | 创建/提交/产物入口 | 当前行为 | Legacy/边界 |
|---|---|---|---|---|
| `scriptContent`/`content` 指纹变化 | V3 计划及其落镜 | 计划确认、分镜生成、视频任务、配音/字幕、声音计划、混音与导出 | V3 `plan.stale`；共享 lineage issues 拒绝生产入口 | 无 V3 来源镜头不因该规则阻断 |
| D1 ID/version/hash 或 D1 所依赖剧本/资产变化 | V3 计划及其落镜 | 确认/落镜、视频任务、下游音频与导出 | 当前 V3 计划过期，重新生成并批准后才可继续 | 已提交服务商任务不能撤回；完成回调禁止把 stale 结果写回业务对象 |
| V3 计划记录缺失、状态非 confirmed、跨集引用或 planVersion 不一致 | 对应分镜 | 单镜/批量/整集生成、配音、字幕、声音素材、验收、混音、导出 | 硬阻断并返回具体镜头及修复提示 | 仅 `planKind=v3` 或显式 V3 `planId` 进入硬门禁 |
| 角色/场景/道具记录及参考图指针变化 | D0/D1，再传递到引用它们的 V3 | 导演计划视图/上下文、D1 审批，随后 V3 确认/落镜 | 共享资产指纹变化使 D0/D1 stale，旧 D1 被 V3 来源检查拒绝 | 本地引用字节纳入 SHA-256；远程 URL 不下载取 hash，提供方同 URL 原位换图不可由本地规则识别 |
| 视频/声音/剪辑任务已被外部提供方接收后发生上游变化 | 外部任务与尚未登记的本地产物 | 轮询、下载恢复、续段和最终业务回写 | 可查询/下载既有提交；提交新段前和产物写回前再验 lineage，stale 时不登记为当前成片/镜头 | 无法撤销已发生的外部计算费用；提示重新生成，不保证供应商端停止 |
| legacy 分镜无 V3 计划来源 | 旧生产镜头 | 所有共享 lineage 入口 | 不由 V3 lineage 规则误拦；既有门禁警告照常显示 | 不代表旧镜头已通过 V3 质量或真实成片连续性验收 |

字幕、声音 cue 和剪辑源媒体的彼此内容 hash / 局部失效关系属于 P1-7 的 canonical source 与交接语义范围；P0-4 只确保它们不能绕过过期的 V3 剧本/D1 生产 lineage。
- [x] **P0-5 让 V3 生成门禁与当前可运行的审计机制一致。** V3 镜头生成前实时运行确定性分镜规则，规则错误、lineage 错误、合同缺失和视觉预检缺失/过期仍阻断；V3 镜头在整集装配前缺少或过期成片验收仍阻断。旧批量语义审计已退役，因此其缺失、过期或失败显示 `semantic_audit_unavailable` 警告，不作为语义通过，也不再要求一个已无法创建的旧审计记录。legacy 镜头继续使用兼容警告。**与原清单的差异：**最初要求旧动作审计缺失/过期/失败硬阻断；当前代码已退役该执行器且没有创建入口，本次改为对 V3 实时执行可运行的确定性规则，并把缺失的跨镜语义复核显式降为警告。跨镜语义复核仍未完成，必须由 P1/P2 覆盖，不能把这项架构适配理解为语义质量验收通过。

### P1：补齐短剧制作链路的内容、镜头、声音与交接验收

- [ ] **P1-1 剧本、导演预演到分镜的因果覆盖（部分完成）。** 已有 D0/D1 来源证据校验：`sourceRefs` 必须可在当前来源中定位，创建、修改、恢复、批准路径复用校验；相关测试 28/28 通过。2026-11-23 补充：新增 `plan.derivations[]` 改写依据合同（`sourceRefs` 逐字源文 → `result` 改写结果 → `reason` 理由 + `target`），D0 关键 Beat 无逐字来源时必须由 derivation 追溯，否则 `D0-TRACE` 阻断；D1 同样校验；导演预览页展示改写依据，导演/剧本改写提示词要求产出。stale 矩阵新增资产新增/软删除测试，既有脚本变化、参考图指针/文件替换、D1→V3 计划版本测试继续覆盖。待完成：人工审阅每个关键动作、信息揭示、人物关系变化和关键台词是否都已登记依据；局部重写与重拆分镜的真实流程样例与语义验收仍待 P2。验收：每个关键动作、信息揭示、人物关系变化和关键台词能追溯到剧本依据；上游修改后下游显式标 stale 或阻断，不静默沿用旧内容。
- [ ] **P1-2 同场戏多镜头设计与电影/电视剧镜头语法（部分完成）。** 已把结构化 coverage 的 `pairId`、`cutReason` 传入 DirectorMapping/ShotPlan；缺少切点理由、过肩/反打配对时产生审阅警告；无理由越轴/屏幕方向翻转仍阻断，有理由的越轴提示人工复核。待完成：验证 coverage 阶梯确实驱动镜头序列；检查建立镜头、主客观视点、正反打/OTS、反应镜头、插入镜头、视线高度与匹配、景别/角度变化的情绪依据及剪辑点。验收：用双人对话、单人信息揭示、跨轴运动三类样例核对 shot map、提示词和实际镜头；规则允许有充分理由的例外，不机械套模板。代码 warning 不代表电影语言或真实画面已通过。
- [ ] **P1-3 动作戏、打斗、比赛/较量与特效镜头（部分完成）。** 建立事件级动作链：起势/开始、接触或局势变化、结果、各方反应、动作落点；绑定参与者位置、运动方向、速度、地标、道具/武器/球及其状态、可剪切端点。明确主动作、双方反应、全景地理、细节插入、重复/慢镜/强调镜头、VFX/SFX/群演覆盖及安全边界，避免模型擅自增加动作或生成互相矛盾版本。比赛额外追踪比分、回合、器材与边界。验收：打斗、追逐/击球、静态对话三种 fixture；前两种动作因果与空间可读，普通戏不被无依据地扩成特效戏。

  2026-11-23 补充：新增 D1 `actionChains[]` 合同与校验——事件按 setup→contact/turn→result/reaction 排序，逐事件校验 sourceRefs、参与者/位置/方向/前后状态/可剪切端点；coverage 要求 main，缺少 geography、双方 reaction、insert、特效/慢镜/群演、安全边界给警告；比赛校验 score/round/equipment/boundary；普通动作扩展慢镜/特效给警告。导演提示词、skill 与预览页已接入。已加打斗、比赛、静态对话、缺结果、缺主动作覆盖、普通动作过度扩展等测试。待完成：追逐/击球真实样例与真实镜头空间可读性仍待 P2 实片/人工验收；当前仅确定性合同与 fixture。
- [ ] **P1-4 跨镜人物、场景、道具、动作和视听连续性（部分完成）。** 为场景和镜头边界定义入场/出场状态，覆盖姿势、屏幕位、视线、朝向、造型、持物手别与损坏态、光源/天气/时段、门窗与地标、群演布局、特效、速度与伤痕；状态改变必须链接到剧本事件。验收：用前镜尾帧、当前角色/场景/道具参考与下镜首帧进行跨镜检查；分级为自动阻断、重试建议或人工确认，并能定位违反的状态事实。确定性测试只证明规则，不代替真实画面复核。

  2026-11-23 补充：新增 D1 `continuityStates[]` 合同——每镜 entry/exit 覆盖 17 个状态字段；同场相邻镜头状态变化必须在下一镜 changes 写 changedFields、eventRef、sourceRefs、reason、resolution(auto/retry/manual)。未声明的状态变化报 `D1-CONT-STATE` 阻断；缺 entry/exit 或状态字段给人工确认警告；auto 分级缺少源文证据报错；错误定位到具体镜头、字段和前后值。导演提示词、skill 与预览页已接入，测试覆盖稳定跨镜、未声明变化、有据变化、缺证据、缺分级、未知镜头引用。待完成：用前镜尾帧、当前角色/场景/道具参考与下镜首帧做视觉跨镜检查仍待视觉预检/P2 实片与人工确认；当前仅确定性合同。
- [ ] **P1-5 对白、拟音、环境声、群演声、配乐与静默（部分完成）。** 已修正“对白窗口有非静音信号即对白正确”的错误判定：目前只标 warning，指出内容未核、需人工听审；静音对白仍失败，分析器不可用为未知警告。2026-11-23 补充：验收报告新增 `audio_json` 听审快照，每条台词 cue 记录行号、时间窗口、说话人、文本、来源分类（配音 Take/台词音频/计划占位/旁白）、四维匹配（说话人/内容/时序/重叠）与结论（待审/通过/拒绝/重试）；新增 `POST /storyboards/:id/acceptance/audio-review` 与逐 cue 可见 UI，展示响度均值/峰值，支持逐条确认或标记不符；验收提示不再暗示“非静音即内容正确”。待完成：现场声/片内声/TTS 后配的重复检测；跨镜 room tone、BGM、动作拟音、环境/群众/VFX 声与静默窗口的验收；完整混音响度验收与真实人工听审。验收：音频报告不把“有声”误判为“语义正确”，每条待听审 cue 有可见状态及定位。
- [ ] **P1-6 短剧剧集工作台、配音和剪辑 UI 实审（部分完成）。** 已用隔离虚构数据检查剧集页 AI 剧本场景的 390/1024/1440px 布局并留存三张截图；这只证明该页该状态的布局观察，不覆盖导演 D0/D1、视频制作、配音时间线、剪辑多轨、导出对话框。待完成：在三种视口检查上述短剧页面及加载/空态/错误/取消/恢复/待验收状态，核对阶段导航、任务与镜头归属、焦点和键盘操作、内容溢出、状态一致性；存在实际问题才记录并修复。验收：每个关键页面和状态有同状态 DOM/截图证据，缺陷有复现步骤和修复验证。2026-11-23 复核补充：批准预览文案“系统已自动处理…可直接批准”与批准时强制输入例外理由的实际行为矛盾，纳入本项实审；不单独视为 P0-3 回归。

  2026-11-23 隔离实审：新增 `backend/scripts/seed-video-audit-fixture.ts` 重建临时 DB/占位媒体，并在 5791 端口独立启动；在 390/1024/1440 检查剧本、视频制作、导出、剪辑页，均无页面级横向溢出。发现并修复：① `AcceptanceAudioReview` 抽组件时漏 `v-if`，验收报告为空时整页崩溃；② 窄屏步骤标题被右侧控件挤成逐字竖排；③ 视频任务行操作列挤压正文至 18px 且行高被压到 48px 导致重叠；④ 剪辑播放控制条子项总宽 488px 造成横向裁剪；⑤ 导出页首次进入不自动加载检查与交付血缘；⑥ D0/D1 弹窗头部在 390px 被按钮挤成竖排；⑦ 顶栏“原生对白可能与配音重叠”横向裁切；⑧ 批准提示“可直接批准”与强制填写例外理由矛盾；⑨ 配音子步骤导航被压到 63px，2–5 步不可见；⑩ 混音“画面监看”信息列被压到 18px 成竖排；⑪ 未知剧集只弹一次 toast 后整页空白。D0/D1 弹窗 390px 复测：标题恢复单行（322px），D1 连续性状态可见；配音子步骤恢复 348px 可滚动，混音信息列恢复 294px；未知剧集在 390/1440 显示持久“无法打开当前剧集”面板与返回入口，页面无横向溢出。复测通过：前端 833/833，`episode.vue` 9,437 行（≤9,438）。仍未完成：真实 TTS/混音渲染、加载/取消/恢复全状态、人工听感验收；截图文件落盘受 MCP workspace root 限制，本轮以同状态 DOM/几何指标留证。2026-11-23 补充：初次进入剧集页时 `drama` 为空且 `loadError` 为空会渲染空白，现增加同状态加载面板（`role=status`、旋转图标与四语言“正在打开剧集”提示），`episode.vue` 保持 9,438 行；加载面板与错误面板互斥。安装 4.3.9 后在 1221px 窗口实审发现：顶栏右侧控件 `flex-shrink:0` 把标题区压到约 90px、模型标签被挤成逐字竖排；已改为顶栏可换行、主区不收缩、右侧控件可收缩换行，模型标签 `nowrap` 且不收缩，并为 ≤1180 纵向顶栏补 `flex:0 0 auto` 防止控件高度塌陷。复测截图：[`04-剧集导出-1221px.png`](2026-11-22-video-pipeline/evidence/04-剧集导出-1221px.png)。浏览器仿真 390px 与 1024px：`documentElement.scrollWidth` 分别等于 390/1024，无横向溢出；`.studio-title` 宽 50px 不折行，`.model-select-label` `white-space:nowrap`、`flex-shrink:0`。取消/恢复按钮与网络中断态仍未逐项实审。
- [ ] **P1-7 配音、剪辑、导出与成片的交接及失效范围（部分完成）。** 建立短剧单集内 episode → 分镜/镜头媒体 → dialogue line/takes → mix/subtitles → edit project/revision/export → current film 的 canonical source/version 关系。实测删除/重生成镜头、改时长/顺序、改台词/发音、改字幕、改原声/BGM 时哪些产物 stale、可复用或需重混；核实预览与导出使用同一计划，并包含原片内嵌音频、对白、BGM、字幕、转场、跨镜音频与同步。验收：每个依赖变化能说明受影响对象和恢复动作；导出版本可追溯至确切镜头与声音源。

  2026-11-23 补充：新增只读交付血缘 `buildDeliveryLineage()` 与 `GET /episodes/:id/delivery-lineage`，汇总镜头媒体、台词 active take/audio hash、字幕地址、当前成片/混音版本/剪辑工程版本/导出记录，并复用 merge/mix/edit/export 现有哈希判断 stale。当前覆盖：镜头 URL 变化 → 成片 `shots_changed`、旧导出 `source_video_changed`；原声策略、混音计划、来源导出、剪辑版本变化 → 对应成片/混音/导出 stale；每条 finding 带具体对象、原因和恢复动作。导出阶段新增“交付血缘”面板展示 stale 数与动作，测试覆盖镜头变化后成片/导出 stale 及来源追溯。

  2026-11-23 失效矩阵补充：新增 `backend/tests/pipeline-lineage-matrix-e2e.test.ts` 5/5——切换激活 Take 使混音计划、关联成片与旧导出 stale，且 `getExportChecks().mix.planHash` 与混音版本/导出版本不再同源；修改字幕文本只使视频导出 `subtitle_changed`，音频混音计划保持；BGM 与环境声素材变化分别使混音版本与导出 stale；台词修改后剪辑跟随字幕与编辑导出标记 `edit_subtitle_source_changed`；剪辑引用 Take 音频变化标记 `edit_take_source_changed`。`delivery-lineage.ts` 新增 `bgm_url`、`edit_source_issues`、剪辑来源检查（跟随字幕、Take、镜头引用），只在上游记录晚于当前剪辑版本创建时间时判 stale，避免误报用户手动改字；`ExportStage.vue` 与四语言补齐全部 stale reason 文案。待完成：带真实媒体的端到端人工复核；剪辑来源检查基于时间戳与 URL 指纹，不能替代逐帧比对。
- [ ] **P1-8 短剧阶段导航与状态一致性（部分完成）。** 只检查 `/drama/:id/episode/:episodeNumber` 与其 `/edit` 工作台间的阶段职责、入口/返回、状态传递和任务归属；不把独立 `/videos/:id` 视频换人页当作短剧功能或验收对象。验收：从剧本/制作进入配音、剪辑、导出再回到单集时，当前集/当前成片/待处理状态一致，用户能定位被阻断的上游问题及下一步。

  2026-11-23 隔离实审：在脚本→视频制作→配音（混音）→导出→`/edit`→返回分集路径上检查阶段条、侧栏与当前集/成片指针，阶段高亮和集编号一致；D0/D1 弹窗可从剧本/视频页打开，窄屏标题与内容可读；配音子步骤导航在 390px 曾只剩 63px，现已恢复为可滚动全宽；发现导出页首次进入不自动加载检查与血缘，已用组件挂载兜底刷新修复并复测。待完成：所有返回路径、任务归属、被阻断上游问题的定位与跨阶段恢复的系统 E2E；本轮为人工隔离走查，不是自动化状态断言。

### P2：端到端与回归门禁

- [ ] **P2-1 短剧隔离 fixture 与 mock 媒体链（部分完成）。** 建独立临时 DB/媒体目录和 mock provider，无外部生成请求；覆盖 D0/D1、双人对话、打斗或比赛、跨场转换、逐句配音、环境/群演/VFX 声、剪辑与导出。验收：fixture 可复现、数据可清理，且不会使用生产凭据/项目。

  2026-11-23 补充：新增 `backend/tests/pipeline-state-e2e.test.ts`，使用临时 SQLite/媒体目录和本地 FFmpeg 生成占位视频/音频，不调用任何外部模型；写入脚本、D0/D1、两镜/一句台词/成片后，走真实服务完成 V3 草案、混音版本、剪辑工程/版本、混音导出。未实现独立 mock provider 服务，也未覆盖打斗/比赛/跨场/环境声等场景，仍为部分完成。

- [ ] **P2-2 短剧全状态流转 E2E（部分完成）。** 源剧本 → D0 审批 → 剧本生成/修改/审批 → D1 预演/审批 → V3 P1-P4 计划/确认/落镜 → 角色/场景/道具/台词/声音绑定 → mock 单镜生成与续段 → 镜头验收/样片审计 → 配音/混音 → 剪辑/字幕/预览 → 导出/成片。断言 API、DB 版本/hash、任务状态、媒体轨、字幕时码和镜头顺序在阶段间一致。

  2026-11-23 补充：`pipeline-state-e2e.test.ts` 已断言 D0/D1 批准、V3 草案可创建且不 stale、混音版本 planHash/sourceFilmId、剪辑工程当前版本 hash、混音导出完成且 planHash 与混音版本一致、交付血缘可追溯至成片且 finding 不 stale；同日追加软字幕视频导出与 `set_current`，断言新成片投影、`episodes.current_film_id` 更新、视频导出 finding 不 stale。mock 单镜生成已补 `pipeline-generation-mock-e2e.test.ts`：本地假 minimax 成功完成提交/下载/落库并保留计划时长；V3 lineage 缺失在提交前阻断且外部提交为 0；两段切片链已串联，续段提交 2 次、末帧衔接并最终合片落库。该 E2E 首跑发现并修复真实缺陷：续段在 `activeTasks` 未释放时调用 `runBackground` 会被自锁丢弃，链永久停在 slice-2/2；已改为 `runBackgroundDeferred` 等当前任务释放后再排队。镜头验收已补 `pipeline-acceptance-e2e.test.ts`：本地假视觉模型 + 真实抽帧/音频分析完成 `runAcceptance`，报告含 identity 通过、口型人工复核警告、台词内容未核警告，并生成逐 cue 听审记录；`reviewAcceptanceAudio` 确认后状态落库。2026-11-23 继续补 `pipeline-dubbing-tts-e2e.test.ts`：本地假 OpenAI 兼容语音服务完成真实 TTS 请求、WAV 落盘、ffprobe 时长与 Take 激活，复用命中不再请求服务商；单句失败只影响该句。尚未覆盖剧本改写/审批、V3 确认/落镜、样片审计与真实 TTS 服务；仍为部分完成。

- [x] **P2-3 失败、失效与恢复 E2E。** 覆盖上游编辑 stale、身份/空间/轴线/动作/音频不匹配、取消/重启/下载失败/审核服务不可用/旧切片恢复、部分配音失败、导出并发或版本冲突。验收：显示正确阻断级别与恢复步骤；不把部分结果标成全量通过；恢复已有外部任务不重复创建付费生成。

  2026-11-23 补充：新增 `pipeline-failure-recovery-e2e.test.ts` 覆盖三条真实失败路径——① 剧本变更使 D1/V3 stale，确认被拒、生成门禁报 `plan_stale`、导出被拒；② 同集导出并发 409、取消后记录为 cancelled 且无残留 WAV、重启收敛把 running 标记 failed；③ 镜头媒体变化使当前成片 `shots_changed`、旧导出 `source_video_changed`。同日继续补齐：`pipeline-acceptance-e2e.test.ts` 增加视觉服务 503 → 降级 warning 并保留音轨检查与建议、身份/空间/轴线/动作不匹配 → `verdict=fail` 且逐项 error+建议、台词窗口全静音 → `accept_audio_silent` error；`pipeline-dubbing-tts-e2e.test.ts` 增加单句 TTS 失败只标该句失败、已成功台词保持 ready、`takeStatus` 为 1 ready/1 failed；`pipeline-generation-mock-e2e.test.ts` 增加全部切片已入库但合并中断的旧任务仅恢复合并、服务商提交次数不增加。下载失败与重启恢复的“保留上游结果、下载恢复不重复生成”由既有 `video-recovery.test.ts` 覆盖；剪辑导出 `base_version` 冲突由 `edit-export.test.ts` 覆盖。仍待：恢复步骤在页面上的可见性/键盘可达性由 P1-6 人工实审，本项只证明服务/API 级阻断与恢复语义。
- [ ] **P2-4 真实成片复盘（未开始）。** 真实短剧成片按 shot map 逐镜记录人物身份、空间/轴线、动作、口型/对白、环境声/音乐与切镜问题，并统计失败及需人工重生比例；界面视口截图归 P1-6，避免重复验收。mock 只用于流程正确性，真实成片审美/一致性须单独标记和留证。

  2026-11-23 状态：当前无真实短剧成片与人工视听证据，保持未开始；需要一份经授权的真实样片或真实模型成片后才能执行逐镜/逐轨复盘，mock 与单测不替代。
- [ ] **P2-5 最终回归、差异审查与限制声明（部分完成）。** 一次性执行本轮修改相关测试、类型检查/构建及 diff 检查；检查清单每项的代码、测试、截图或媒体证据；明确模型随机性、供应商限制、未跑真实生成与人工视听边界，不将 mock 通过表述为成片质量保证。

  2026-11-23 本轮回归：后端 `npm run typecheck` 通过；后端全量 1,973/1,973；前端全量 838/838；`nuxt generate` 通过；drift 123 PASS/0 FAIL；`verify:schema` 通过；`git diff --check` 通过；`episode.vue` 9,438 行（≤9,438）。清单状态：P0-1..5 完成；P1-1/2/3/4/5/6/7/8 均部分完成；P2-1/2 部分完成；P2-3 完成；P2-4 未开始；P2-5 本轮回归已执行。仍未满足：真实模型成片与逐镜/逐轨人工复盘（P2-4）、完整 UI 状态截图证据、V3 确认/落镜与样片审计的完整流转。限制声明：所有通过项仅代表本地合同/mock/FFmpeg 验证，不代表真实画面、声音、表演或电影语言质量；供应商随机性、额度与网络限制未验证。

## 执行记录

以下按日期记录当时做过的修改与验证，保留历史原貌；其中“尚未完成”等表述是该记录形成时的状态。与当前待办清单不一致时，以本清单的状态和证据边界为准，不把历史中间状态误读为当前状态。

### 2026-11-23：P1-7 失效矩阵、P2-3 剩余失败分支、P2-2 TTS 与 P1-6 加载态

- 修改：`backend/src/services/delivery-lineage.ts` 增加 `bgm_url`、`edit_source_issues`，检查剪辑跟随字幕、Take 与镜头引用是否仍与当前源一致，并把具体 reason 传入编辑导出；`ExportStage.vue` 与四语言补齐全部 stale reason 文案；`episode.vue` 增加初次加载面板与四语言文案。
- 新增测试：`pipeline-lineage-matrix-e2e.test.ts` 5/5（Take、字幕、BGM/环境声、剪辑字幕来源、剪辑 Take 来源）；`pipeline-acceptance-e2e.test.ts` 扩至 4/4（视觉服务 503、身份/空间/轴线/动作不匹配、台词全静音）；`pipeline-dubbing-tts-e2e.test.ts` 2/2（真实 TTS 落盘/激活/复用、单句失败隔离）；`pipeline-generation-mock-e2e.test.ts` 增加旧切片恢复合并且不重复提交。
- 验证：受影响 E2E 15/15；后端全量 1,973/1,973；前端 838/838（含新增加载态契约）；`nuxt generate` 通过；drift 123 PASS/0 FAIL；`verify:schema` 通过；`git diff --check` 通过；`episode.vue` 9,438 行。
- 差异与边界：HEAD `2a28ed9`；工作区 135 项（87 修改、48 未跟踪），未提交、未推送。改动只证明本地合同/mock/FFmpeg 行为；未调用真实视频/语音/视觉服务，未做真实成片逐镜/逐轨人工复盘；加载/取消/恢复的完整 UI 状态仍未逐项实审。
- 安装后实审（同日追加）：构建并安装 HuobaoDrama 4.3.9（`/Applications/HuobaoDrama.app`），启动后走通项目启动台→大王饶命→第 1 集→导出阶段。1221px 窗口发现顶栏标题区被右侧控件压到约 90px、模型标签竖排；修复 `episode.vue` 顶栏换行与 `ModelSelect.vue` 标签 nowrap/不收缩后重新打包安装，复测标题与“文本/图片/视频/分辨率/原生音频”标签均横向可读，截图见 [证据](2026-11-22-video-pipeline/evidence/04-剧集导出-1221px.png)。当前项目 0 个成片/0 个已生成镜头，未伪造导出或交付血缘数据；真实成片复盘仍属 P2-4。

### 2026-11-23：P2-2 镜头验收与听审 E2E

- 修改：新增 `backend/tests/pipeline-acceptance-e2e.test.ts`；本地假 OpenAI 兼容视觉端点，真实抽帧、音轨分析与验收落库。
- 覆盖：`runAcceptance` 返回 warn 验收报告（identity 通过、lip 人工复核、audio 内容未核）、证据帧、逐 cue 听审记录；`reviewAcceptanceAudio` 确认后四维置 ok、状态 accepted，并持久化到 acceptance_reports.audio_json。
- 验证：1/1 通过，约 1.4s；后端全量 1,962/1,962 通过；临时 DB/媒体清理。
- 边界：假视觉模型，不代表真实画面质量；未覆盖样片审计/TTS/真实人工听审；未提交。

### 2026-11-23：P2-2 mock 单镜生成 E2E

- 修改：新增 `backend/tests/pipeline-generation-mock-e2e.test.ts`；本地 HTTP 假 minimax 服务，真实调用 generation 适配器与下载落库，不请求外部模型。
- 覆盖：单镜提交 → 下载 → 本地 `static/videos` 落库 → storyboard.videoUrl 回写、计划时长 6s 不被上游 12s 覆盖；V3 lineage 缺失镜头在提交前失败 `plan_stale`，服务商提交次数为 0。
- 验证：3/3 通过，约 1.2s；后端全量 1,961/1,961 通过；临时 DB/媒体清理。切片链首跑暴露并修复 `generation.ts` 续段自锁：原 `runBackground` 在 `activeTasks` 未释放时静默丢弃续段，链停在 slice-2/2；改为 `runBackgroundDeferred` 等释放后排队，复测 0.63s 完成两段提交、末帧衔接与合片。
- 边界：续段仍由切片测试单独覆盖，未在同一流程串联；未跑真实模型；未提交。

### 2026-11-23：P2-5 本轮最终回归与限制声明

- 回归命令与结果（含 P1-6 错误态后终跑）：后端 `npm run typecheck` 通过；后端全量 1,962/1,962；前端全量 833/833；`frontend/npm run generate` 通过；`npm run drift` 123 PASS/0 FAIL；`npm run verify:schema` 通过；`git diff --check` 通过；`episode.vue` 9,437 行（≤9,438）。
- 差异审查：HEAD `2a28ed9`；工作区 129 项状态、其中 45 项未跟踪（含本轮新增测试/fixture、错误态改动与既有用户改动），未提交、未推送。
- 清单证据边界：P0-1..5 有代码/测试；P1-1/2/3/4/5/6/7/8 与 P2-1/2/3 均为部分完成，缺真实媒体、完整 UI 状态截图或未覆盖失败分支；P2-4 真实成片复盘未开始；P2-5 本轮回归已执行但未形成全清单真实证据。
- 限制：mock/本地 FFmpeg 通过不等于真实模型成片质量；未跑真实视频/语音生成、未做人工逐镜/逐轨视听验收；截图受 MCP workspace root 限制未落盘；所有生成/配音/批量媒体操作仍需单独审批。

### 2026-11-23：P2-3 失败/恢复 E2E

- 修改：新增 `backend/tests/pipeline-failure-recovery-e2e.test.ts`；临时 DB/媒体 + 本地 FFmpeg，无外部模型。
- 覆盖：剧本变更 → D1/V3 stale → 确认拒绝 + 生成门禁 `plan_stale` + 导出拒绝；导出并发 409 + 取消无残留 WAV + `recoverInterruptedExports` 把 running 收敛为 failed（不标成完成）；镜头媒体变更 → 成片 `shots_changed` + 旧导出 `source_video_changed`。
- 验证：`tsx --test tests/pipeline-failure-recovery-e2e.test.ts` 3/3 通过，约 2.6s；后端全量 1,958/1,958 通过；`git diff --check` 通过；临时目录清理。
- 状态：P2-3 改为部分完成；尚未覆盖身份/空间/轴线/动作/音频不匹配、下载失败、审核不可用、旧切片恢复、部分配音失败与版本冲突。
- 边界：mock 媒体与本地导出，不代表真实模型成片；未提交。

### 2026-11-23：P2-1/P2-2 隔离状态流转 E2E

- 修改：新增 `backend/tests/pipeline-state-e2e.test.ts`；临时 SQLite/媒体目录 + 本地 FFmpeg 占位视频/音频，无外部模型请求。
- 覆盖：剧本 → D0 批准 → D1 批准 → V3 草案（不 stale）→ 混音版本（planHash/sourceFilmId）→ 剪辑工程/当前版本（planHash/editSyncHash）→ 混音导出（completed、planHash 与混音版本一致）→ 交付血缘（当前成片、混音、导出关系可追溯，film/mix/export finding 均不 stale）。
- 追加：状态 E2E 末尾增加软字幕视频导出与 `set_current`，断言新成片投影、`episodes.current_film_id` 更新、视频导出 finding 不 stale。
- 验证：`tsx --test tests/pipeline-state-e2e.test.ts` 1/1 通过，约 3.3s；后端全量 1,958/1,958 通过；前端全量 833/833；`git diff --check` 通过；fixture 清理临时目录；未使用生产凭据/项目。
- 状态：P2-1/P2-2 改为部分完成；独立 mock provider、V3 确认/落镜、单镜生成/续段、验收、配音/字幕、视频导出与失败恢复仍未覆盖。
- 边界：导出为本地 FFmpeg 混音 WAV，不是真实模型成片；未落盘截图；未提交。

### 2026-11-23：P1-6 未知剧集错误态

- 实审：空临时 DB 实例（5792），未知剧集 `/drama/999/episode/1` 修复前只弹一次“剧本不存在”后整页空白。
- 修复：`episode.vue` 增加 `loadError` 状态与持久错误面板；加载失败显示标题、具体错误与“返回项目列表”；四语言文案补齐。
- 验证：390/1440 均显示持久面板，`scrollWidth` 与视口一致，无横向溢出；前端全量 833/833；`nuxt generate` 通过；`episode.vue` 9,437 行。
- 边界：本轮只覆盖未知剧集的错误态；加载骨架、取消、恢复与网络中断态仍未逐项实审；未提交。

### 2026-11-23：P1-6 配音与混音窄屏实审

- 环境：隔离 fixture 开启 `dubbing.enabled`（仅临时 DB），台词 2 条、音色 0/2、无音频服务配置；未调用真实 TTS。
- 实审：390/1440 进入配音工作台，依次检查台词准备、音色分配、生成、预览与混音、导出入口；台词列表/筛选/空态警告可读，混音台三轨与试听范围可读。
- 修复：配音头部在 ≤900px 改为纵向两行，`.dub-steps` 从 63px 恢复为 348px 可横向滚动，2–5 步可达；混音头部在 ≤744px 改为监视画面占满一行、信息列下移，`.mx-monitor-info` 从 18px 恢复为 294px。
- 验证：390px 页面 `scrollWidth=390`，1440px `scrollWidth=1440`；音色/生成入口可达；前端全量 833/833；`frontend/npm run generate` 通过；`episode.vue` 9,430 行。
- 边界：未配置真实语音服务，未生成 TTS/试听/混音产物；加载/错误/取消/恢复全状态与人工听感未覆盖；未落盘截图；未提交。

### 2026-11-23：D0/D1 弹窗窄屏实审与三处收尾

- 实审：390/1440 打开 D0/D1 弹窗；D0 改写依据可见，D1 连续性状态（2）与三维关键镜头预演可见；无页面级横向溢出。
- 修复：`studio.css` 对 `.v2-preview-dialog .dialog-head` 增加 ≤744px 上下布局（标题占满一行、按钮下移）；顶栏 `.studio-meta-row` 允许换行、状态提示不再横向裁切；`directorWarningsAutoAccepted` 四语言文案从“可直接批准”改为“批准时需填写例外理由”，与 P0-3 行为一致。
- 验证：390px 弹窗标题 322px 单行、头部无横向溢出；前端全量 833/833；`frontend/npm run generate` 通过；`episode.vue` 9,430 行（≤9,438）。
- 边界：未覆盖配音时间线全状态与加载/错误/取消/恢复；未落盘截图，保留 DOM 几何指标；未提交。

### 2026-11-23：P1-6/P1-8 隔离 UI 实审与五处修复

- 环境：新增 `backend/scripts/seed-video-audit-fixture.ts`，生成临时 SQLite、占位视频/音频、D0/D1 已批准计划、3 镜/2 台词/1 成片；服务运行在 5791，仅 127.0.0.1，未接触生产 data。
- 实审：390/1024/1440 下检查剧本、视频制作、导出、剪辑页及阶段跳转；用 DOM 几何检查页面级横向溢出、内容裁切、行高与控件宽度。
- 修复：`AcceptanceAudioReview` 补 `v-if`（空验收报告不再整页崩溃）；`.toolbar-left/.step-indicator` 防挤压；视频任务行粗指针窄屏改为两行网格并 `flex-shrink:0`；剪辑播放控制条 ≤640px 换行；`ExportStage` 挂载后兜底刷新检查与血缘。
- 验证：前端全量 833/833；`frontend/npm run generate` 通过；`episode.vue` 9,438 行（≤9,438）；390/1024/1440 复测无页面级横向溢出。修复前证据：视频制作页正文列 18px、行高 48px 内容溢出；剪辑页内容宽 488px > 390px；验收报告为空时控制台 `Cannot read properties of null (reading 'audio')` 并整页空白。
- 边界：未逐项覆盖 D0/D1 弹窗、配音时间线全状态、加载/错误/取消/恢复；截图未落盘（Chrome DevTools MCP workspace root 限制），仅保留同状态 DOM/几何指标；未改生产数据，未提交。

### 2026-11-23：P1-7 交付血缘与 stale 关系

- 修改：新增 `backend/src/services/delivery-lineage.ts`；`routes/exports.ts` 增加 `GET /episodes/:id/delivery-lineage`；复用 `sourceVideoHashOf`、`subtitleHashOf`、`hashMixPlan`、edit `planHashOf/editSyncHashOf/renderHashOf` 判断成片/混音/剪辑/导出 stale；前端 `useApi.ts`、`useExportSession.ts` 与 `ExportStage.vue` 增加“交付血缘”面板，四语言文案补齐。
- 验证：后端 `npm run typecheck` 通过；交付血缘 + 重构守卫定向 13/13；后端全量 1,954/1,954 通过；前端全量 833/833；`frontend/npm run generate` 与 `git diff --check` 通过。新增测试覆盖镜头来源列举、镜头视频变化后成片/导出 stale、恢复动作与未知集错误。
- 状态：P1-7 改为部分完成。当前覆盖镜头媒体与成片/混音/剪辑/导出版本关系；台词/发音、字幕、BGM/room tone 的完整 stale 矩阵、预览与导出一致性断言、真实媒体端到端仍未完成。
- 边界：未调用真实媒体渲染，未改生产数据，未提交。

### 2026-11-23：P1-5 音频听审状态与逐 cue 定位

- 修改：新增 `backend/src/services/acceptance-audio-review.ts`；`storyboard-acceptance.ts` 在验收时生成 `audio_json` 快照（cue 行号/窗口/说话人/文本/来源/四维状态/结论/备注），新增听审更新服务；`acceptance_reports` 增加 `audio_json` 列（DDL/Drizzle/列迁移）；`routes/storyboards.ts` 新增 `POST /:id/acceptance/audio-review`；前端 `useApi.ts`、`useFrameAssets.js` 接入更新，新增 `components/episode/AcceptanceAudioReview.vue` 并挂到验收面板；四语言文案补齐；P1-5 警告文案改为“非静音≠内容正确”。
- 验证：后端 `npm run typecheck` 通过；`verify:schema` 通过；听审 + 重构守卫 13/13；后端全量 1,951/1,951 通过（单独运行；与前端构建并行时出现资源竞争误报，复跑全绿）；前端全量 831/831；`frontend/npm run generate` 与 `git diff --check` 通过。`episode.vue` 保持 9,437 行（≤9,438 冻结预算）。
- 状态：P1-5 仍为部分完成。台词 cue 的人工听审状态、来源分类、四维匹配、定位与响度摘要已可记录；跨镜 room tone/BGM/拟音/环境/群演/VFX/静默窗口和完整混音响度验收仍未完成，真实人工听审未执行。
- 边界：未调用真实媒体/语音识别；未改生产数据；未提交。

### 2026-11-23：P1-4 跨镜连续性状态合同

- 修改：新增 `backend/src/services/director-plan-continuity.ts`；`director-plan.ts` 在 D1 校验 `continuityStates[]` 的 entry/exit 状态、同场相邻镜变化、eventRef/sourceRefs/reason/resolution、未知镜头与缺字段；`director_planner.md` 与 `SKILL.md` 要求产出；`DirectorPreviewDialog.vue` 与四语言文案展示跨镜状态与变化。
- 验证：后端 `npm run typecheck` 通过；连续性 + 动作链 + 追溯定向 22/22；后端全量 1,948/1,948 通过；前端全量 829/829；`frontend/npm run generate` 与 `git diff --check` 通过。
- 状态：P1-4 改为部分完成；确定性状态合同与边界分级完成，前镜尾帧/参考图/下镜首帧的视觉跨镜检查仍待视觉预检/P2 实片与人工确认。
- 边界：未调用视觉模型或真实媒体，未改生产数据，未提交。

### 2026-11-23：P1-3 动作事件链合同

- 修改：新增 `backend/src/services/director-plan-action-chains.ts`；`director-plan.ts` 在 D1 校验 `actionChains[]`（事件阶段、sourceRefs、参与者/位置/方向/前后状态/剪切端点、覆盖、比赛字段、安全边界、普通动作过度扩展）；`backend/workspace/prompts/director_planner.md` 与 `skills/director-planner/SKILL.md` 要求产出；`DirectorPreviewDialog.vue` 与四语言文案展示动作链。
- 验证：后端 `npm run typecheck` 通过；动作链 + 追溯定向 15/15；后端全量 1,941/1,941 通过；前端全量 827/827；`frontend/npm run generate` 与 `git diff --check` 通过。
- 状态：P1-3 改为部分完成；确定性合同与打斗/比赛/静态对话样例已具备，追逐/击球真实样例与真实镜头空间可读性仍待 P2。
- 边界：未调用真实模型或媒体，未改生产数据，未提交。

### 2026-11-23：P1-1 改写依据映射与追溯门禁

- 修改：新增 `backend/src/services/director-plan-derivations.ts`；`director-plan.ts` 在 D0/D1 校验 `plan.derivations[]`（sourceRefs 逐字校验、result/reason 必填、target 引用警告），并对无逐字来源且无改写依据的 D0 关键 Beat 报 `D0-TRACE` 错误；`director-plan-prompt.ts` 把已批准改写依据渲染进剧本改写硬约束；`backend/workspace/prompts/director_planner.md` 与 `skills/director-planner/SKILL.md` 要求产出 derivations；`DirectorPreviewDialog.vue` 展示“源文 → 改写结果 → 理由 → 目标”，四语言文案补齐。
- 验证：后端 `npm run typecheck` 通过；`director-plan.test.ts` + `director-traceability.test.ts` 30/30 通过；后端全量 1,933/1,933 通过；前端全量 825/825 通过；`frontend/npm run generate` 与 `git diff --check` 通过。新增测试覆盖合法改写、缺 result/reason、伪造源文、未知 target 警告、D1 校验、提示词渲染，以及资产新增/软删除 stale。
- 状态与边界：改写依据的代码合同与可审阅展示完成；P1-1 仍保留“部分完成”，因为“每个关键动作/信息揭示/关系变化/关键台词”的语义完整性需要人工审阅和真实流程样例，未以单测替代。未调用真实模型，未改生产数据。

### 2026-11-23：P0-1 打包边界修复与隔离构建验收

- 修改：`Dockerfile` 前端构建阶段新增 `COPY backend/src/services/director-coverage-contract.ts /build/backend/src/services/director-coverage-contract.ts`；新增 `frontend/tests/build-context-boundary.test.mjs`，扫描 `frontend/app` 中所有相对导入 backend 的文件，断言其存在且被 Docker 前端阶段显式复制。
- 验证：新守卫测试 1/1 通过；`frontend/npm run generate` 退出码 0；按 Docker 前端阶段布局构造隔离目录（仅 `frontend/` + 被复制合同文件）执行 `npm run generate` 退出码 0。未实际执行 `docker build`。
- 状态：P0-1 恢复为已完成；后续新增跨包导入若未同步 Dockerfile 会被守卫测试阻断。
- 保护：未改业务运行逻辑，未调用真实模型/配音/ComfyUI，未改动生产数据；相关变更仍在未提交工作区。

### 2026-11-23：独立复核与 P0-1 状态回退

- 方法：按清单逐项阅读实现与测试，并在当前工作区重跑定向与全量回归；未改动业务代码。
- 验证：Node 22.16.0 后端定向集（director-plan、director-shot-map、storyboard-gate、video-recovery、video-audio-analysis、storyboard-continuity、video-slice-plan/merge/structure）76/76 通过；前端 director-approval、director-blocking-layout 17/17 通过；同日全量后端 1,925/1,925、前端 822/822、drift 123 PASS/0 FAIL。
- 状态核对：P0-2..5 的实现与测试主干成立；P1-1/P1-2/P1-5/P1-6 的“部分完成”与代码一致；P1-3/P1-4/P1-7/P1-8 与 P2 抽查未发现未记录的专门实现。
- 回归：P0-1 的共享解析器由前端相对导入后端源码，`Dockerfile` 前端构建阶段只复制 `frontend/`，Docker 前端构建无法解析；P0-1 回退为部分完成，完成条件加入共享合同打包边界与隔离/容器构建验收。
- 其他：P0-3 行为成立，但审批预览文案与强制理由交互矛盾，归入 P1-6；相关代码与本文档均仍在未提交工作区（HEAD `2a28ed9`）。
- 边界：未实际执行 Docker build；未调用真实模型、配音或 ComfyUI；未做真实成片视听。

### 2026-11-23：P0-4 整集排队提交复查与 P0-5 活跃门禁

- 修改：`backend/src/services/generation.ts` 在后台视频任务取得服务商并发槽位后，单镜按 `storyboardId`、整集 ComfyUI 按 `comfyTimeline.segmentStoryboardIds` 重新校验当前 V3 lineage；`backend/src/services/storyboard-generation-gate.ts` 对 V3 实时运行纯确定性审计规则，旧批量语义审计缺失/过期/失败明确返回 `semantic_audit_unavailable` 警告；新增 `backend/tests/video-recovery.test.ts` 与 `storyboard-gate.test.ts` 回归；修正 `backend/tests/video-slice-structure.test.mjs` 中对尾帧提取路径的过时断言。
- 复现与验证：队列槽位被占用期间修改源剧本，再释放槽位；任务以 `plan_stale` 失败且 mock 服务商提交次数不增加。门禁、视觉报告和恢复测试合计 23/23，切片结构测试 3/3，后端 TypeScript 类型检查和全仓 `git diff --check` 通过。所有样例使用临时 SQLite；不调用真实模型或服务商。
- 偏差及未完成：原 P0-5 的“缺少/过期/失败动作审计硬阻断”依赖一个已退役且无法创建的旧批量执行器。本次没有恢复该旧执行器；实时确定性检查无法替代语义/跨镜审阅，该复核状态明确警告并继续留在 P1/P2 范围。不得将 warning 解释为语义通过。

### 2026-11-22：P0-2、P0-3、P0-5

- 修改：`backend/src/services/director-plan.ts`、`generation.ts`、`ffmpeg-merge.ts`、`storyboard-generation-gate.ts`、`storyboard-acceptance.ts`、`storyboard-plan-document.ts`、对应后端测试、`frontend/app/views/drama/episode.vue`、`frontend/app/composables/useVideoGeneration.js`、`frontend/tests/director-approval.test.mjs`。
- 结果：审批不再对计划做自动修复或 hash 回写；带警告批准需操作者针对列出的警告填写理由。续段抽帧与最终合片共用规范化裁切媒体。V3 缺失/过期检查会阻断关键生成和装配，legacy 保留警告兼容；V3 门禁 API 不可用时前端 fail closed，并显示可操作错误。五层计划现把当前 D1 的 ID/版本/hash 纳入 stale 判断，确认和落镜会拦截引用过期 D1 的计划；P0-4 的其他生产入口仍待盘点。
- 验证：Node 22 全量后端测试通过（dot reporter，退出码 0）；`director-plan.test.ts` 18/18，落镜 fixture 2/2，门禁与切片目标集 28/28 通过；切片计划/合片子集 16/16 通过；`node --test tests/director-approval.test.mjs`，1/1 通过；前端测试，820/820 通过；后端 `npm run typecheck` 和 `git diff --check` 通过。
- 范围：未触发真实模型/配音生成、生产数据迁移或发布。P0-4 已补 D1 版本过期校验但生产入口盘点仍未完成；P0-1 及其余 P1/P2 项尚未执行。

### 2026-11-22：P0-1 D1 coverage 逐镜序列

- 修改：`backend/src/services/director-shot-hints.ts`、`director-shot-map.ts`、`storyboard-plan-apply.ts`、`video-prompts.ts`，`frontend/app/utils/director-blocking-layout.js`、`DirectorShotBoard.vue`、`DirectorPreviewDialog.vue`，及对应映射、预演和提示词结构测试。
- 结果：V1 coverage 步骤在前后端保留原顺序和独立景别/角度/运镜；旧箭头文本兼容。每步落到连续 P1 镜头并序列化到计划映射和镜头描述；目标镜头不足时阻断，未识别的镜头语言保留原文并发出警告。落镜后的 V1 机位标记被最终提示词合同明确引用。P0-1 仍未完成：解析器未共享，逐步 beat/source 引用和空间/轴线 schema 尚缺。
- 验证：前端全量测试 821/821；后端全量测试 1911/1911；后端映射、计划文档、提示词结构和分段落镜回归包含在全量套件中；后端 `npm run typecheck` 和 `git diff --check` 通过。
- 边界：只验证确定性的解析/计划/提示词输入，不调用视频或配音模型；生成画面是否遵守机位、角色和动作仍未经过真实媒体验收。

### 2026-11-22：P0-1 共享 coverage 合同与逐步引用

- 修改：新增 `backend/src/services/director-coverage-contract.ts`；`director-shot-hints.ts` 和 `frontend/app/utils/director-blocking-layout.js` 改为复用它；`director-shot-map.ts`、`beat-shot-plan.ts` 扩展逐步引用和轴线字段；增加前后端 coverage 与映射回归。
- 结果：景别/角度/运镜识别与箭头拆分只有一份解析实现。逐步 `beatIds`、`sourceRefs`、`screenLeft`/`screenRight`、`axisSide`、`axisCrossingReason` 被保留；落镜会拒绝场次外 Beat、未声明来源或格式错误的来源引用，空间/轴线字段落到对应 ShotPlan 镜头。
- 验证：`backend` 的 `director-shot-map.test.ts` 9/9、后端 `npm run typecheck` 通过；`frontend` 的 `director-blocking-layout.test.mjs` 16/16、Nuxt `npm run build` 通过；`git diff --check` 通过。构建报告仓库既有重复自动导入和大 chunk 警告，不影响成功退出。
- 边界：只验证确定性解析和映射，不调用真实模型；真实生成画面对逐镜来源、轴线和动作的遵循仍需 P2 实片/人工验收。继续项转入 P0-4 剩余入口/依赖矩阵与 P1/P2；此项不代表整个审计完成。

### 2026-11-22：P0-4 资产参考指针纳入 stale 指纹

- 修改：`backend/src/services/director-asset-versions.ts` 和 `backend/tests/director-plan.test.ts`。
- 结果：角色、场景、道具的参考图 URL、本地路径及参考图列表进入资产 hash；即使调用方没有刷新 `updatedAt`，数据库中的参考图指针变化仍会令依赖旧资产的 D0/D1 stale。
- 验证：`director-plan.test.ts` 与 `director-shot-map.test.ts` 合计 29/29；本轮后端全量 TypeScript 测试退出码 0，前端全量测试 822/822；后端 `npm run typecheck`、Nuxt `npm run build` 和 `git diff --check` 通过。
- 未完成：路径指向的文件若被原位覆盖，当前仍不会改变指纹；继续核对生产写入口与完整 source→plan→task→artifact 失效矩阵。没有触碰生产数据或生成服务。

### 2026-11-22：P0-4 生产入口 stale 门禁续查

- 修改：`backend/src/services/storyboard-plan-document.ts`、`storyboard-generation-gate.ts`、`storyboard-acceptance.ts`、`mix-plan.ts`、`edit-export-service.ts`、`export-service.ts`、`video-batch.ts`、`video-prompts.ts`、`dubbing.ts`、`line-takes.ts`、`comfyui-episode.ts`、`generation.ts`、`backend/src/routes/episodes.ts`、`backend/tests/storyboard-gate.test.ts` 和 `video-recovery.test.ts`。
- 结果：复用 V3 lineage 检查阻断已过期剧本/D1、未确认计划和计划版本不匹配的下游任务。批量视频在排队前检查，派发仍经单镜 `/tasks` 门禁；后台实际提交前再次检查；多切片续段在再次提交前检查；整集 ComfyUI 在上传参考素材前检查；提示词批处理、整集/逐句配音和单句 Take 在调用生成逻辑前检查；mix compile、旧导出、剪辑导出与旧导出重试拒绝 stale lineage。已提交任务的查询/下载恢复未被误拦，stale 续段失败不可通过恢复重复提交。legacy 无 V3 来源继续兼容。
- 验证：Node 22 后端全量测试 `node_modules/.bin/tsx --test --test-reporter=dot tests/*.test.ts` 退出码 0；新增/相关门禁、批量视频、ComfyUI 用例 28/28 通过；后台恢复与切片回归 18/18 通过；`npm run typecheck` 退出码 0；`git diff --check` 退出码 0。
- 状态保护：仅临时 SQLite fixture；过期测试断言在生成服务/导出状态变更前拒绝；没有调用真实模型、配音或 ComfyUI 上传，也没有修改生产数据库、迁移数据或发布。
- 未完成：P0-4 仍为部分完成。未纳入角色/场景/道具参考资产的版本 hash；字幕独立渲染与音效素材生成的依赖关系仍需分类确认；服务商已接收任务后再发生的上游修改无法撤销已发生的生成，只能使其下游产物失效并提示重做。计划 stale 检查目前证明的是 script/D1 lineage，不代表角色、场景、道具和实际画面自动一致。P0-1 共享 schema/parity 仍未完成，P1/P2 项目尚未执行；模型效果、剪辑实片与多视口 UI 未验证。

### 2026-11-22：P0-4 资产、声音素材与字幕入口续查

- 修改：新增 `director-asset-versions.ts`；调整 `director-plan-context.ts`、`director-plan.ts`、`storyboard-plan-document.ts`、`sound-plan-generation.ts`、`dubbing.ts`、`edit-export-service.ts`、`export-service.ts`、`mix-plan.ts`、`line-takes.ts`、`generation.ts`、`video-batch.ts`、`video-prompts.ts`、`comfyui-episode.ts`，对应导演计划、声音生成与分镜门禁测试。
- 结果：导演上下文捕获与 stale 判定共用独立、无 Skill/知识库依赖的 `currentDirectorAssetVersions()`；生产入口共用 lineage 错误聚合函数，同时门禁/验收保留结构化 issues。声音素材任务在创建任务前、逐 cue 开始前、ComfyUI 真正提交时、服务端返回并准备落库前检查 lineage，若已过期则删除本地临时音频且不建素材记录。字幕独立渲染在合片前、共享字幕构建在创建字幕目录/文件前检查。常规导出与剪辑导出在后台异步执行开始后再次检查，避免排队期间上游变更仍写成片。legacy 无 V3 分镜来源仍不受影响。
- 验证：Node 22 定向测试 `director-plan.test.ts` 19/19、`sound-plan-generation.test.ts` 6/6、`storyboard-gate.test.ts` 7/7；追加抽出共享版本函数后，后端全量 TypeScript 测试退出码 0；`npm run typecheck` 退出码 0；`git diff --check` 退出码 0。
- 状态保护：全部负向用例在临时 SQLite fixture 执行；声音 stale 断言不创建 dubbing job、不改变 cue 状态；字幕 stale 断言在写盘前拒绝且字幕目录不存在。没有调用模型、ComfyUI、配音或生产数据库。
- 未完成：P0-4 仍部分完成。资产哈希只跟踪记录 ID/更新时间，不能证明参考图文件字节变化已被捕获；需继续核对是否还有未纳入的生产写入口，并整理依赖矩阵。P0-1 共享解析与 parity、P1/P2 和真实样片视听仍未验证。

### 2026-11-22：P0-4 收尾与集中验证

- 修改：`director-asset-versions.ts` 对本地参考图内容加入 SHA-256；`generation.ts` 在视频供应商提交前及生成完成写回前重新检查 lineage；`line-takes.ts` 在合成返回后、Take 激活前复查；`export-service.ts` 与 `edit-export-service.ts` 在导出完成登记产物前复查。更新本文 P0-4 入口/依赖矩阵，并更正早期执行记录中已被后续代码解决的字节哈希缺口。
- 验证：Node 22.16.0 对 `director-plan.test.ts`、`line-takes.test.ts`、`storyboard-gate.test.ts`、`video-recovery.test.ts` 单轮执行，45/45 通过；`backend/npm run typecheck` 通过；`git diff --check` 通过。Node 24.21.0 不能加载工作区 Node 22 ABI 的 `better-sqlite3`，未重编或替换原生依赖。
- 结论与边界：生产入口统一检查当前 V3 剧本/D1/计划 lineage；legacy 无 V3 来源镜头保持兼容。远程 URL 指向内容不会联网取 hash；已提交给服务商的任务不能撤销，只能阻止后续新提交和 stale 产物登记。音频/剪辑自身内容的局部 hash 失效属于 P1-7；本地 mock/单测不验证模型实际画面或声音质量。

### 2026-11-22：P1-1 来源证据校验

- 修改：`backend/src/services/director-plan.ts`、`backend/tests/director-plan.test.ts`。`sourceRefs.text` 现在必须是所选 D0/D1 源剧本中的逐字片段；范围引用必须提供整数 `start/end`、顺序正确且不越界；同时提供文本与范围时，两者必须对应同一原文。创建、修改、恢复和批准均携带同一 source text 验证。修正导演计划测试夹具中与实际源剧本不符的引用。
- 验证：Node 22.16.0 一轮执行 `director-plan.test.ts`、`script-adaptation.test.ts`、`script-segments-routes.test.ts`，28/28 通过；`backend/npm run typecheck` 通过；`git diff --check` 通过。
- 未完成：只解决来源引文可验证性；未建改写衍生证据图，也未做人物/场景/道具、分段重写/重拆的全覆盖 stale 矩阵。后续仍需继续 P1-1；模型生成质量未验证。

### 2026-11-22：P1-2 coverage 切点与配对标记

- 修改：`director-coverage-contract.ts`、`director-shot-map.ts`、`beat-shot-plan.ts`、`director-shot-map.test.ts`。structured coverage 步骤新增 `pairId`、`cutReason`，并保留在导演映射和 ShotPlan；景别/角度相邻变化未写切点理由、过肩步骤未配对时增加审阅警告。
- 验证：Node 22.16.0 `director-shot-map.test.ts` 10/10 通过；`backend/npm run typecheck` 通过；`git diff --check` 通过。
- 未完成：只把理由与配对从文本升级为可追踪字段并提示缺失；没有实现完整摄影/剪辑规则或真实样片审查。legacy 箭头 coverage 仍可解析，不会因新字段缺失而阻断。

### 2026-11-22：P1-2 有据越轴连续性例外

- 修改：`storyboard-continuity.ts`、`storyboard-continuity.test.ts`。相邻镜头轴线/屏幕方向变化时，若目标镜头携带 D1 映射下来的 `axisCrossingReason`，连续性门禁记录越轴例外和人工确认建议并降为 warning；没有理由仍是 error 阻断。
- 验证：Node 22.16.0 一轮执行 `storyboard-continuity.test.ts`、`director-shot-map.test.ts`，16/16 通过；后端类型检查、`git diff --check` 通过。
- 未完成：系统只验证“提供了理由”，不能证明画面实际建立新轴或剪辑可读；仍需真实镜头审查。

### 2026-11-22：P1-5 不再把非静音当作对白通过

- 修改：`video-audio-analysis.ts`、`storyboard-acceptance.ts`、`video-audio-analysis.test.ts`。对白窗口非静音只表示检测到信号，验收为 warning；报告明确对白内容未比对、人工听审待完成。静音窗口仍 fail，分析错误为 warn，无对白且有音轨则不要求对白听审。新增 `accept_audio_content_unverified` 提示人工核对白人、台词、重叠和时序。
- 验证：Node 22.16.0 `video-audio-analysis.test.ts` 2/2 通过；后端类型检查、`git diff --check` 通过。未调用真实媒体或识别服务。
- 未完成：尚无人工听审界面/审计状态，也未验证 TTS/原声重复、room tone/BGM 跨镜连续和多人重叠台词；模型音频内容未验证。

## 分阶段执行计划

执行顺序按短剧单集的真实依赖推进。P0-1..5 当前清单已标记完成，属于基线能力，不在本计划中重复实现；P0-1 的共享合同打包边界已通过隔离目录构建验收，并由构建边界守卫防止回归。若后续代码核验或回归发现“完成”项不成立，再记录为回归缺陷并修复。历史“执行记录”按发生时点保留，不作为当前状态判定依据；当前状态以本清单和最新可复现证据为准。

### 阶段 0：基线与范围锁定

1. 保存开始时的 `git status --short` 和相关 diff 快照；把已有工作区变更当作输入，不覆盖、不回滚。确认测试使用隔离 DB/媒体目录。
2. 只审短剧项目内 `/drama/:id/episode/:episodeNumber` 和同集 `/edit`，按剧本、视觉资产、导演预演、分镜/逐镜生成、配音/混音、剪辑/导出画出入口与数据交接；独立 `/videos/:id` 不进入工作项或验收证据。
3. 复核本清单引用的实现和现有测试，给 P1 每项标注现状、缺口、预期文件/模块和验收证据；现有剧本页三视口截图只作为该页局部基线。

阶段 0 验收：边界明确；已有本地改动得到保留；每个待完成项能映射到短剧工作流中的页面/服务/数据；不因“测试当前基线”重复消耗时间。

### 阶段 1：剧情来源与镜头设计（P1-1、P1-2）

1. 先补齐源剧本、改写、D0/D1、分镜之间的可追溯因果证据及上游变更 stale 矩阵，覆盖整集与局部编辑、人物/场景/道具变化和重拆。
2. 再核对同一场戏的多镜头序列：建立空间、关系镜头、正反打/OTS、反应、插入、视点、眼线与切换理由，并确认结构化 coverage 真正影响落镜和提示词。
3. 将规则校验和人工影视语言判断分开；仅对确定性结构写自动测试，镜头语法质量须由样例审阅证明。

阶段 1 验收：关键剧情事实能追溯；源变化不会静默留下旧下游；同场镜头顺序、关系、切点在预演图、ShotPlan 和生成提示词中一致，且有正向和例外样例。

### 阶段 2：动作戏与跨镜连续性（P1-3、P1-4）

1. 先定义可追踪动作事件及前后状态，再覆盖打斗、比赛/较量、追逐/击球；把动作、反应、空间、道具/比分、特效和声音 cue 串为可剪辑镜头组。
2. 建立人物/场景/道具/动作/声音的镜头边界状态合同，标明由剧情导致的合法变化以及违规时的处理级别。
3. 用打斗、比赛、静态对话样例共同验证，防止规则只对动作戏有效或让普通戏无故增加镜头。

阶段 2 验收：动作因果和地理关系可读；状态从前镜传到后镜；变化有剧本依据；人工画面复核可以定位具体断点。若没有真实生成样片，只能声明规则/mock 覆盖，不得声明视觉连续性通过。

### 阶段 3：对白/声音到剪辑成片的交接（P1-5、P1-7）

1. 先补人工听审可记录状态和逐条定位，再完成对白身份/内容/时序、原声与后配去重、room tone、环境/群演/特效/配乐/静默及响度检查。
2. 建立单集镜头媒体、台词/Takes、混音、字幕、剪辑版本、导出及 current film 的来源版本关系；逐项测试内容变化后的 stale、复用、重混和恢复策略。
3. 确认剪辑预览与导出共享相同时间线和音画计划，导出结果的镜头顺序、轨道与字幕可追溯。

阶段 3 验收：非静音不再被当作对白正确；用户可看到并处理待听审项；任一源内容变化都能指出失效产物；预览和导出的计划一致。

### 阶段 4：短剧工作台可用性与阶段导航（P1-6、P1-8）

1. 使用隔离样例逐个走短剧剧本/制作、导演弹窗、分镜详情、配音、剪辑及导出关键状态；桌面、平板、窄屏对同一状态留 DOM 与截图。
2. 先登记复现步骤和影响，再修复导航、信息归属、溢出、焦点/键盘、加载/空/错误/取消/恢复及状态表达问题；不为截图而重做无缺陷页面。
3. 验证单集与剪辑工作台之间的入口、返回和 current film/任务状态衔接。

阶段 4 验收：短剧核心制作路径的关键视口和状态均有证据；发现的缺陷均有修复前后记录；独立 `/videos/:id` 页面不作为短剧工作台完成度依据。

### 阶段 5：隔离端到端与最终复核（P2-1..5）

1. P1 的数据合同稳定后再搭建临时 DB、媒体目录和 mock provider；将 P2-2 完整流转与 P2-3 失败恢复纳入同一可复现端到端套件。
2. 跑完整流程并核对 DB/API 状态、source hash、任务、镜头媒体、对白/音轨/字幕与导出顺序；记录恢复路径和不应发生的副作用。
3. 一次性运行本轮改动涉及的前后端测试、类型检查和必要构建；不对每个小改动反复跑测试。若测试失败或修改继续发生，再针对失败/新增范围补跑。
4. 真实视听质量只在有真实短剧样片并完成人工逐镜/逐轨复盘后下结论；未产生真实样片时将其列为未验证，不用 mock 或截图替代。

阶段 5 验收：隔离全流程和负向恢复可复现；变更相关验证集中通过；最终报告逐项引用代码/测试/截图或媒体证据，并保留模型和人工质量边界。

## 优先级与依赖

| 顺序 | 条目 | 依赖 | 主要交付 |
|---|---|---|---|
| 1 | 阶段 0 范围/基线复核 | 当前工作区 | 短剧路由与真实状态表 |
| 2 | P1-1 剧情依据和 stale 传播 | 基线 | 改写证据关系、编辑/重拆失效矩阵 |
| 3 | P1-2 同场戏镜头语法 | P1-1 | 镜头序列与正反打/切点样例 |
| 4 | P1-3 动作/比赛镜头覆盖 | P1-2 | 动作事件图、打斗/比赛/普通戏 fixtures |
| 5 | P1-4 跨镜连续性 | P1-1..3 | 状态合同和断点定位规则 |
| 6 | P1-5 声音内容/听审 | 当前音轨能力 | 人工听审状态、声音验收矩阵 |
| 7 | P1-7 配音/剪辑/导出交接 | P1-1、P1-4、P1-5 | canonical source 关系、stale/重混回归 |
| 8 | P1-6、P1-8 短剧 UI 与阶段衔接 | 页面/API 状态稳定 | 多视口证据、缺陷复现与修复记录 |
| 9 | P2-1..3 隔离全流程和恢复 | P1 数据合同可测 | Mock E2E、状态与副作用断言 |
| 10 | P2-4..5 真实成片/最终验证 | 前述阶段 | 实片复盘、验证汇总、限制声明 |

## 每阶段执行者回报格式

仅汇报实际完成项，每项写明：清单 ID、代码/文档文件、用户状态变更保护方式、针对性测试与退出码、页面/媒体证据、未完成与下一项依赖。未实际跑模型或剪辑媒体时，明确写“模型效果未验证”或“仅 mock 验证”。任何不可逆删除、真实项目批量迁移、带费用的生成/配音、外部上传/发布仍需根据项目授权范围和当时审批要求处理；本计划授权的是本地检查、实现、隔离测试和文档，不把模拟通过当作发布许可。
