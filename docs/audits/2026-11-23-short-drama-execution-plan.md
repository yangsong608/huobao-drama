# 短剧模块待完成事项：分阶段执行计划

日期：2026-11-23；更新：2026-11-26。当前入口：[2026-11-25 主干收尾复核](2026-11-25-main-closeout.md)（Windows 依赖恢复后自动化/构建门禁已全绿；剩余人工证据见 §1.16）。依据：[九项核查报告](2026-11-23-short-drama-review.md)。适用范围：短剧单集、同集剪辑、配音、混音与导出。执行计划 §1.1 的六张任务卡均已实施；S0.1/T01/T04/T06/T09.3 仅可表述为代码与自动化完成，父任务是否关闭仍取决于真实请求捕获、真实 runner、听审或视觉质量证据。T08.2 已记录核心矩阵、导出弹窗及非语音 live 子范围，并修复 §1.13 已发现的制作/剪辑/导出缺陷（§1.14）；AI 剧本的保存边界、全文/单段冲突与显式覆盖已在隔离环境完成自动化及 live 验收（§1.15），但完整键盘、实际读屏、实体设备、语音状态和真实模型改写质量仍未关闭。T10 的隔离 E2E 已补入剪辑真实渲染/导出及派生成片血缘；真实视觉与模型验收仍归 T11。T07/T14 未完成听审前不关闭，T12 保持未关闭。最终全量门禁与页面复验见 §1.15。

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
| S0.1 | §2 S0；产物见 [字段真值表](2026-11-23-short-drama-review/evidence/s0/field-truth-table.md)、[A–G 样例矩阵](2026-11-23-short-drama-review/evidence/s0/sample-matrix.md)、[fixture manifest](2026-11-23-short-drama-review/evidence/s0/fixture-manifest.json) | 字段真值表（源稿→…→export/current film 的 ID/版本/hash/失效动作）、A–G 预期事实/允许变化/禁止增造、隔离 fixture 媒体与 hash 已产出；T01/T10 必须引用同一事实表。无生产凭据。 |
| T01（已完成代码/自动化 2026-11-23） | S0.1事实表；`script-adaptation.ts`、`director-plan-derivations.ts`、`director-plan-context.ts` | 固定A/B/G源稿和必保事实，经过改编、局部编辑、重拆；逐条比较引用及含义；复用 `script-adaptation.test.ts`、`script-segments.test.ts`、`storyboard-v3-segment.test.ts`，输出事实覆盖表和stale前后记录 |
| T03.2（完成 live DOM 2026-11-23） | T03.1；DirectorPreviewDialog/DirectorShotBoard | 动作原文/17项entry-exit/覆盖/推断标记已在隔离服务 live DOM 验证（1440 与 329 窄视口）；变化依据由单元测试覆盖；见 [T03.2 证据](2026-11-23-short-drama-review/evidence/t03-2-live-dom.md) |
| T04（代码/自动化完成，父任务未关闭） | T02/T05.1；`director-plan-continuity.ts`→`director-shot-map.ts`→`storyboard-plan-apply.ts`→`video-prompts.ts`/`storyboard-tools.ts` | 先以“左手持破碗、右袖湿、比分1:0”作唯一哨兵事实，捕获落库行及批量提示词/单镜优化实际请求；明确在哪层丢失，再补按镜头版本化快照。新建合同传播测试；非法更手/改比分阻断，合法事件变化可通过；不可仅搜源码即结案 |
| T05.2（完成 A/B/E 合同 2026-11-23；影像质量 T11） | T02/T05.1；coverage-contract/map、editorial-plan、storyboard-continuity | A/B 样例保留配对/切点理由/左右轴线/插入覆盖，E 越轴例外与无理由阻断由既有 P4 测试覆盖；D1-MAP-14 正负例 20/20；见 [T05.2 镜像](2026-11-23-short-drama-review/evidence/t05-coverage-language-mirror.md) |
| T06（代码/自动化完成，父任务未关闭） | T04/T05；`pipeline-shot-ops.ts::optimizeStoryboardShot`、`video-prompts.ts`、Agent tools、现有优化UI | 先跑现有 `POST /storyboards/:id/optimize`，确认V3镜头能找到skeleton且仅改目标；再实现事件镜组和提示词差异。批量提示词已有选择ID入口，不重复建系统。C/D/F比较动作/比分/人物/对白hash，违反冻结事实不得应用；新增镜组API须另写schema和契约测试 |
| T07（自动化完成，听审未关闭） | T04快照；sound-plan-generation、line-takes、dubbing、acceptance-audio-review、mix-plan | G每句对白有文本/说话人/时间/来源；配置原声+TTS替换负例检查重声；用合成信号测时序，用真实音频判语义。复用 `sound-plan-generation-e2e.test.ts`、`pipeline-dubbing-tts-e2e.test.ts`、`acceptance-audio-review.test.ts`；交付逐cue表、听审及测量报告。声音域 87/87；真实听审待 T11 |
| T08.2（核心矩阵/导出弹窗/非语音 live 已记录；保存边界已验收，剩余键盘/实际读屏未关闭） | F05已修；前端新构建、隔离服务；`useRemotePairing.ts`/remote调用入口、`EditExportDialog.vue`/edit render API | 6 路由 × 390/1024/1440 无整页横溢；D1 弹窗 329/1024/1440 可用；O01 live 显示服务器模式不可用；平板/加载 153/153；导出弹窗键盘/焦点/取消/重试/触控尺寸已隔离 live 验证（§1.12）；AI/D0/D1/制作/剪辑/导出非语音状态已补验（§1.13）；任务抽屉、移动抽屉、空字幕键盘、current film、导出记录/血缘和剪辑类型标签已最终构建 live 复验（§1.14）；全文/单段保存冲突、取消不重基、刷新和显式覆盖已完成 fake-Agent/API/live 验收（§1.15）。剩余完整键盘、真实模型改写质量、实际读屏和实体设备未测，见 [T08.2 矩阵](2026-11-23-short-drama-review/evidence/t08-2-ui-matrix.md)、[状态矩阵](2026-11-23-short-drama-review/evidence/t08-2-ui-state-matrix.md) |
| T09.3（自动化完成 2026-11-23；真实交接 T11） | T09.1/.2、T07；edit/mix/export/delivery-lineage | Take/字幕/BGM/剪辑来源 stale、on/readonly/off、export-checks、film/mix/edit/export 版本 ID 与 T10 全链均有证据，相关 54/54 + T10 1/1；见 [T09.3 证据](2026-11-23-short-drama-review/evidence/t09-3-handoff-evidence.md) |
| T10（隔离全链自动化完成，真实验收未关闭） | T01–T07、T09关键合同已过；S0.1事实表；既有分段pipeline测试 | `pipeline-full-short-drama-e2e.test.ts`：同一episode串联 D0→改编→D1→V3确认/落镜→假视频生成→TTS→合片→混音→剪辑→真实 FFmpeg 渲染→成片/current film→导出→血缘，1/1；真实视觉验收与真实模型仍待 T11 |
| T11（待授权/素材） | T10通过；有获授权真实素材或真实生成预算 | 按第8节逐镜逐轨复盘；执行包见 [T11 真实视听执行包](2026-11-23-T11-真实视听执行包.md)。A 使用现有项目媒体 / B 授权真实生成预算 / C 暂不启动；缺素材标“未验证”，不关闭质量任务 |
| T12（台账已建，未关闭） | T11有明确结论；T13全绿；T14闭环；S0.1已产出 | 检查代码、构建、页面和媒体版本一致；关闭记录见 [T12 收尾台账](2026-11-23-T12-收尾台账.md)；历史审计仅追加当前状态，保留原日期记录 |
| T13（完成 2026-11-23） | 可与 T08.2 并行；T12 前关闭；`frontend/tests/novel-*-structure.test.mjs`、`tablet-browse.test.mjs`、`remote-realtime-sync.test.mjs`；`NovelStudioFrame.vue` | 16 条旧断言已迁到 [宿主合同](../../frontend/tests/novel-host-contract.mjs)与 [T13 映射表](2026-11-23-short-drama-review/evidence/t13-novel-test-migration.md)；9 文件 80/80，前端最终全量 908/908；sidecar 内部行为不由宿主测试冒充。 |
| T14（决策完成，视觉补偿部分完成，音频补偿未关闭） | 决策可立即开始；实施依赖 T04/T05/T06 或 T11；`storyboard-generation-gate.ts` 的 `semantic_audit_unavailable` | 选择 B：接受警告 + 人工复核补偿。决策见 [语义审计缺口决策](2026-11-23-语义审计缺口决策.md)；`semantic-audit-policy.ts` 固定警告码/补偿/发布条件，门禁与前端提醒保留显式警告；T11 清单证据未完成前不关闭质量任务。 |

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

