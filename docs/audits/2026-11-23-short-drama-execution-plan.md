# 短剧模块待完成事项：分阶段执行计划

日期：2026-11-23。依据：[九项核查报告](2026-11-23-short-drama-review.md)。适用范围：短剧单集、同集剪辑、配音、混音与导出。执行计划 §1.1 的六张任务卡均已实施（含 T09.2、T08.1）；其余任务保持待完成。当前进度、验证和边界见 §1.3–§1.5；三项此前未归属的闭环任务见 §1.6（S0.1 基线产物、T13 小说结构测试迁移、T14 语义审计缺口处置），均为待完成，不视为已验收。

## 1. 执行原则与依赖

先修会改变批准内容的问题，再打通导演合同的实际消费，再验收声音/后期交接，最后完成全流程和真实成片。

```text
S0 基线、样例与事实表（S0.1）
 └→ S1 轴线、映射冲突与展示（T02/T05.1/T03）
     └→ S2 剧情、镜头、连续性（T01/T04/T05）
         └→ S3 动作/VFX/独立提示词优化（T06）
             └→ S4 声音与后期交接（T07/T09）
                 └→ S5 全状态 UI 与完整隔离 E2E（T08/T10/T13）
                     └→ S6 真实视听与收尾（T11/T12/T14）
```

阶段图表示验收门槛；各项可以先写负例和准备数据，未过前置门槛不得宣布下游已验收。F04 的诊断/回归可在 S0 提前开展，避免等到后期再定位。任务 ID 是范围标识，不要求创建额外聊天或子代理。未获明确授权不得采用多代理委派。保留所有已有工作区变更，不因测试失败回滚用户代码。

只在需要真实收费生成、上传发布或不可逆处理时取得对应范围授权。先准备具体样例、提示词差异、模型、数量和预算，再请求这一步所需确认。本计划不把“分析项目”当作真实生成或发布授权。

## 1.1 首批可直接执行的任务卡

本次修订新增 F06，并将 F04 拆为原因修复和结果回传。下表是执行入口；后文是能力目标。六项均已按修复后回归与集成结果完成；完成范围及未关闭的父任务见 §1.3–§1.5。§1.6 另行补录 S0.1/T13/T14 三项未归属任务，均为待完成。

| 顺序/任务 | 精确入口与最小改动范围 | 先写的失败断言 | 完成凭证/停止条件 |
|---|---|---|---|
| [x] 1 · T02 / F01 | `backend/src/services/storyboard-side-normalizer.ts::normalizeShotPlanSceneSides`；调用方 `storyboard-plan-document.ts::buildPlanDocument`；检查 `director-shot-map.ts::applySceneDirectorSides` | 真实 Beat→D1 映射后 B轴/理由/人物对必须保留；同 label 不同 sceneId 不互改；甲/丙不能改甲/乙；插入镜不参与 | 修改 `backend/tests/storyboard-side-normalizer.test.ts` 的整场覆盖旧规格；补 `director-shot-map.test.ts` 集成回归。无理由翻转仍应由P4报错，不能一律忽略 sides |
| [x] 2 · T05.1 / F06 | `director-shot-map.ts::buildDirectorShotMappings` 的 targets 分配和 applyHint | 两个 D1 设计竞争同一 shotId 且 wide/close_up 冲突，必须报错或重新分配；gate不可仍true；完全兼容的复用需明确合并 | 回归记录冲突 D1 ID/step/shotId；所有批准设计均有落点，修改 keyShots 顺序不能静默改变最终事实 |
| [x] 3 · T03.1 / F03 | `frontend/app/components/episode/DirectorPreviewDialog.vue::continuityStates`；参考 `director-plan-continuity.ts::normalizeDirectorContinuityStates` | 数组、shots容器、states容器同一事实均显示1条；空/坏格式明确提示，不显示“稳定” | `frontend/tests/director-continuity.test.mjs` 补行为断言；新构建页面实际展开entry/exit，与后端条数一致 |
| [x] 4 · T09.1 / F04 | `ffmpeg-merge.ts::mergeWithTransitions`、`ensureClipAudioTracks`；`merge-plan.ts::buildMergeTransitionGraph` 最终 loudnorm | 两段无声25fps各1s，补轨后不得NaN/Inf；实际画面执行160ms淡化；有声对照仍正确 | 扩展 `backend/tests/video-slice-merge.test.ts`：全静音/一有一无/正常音轨/不同帧率。保留stderr、实际seam和边界采样；别只测容差 |
| [x] 5 · T09.2 / F04 | `mergeStoryboardSlices` 返回值→`generation.ts::finalizeV3SliceChain`→现有任务结果/API/制作页 | 注入滤镜失败仍可交付时，actual=cut、fallback=true、reason存在；不可显示seamless已完成 | 保存请求接缝和实际结果，刷新后可见；失败的分段文件恢复策略不被破坏；补 mock E2E |
| [x] 6 · T08.1 / F05 | `frontend/app/components/edit/EditPreview.vue:100`；`ContextMenu.vue::onKey` | 原生radio组只有一个checked；0.5/2x选择和实际播放值同步；隐藏菜单不拦截上下键 | 点击、Tab/Shift+Tab、四方向键及焦点通过；390/1024/1440可操作，见 §1.5 |

**首批完成门槛：** 上述1–6有各自负例、修复后正例与集成证据；F01/F06的“批准设计→实际镜头”可比对；F04不再静默掩盖降级。任何一项未过，不开始把真实收费生成作为验证替代品。前四项的旧行为断言已转为正式测试的正确预期；保留修复前JSON/日志，不覆盖历史证据。S0.1、T13、T14 不在首批六项内，见 §1.6；不得因六项完成而把它们视为已验收。

## 1.2 剩余任务的执行入口与判据

“新建”是计划产物，尚不存在；列出的现有测试是复用入口，不代表已覆盖下面的所有断言。每项由当前执行者负责，无需另起代理。