本节只补计划，不代表未完成项已实施或已验收。以下三项在核查报告中已有证据或明确缺口，但此前的 T01–T12 没有独立任务、负责人或关闭条件；现补录为 **S0.1、T13、T14**。**S0.1 已于 2026-11-23 完成**；T13/T14 仍待完成。核查报告 §7 已同步本轮的代码/自动化状态；最终勾选仍在 T12 收尾时确认。

| ID | 为什么补录 | 开始条件 / 入口 | 失败断言或决策问题 | 完成条件 / 停止条件 |
|---|---|---|---|---|
| S0.1 基线产物 | T01/T10 依赖 S0 事实表，但 `docs/audits` 下没有字段真值表和 A–G 样例预期事实的产物 | §2 S0；产物见 [s0](2026-11-23-short-drama-review/evidence/s0/) | T01 无法证明“关键事实零遗漏”；T10 无法判断串联断言是否符合预期事实 | **已完成 2026-11-23**：字段真值表、A–G 样例矩阵、fixture manifest 和失效动作表已产出并被 T01/T10 引用；无生产凭据 |
| T13 小说结构测试迁移 | 16 条前端失败是当前全量门禁的红项，但没有任务负责关闭 | `frontend/tests/novel-*-structure.test.mjs`、`tablet-browse.test.mjs`、`remote-realtime-sync.test.mjs`、`NovelStudioFrame.vue` | 先跑全量记录16条失败；旧断言仍在搜索已迁走的页内组件/样式/刷新调用 | 16/16通过；前端全量 `npm test` 退出0；输出旧断言→新断言/归属映射；无法等价覆盖的项进入有到期日的白名单并阻止 T12 |
| T14 语义审计缺口处置 | `semantic_audit_unavailable` 被记录为警告，但没有任务决定恢复还是正式接受；确定性门禁不能冒充语义复核 | `storyboard-generation-gate.ts`；T04/T05/T06；T11 | 决策问题：A 恢复语义审计并接入消费者，还是 B 接受警告并建立人工复核补偿 | A：有可执行审计、输出消费者和测试，不得空烧 token；B：门禁/UI显式提示，T11人工语义复核清单和发布说明；无论 A/B 都不得宣称“语义审计已通过” |

**执行顺序：** S0.1 应在 T01/T10 的新增工作前完成；T13 可与 T08.2 并行，但必须在 T12 前全绿或有批准的到期白名单；T14 的决策记录可立即开始，A/B 实施分别依赖 T04/T05/T06 或 T11。三项都不改变已完成的六张任务卡结论，也不改变现有 16 条失败和“真实视听未验证”的事实。

## 1.7 第二批四项执行记录（2026-11-23）

| 任务 | 实际实现 | 验证 | 仍未覆盖 |
|---|---|---|---|
| S0.1 | [字段真值表](2026-11-23-short-drama-review/evidence/s0/field-truth-table.md)、[A–G 样例矩阵](2026-11-23-short-drama-review/evidence/s0/sample-matrix.md)、[fixture manifest](2026-11-23-short-drama-review/evidence/s0/fixture-manifest.json) | JSON/路径校验通过；隔离 seed 生成 4s 视频、1.04s 音频并记录 SHA-256 | A–G 实际规划跑通仍属 T10/T11 |
| T01 | `script-adaptation.ts` 新增 `coverage.facts`、`SC-FACT`/`SC-FACT-TARGET`；动作/揭示/关系/逐句对白事实级覆盖；`scriptHash` stale 回归 | `tests/script-adaptation.test.ts` 6/6；后端全量 2014/2014 | A/B/G 固定样例的规划器实跑仍属 T10 |
| T04 | [director-continuity-snapshot.ts](../../backend/src/services/director-continuity-snapshot.ts)：planId/version/hash + 逐镜 entry/exit/changes；进入 `video-prompts`、`storyboard-tools`、`storyboard-acceptance` | `t04-continuity-snapshot.test.ts` 3/3；相关 32/32；T04/T06 管线 50/50 | 真实批量提示词请求捕获与真实模型仍属 T10/T11 |
| T06 | [action-shot-optimization.ts](../../backend/src/services/action-shot-optimization.ts)：动作事件→coverage→VFX/SFX、锁定 facts/hash、镜组、未解析 VFX 阻断；`optimize-group`/`optimize-undo` 路由；修复提示词注入；前端单镜撤回 | `t06-action-optimization.test.ts` 3/3；管线 50/50；前端 26/26 UI；后端全量 2014/2014 | 镜组真实 runner、C/D 样例真实生成与“炫酷”评价仍属 T11 |

**本批门禁：** 后端 2014/2014；前端 858 条、842 通过、16 失败（全部为 T13 小说结构）；typecheck 0；structure 72/72；drift 123 PASS/0 FAIL；Nuxt generate 退出 0。四项均未改变 T13/T14/T11/T12 的未完成状态。

## 1.8 当前状态总表（2026-11-23 核查后；更新：2026-11-25）

| 任务 | 代码/自动化 | 人工/真实素材 | 当前结论 |
|---|---|---|---|
| S0.1 | 完成 | 无需 | 三份基线产物已产出 |
| T01 | 完成 | A/B/G 实跑待 T10 | facts/stale 已覆盖，不冒充真实规划 |
| T03.2 | 完成 | 真实影像质量 T11 | live DOM 1440/329，动作链+17字段+推断标记 |
| T04 | 代码/自动化完成；父任务未关闭 | 实际批量提示词请求捕获/真实模型待 T10/T11 | 快照已进入 prompt/tools/acceptance；不得把合同测试写成真实消费验收 |
| T05.2 | 完成 | 真实影像质量 T11 | A/B/E 合同 + D1-MAP-14 20/20 |
| T06 | 代码/自动化完成；父任务未关闭 | 镜组真实 runner/质量待 T11 | context/镜组/撤回 API 与单镜 UI 撤回；未宣称真实生成质量 |
| T07 | 自动化完成；未关闭 | 真实听审待 T11 | 声音域 87/87；听审为 0/4，不以合成信号代替语义 |
| T08.2 | 部分完成 | 完整键盘、实际读屏/实体设备未测；真实模型改写质量未测 | 核心矩阵、D1 弹窗、O01、导出弹窗及非语音 live 已记录；§1.13 缺陷已修复并 live 复验（§1.14）；全文/单段保存冲突、取消不重基与显式覆盖已完成 fake-Agent/API/隔离 live 验收（§1.15） |
| T09.3 | 自动化完成；真实交接未关闭 | 真实后期交接待 T11 | 54/54 + T10 1/1 |
| T10 | 隔离全链自动化完成；真实验收未关闭 | 真实视觉/模型待 T11 | 已补真实 FFmpeg 剪辑渲染、edit 成片/current film 投影及导出血缘；派生成片不再污染 canonical source hash |
| T11 | 生成/技术复盘完成；质量未关闭 | 音频人工听审、四镜真实复验 | 4/4 已生成；视觉语义已看，音频未听，不能关闭质量任务 |
| T12 | 台账已建 | 依赖 T08/T11/T14 补偿证据与最终门禁 | 未关闭 |
| T13 | 完成 | sidecar 内部不由宿主测试冒充 | 前端最终全量 908/908 |
| T14 | 决策完成；补偿部分完成 | 视觉需四镜复验，音频待听审 | 选 B，警告保留；未宣称语义审计通过 |

**当前证据口径（2026-11-25）：** 最终源码状态后端全量 2041/2041、前端全量 908/908、后端 typecheck 退出 0、structure 72/72、drift 123 PASS/0 WARN/0 FAIL、Node22 Nuxt generate 退出 0；保存冲突的新构建隔离浏览器复验见 §1.15。`episode.vue` 为 9436 行，保持冻结上限 9438；未删除功能或放宽守卫。

## 1.9 第三批四项执行记录（2026-11-23）

| 任务 | 实际实现 | 验证 | 仍未覆盖 |
|---|---|---|---|
| T07 | 声音域现有覆盖：原声/虚拟轨去重、TTS、room tone/群演、混音/响度、听审快照 | 87/87（mix-plan、audio-mix、mix-render、soundscape、dubbing-tts、acceptance-audio-review、sound-plan-e2e） | 真实样片听审归 T11 |
| T10 | [pipeline-full-short-drama-e2e.test.ts](../../backend/tests/pipeline-full-short-drama-e2e.test.ts)：D0→改编→D1→V3确认/落镜→假视频生成→TTS→合片→混音→剪辑→导出→血缘 | 1/1；真实 FFmpeg/SQLite，本地假视频/TTS | 真实视觉验收与真实模型归 T11 |
| T13 | [novel-host-contract.mjs](../../frontend/tests/novel-host-contract.mjs) + 9 个结构测试迁移；旧→新映射见 [T13 证据](2026-11-23-short-drama-review/evidence/t13-novel-test-migration.md) | 迁移文件 80/80；**前端全量 858/858** | sidecar 内部行为由 sidecar/T11 负责，不用宿主测试冒充 |
| T14 | [语义审计缺口决策](2026-11-23-语义审计缺口决策.md) 选 B；`semantic-audit-policy.ts` 固定警告码/补偿/发布条件；门禁/前端提醒保留显式警告 | `t14-semantic-audit-policy.test.ts` 3/3 | T11 人工语义复核证据未完成前不关闭质量任务 |