| 任务 | 开始条件 / 修改入口 | 具体执行与验收 / 交付产物 |
|---|---|---|
| S0.1 | §2 S0；建议落在 `docs/audits/2026-11-23-short-drama-review/evidence/s0/` | 产出字段真值表（源稿→…→export/current film 的 ID/版本/hash/失效动作）和 A–G 固定样例的预期事实/允许创意变化；与现有 seed/fixture 对齐；T01/T10 必须引用同一事实表。未产出前 T01/T10 不得标完成；无生产凭据。 |
| T01 | S0.1事实表；`script-adaptation.ts`、`director-plan-derivations.ts`、`director-plan-context.ts` | 固定A/B/G源稿和必保事实，经过改编、局部编辑、重拆；逐条比较引用及含义；复用 `script-adaptation.test.ts`、`script-segments.test.ts`、`storyboard-v3-segment.test.ts`，输出事实覆盖表和stale前后记录 |
| T03.2 | T03.1；DirectorPreviewDialog/DirectorShotBoard | 展开动作原文、17项entry/exit和变化依据；对比后端JSON→DOM→示意；推断项有标记；截图/DOM必须来自新构建 |
| T04 | T02/T05.1；`director-plan-continuity.ts`→`director-shot-map.ts`→`storyboard-plan-apply.ts`→`video-prompts.ts`/`storyboard-tools.ts` | 先以“左手持破碗、右袖湿、比分1:0”作唯一哨兵事实，捕获落库行及批量提示词/单镜优化实际请求；明确在哪层丢失，再补按镜头版本化快照。新建合同传播测试；非法更手/改比分阻断，合法事件变化可通过；不可仅搜源码即结案 |
| T05.2 | T02/T05.1；coverage-contract/map、editorial-plan、storyboard-continuity | A/B/E逐步检查step.beatIds与目标shot.beatIds；加入“第一步B1、第二步B3但相邻目标是B2”的负例；错配应重分配或明确阻断。眼线、视点、反应、轴线例外另做人工镜序表，不以固定角度阈值代替审阅 |
| T06 | T04/T05；`pipeline-shot-ops.ts::optimizeStoryboardShot`、`video-prompts.ts`、Agent tools、现有优化UI | 先跑现有 `POST /storyboards/:id/optimize`，确认V3镜头能找到skeleton且仅改目标；再实现事件镜组和提示词差异。批量提示词已有选择ID入口，不重复建系统。C/D/F比较动作/比分/人物/对白hash，违反冻结事实不得应用；新增镜组API须另写schema和契约测试 |
| T07 | T04快照；sound-plan-generation、line-takes、dubbing、acceptance-audio-review、mix-plan | G每句对白有文本/说话人/时间/来源；配置原声+TTS替换负例检查重声；用合成信号测时序，用真实音频判语义。复用 `sound-plan-generation-e2e.test.ts`、`pipeline-dubbing-tts-e2e.test.ts`、`acceptance-audio-review.test.ts`；交付逐cue表、听审及测量报告 |
| T08.2 | F05已修；前端新构建、隔离服务；`useRemotePairing.ts`/remote调用入口 | 按第7节状态矩阵逐项记录通过/失败/未测；O01后端404约定已定位，仅复验服务器模式前端体验，禁止解除host guard来消除日志；美观结论保留具体页面/状态/截图 |
| T09.3 | T09.1/.2、T07；edit/mix/export/delivery-lineage | 对同一film依次改Take、字幕、剪辑版本，查询 `/episodes/:id/delivery-lineage` 和 `/export-checks`；on保存/预览/导出，readonly写入被拒，off不可用。复用 edit-draft-route/edit-revision-route/edit-export/mix-source/delivery-lineage 测试，记录版本ID与媒体探测 |
| T10 | T01–T07、T09关键合同已过；S0.1事实表；既有分段pipeline测试 | 新建 `backend/tests/pipeline-full-short-drama-e2e.test.ts`：同一episode串联所有站；fake provider记录每次请求并校验仅本机；每站保存ID/hash，不能预插全部下游行冒充流程执行；输出站点覆盖表和恢复轨迹 |
| T11 | T10通过；有获授权真实素材或真实生成预算 | 按第8节逐镜逐轨复盘，交付带时间码的问题表；缺真实素材标“未验证”，不关闭质量任务；不因mock160条通过判为真实成片通过 |
| T12 | T11有明确结论；T13全绿或批准白名单；T14闭环；S0.1已产出 | 检查代码、构建、页面和媒体版本一致；新建关闭记录表，包含提交/工作树摘要与证据路径；历史审计仅追加当前状态，保留原日期记录 |
| T13 | 可与 T08.2 并行；T12 前关闭；`frontend/tests/novel-*-structure.test.mjs`、`tablet-browse.test.mjs`、`remote-realtime-sync.test.mjs`；`NovelStudioFrame.vue` | 逐条处理16条已知失败：改为 iframe/宿主合同断言或运行时组件测试；移入 sidecar 的行为在 sidecar 建等价合同测试，不静默删除；输出旧断言→新断言/归属映射表。验收：16/16通过，前端全量 `npm test` 退出0（或更新后的全量计数全绿）；不得改回小说页面迎合旧测试；无法等价覆盖的项进入有到期日的已知失败白名单。 |
| T14 | 决策可立即开始；实施依赖 T04/T05/T06 或 T11；`storyboard-generation-gate.ts` 的 `semantic_audit_unavailable` | 先写决策记录：A 恢复语义审计引擎（必须有输出消费者、测试、不得空烧 token）或 B 正式接受警告并建立补偿控制（门禁/UI显式提示 + T11人工语义复核清单）；再实施并更新发布条件。验收：决策记录归档；A 有可执行审计与消费链，B 有显式警告、人工复核证据和发布说明；任何情况下不得宣称“语义审计已通过”。 |

接口表中的路径均省略公共前缀 `/api/v1`；D0/D1与计划接口另有 `/storyboard-v2` 前缀。任何新增或调整接口均先对照实际路由schema，不照文档猜请求体。

## 1.3 首四项完成记录与下一步

2026-11-23，按 §1.1 顺序完成 **T02 → T05.1 → T03.1 → T09.1**。四项是代码修复及回归完成，尚不是整条短剧生产线验收完成；本次没有额外委派或提交代码，保留既有工作区修改。