**本批门禁：** 后端 **2018/2018**；前端 **858/858**；typecheck 0；structure 72/72；drift 123 PASS/0 FAIL；Nuxt generate 上一轮通过（本批无前端应用改动，仅测试/文档）。

## 1.10 第四批四项验收记录（2026-11-23）

| 任务 | 证据 | 结论 | 仍未覆盖 |
|---|---|---|---|
| T03.2 | 隔离服务 `127.0.0.1:5791`：D1 弹窗 1440/329 视口实际显示动作链、5 覆盖、17 项 entry/exit、推断标记；[证据](2026-11-23-short-drama-review/evidence/t03-2-live-dom.md) | live DOM 完成 | 真实影像质量 T11；变化依据仅单元测试覆盖 |
| T05.2 | A/B 配对/切点/左右/插入与 E 越轴测试；D1-MAP-14 正负例；[镜像表](2026-11-23-short-drama-review/evidence/t05-coverage-language-mirror.md) | 合同与映射完成（20/20） | 真实影像质量 T11 |
| T08.2 | 6 路由×390/1024/1440 无整页横溢；D1 弹窗 3 视口可用；O01 live；平板/加载 153/153；[矩阵](2026-11-23-short-drama-review/evidence/t08-2-ui-matrix.md)；导出弹窗补验见 §1.12；其余非语音页面见 §1.13 | 核心矩阵、导出弹窗及非语音页面隔离 live 子范围已记录 | 当轮发现缺陷的代码修复见 §1.14，但 live 复验、剩余键盘、AI 改写/保存冲突、实际读屏和实体设备触摸未关闭 |
| T09.3 | Take/字幕/BGM/剪辑来源 stale、on/readonly/off、export-checks、版本血缘 54/54 + T10 全链 1/1；[证据](2026-11-23-short-drama-review/evidence/t09-3-handoff-evidence.md) | 自动化完成 | 真实后期素材与渲染差异 T11 |

**本批门禁：** 后端 **2019/2019**；前端 **858/858**；typecheck 0；structure 72/72；drift 123 PASS/0 FAIL；Nuxt generate 上轮通过（本批无前端应用改动）。

## 1.11 剩余任务状态（2026-11-23；更新：2026-11-25）

| 任务 | 当前 | 证据/阻塞 |
|---|---|---|
| T08.2 | 核心宽度矩阵、D1 弹窗、O01、平板/加载、导出弹窗及非语音 live 已记录；§1.13 缺陷已修复并 live 复验；全文/单段保存冲突、取消不重基与显式覆盖已完成 fake-Agent/API/live 验收；完整键盘、实际读屏/实体设备、真实模型改写质量未关闭 | [状态矩阵](2026-11-23-short-drama-review/evidence/t08-2-ui-state-matrix.md)、§1.12、§1.13、§1.14、§1.15；Chromium AX/布局证据不等于 VoiceOver 或实体设备通过 |
| T11 | 4/4 真实生成完成；F01 定性为样例未绑资产，F02 画幅继承、F03 尾帧补齐/近削波阻断、F04 结构化视觉事实合同与验收门禁已修；音频人工听审仍挂起 | [T11 复盘](2026-11-23-T11-真实视听复盘.md)：F01–F03 相关 mock/真实 FFmpeg 回归 34/34；F04 相关回归 49/49；真实画面复验与音频语义未完成，不以代码修复代替真实复验 |
| T12 | 台账已建，未关闭 | [T12 收尾台账](2026-11-23-T12-收尾台账.md)；依赖 T11 音频听审/T14 补偿 |
| T14 | 决策 B 完成；视觉语义 4 镜已看，音频语义未验证 | 警告保留；音频补偿前不关闭 |

**门禁状态（2026-11-25 最终源码）：** 后端全量 2041/2041、前端全量 908/908、后端 typecheck 退出 0、structure 72/72、drift 123 PASS/0 WARN/0 FAIL、Node22 Nuxt generate 退出 0。定向 `edit-export.test.ts` 7/7、T10 全链 1/1、血缘回归 8/8、前端 T08.2 导航 26/26、剪辑/导出/键盘 4/4、剧本冲突结构 10/10（各集合有重叠，不相加）。保存冲突隔离浏览器复验见 §1.15；T11/T14 的音频人工结论未取得前，T12 不关闭。

**2026-11-26 注：** §1.15 的计数为 macOS 历史结果。同日 Windows **首轮**复核（依赖未恢复）得到前端 908/908、后端 typecheck 0、structure 72/72、纯逻辑守卫 10/10 + 3/3，后端全量/DB/drift/generate 被 macOS 原生依赖阻断；**同日后续经授权恢复 Windows 依赖后已全部复跑通过**（后端 2041/2041、drift 123 PASS、generate 9 路由、隔离启动健康检查），详见 §1.16 与 [主干收尾复核](2026-11-25-main-closeout.md)。

## 1.12 导出弹窗完成记录（2026-11-24）

**范围：** 补齐剪辑导出弹窗的模态语义、初始焦点、Tab/Shift+Tab 圈定、Escape/浏览器返回关闭、关闭后焦点归还、字幕单选组名称、运行中取消、取消后重试、四语言取消文案及粗指针 44px 触控尺寸。主要入口为 [EditExportDialog.vue](../../frontend/app/components/edit/EditExportDialog.vue)、[EditWorkbench.vue](../../frontend/app/components/edit/EditWorkbench.vue)、[useApi.ts](../../frontend/app/composables/useApi.ts)、[edit.ts](../../backend/src/routes/edit.ts)、[edit-export-service.ts](../../backend/src/services/edit-export-service.ts) 和 [edit-render-plan.ts](../../backend/src/services/edit-render-plan.ts)。

**行为验收：**

- 隔离浏览器 `390×844` 下，对话框可访问名称为“导出剪辑成片”，初始焦点为“开始导出”；AX 树存在 `radiogroup "字幕方式"` 及三个具名单选按钮。
- Escape 与浏览器返回均关闭弹窗并归还焦点；覆盖层根标记清除。关闭、选择器、开始按钮实测为 44×44、208×44、82×44。
- 运行中取消将台账置为 `cancelled`、清理输出且不登记 `video_merges`；弹窗保留并显示“导出已取消”，焦点回到“开始导出”。
- 开始接口返回 `draft_version`，取消后重试使用新版本，隔离 live 未再出现 `EDIT_VERSION_CONFLICT`。重试后夹具媒体仍触发已知的“导出时长偏差超过 1 帧”，只证明重试被受理，不宣称该夹具渲染质量通过。
- 后端取消经 `AbortController` 传递到 FFmpeg/FFprobe 子进程；真实 FFmpeg 回归确认取消后无输出文件。

**最终验证：**

| 检查 | 结果 |
|---|---|
| Node22 `tests/edit-export.test.ts` + `tests/edit-render-plan.test.ts` | 35/35 |
| Node24 完整前端测试 | 退出 0；其中 `edit-export-ui.test.mjs` 7/7 |
| Node22 `npm run generate` | 退出 0；仅既有重复导入和大分包警告 |
| `git diff --check` | 通过 |
| 隔离数据/浏览器恢复 | 草稿 version 8、revision 7 为 current、1 个片段/2.667s；测试导出行与目录已清理；后端仍只打开 `/tmp/huobao-t082-ui.wLRAks/huobao.sqlite3` |

**仍未关闭：** 实际 VoiceOver/屏幕阅读器、实体移动设备逐控件触摸、运行中 Escape/返回、开始请求返回前取消及完整逐控件 Tab 遍历未单独实测。因此只关闭“导出弹窗代码与隔离 live 子范围”，T08.2 父任务保持进行中。本轮未调用真实模型、未改生产数据、未提交或推送。

## 1.13 T08.2 其余页面非语音 live 验收（2026-11-24）

**范围：** 按用户“继续 T08.2 其余页面验收，先不要验收语音”，本轮只验 AI 剧本、D0/D1、制作、剪辑和导出的非语音状态。配音、混音、语音和音频状态全部挂起，不用既有自动化冒充本轮通过。

**隔离环境：** `/tmp/huobao-t082-ui.wLRAks/huobao.sqlite3`、`static` 与 `127.0.0.1:5791`；`SQLITE_PATH` 显式指定，`EDIT_WORKSPACE=on`；Chromium `390×844×3,mobile,touch`。readonly/off 使用临时 5792 服务验证后停止。主后端 PID 53034 的 `lsof` 仅显示隔离 SQLite/小说库和 5791 监听。

**已执行：**

| 页面 | live 证据 |
|---|---|
| AI 剧本 | 空稿/长稿、全文/分段切换、空段保护、资产绑定/解绑、跳转制作；局部/全文改写落稿和并发保存冲突仍 UNTESTED |
| D0/D1 | 草稿/通过/批准/stale/警告/错误、历史差异、例外理由、合同展开、异常取消、焦点圈定、Escape/返回/焦点归还；畸形计划仍暴露内部 JSON 解析错误 |
| 制作 | 排队/运行/完成/取消/失败状态与恢复入口、提示词自动保存、缺计划禁止优化、缺视频禁止验收、stale/缺媒体预检；状态文案和任务抽屉缺陷保留 |
| 剪辑 | on/readonly/off；播放/定位/逐帧、裁剪/变速/字幕/叠加/拆分/转场及撤销；断网失败与自动重连；冲突 v29/v30 的刷新丢弃和覆盖持久化；空计划与缺媒体提示 |
| 导出 | 缺失来源/stale 阻断；运行取消、返回新 `draft_version` 重试；本地 FFmpeg 导出 #8 完成并投影成片 #2，带 source/edit/export 血缘；API current film 切到 #2，交付血缘当时 film/edit/export 均非 stale；空计划和缺媒体阻断/提示 |

**验收发现（11-24 当轮未修复；后续修复见 §1.14）：**