| 已完成任务 | 最终实现 / 涉及文件 | 验收凭证 |
|---|---|---|
| T02 / F01 | `storyboard-side-normalizer.ts` 按 sceneId+label 补缺省，跟随人物对/轴段；`director-shot-map.ts` 场级默认不覆盖显式矛盾；`storyboard-plan-document.ts` 更新说明 | 正常A轴、合法B轴及后续继承、无理由翻转P4阻断、三人关系、同名异场、insert；`director-plan-apply.test.ts` 捕获真实批量提示词请求中的B轴/左右（外部Agent用mock） |
| T05.1 / F06 | `director-shot-map.ts` 先规划并比较明确机位/轴线/Beat等事实；冲突 D1-MAP-13 阻断且不改输入；成功后才统一应用，兼容复用合并来源 | wide/close_up 冲突、两种设计顺序、coverage后续步骤冲突均不产生部分变更；兼容复用保留两个 D1 ID |
| T03.1 / F03 | `DirectorPreviewDialog.vue` 共用 `director-plan-continuity.ts`，展开17项入/出状态和理由；四语言文案；`Dockerfile` 补纯模块构建输入 | 前端11/11（含构建边界）；新 Nuxt 构建退出0；实际浏览器数组/shots/states条数一致，空/坏格式有提示；390/1440截图无整页横溢 |
| T09.1 / F04 | `ffmpeg-merge.ts` 完整解码判断峰值；`merge-plan.ts` 仅全零音轨跳过 loudnorm，其余保持响度处理 | 四种音轨组合含不同帧率；0.93秒边界同时含红蓝，能区分真正淡化与硬切；输出音轨可解码、无NaN/Inf。日志保存像素、时长及音频统计 |