- 导出成功后 API 的 current film 已更新，侧栏“当前”仍留在旧成片。根因是 `loadFilms()` 只更新局部 `films`，`currentFilmId` 仍读未更新的 `topState.films` 并回退到 `source_merge_id`（[EditWorkbench.vue:421](../../frontend/app/components/edit/EditWorkbench.vue#L421)、[EditWorkbench.vue:1092](../../frontend/app/components/edit/EditWorkbench.vue#L1092)）。
- “查看导出记录/新建拼接成片”跳到 `panel=export`，但面板没有导出任务或血缘列表，只有成片/镜头/转场媒体（[EditWorkbench.vue:485](../../frontend/app/components/edit/EditWorkbench.vue#L485)）。
- 移动端步骤抽屉选择后不关闭，`goSubStep()` 各分支未处理抽屉状态（[episode.vue:4362](../../frontend/app/views/drama/episode.vue#L4362)）。
- 制作任务 `queued`/`cancelled` 显示“生成中”，已取消且残留 `task_id` 可显示“恢复视频”；任务抽屉缺焦点进入/圈定/Escape 归还，关闭图标按钮无可访问名称（[TaskCenterDrawer.vue:4](../../frontend/app/components/episode/TaskCenterDrawer.vue#L4)、[TaskCenterDrawer.vue:19](../../frontend/app/components/episode/TaskCenterDrawer.vue#L19)）。
- 时间线片段与字幕块不能通过键盘聚焦；实际 VoiceOver/屏幕阅读器和实体移动设备未验证。

**夹具恢复：** 仅保留原成片 #1、剪辑项目 #1/#2；episode 指向 project #1/revision #7，草稿 version 33、plan hash `16ffdc0becd11bce363af3edd132c4f7`、edit sync hash `3d27344c05f895c7bdf2abdc32cb8872`、1 片段/2667ms、speed 1.5；`edit_renders=0`，仅 fixture 导出行 #1–#4，临时导出目录 #8 已删除。恢复后 delivery-lineage 的 edit/mix 非 stale；current film #1/export #4 因 fixture 既有 `shots_changed`/`source_video_changed` 标 stale，未改写成通过。

**结论：** 本轮完成非语音页面的隔离 live 验收并记录缺陷，不实施修复；剩余键盘、AI 改写/保存冲突、实际读屏、实体设备和语音状态未完成，T08.2 父任务保持进行中。未调用真实模型、未修改四段真实媒体、未改生产数据、未提交或推送。

## 1.14 审计修订与 T08.2/T10 后续修复（2026-11-24–25）

**范围：** 按“按建议处理”先修复阻断后续验证的问题，再校正任务状态。没有把真实模型复验、音频听审、安装、提交或推送纳入本轮。

**已实施：**

| 问题 | 修复 | 证据边界 |
|---|---|---|
| 剪辑导出返回类型缺失，后端 typecheck 失败 | [edit-export-service.ts](../../backend/src/services/edit-export-service.ts) 的 `startEditExport` 返回类型补齐 `{ exportId, draftVersion }`，与路由消费一致 | 类型检查退出 0；`edit-export.test.ts` 7/7 |
| T10 原“剪辑→导出”只在 UI 层描述，没有实际启动剪辑渲染 | [pipeline-full-short-drama-e2e.test.ts](../../backend/tests/pipeline-full-short-drama-e2e.test.ts) 在同一隔离 episode 中调用 `startEditExport`、等待终态、校验输出文件、edit 成片投影、current film 和交付血缘 | 真实 FFmpeg/SQLite、本地假视频/TTS；全链 1/1；不是真实模型或浏览器 E2E |
| edit 成片成为最新 merge 后污染 canonical source hash | [export-service.ts](../../backend/src/services/export-service.ts) 的 source hash 选择排除派生 `mix`/`edit` 成片 | 原 mix 导出不再被误判 `source_video_changed`；血缘回归 8/8 |
| 制作任务 queued/cancelled 文案错误，取消任务可误显示“恢复视频” | [useTaskCenter.js](../../frontend/app/composables/useTaskCenter.js) 区分排队、运行、完成、取消和失败；恢复入口仅允许符合条件的 failed remote video | 定向 26/26；新构建 live 复验 queued/cancelled/completed/failed 文案和恢复边界 |
| 任务抽屉缺焦点生命周期和关闭按钮名称 | [TaskCenterDrawer.vue](../../frontend/app/components/episode/TaskCenterDrawer.vue) 复用 `useOverlayHistory`，补对话框语义、初始焦点、Tab 圈定、Escape/返回和焦点归还 | 新构建 live 复验对话框名称、关闭名称、首尾 Tab 圈定、Escape 与 history 返回、焦点归还；不等于 VoiceOver 或实体设备通过 |
| 移动端步骤抽屉选择后不关闭 | [episode.vue](../../frontend/app/views/drama/episode.vue) 的 `goSubStep()` 在窄屏先关闭抽屉再切换目标 | 390×844 live 复验“视频制作”“拼接导出”选择后抽屉关闭并切换阶段 |
| 导出后侧栏“当前”停留在旧成片 | [EditWorkbench.vue](../../frontend/app/components/edit/EditWorkbench.vue) 的 `currentFilmId` 优先读取刷新后的 `films`，再回退初始状态 | 两次真实本地 FFmpeg 导出 live 复验：未勾选时保留旧当前，勾选后新剪辑成片显示“当前” |
| “查看导出记录/新建拼接成片”没有任务或血缘 | 同一 episode 导出工作区挂载既有 [ExportStage.vue](../../frontend/app/components/ExportStage.vue)，复用其检查项、导出记录、进度、取消/重试和交付血缘；检查动作显式映射到原字幕/制作/预览/生成子步骤 | 新构建 live 显示检查、记录 #1/#2 和 `stale 0 项 · 正常 4 项`；没有新增平行导出页 |
| 时间线片段和字幕块键盘不可达，空字幕按钮无名 | [EditTimeline.vue](../../frontend/app/components/edit/EditTimeline.vue) 使用 button 语义、Tab 焦点、Enter/Space、可见焦点；空字幕使用“未命名 · 时间码”名称 | 新构建 live：名称 `未命名 · 00:00.000`、Tab 可达、2px 焦点环、Enter/Space 更新 `aria-pressed`；完整时间线键盘路径仍待实测 |
| 剪辑导出记录显示内部键 `export.kind.edit` | [zh.json](../../frontend/app/locales/zh.json)/[en.json](../../frontend/app/locales/en.json) 补 `export.kind.edit` 为“剪辑”/“Edit” | 先红后绿 4/4；最终构建 live 两条 edit 记录均显示“剪辑”，无内部键 |

**§1.14 当轮门禁（2026-11-25；后续数量见 §1.15）：** 后端全量 2035/2035、前端全量 903/903、后端 typecheck 退出 0、structure 72/72、drift 123 PASS/0 WARN/0 FAIL、Node22 Nuxt generate 退出 0。定向 `edit-export.test.ts` 7/7、T10 全链 1/1、血缘回归 8/8、前端 T08.2 导航 26/26、剪辑/导出/键盘 4/4；集合之间存在重叠，不累计成总通过数。

**隔离浏览器复验：** 使用 `/tmp/huobao-t082-final.su89Wa` 与 `127.0.0.1:5791` 的最终构建，复验任务抽屉、390×844 移动步骤抽屉、时间线空字幕键盘、两次本地 FFmpeg 剪辑导出后的 current film，以及 ExportStage 检查/记录/血缘。导出记录两条 `kind=edit` 均显示“剪辑”，交付血缘为 `stale 0 项 · 正常 4 项`。本轮只有 Chromium AX/DOM/布局与行为证据，未保存规范截图；`history.back()` 可关闭任务抽屉，但物理键盘返回未验证。

**§1.14 当轮仍未关闭：** 完整逐控件键盘路径；AI 局部/全文改写落稿与并发保存冲突；实际 VoiceOver/屏幕阅读器；实体移动设备；语音、配音、混音和音频状态；T11 四镜真实复验与人工听审；T14 音频语义补偿。其中 AI 保存边界已在 §1.15 完成，真实模型改写质量仍不属于自动化完成。所有后续改动保持未提交。

## 1.15 AI 剧本保存冲突与隔离复验（2026-11-25）

**范围：** 完成全文/单段保存的版本边界、并发冲突恢复、fake-Agent 落稿和隔离浏览器行为验收。本轮没有调用真实模型；fake-Agent 只证明真实保存工具及路由边界，不证明模型改写质量。

**实现：**

| 层 | 变更 | 行为 |
|---|---|---|
| 保存服务 | [script-adaptation.ts](../../backend/src/services/script-adaptation.ts) 以 `script_adaptations.version` 作为单集单调版本；`baseVersion` 可选并在既有 D0/格式校验之后检查 | 冲突抛 `SCRIPT_VERSION_CONFLICT`，返回服务端当前版本和剧本；episode 与 adaptation 仍在同一事务中写入 |
| 手动接口 | [episodes.ts](../../backend/src/routes/episodes.ts) 单集/场次 GET 返回 `script_version`；PUT 接收可选 `base_version` | 传 token 时 stale 写入返回 HTTP 409；全文 stale 写入不会部分更新标题或其他字段 |
| Agent | [context.ts](../../backend/src/agents/context.ts)、[script-tools.ts](../../backend/src/agents/tools/script-tools.ts)、[agent.ts](../../backend/src/routes/agent.ts) 在模型执行前捕获或校验版本，并注入全文/单段保存工具 | 单段强制 `save_script_segment`；全文工具保存或后端自动提取落稿均使用同一版本；冲突结构化返回 409 |
| 前端保存 | [useApi.ts](../../frontend/app/composables/useApi.ts)、[ScriptSegmentView.vue](../../frontend/app/components/ScriptSegmentView.vue)、[episode.vue](../../frontend/app/views/drama/episode.vue) 保存时携带版本 | 取消冲突保留旧 token 和草稿；普通保存继续 409；只有明确“覆盖保存”才使用冲突响应中的版本重试 |
| 冲突界面 | [useScriptVersionConflict.js](../../frontend/app/composables/useScriptVersionConflict.js)、[ScriptConflictDialog.vue](../../frontend/app/components/ScriptConflictDialog.vue) | `alertdialog` 提供刷新或手动覆盖；Agent 冲突只提供刷新；初始焦点、Tab/Shift+Tab 圈定、Escape 和焦点归还已验证 |
| Agent 事件 | [useAgent.ts](../../frontend/app/composables/useAgent.ts) 发送 `huobao:script-version-conflict` | 隔离页面用合成事件验证了订阅和 Agent 文案/按钮；不等于真实 Agent 请求或真实模型验收 |

**自动化证据：** 后端 `script-adaptation`、`script-segments-routes` 和新增 `script-agent-save` 覆盖服务 stale、单场 stale、全文 stale 无部分更新、fake-Agent 全文自动保存竞争和两个保存工具的版本注入；定向测试通过。前端 `script-segments-structure.test.mjs` 10/10，其中两项先红后绿地捕获“取消后静默重基”和点击事件被当作覆盖参数的问题。后端全量 **2041/2041**，前端全量 **908/908**，typecheck 退出 0，structure **72/72**，drift **123 PASS/0 WARN/0 FAIL**，Node22 Nuxt generate 退出 0；构建仅有既有重复导入和大分包警告。

**隔离 live 证据：** 显式设置 `SQLITE_PATH`、`HUOBAO_DATA_DIR`、`STORAGE_PATH`、`WORKSPACE_PATH`，服务仅绑定 `127.0.0.1:5791`。有效全文保存和单段保存均只更新目标内容；stale 全文/单段显示保存时版本与最新版本；刷新拉取最新稿；明确覆盖写入草稿。最新单段序列为 UI 持有 v9、并发端写 v10、取消后普通保存再次出现 9/10 冲突、点击“覆盖保存”后服务端到 v11，最终包含草稿且不包含并发内容。冲突弹窗初始焦点为“取消”，Tab/Shift+Tab 始终圈定，Escape 关闭并归还“保存全文”焦点，`:focus-visible` 与 `box-shadow` 焦点环可见；AX 树中分段视图、S01 和 #01 暴露 `aria-pressed`，未选项不标记选中。

**边界与残留：** 未完成整页 45 个可见可聚焦控件的前后向遍历，后续键盘工具调用被拒绝后没有重试；实际 VoiceOver/屏幕阅读器和实体设备仍未验证。手动 REST 接口仍允许省略 `base_version` 的兼容写入，当前 UI 始终传 token，Agent 在模型执行前固定 token；若要求所有无 token API 调用 fail-closed，需要另改手动路由与 MCP `update_episode` 并补测。真实模型全文/单段改写质量、语音状态、T11/T14 音频结论仍开放。隔离浏览器页已关闭、后端已停止、`/tmp/huobao-t082-keyboard.yuWHZK` 已删除；未写生产数据、未调用真实模型、未修改四段真实媒体、未提交、推送或安装。

## 1.16 主干 Windows 收尾复核（2026-11-26）

**验收更正：** 本节 Windows 后端 2041/2041 使用仓库外清理辅助程序，不能作为标准 `npm test` 通过的记录。辅助程序会延迟递归删除错误；测试数据库关闭、后台任务结束及临时文件清理仍待无辅助复跑。前端、构建、结构及 drift 的通过结果不依赖该辅助程序。本文顶部“全部通过/全绿”仅在此条件下成立，完整限制见主干收尾复核 §2.4。

**当前入口：** [2026-11-25 主干收尾复核](2026-11-25-main-closeout.md)。本节只追加现状；§1.1–§1.15 的历史记录（macOS）保留，不折算为 Windows 新结果。

**首轮（依赖未恢复，保留为历史）——已实测通过（win32 x64，Node 22.23.2）：**

- 后端：typecheck 退出 0；structure 72/72；冻结预算守卫 10/10；T14 策略 3/3。
- 前端：全量 **908/908**（修复 1 项 Windows 路径分隔符断言）；导航 5/5、剪辑/导出键盘 4/4、可访问性 18/18、剧本冲突 10/10、导出弹窗 7/7、导演连续性 11/11、平板 17/17、前端预算守卫 5/5。
- 代码/测试改动（首轮）：`frontend/tests/remote-realtime-sync.test.mjs` 将 `path.relative()` 结果统一为 `/`，断言强度不变。

**首轮环境阻塞（保留为历史；同日后续已解除）：**

- `better-sqlite3`、`sharp`、`ffmpeg-static`、`esbuild`、`rollup`、`oxc-parser` 均为 macOS arm64 二进制，Windows 无法加载；首轮未安装、未重编、未覆盖依赖。
- 后端 280 个 TS 测试、drift 数据库契约、`nuxt generate`、后端启动均因此未成功；drift 唯一 FAIL 为 `spawnSync npx ENOENT`。
- 无浏览器 MCP 工具；T08.2 浏览器矩阵、实际读屏、实体设备未执行。

**依赖恢复后复跑（同日后续，已授权）：**

- 原 `backend/node_modules` / `frontend/node_modules` 备份为 `node_modules.macos-backup-20261126` 后，`npm.cmd ci` 两者均退出 0（262 / 779 packages）；清单与锁文件未改；原生二进制均为 PE32+ win32-x64。
- 后端：typecheck 0、structure 72/72、drift **123 PASS/0 WARN/0 FAIL**、全量 **2041/2041**（0 fail）。
- 前端：全量 **908/908**；`nuxt generate` 退出 0，9 路由预渲染。
- 隔离 `127.0.0.1:5799` 启动：`/api/v1/health` = ok，`/api/v1/dramas` 返回 seed 样例；随后停止，无监听。
- 修复的 Windows 真实缺陷：ASS 盘符路径转义；concat `-copyts` 消除 AAC priming 造成的 ~21ms 视频偏移；drift 改用 `process.execPath` + 本地 tsx 并支持显式 `SQLITE_PATH`；5 个测试夹具跨平台化（断言不变）。
- 后端全量收尾使用仓库外测试 shim，仅延迟 Windows 临时目录 EBUSY 清理（模拟 POSIX 可删除已打开文件），不改应用清理语义、不改 124 个测试文件、不放宽断言。

**T11/T14：** 仅用 `ffprobe-static` 的 win32 x64 对 `tmp/t11-real.PgdFw2/static/videos/task-1022..1025.mp4` 做只读核验：4/4 可解码，141 帧/24fps/5.875s，1376×768，AAC 32kHz 立体声；再次确认 F02（非 9:16）。人工听审、音频语义补偿与真实重生质量仍未完成，T11/T14/T12 不关闭。

**下一步：** 自动化/构建门禁已无平台阻塞；剩余工作为 T11 听审与真实重生质量、T14 音频补偿、T08.2 完整键盘/实际读屏/实体设备/真实模型改写；证据齐全后再更新 T12。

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

### S0.1 基线产物（已完成 2026-11-23）

- [字段真值表](2026-11-23-short-drama-review/evidence/s0/field-truth-table.md)：源稿、剧本、D0/D1、Beat、Shot、generation slice、台词、Take、sound cue、film、mix revision、edit revision、export/current film 的 ID、版本/hash、引用关系和失效动作。
- [A–G 样例矩阵](2026-11-23-short-drama-review/evidence/s0/sample-matrix.md)：每个样例的源稿、预期动作/台词/场次、必保事实、允许创意变化和禁止增造项；先写预期事实，再运行规划器。
- [fixture manifest](2026-11-23-short-drama-review/evidence/s0/fixture-manifest.json)：隔离 seed 生成的占位媒体、时长、SHA-256、行数与安全边界；声明 12s/实际 4s 的口径已记录，不能用于同步验收。
- T01/T10 必须引用以上同一事实表；未产出前它们不得标完成。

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

### 9.8 导出弹窗验证入口（2026-11-24 已执行）

后端使用 Node22（better-sqlite3 ABI），前端行为测试使用 Node24，生产构建使用 Node22：

```sh
cd /Volumes/软件目录/comfyui/工具/huobao-drama/backend
PATH="/Users/ysmac/.nvm/versions/node/v22.16.0/bin:$PWD/node_modules/.bin:$PATH" node --import tsx --test tests/edit-export.test.ts tests/edit-render-plan.test.ts
cd ../frontend
node --test tests/edit-export-ui.test.mjs
node --test --test-reporter=dot tests/*.test.mjs
PATH="/Users/ysmac/.nvm/versions/node/v22.16.0/bin:$PWD/node_modules/.bin:$PATH" npm run generate
cd ..
git diff --check
```

隔离 live 使用 `/tmp/huobao-t082-ui.wLRAks` 的临时 SQLite/媒体和 `127.0.0.1:5791`，同时显式设置 `SQLITE_PATH`；仅设置 `HUOBAO_DATA_DIR` 不足以隔离数据库。复跑前须核对 `lsof`/启动参数，避免误开生产库。取消/重试会生成测试导出行与目录，结束后必须恢复草稿/版本/剧集指针并删除测试产物；本轮恢复结果见 §1.12、§1.13。其余非语音页面 live 只使用同一隔离库，语音状态按用户要求挂起。