本次最终后端定向 **47/47**；另一次媒体证据复验 **8/8**（重叠，不相加）；后端类型检查、前端构建通过。全量仍非全绿：后端1998/1999，唯一导出超时单独复测通过；前端830/846，16项小说页面结构检查失败。完整失败名称、限制和日志见 [核查报告 §6.2](2026-11-23-short-drama-review.md#62-前四项修复后的验证2026-11-23) 和 [验证记录](2026-11-23-short-drama-review/evidence/implementation-first-four/verification.json)。

**前四项完成时的下一步（历史记录，T09.2 后续结果见 §1.4）**：让 `mergeStoryboardSlices` 输出 requested/actual/fallback/reason，贯通任务持久化/API/制作页，补滤镜失败注入与刷新恢复验证；随后第6项 T08.1。T03.2（动作/全量调度核对）、T05.2（步骤与实际Beat匹配及镜头语法）、T09.3（后期交接）仍待完成。F04 整体不勾选；T03/T05/T09 父任务不勾选。

历史复现JSON和脚本不覆盖，旧脚本仍断言缺陷，不作为修复后验收命令。当前重跑使用 §9.4；未执行真实模型、发布、Docker/桌面打包或真实成片听审。

## 1.4 T09.2 接缝结果回传（2026-11-23）

已实施：`mergeStoryboardSlices` 返回 `{requested, actual, fallback, reason}`；正常无缝、硬切、单段分别如实返回，静音模式的硬切用 `silent_audio_mode`，转场失败回退用 `transition_failed`。仅在交付文件成功生成后保存结果；硬切也失败则抛错，不保存成功结果。

`generation.ts::finalizeV3SliceChain` 将结果写入现有 `sys_task.params.v3SliceMerge`，再清理分段；无需改表。现有 GET `/tasks/:id` 和 GET `/tasks?type=video&storyboard_id=...` 已返回 params，集成测试重新读取两次验证刷新保持。制作页新组件 `SliceMergeStatus.vue` 根据正在观看的本地视频匹配任务，支持历史版本及两种字段命名，显示请求/实际接缝与降级原因；旧任务无记录不推断“无缝成功”。四语言文案齐全。

验收包含：真实FFmpeg的转场失败注入→硬切像素验证；合片彻底失败→分段仍在→再次恢复成功且无新上游提交；任务DB/单项API/列表API结果一致；实际Vue组件渲染验证历史降级版与正常版切换。完整测试、构建与浏览器记录见 [核查报告 §6.3](2026-11-23-short-drama-review.md#63-t092-实施验证2026-11-23)。

**本节完成时的下一张任务卡为第6项 T08.1，现已完成，见 §1.5**。T09.3 后期交接、T03.2、T05.2 等仍待完成；F04 的两项已知修复完成，不代表所有真实视频接缝的创作质量已验收。

## 1.5 T08.1 倍速选择与键盘操作（2026-11-23）

已完成 F05：`EditPreview.vue` 改用带标签的原生单选输入，组使用现有多语言“预览倍速”作可访问名称；`useId()` 隔离实例的单选组名。checked 取自 previewSpeed，点击和方向键经原有 speed-set 链路更新实际播放速率；选中高亮取自 checked，键盘焦点有2px描边。Tab只进入已选项一次，再进入进度条；Shift+Tab返回已选项。

真实页面另复现了阻碍验收的键盘冲突：两个隐藏的 `ContextMenu` 仍处理 window keydown，preventDefault 吞掉上下键。`onKey` 新增 show 守卫；四方向键、首尾循环及空格选择均通过，时间线未被误操作。可见字幕菜单的上下键与 Escape 也已复验。

最终定向22/22、新构建退出0；前端全量837/853通过，既有16项小说页面检查仍失败，逐名见核查报告 §6.2。新构建、隔离只读剪辑页在390/1024/1440下均通过选择状态、焦点、点击、键盘和真实媒体播放验证，整页无横溢。完整证据见 [核查报告 §6.4](2026-11-23-short-drama-review.md#64-t081-实施验证2026-11-23) 和 [verification.json](2026-11-23-short-drama-review/evidence/t08-1/verification.json)。

**T08 仍为部分完成**：T08.2 的各页面全状态、模态焦点、触控尺寸和实际读屏体验仍待验收；本项只关闭倍速选择问题，不代表整套 UI 或完整剪辑工作流已验收。其余任务按 §1.2 的依赖和判据执行。

## 1.6 三项未归属项的补录（2026-11-23）

本节只补计划，不代表已实施、已修复或已验收。以下三项在核查报告中已有证据或明确缺口，但此前的 T01–T12 没有独立任务、负责人或关闭条件；现补录为 **S0.1、T13、T14**，均保持未完成。核查报告 §7 的勾选状态在 T12 收尾时同步；在此之前以本节和 §1.2 为准。

| ID | 为什么补录 | 开始条件 / 入口 | 失败断言或决策问题 | 完成条件 / 停止条件 |
|---|---|---|---|---|
| S0.1 基线产物 | T01/T10 依赖 S0 事实表，但 `docs/audits` 下没有字段真值表和 A–G 样例预期事实的产物 | §2 S0；建议落在 `docs/audits/2026-11-23-short-drama-review/evidence/s0/` | T01 无法证明“关键事实零遗漏”；T10 无法判断串联断言是否符合预期事实 | 字段真值表、A–G 样例矩阵、fixture manifest 和失效动作表已产出并被 T01/T10 引用；无生产凭据；未产出前 T01/T10 不得标完成 |
| T13 小说结构测试迁移 | 16 条前端失败是当前全量门禁的红项，但没有任务负责关闭 | `frontend/tests/novel-*-structure.test.mjs`、`tablet-browse.test.mjs`、`remote-realtime-sync.test.mjs`、`NovelStudioFrame.vue` | 先跑全量记录16条失败；旧断言仍在搜索已迁走的页内组件/样式/刷新调用 | 16/16通过；前端全量 `npm test` 退出0；输出旧断言→新断言/归属映射；无法等价覆盖的项进入有到期日的白名单并阻止 T12 |
| T14 语义审计缺口处置 | `semantic_audit_unavailable` 被记录为警告，但没有任务决定恢复还是正式接受；确定性门禁不能冒充语义复核 | `storyboard-generation-gate.ts`；T04/T05/T06；T11 | 决策问题：A 恢复语义审计并接入消费者，还是 B 接受警告并建立人工复核补偿 | A：有可执行审计、输出消费者和测试，不得空烧 token；B：门禁/UI显式提示，T11人工语义复核清单和发布说明；无论 A/B 都不得宣称“语义审计已通过” |

**执行顺序：** S0.1 应在 T01/T10 的新增工作前完成；T13 可与 T08.2 并行，但必须在 T12 前全绿或有批准的到期白名单；T14 的决策记录可立即开始，A/B 实施分别依赖 T04/T05/T06 或 T11。三项都不改变已完成的六张任务卡结论，也不改变现有 16 条失败和“真实视听未验证”的事实。

## 2. S0：基线与验收样例

### 任务

1. 阅读最近 AGENTS.md、核对 git status/diff；区分既有修改和本任务新修改。复用本轮证据，不把历史测试计数冒充新运行。
2. 建立字段真值表：源稿、剧本、D0/D1、Beat、Shot、generation slice、台词、Take、sound cue、film、mix revision、edit revision、export/current film；每项记录 ID、版本/hash、引用关系和失效动作。
3. 定义固定样例集，先写预期事实，再运行规划器：

| 样例 | 内容与断言重点 |
|---|---|
| A 对话 | 双人→第三人进入；建立空间、OTS/反打、反应和眼线；不因换角度改变人物世界坐标 |
| B 信息揭示 | 人物发现证物→插入→反应；信息出现前不能在前镜泄露 |
| C 打斗 | 起势→格挡/接触→局势转折→落点→双方反应；明确手别、武器、伤痕与可剪端点 |
| D 比赛/比拼 | 出手/击球/招式→运行路径→结果→比分或胜负→反应；器材、回合、边界可追踪 |
| E 越轴/追逐 | 方向持续、可解释轴线重建；合法越轴保留，无依据反转报错 |
| F 普通静态戏 | 不强行增加群演、爆炸、慢镜或复杂运镜；缺省值有明确标识 |
| G 跨场与后期 | 内景→外景，旁白/内心OS/开口对白并存，BGM/room tone/静默和字幕交接 |

4. 隔离 DB、文件和 mock provider；真实媒体时长与 fixture 声明一致。本轮UI fixture的“12s声明/4s色块”仅供布局，不能用于同步质量验收。

### S0.1 基线产物（新增，待完成）

- 字段真值表：源稿、剧本、D0/D1、Beat、Shot、generation slice、台词、Take、sound cue、film、mix revision、edit revision、export/current film 的 ID、版本/hash、引用关系和失效动作。
- A–G 样例矩阵：每个样例的源稿、预期动作/台词/场次、必保事实、允许创意变化和禁止增造项；先写预期事实，再运行规划器。
- fixture manifest：样例媒体、数据库种子、provider 替身的路径/版本/时长/校验和；声明时长必须与实际媒体一致。
- 产物落在稳定的 evidence 路径并在本计划 T01/T10 中引用；未产出前 T01/T10 不得标完成。

### 验收

- 每个样例有源稿、预期动作/台词/场次和允许创意变化；无生产凭据和付费请求。
- 明确 readonly/on/off 模式及是否启用配音；不能将禁用按钮误判为功能故障。

## 3. S1：先修轴线与调度展示（T02/T03）

### T02：F01 轴线归一化（已完成）

- 主要文件：`storyboard-side-normalizer.ts`、`storyboard-plan-document.ts`、`director-shot-map.ts`、相关 continuity 与 side-normalizer 测试。
- 先增加会失败的回归：两个镜头均有 D1 映射，第二镜声明新轴及理由，归一化后仍保持批准内容；同 label 不同场次互不覆盖。
- 区分补缺省、冲突、合法新轴三种情况；以稳定场次/动作轴段定位，不用整场唯一左右约束压平所有机位。
- 保留显式轴线、眼线和左右；矛盾返回结构化问题供修复，不在批准后静默改写。
- 必须增加同轴正反打、人物移动重新建轴、插入镜头、三人对话和无理由翻转样例。检查当前 normalizer 测试中“整场换人物对”的错误预期，按批准事实不被覆盖重新定义规格。

**验收：** F01 复现变为“合法 B 轴保留”；无理由翻转仍被门禁发现；D1预览、ShotPlan、落库与提示词四处一致。旧复现脚本保留为历史；当前正确行为在正式测试中验证，见 §1.3。

### T03：F03 展示归一化及全量调度核对

- 主要文件：`DirectorPreviewDialog.vue`、`DirectorShotBoard.vue`、`director-blocking-layout.js`、共享合同模块。
- 统一数组、`{shots:[]}`、`{states:[]}` 和 legacy容器；优先复用后端同等的纯解析器或共享 schema，避免新增独立解释。
- 展示动作事件描述、参与者、方向、前后状态、特效/声音及其镜头引用；连续性展示 entry/exit/变化依据和例外，不能只列“稳定”。
- 明确3D示意的推断项与已批准事实；现有启发式相机距离/高度不能当作实拍或模型精确参数。

**验收：** 所有支持格式显示相同数量和事实；点击问题可定位场次/镜头；结构化镜头覆盖的文字、示意和最终落镜顺序一致。

## 4. S2：剧情、镜头语言与连续性（T01/T04/T05）

### T01：剧情因果与台词覆盖

- 主要模块：`script-adaptation`、`director-plan`、`director-plan-derivations`、`director-plan-context`、`beat-shot-plan`。
- 建立原文事实→改编依据→场次/Beat→镜头映射；审阅动作、信息揭示、关系变化及重要台词，避免只证明 sourceRefs 的字符串存在。
- 改写允许压缩、合并和视觉化，但须记录结果/理由/目标；不允许为通过覆盖检查而任意复用无关原文。
- 验证源稿、局部剧本、资产新增/删除、参考图内容和D1变更的 stale 传播；局部重拆只替换目标场景并正确重排引用。

**验收：** A/B/G样例关键事实零无说明遗漏/增造；逐句对白可比对；上游修改明确阻断或标过期，并给出恢复操作。

### T04：完整状态进入生成与验收

- 主要模块：`director-plan-continuity`、`director-shot-map`、`storyboard-plan-apply`、`storyboard-v3-production`、`storyboard-tools`、`video-prompts`、`storyboard-acceptance`。
- 把按镜头绑定的 entry/exit/changes 编译成版本化快照，优先复用 planId/planVersion 回指，不把大量任意 JSON 塞入 description 后再反解析。
- 状态至少覆盖身份、造型、姿势、手别/道具状态、朝向、地标、天气/光线、群演、伤痕、速度和VFX；区分人物世界位置与随相机变化的屏幕位置。
- 规划期对未知字段给清晰提示；动作戏进入生产时明确必填范围、可不适用理由及人工例外。禁止“字段不存在便视为连续性通过”。
- 验收上下文使用同一快照；前镜尾帧/当前参考/后镜首帧联合检查，并保留自动未知和人工结论。

**验收：** 手别、服装、道具损坏、比分、光线的合法变化有事件；非法变化可定位；改变快照使旧提示词/验收过期。

### T05：先修F06映射冲突，再验电影/电视剧镜头语法

- 主要模块：`director-coverage-contract`、`director-shot-map`、`beat-shot-plan`、`editorial-plan`、`storyboard-continuity`；参考来源见核查报告第8节。
- 审阅清单：空间是否可读；主观/客观视点是否清楚；正反打/OTS是否成对；眼线、背景与光源是否匹配；反应镜头服务谁；插入是否揭示必要信息；动作切点是否衔接；景别和角度变化是否有情绪/信息依据。
- T05.1：先计算所有keyShot分配，检查同一目标的机位/Beat/动作事实冲突，再应用；禁止后写静默覆盖。兼容复用有明确合并语义，无法分配时回P1补镜或报错。
- T05.2：将 coverage步骤与Beat/动作事件绑定，不以“本场还有几个镜头”机械套用，避免步骤覆盖到无关内容或相互覆盖。
- 30度/180度等用于审阅提示，创作例外保留理由和复核；不强制每场都有固定数量的全景、OTS和特写。

**验收：** A/B/E三类样例从D1到实际镜序可追溯；正例、错误例、创作例外分别有证据；实际影像质量交S6判断。

## 5. S3：动作、比赛、特效及独立提示词优化（T06）

### 5.1 建议的动作镜组合同

按动作事件建立：`actionId/eventId → directorShotId → shotId → sliceId`。每个镜头明确下列内容：

| 字段组 | 必须表达的事实 |
|---|---|
| 动作 | 主体、对象、起点、方向、接触/变化、结果、剪切端点、前后状态 |
| 镜头覆盖 | 地理全景、主动作、双方反应、细节、必要的强调/慢镜；可说明不适用 |
| 比赛/比拼 | 回合、动作胜负、比分前后、器材、边界；结果镜不能凭空改变得分 |
| VFX | 效果形态、发出/接触位置、颜色尺度、时间窗口、遮挡关系、衰减和残留 |
| SFX | 与动作落点对应的声音cue；片内/后期来源、避免重复 |
| 相机 | 景别、角度、一个主要运动及跟随对象；不同时堆相互矛盾的运动 |
| 连续性 | 服装、身份、空间、手别、道具、伤痕、残留特效、速度的出入状态 |

先核对 `vfxCueIds` 是否能解析到有内容、可版本化的定义；无定义时显式报错，不能输出裸 ID 给模型。

### 5.2 独立优化入口与边界

复用现有单镜优化/提示词编辑入口，增加动作镜组上下文与锁定事实，避免另建脱离生产链的提示词系统。

1. 支持只优化一个镜头，或同一动作事件的一组镜头；展示目标ID和影响范围。
2. 优化前捕获 plan/D1/资产/动作hash；优化后展示差异、保留旧版，可选择应用或撤回。
3. 锁定角色身份、出场人数、场景、对白原文、动作结果/比分、左右轴线和持物手别；不得因追求视觉效果改动剧情事实。
4. 可调整光影、冲击感、粒子/烟尘/水花、节奏、景深和可执行运镜；变更镜头数/时长/切点须回计划层重新审阅并重算切片，不能只改文本。
5. 按实际模型能力编译提示词和参数。单镜连续动作、多镜头原生生成、首尾帧/多参考图是不同能力；不把一种模型格式硬套给所有模型。
6. 先试低成本隔离mock，真实生成前列明候选提示词、模型与预算。

### 5.3 单镜提示词示例（设计示例，尚未接入）

```text
镜头目的：表现格挡瞬间的冲击，承接前镜逼近，切向后镜退步反应。
锁定事实：甲深色袖口/乙浅色上衣；甲画面左向右；右拳被乙左前臂挡住；未命中脸部；无人跌倒；不新增人物和武器。
机位：侧面中近景，低机位，短距离横向跟随格挡接触点。
0–1秒：乙抬起左前臂，甲右拳沿既定方向逼近；承接前镜动作端点。
1–2秒：拳与前臂接触，袖口轻震，少量汗珠沿冲击方向散开；接触声只有一次。
2–4秒：拳势被挡住，双方重心微移；汗珠消散，定格在可接退步反应的末姿。
声音：一次短促布料/接触拟音；延续面馆room tone；不新增对白。
限制：保持手别/服装/空间；不凭空增加光束、火焰、字幕或胜负变化。
```

示例用可观察动作表达冲击力；更夸张的风格化特效须先获该项目设定支持。时间段须按实际模型与切片能力调整，不强制所有模型理解时间码。

### 验收

- C/D/E/F样例覆盖打斗、击球/比赛、追逐、非身体比拼和普通戏；动作因果可读，普通戏不被强制特效化。
- 优化输出可以逐项证明事实未变；单镜重生成保留镜组上下文，其余镜头不被重写。
- 规划阶段的覆盖提示不能替代最终可剪镜头；真实“炫酷”由S6盲审/对照评价，不承诺只凭文本保证。

## 6. S4：声音、剪辑、混音与导出（T07/T09）

### T07：声音完整性

- 模块：`sound-plan-generation`、`voice-profile`、`line-takes`、`dubbing`、`timeline`、`video-audio-analysis`、`acceptance-audio-review`、`mix-plan`与音频渲染。
- 逐句核对说话人、开口/内心OS/旁白分类、文本、发音、时间和重叠；非静音只能证明有信号。
- 明确原声、TTS、拟音、背景音乐、环境/room tone、群演声、静默的来源，替换对白时避免两份人声叠加。
- 场景底噪跨镜持续，动作拟音对齐接触点；音乐渐变/ducking、静默和响度目标按最终成片检查。
- 保留待审/接受/拒绝/重试；修改Take/文本/源视频后，旧听审及相关产物失效。

**验收：** G样例中对白身份/内容/时序逐条可定位；环境与拟音覆盖完整；最终文件峰值/响度符合项目预设，无削波，人工可听清。以测量和实际听审结果记录，不预设所有项目同一阈值。

### T09：后期交接与F04降级

- 模块：`film-hub`、`delivery-lineage`、`edit-*`、`mix-plan`、`export-service`、`ffmpeg-merge`。
- T09.1：优先用 `recheck-media.mjs` 复现全静音补轨的NaN/Inf，选用有限值/静音检测或经过验证的响度策略；诊断对照的 anull 不能直接替代所有声音处理。分别覆盖全静音、混合有无声、常规有声和帧率变化。
- T09.2：结构化返回实际接缝、音频跨淡化、回退原因和目标时长；页面可见，交付记录保留；用故障注入验证回退，不依赖当前FFmpeg恰好出错。
- T09.3：以下完成后期版本交接。
- 核对 source film/current film、草稿、revision和export的区别；换源需明确，不静默绑定新成片。
- 对镜头重生/删改顺序和时长、Take切换、字幕改字、BGM/环境声、音频模式、剪辑裁剪/变速逐项测试 stale 范围。
- 浏览器预览可能是近似；选用服务端预览/最终导出作权威比对，检查裁剪、变速、字幕、叠加、转场和声音，按实际支持能力验收。
- 检查共享源文件被替换后的内容指纹覆盖；远程相同URL原位换内容无法由本地指针识别时，明确要求重新取材/刷新版本。

**验收：** 预览与导出引用同一已确认版本；降级不能显示为原要求完全通过；导出可回溯到确切音视频和字幕来源。并发、版本冲突、取消、进程重启和下载恢复不重复外部提交。

## 7. S5：完整页面和同一项目E2E（T08/T10）

### T08：美观易用与功能验证矩阵

每页在390/1024/1440下核对同一数据状态；时间线可内部滚动，整页不应被挤出视口。

| 页面 | 必查状态/操作 |
|---|---|
| AI剧本 | 空稿、长稿、分段/全文、未保存、保存冲突、局部改写、资产绑定、跳回视频 |
| D0/D1 | 草稿/批准/stale/警告/错误、例外理由、版本差异、合同摘要/展开、键盘关闭与焦点返回 |
| 制作 | 资产缺失、生成排队/运行/失败/取消/恢复、提示词编辑、单镜优化、验收阻断与问题定位 |
| 配音/混音 | 未开启/缺音色/部分失败/长台词，试听、Take切换、拖动、静音/独奏、范围试听和保存版本 |
| 剪辑 | off/readonly/on、加载/空/缺媒体、播放/定位/逐帧、裁剪/变速/字幕/叠加/转场、撤销、冲突与返回 |
| 导出 | 缺失来源、stale、可导出、进行中、取消、失败恢复、完成/current film与版本血缘 |

- T08.1/F05已完成倍速的真实可访问树、Tab/方向键、可见焦点及组名验证，见 §1.5；T08.2继续检查其余控件、快捷键、实际读屏及模态焦点约束。
- 记录文字层级、密度、关键按钮层级、次要文字对比度与可点击尺寸；只针对复现问题改样式。
- O01已定位为非桌面守卫约定；复验前端是否正确视为功能不可用，保留接口保护。新构建与接口版本必须记录；不能在有错误时记录“控制台零错误”。
- T13 负责关闭16条小说结构测试；T08.2 与 T13 可并行，但 T12 前 T13 必须全绿或有批准的到期白名单。

**验收：** 逐项保存DOM、截图和步骤；截图必须对应实际页面，不能用独立换人页替代短剧制作。

### T10：完整E2E

复用已有分段套件，新增一条同一episode的串联路径：

```text
源稿 → D0生成/人工审批模拟 → 剧本改编/覆盖审批 → 资产绑定
→ D1生成/审批 → V3创建/门禁/确认/落镜
→ 声音/逐镜提示词 → mock生成/续段/下载 → 预检与验收/听审
→ TTS/字幕/混音 → 成片 → 剪辑编辑版本 → 预览/导出 → current film
```

逐站断言ID、hash、镜头顺序、真实媒体时长、对白数量/时间、声音轨和字幕；注入上游修改、取消/重启、下载失败、服务不可用、合并降级和冲突。不能把“创建一个V3草案”当成“V3确认落镜已覆盖”。预期事实必须引用 S0.1 的 A–G 样例矩阵，不得临时另造一套。

**验收：** 正向全程可重复；负向有正确阻断和恢复定位；所有外部调用只到本地fake endpoint；文件和状态可清理，无生产数据改动。

## 8. S6：真实成片复盘与最终交付（T11/T12）

### T11：真实视听验收

优先使用用户已授权可审阅的真实成片；缺少时先准备生成任务清单与预算，再取得必要授权。至少覆盖A/C/D/G及一个创作例外，不能只挑最简单的一镜。

记录每镜：身份/服装、场景/地标、轴线/眼线、动作起止/手别/道具、动作结果/比分、VFX持续与遮挡、对白/口型/音色、拟音/room tone/BGM、切点与接缝。每项保留问题时间码、证据帧、音频片段、是否可剪和修复动作。

指标同时记录分母：镜头成功率、连续性错误数、台词漏字/错人/重复数、重生次数、可剪镜头比例、耗时与费用。炫酷程度由至少明确的一套审阅量表或候选对照评估，不能用“高质量/电影级”字样充当结果。

验收目标是可追溯、可检测、可恢复，并对选定成片形成证据；不承诺生成模型在所有情况下绝对一致。

### T12：文档与验证收尾

- 更新历史清单的当前状态，修正单段V3、切片消费和已修警告文案的过时描述；保留历史发生时点。
- 在最终源码状态集中运行相关测试、类型检查、必要前端构建；新增错误或继续改动才补跑。
- 如涉及桌面/Docker资源边界，另验打包上下文，不能以本地开发成功推断安装包包含改动。
- 逐项关闭 T01–T11、T13、T14，并确认 S0.1 已产出且被 T01/T10 引用；未通过项写清缺的证据，不以测试数量代替功能完成。T13 未全绿且无批准白名单、T14 未闭环（无决策或对应实施/补偿）、S0.1 无产物时不得关闭 T12。

## 9. 可复现命令与结果模板

### 9.1 修复前历史复现命令（不可作为修复后通过门槛）

```sh
cd /Volumes/软件目录/comfyui/工具/huobao-drama/backend
/Users/ysmac/.nvm/versions/node/v22.16.0/bin/node --import tsx ../docs/audits/2026-11-23-short-drama-review/evidence/recheck-contracts.mjs
/Users/ysmac/.nvm/versions/node/v22.16.0/bin/node --import tsx ../docs/audits/2026-11-23-short-drama-review/evidence/recheck-media.mjs
/Users/ysmac/.nvm/versions/node/v22.16.0/bin/node --import tsx --test tests/remote-routes.test.ts tests/storyboard-side-normalizer.test.ts tests/director-shot-map.test.ts
```

以下描述是修复前运行结果；前两条含旧缺陷断言，修复后预期不能全部成立，勿用其退出码验收新实现。第一条确认当时错误行为。第二条自建临时数据库/色块/音频并清理，stdout末尾 `RECHECK_RESULT` 包含有声成功、无声回退和loudnorm对照；stderr中的故障是复现目标。换二进制版本后必须重新判读，不能固定要求所有环境都失败。第三条本次21/21，但含旧规格与覆盖盲点，须按任务卡调整。

### 9.2 UI隔离重现入口

以下在单独终端启动本地测试服务；前端构建会更新生成目录，应先记录现有构建，不覆盖业务源码。seed只是布局样例，声明12s/媒体4s，不能用来做T07/T09音画同步断言。同步用例须另生成等长媒体。

```sh
cd /Volumes/软件目录/comfyui/工具/huobao-drama/frontend
/Users/ysmac/.nvm/versions/node/v22.16.0/bin/node node_modules/nuxt/bin/nuxt.mjs generate
cd ../backend
HUOBAO_AUDIT_ROOT=$(mktemp -d /tmp/huobao-ui-recheck.XXXXXX)
HUOBAO_FIXTURE_ROOT="$HUOBAO_AUDIT_ROOT" /Users/ysmac/.nvm/versions/node/v22.16.0/bin/node --import tsx scripts/seed-video-audit-fixture.ts
HUOBAO_DATA_DIR="$HUOBAO_AUDIT_ROOT" SQLITE_PATH="$HUOBAO_AUDIT_ROOT/huobao.sqlite3" STORAGE_PATH="$HUOBAO_AUDIT_ROOT/static" WORKSPACE_PATH="$HUOBAO_AUDIT_ROOT/workspace" FRONTEND_DIST="$PWD/../frontend/.output/public" MYSQL_AUTO_IMPORT=false PORT=5791 HOST=127.0.0.1 EDIT_WORKSPACE=readonly /Users/ysmac/.nvm/versions/node/v22.16.0/bin/node --import tsx src/index.ts
```

按seed输出的实际dramaId/episodeId进入 `/drama/<dramaId>/episode/1` 及同路径 `/edit`，不要硬编码数据库ID；后端API episodeId与页面episodeNumber不同。模式测试停止服务后只改 `EDIT_WORKSPACE=on/off` 重新启动。服务在前台运行，Ctrl-C停止；本轮已执行新构建和隔离启动，并验证 D1 连续性弹窗；其余模式和页面仍按第7节待验。付费生成按钮不在布局复现范围。配音开关按 `app-settings.ts` 与该集音频设置在临时数据中配置，不能用未启用状态代替配音操作验收。

### 9.3 修改后的定向回归基线

当前环境better-sqlite3采用Node22；以下命令显式指定解释器，不重编用户依赖。新建回归文件需加入对应命令；不要冻结测试总数。生成类测试仅使用已核对为隔离DB/fake provider的文件。

```sh
cd /Volumes/软件目录/comfyui/工具/huobao-drama/backend
/Users/ysmac/.nvm/versions/node/v22.16.0/bin/node --import tsx --test tests/storyboard-side-normalizer.test.ts tests/director-plan.test.ts tests/director-shot-map.test.ts tests/director-action-chains.test.ts tests/director-continuity-contract.test.ts tests/director-traceability.test.ts tests/storyboard-v3-segment.test.ts tests/storyboard-gate.test.ts tests/acceptance-audio-review.test.ts tests/video-slice-plan.test.ts tests/video-slice-merge.test.ts
/Users/ysmac/.nvm/versions/node/v22.16.0/bin/node --import tsx --test tests/pipeline-state-e2e.test.ts tests/pipeline-generation-mock-e2e.test.ts tests/pipeline-dubbing-tts-e2e.test.ts tests/pipeline-acceptance-e2e.test.ts tests/pipeline-failure-recovery-e2e.test.ts tests/pipeline-lineage-matrix-e2e.test.ts
/Users/ysmac/.nvm/versions/node/v22.16.0/bin/node node_modules/typescript/bin/tsc --noEmit
cd ../frontend
/Users/ysmac/.nvm/versions/node/v24.21.0/bin/node --test tests/director-approval.test.mjs tests/director-action-chains.test.mjs tests/director-continuity.test.mjs tests/director-derivations.test.mjs tests/director-blocking-layout.test.mjs tests/storyboard-pipeline-ui.test.mjs tests/acceptance-audio-review.test.mjs tests/delivery-lineage-ui.test.mjs tests/episode-loading-state.test.mjs
```

构建/全量检查由实际修改范围决定，并记录完整命令与退出码。F01/F03修复前复现脚本退出0仅证明缺陷复现。

每项回报必须包含：`任务ID、结论、改动文件、既有用户变更保护、命令/退出码、数据/API/页面/媒体证据、仍缺内容、下一依赖`。真实生成和人工视听未做时必须直写“未验证”，不能从mock推导电影质量。

### 9.4 首四项当前验证命令（已执行）

以下从仓库根开始；后端环境与原生 SQLite 依赖使用 Node22，前端行为测试使用现有 Node24。临时路径只用于隔离测试，不指向用户项目；`npm test` 全量结果须照实记录，不能因定向通过覆盖失败记录。

```sh
cd /Volumes/软件目录/comfyui/工具/huobao-drama/backend
HUOBAO_VERIFY_ROOT=$(mktemp -d /tmp/huobao-first-four-verify.XXXXXX)
export HUOBAO_DATA_DIR="$HUOBAO_VERIFY_ROOT"
export SQLITE_PATH="$HUOBAO_VERIFY_ROOT/test.sqlite3"
export STORAGE_PATH="$HUOBAO_VERIFY_ROOT/storage"
export WORKSPACE_PATH="$HUOBAO_VERIFY_ROOT/workspace"
export MYSQL_AUTO_IMPORT=false
export PATH="/Users/ysmac/.nvm/versions/node/v22.16.0/bin:$PATH"
node --import tsx --test tests/storyboard-side-normalizer.test.ts tests/director-shot-map.test.ts tests/director-plan-apply.test.ts tests/storyboard-continuity.test.ts tests/storyboard-v3-segment.test.ts tests/video-slice-merge.test.ts tests/merge-plan.test.ts
node node_modules/typescript/bin/tsc --noEmit
npm test
node --import tsx --test tests/export-projection.test.ts
cd ../frontend
/Users/ysmac/.nvm/versions/node/v24.21.0/bin/node --test tests/director-continuity.test.mjs tests/build-context-boundary.test.mjs
PATH="/Users/ysmac/.nvm/versions/node/v24.21.0/bin:$PATH" npm test
node node_modules/nuxt/bin/nuxt.mjs generate
```

独立媒体复验：在backend目录执行 `node --import tsx --test tests/video-slice-merge.test.ts`；记录每个色块用例的测试诊断JSON（before/seam/after/时长/audioStats），临时媒体由用例清理。实际运行命令、解释器、退出码与SHA256摘要保存在 [verification.json](2026-11-23-short-drama-review/evidence/implementation-first-four/verification.json)。9.4 是可复跑入口；原始日志中的运行顺序/临时路径以记录为准。

### 9.5 T09.2 验证入口

沿用 §9.4 的隔离环境；backend 用 Node22，frontend 用 Node24 执行行为测试。新构建仍用 Node22 Nuxt generate。

```sh
# backend目录
node --import tsx --test tests/video-slice-merge.test.ts tests/pipeline-generation-mock-e2e.test.ts tests/video-recovery.test.ts
node node_modules/typescript/bin/tsc --noEmit
npm test
# frontend目录（切换Node24）
node --test tests/slice-merge-status.test.mjs
npm test
# frontend构建（Node22）
/Users/ysmac/.nvm/versions/node/v22.16.0/bin/node node_modules/nuxt/bin/nuxt.mjs generate
```

结果与限制：[T09.2 验证记录](2026-11-23-short-drama-review/evidence/t09-2/verification.json)。失败注入只作用于本地FFmpeg边界；所有生成/恢复请求指向测试自建localhost服务，未调用真实模型或修改生产数据库。

### 9.6 T08.1 验证入口

```sh
# frontend目录，Node24
node --test tests/edit-preview-speed.test.mjs tests/edit-preview-sync.test.mjs tests/edit-preview-transition.test.mjs tests/film-ui-structure.test.mjs tests/edit-frame-ui.test.mjs
npm test
# frontend目录，Node22构建
/Users/ysmac/.nvm/versions/node/v22.16.0/bin/node node_modules/nuxt/bin/nuxt.mjs generate
# backend目录，使用隔离临时数据启动，只读预览无需真实模型
HUOBAO_T081_ROOT=$(mktemp -d /tmp/huobao-t081-ui.XXXXXX)
HUOBAO_FIXTURE_ROOT="$HUOBAO_T081_ROOT" /Users/ysmac/.nvm/versions/node/v22.16.0/bin/node --import tsx scripts/seed-video-audit-fixture.ts
HUOBAO_DATA_DIR="$HUOBAO_T081_ROOT" SQLITE_PATH="$HUOBAO_T081_ROOT/huobao.sqlite3" STORAGE_PATH="$HUOBAO_T081_ROOT/static" WORKSPACE_PATH="$HUOBAO_T081_ROOT/workspace" FRONTEND_DIST="$PWD/../frontend/.output/public" MYSQL_AUTO_IMPORT=false PORT=5793 HOST=127.0.0.1 EDIT_WORKSPACE=readonly /Users/ysmac/.nvm/versions/node/v22.16.0/bin/node --import tsx src/index.ts
```

启动后使用 Playwright `browser_run_code_unsafe` 加载 [browser-check.js](2026-11-23-short-drama-review/evidence/t08-1/browser-check.js)，打开隔离样例 `/drama/1/episode/1/edit`。脚本断言三个宽度下初始1×仅一项checked、点击0.5/2×、实际video.playbackRate及播放推进、Tab/Shift+Tab、四方向键/循环、空格、2px可见焦点、无整页横溢，并复验可见菜单上下键/Escape。更换项目目录时同步调整脚本的截图输出目录；端口变更时同步调整URL。

结果：[browser.json](2026-11-23-short-drama-review/evidence/t08-1/browser.json)、[验证汇总](2026-11-23-short-drama-review/evidence/t08-1/verification.json)。浏览器保留非桌面 `/api/v1/remote/status` 的404记录；O01前端体验由T08.2继续验收。本次不改后端、生产数据库，不运行真实生成、发布或桌面打包。

### 9.7 三项补录验证入口

- **S0.1**：人工审阅字段真值表、A–G 样例矩阵和 fixture manifest；在本计划 T01/T10 中检查引用路径；没有产物时 T01/T10 不得记录完成。
- **T13**：frontend 目录，Node24：

  ```sh
  node --test tests/novel-*.test.mjs tests/tablet-browse.test.mjs tests/remote-realtime-sync.test.mjs
  npm test
  ```

  记录16条旧断言的逐项去向；全量退出0或按批准的到期白名单记录，不能用“定向通过”替代全量。
- **T14**：先产出决策记录（A 恢复语义审计 / B 接受警告并补偿），再执行对应回归。A 的后端定向测试复用 §9.3；B 的人工语义复核证据并入 T11。任何情况下都不得以确定性门禁通过代替语义审计结论。
