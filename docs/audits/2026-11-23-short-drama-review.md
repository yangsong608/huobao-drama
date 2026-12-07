# 短剧模块九项核查：确认结果与待完成清单

日期：2026-11-23（Asia/Shanghai）。范围：当前工作区中的短剧单集 `/drama/:id/episode/:episodeNumber`、同集 `/edit`、配音/混音与成片导出。独立 `/videos/:id` 换人业务不作为短剧流程验收依据。

配套：[分阶段执行计划](2026-11-23-short-drama-execution-plan.md)；[历史审计](2026-11-22-video-pipeline-audit.md)。本报告复核当前事实，不覆盖历史执行记录。已按后续要求实施执行计划 §1.1 的六张任务卡；前四项进度见 §1.3，T09.2 见 §6.3，T08.1 见 §6.4；2026-11-24 导出弹窗及其余页面非语音 live 验收见 §6.5；11-24 发现缺陷的后续修复及状态校正见 §6.6；11-25 AI 剧本保存冲突与隔离复验见 §6.7。修复前证据均保留。

> **2026-11-26 当前入口：** [主干收尾复核](2026-11-25-main-closeout.md) 汇总了 Windows 实测、T11 只读技术核验与剩余阻塞；[执行计划](2026-11-23-short-drama-execution-plan.md) §1.16 同步。本文以下为 2026-11-23 至 11-25 的历史核查结论，保留原日期与证据，不把历史 macOS 结果写成 Windows 新结果。

## 1. 结论及证据口径

短剧模块已有源稿、D0、剧本改编、资产、D1、V3 分镜、声音设计、逐镜生成、验收、配音、混音、剪辑和导出的主要部件。当前源码还包含单段 V3 重拆和多切片续生成。可以确认主要架构与若干跨阶段交接已接入；尚不能确认九项全部正确，也不能保证任意生成片的一致性、连续性或审美效果。

修复前确认的高优先级问题（下述 F01/F03/F06 已修复，F04 原因及降级回传已修复）：不同 D1 设计竞争同一镜头后静默覆盖机位；同场左右归一化会覆盖已有越轴理由的镜头和局部人物对；D1 动作链/完整连续性状态缺乏到逐镜提示词的明确消费链；后端接受的两种连续性容器格式在预演摘要中不展示；切片无缝缝合失败会回退硬切，但调用结果没有结构化降级信息。

此外，`storyboard-generation-gate.ts:102-107` 明确把退役语义审计标为 `semantic_audit_unavailable` 警告；现行确定性门禁不能代表跨镜语义复核通过。

状态分为：**已复现缺陷**（可执行输入输出证据）、**源码确认缺口**（已定位实现，但不冒充端到端复现）、**已确认能力**（注明验证层级）、**待验证**（证据不足）、**产品增强**（新的目标，不冒充已有缺陷）。待办只有满足执行计划中的交付和验收条件才可勾选。

### 1.1 第二次复核修订（同日，修复前历史）

此阶段尚未进行业务修复。补充执行两个复现脚本和 21 条定向测试，得到以下修复前结论：

| 问题 | 复核后的证据级别 | 根因与断点 | 对应任务 |
|---|---|---|---|
| F01 | 已复现；扩展至真实 Beat→D1 映射→归一化 | `normalizeShotPlanSceneSides` 无条件覆写显式事实；映射保留 B 轴、ShotPlan 却变 A 轴；还可把第三人换成另一人 | T02 |
| F02 | 源码确认缺口；最终模型请求未捕获 | 校验允许缺省；落镜/提示词上下文没有按镜头解析动作链、状态及 VFX 定义 | T04、T06 |
| F03 | 已执行当前 SFC computed | `{shots}`、`{states}` 均后端1条/前端0条；数组正常 | T03 |
| F04 | 已复现且有对照 | 无声输入补轨后，当前 FFmpeg 6.0 的淡化+响度链发生 NaN/Inf；异常被吞为硬切；调用返回 void | T09.1、T09.2 |
| F05 | 已修复，见 §6.4 | 修复前CSS选中未暴露；现用原生radio，并修复隐藏菜单截键 | T08.1 已完成 |
| F06（新增） | 已复现映射冲突且 gate=true | 多个 D1 设计复用同一 P1 目标，后写机位覆盖前写机位，无冲突检查 | T05.1 |
| O01（已定位） | 源码与远程路由测试 | 非桌面模式守卫主动返回404；不是短剧主流程接口缺失 | T08.2，仅检查调用体验 |

优先级表示修复顺序：P0=批准事实被静默改写，P1=生产合同/媒体结果/关键展示缺口，P2=交互与体验。这里的 P0 不表示已观测线上事故或生产数据损坏。既有 160 条通过不覆盖本次新增负例，不能作为这些缺陷不存在的证据。

### 1.2 审计阶段依据（修复前）

- 当前未提交工作区；HEAD 与状态快照见 [git-head](2026-11-23-short-drama-review/evidence/git-head.txt)、[状态快照](2026-11-23-short-drama-review/evidence/working-tree-baseline.txt)。快照包含本轮临时截图文件名；截图随后移动至 evidence，均为审计产物。
- 逐项检索导演计划、映射、分镜落库、Agent 上下文、提示词、生成、验收、后期与 UI 源码；下面列出关键文件和定位。
- 本轮重新运行的测试及输出见第 6 节；不引用历史全量计数作为本轮结果。
- 浏览器使用独立临时数据库和色块/正弦音占位媒体。未读取生产项目，也未调用真实生成服务。隔离数据根 `/tmp/huobao-review-20261123.d5sG5n`。
- 页面使用仓库现有 `frontend/.output/public`（本轮未重新构建），由当前后端隔离运行。页面观察适用于这份构建；源码修改后的页面还须重新构建复验。
- 未核验真实表演、口型、音色、炫酷程度、完整键盘流程、屏幕阅读器或所有错误/恢复状态。

### 1.3 前四项实施进度（2026-11-23）

本节是前四项完成时记录；后续 T09.2 结果以 §6.3 为准。这里的“前四项”指执行计划 §1.1 按顺序排列的任务卡，不是 T01–T04。四项已依次实施；T03/T05/T09 的其余范围仍未关闭。

| 顺序 | 当前状态 | 实际修复与证据 |
|---|---|---|
| 1 · T02 / F01 | 已完成 | normalizer 按 sceneId+label 隔离，只补缺省；保留第三人物对、B轴/理由、插入镜与无理由矛盾；场级默认同样只补兼容缺省。真实 Beat→D1→V3→落库→批量提示词请求保持 B轴和人物左右；外部 Agent 边界使用 mock。 |
| 2 · T05.1 / F06 | 已完成 | 先分配、比较明确事实，再原子应用；冲突返回 D1-MAP-13，列出两个 D1/step、目标 shotId 和差异，整个输入计划不变；兼容复用合并来源。两个 keyShot 顺序均有回归。 |
| 3 · T03.1 / F03 | 已完成 | 预演共用后端纯解析器，支持数组、shots、states 及 legacy；逐镜展开17项 entry/exit 和变化理由；缺失/空/坏格式/不完整明确提示。四语言、前端构建上下文及新构建页面已验证。 |
| 4 · T09.1 / F04 | 已完成此子项 | 完整检测音轨峰值；全零音轨跳过 loudnorm，保留 acrossfade/xfade；有信号仍执行原响度处理。无音轨/已有全零轨/一有一无/正常音轨及不同帧率均由边界像素与音轨解码确认。T09.2 降级结果回传仍待完成。 |

验证结果和失败明细见 §6.2；[机器可读验证记录](2026-11-23-short-drama-review/evidence/implementation-first-four/verification.json)。未提交代码、未重打桌面包、未执行 Docker 构建或真实收费生成；未把合成色块测试当成真实表演与成片质量验收。

## 2. 真实生产流程与判断

```text
源稿/小说导入 → 拆集 → D0 草案/人工批准 → 剧本改编/覆盖记录
  → 角色/场景/道具参考资产 → D1 草案/人工批准
  → P1 Beat/Shot → D1 映射 → P2 剪辑节奏 → P3 模型切片 → P4 连续性门禁
  → V3 确认/落镜 → 声音设计/视频提示词 → 视觉预检 → 生成/续段/下载
  → 镜头验收/逐 cue 听审 → 整集拼接/成片目录
  → 配音 Takes/字幕/混音、剪辑工程 → 版本化导出/当前成片
```

顺序总体合理；资产可以迭代，后期存在反复调整，不是单向点击完成。

关键事实：

1. `script-adaptation.ts:282` 要求已批准 D0；D1 绑定 D0 和当前剧本；`storyboard-v3-production.ts:86` 要求已批准 D1。
2. `storyboard-pipeline.ts:125` 默认 V3，整集与单段传入 `createV3ProductionJob`；“单段只能回退 V2”已过时。
3. `storyboard-plan-document.ts` 顺序执行 P1、D1、P2、P3、P4；失败停止后续层。
4. `storyboard-v3-production.ts:98` 在门禁通过后直接调用 `confirmPlanDocument`。D0/D1 人工批准与 V3 自动确认是不同环节，不能宣称所有计划都逐层人工批准。
5. `generation.ts:1025` 先按时间线裁切，再抽取续段末帧；多切片下载和恢复已有测试。
6. `delivery-lineage.ts` 比较镜头、Take、字幕、混音、剪辑和导出的来源。已有失效定位不等于所有媒体内容和所有页面状态已验收。

## 3. 九项需求逐项确认

| # | 检查对象 | 当前确认 | 结论与待完成项 |
|---|---|---|---|
| 1 | 剧本/分镜/导演预演流程 | D0→改编→D1→V3 有前置门禁和版本依赖；V3 支持局部落镜 | 主干成立；需串联一次完整场景级流程，覆盖批准、重写、重新拆镜、版本失效和恢复。对应 T01、T10 |
| 2 | 导演/画面/镜头调度生成和展示 | coverage 共用解析器；D1 映射景别/角度/运镜；UI 有平面、3D、文字与 coverage 序列 | F01、F03 已修复（见 §1.3）；三维示意含启发式推断，不能当成模型会复现的精确排演。对应 T02、T03、T05 |
| 3 | 剧情/动作/对白/人物/场景 | sourceRefs、derivations、角色绑定、状态合同、负面约束和 stale 检查已存在 | 来源匹配只能证明引用存在，不能证明情节含义完整；完整连续性状态下传存在缺口 F02。对应 T01、T03、T04、T07 |
| 4 | 同场不同角度与切换 | D1 coverage 多步骤可映射连续 P1 镜头，pairId/cutReason 有字段；无理由越轴可阻断 | F06 冲突已阻断并支持兼容合并；另需核对步骤与实际 Beat、镜序、视点、眼线和动作切点；合法重建轴线不能被统一抹平。对应 T02、T05 |
| 5 | 打斗/比赛/比拼/特效与独立优化提示词 | D1 有 actionChains、参与者、比分/回合、VFX/SFX；有逐镜优化入口 | 尚无完整“动作事件→镜头→特效细节→逐镜提示词→验收”专门链路；T06 是重点能力补齐，不能仅增加“炫酷”形容词 |
| 6 | 台词/背景声/环境声 | 台词、音色、Takes、声音 cue、多轨混音、响度目标及听审记录均存在 | 原声与 TTS 去重、跨镜 room tone、动作声音同步和最终对白可懂度仍待实际验证。对应 T07 |
| 7 | AI 剧本页/制作页 UI | 本轮检查桌面剧本页、窄屏制作页及 D1 弹窗；样例未见页面级横溢 | 只覆盖特定状态；长内容、错误、恢复、焦点及完整键盘路径未验收，另有选择状态语义问题 F05。对应 T08 |
| 8 | 剪辑/配音工作台 | 窄屏台词页与混音轨道可见；只读剪辑可播放，占位片时间推进 | 配音生成未启用；剪辑默认 readonly，编辑/保存/导出操作未在页面跑通。对应 T08、T09 |
| 9 | 全流程衔接与最终一致性 | 分段 mock E2E 覆盖生成、验收、配音、版本、导出及恢复 | 尚无一条代表性样例全部串联并完成真实人工视听复盘；当前不能作绝对一致性保证。对应 T10、T11 |

## 4. 问题定位、历史复现与当前状态

下列原因、旧行为和行号来自修复前工作区，作为历史证据保留；当前实现与结果以各项状态及 §1.3/§6.2 为准。

### F01 · P0 · 左右归一化覆盖已声明的越轴设计

**当前状态：已修复 · T02，2026-11-23；验证见 §6.2。**

- 定位：`backend/src/services/storyboard-side-normalizer.ts:13-34`；调用：`storyboard-plan-document.ts:183`。
- 原因：按 `sceneLabel` 分组，选第一个 D1 映射镜头为 canonical，再覆盖整组非 insert 镜头的左右与轴线；未检查 `axisCrossingReason`。
- 已复现：SH1=A轴/甲左乙右，SH2=B轴/乙左甲右且声明连续越轴理由，调用后 SH2 变为 A轴/甲左乙右，理由仍保留。
- 影响：批准的镜头意图与实际分镜合同不一致；后续门禁看到的是被改写的值。补充纯函数用例已证实同 label、不同 sceneId 被混组；上游是否实际产出重名 label 尚未复现，不据此声称所有同地点戏都受影响。三人场用例中甲/丙被改为甲/乙。
- 证据：[输入输出](2026-11-23-short-drama-review/evidence/axis-normalization-repro.json)、[可执行复现](2026-11-23-short-drama-review/evidence/reproduce-contract-gaps.mjs)。初次为纯函数复现。第二次使用真实 `buildBeatSheet → buildShotPlan → buildDirectorShotMappings → normalizeShotPlanSceneSides`，确认映射 B 轴与最终 ShotPlan A 轴矛盾，见 [扩展复现](2026-11-23-short-drama-review/evidence/recheck-contracts.mjs)、[输出](2026-11-23-short-drama-review/evidence/recheck-contracts.json)。仍不是实际成片复现。
- 既有 `storyboard-side-normalizer.test.ts` 反而断言整场人物对被统一，须重写该断言，不能只新增正例后继续保留错误规格。`applySceneDirectorSides` 已有“局部人物关系不能覆盖整场”的保护，后续 normalizer 再次破坏这一边界。
- 验收方向：只补缺省，不覆盖明确设计；按稳定场次与轴线段识别上下文；允许有依据的重新建立轴线，冲突显式报告。

### F02 · P1 · 源码确认缺口： 动作链、连续性状态和特效细节未形成明确的逐镜消费合同

- `director-plan.ts:235/317` 校验 `continuityStates` 和 `actionChains`；两项完全缺席时均直接 return，不能声称每场动作戏都强制产出完整合同。
- `director-shot-map.ts:217` 仅将 keyShot 的 `vfxCueIds` 复制进 ShotPlan；检索未见这些 ID 在 `storyboard-plan-apply.ts`、`storyboard-v3-production.ts`、`video-prompts.ts` 中解析为实际特效描述。
- `storyboard-plan-apply.ts:32-55` 生成 Beat 文本和 D1 camera 标记；`video-prompts.ts:54-80` 明确传递左右、轴线、机位与地标；`agents/tools/storyboard-tools.ts:380-440` 返回分镜上下文，但未显式包含完整动作链和 17 项连续性 entry/exit。
- 影响：模型可能从剧本自行推断动作/特效，无法证明逐镜优化保留原动作结果、持物手别、伤痕、比分及特效状态。
- 断点：D1 document 有事实→`applyHint` 仅复制 cue ID→`descriptionOf` 只编译 Beat/机位→`directorContractBlock` 未解析 cue 与完整 entry/exit。还需捕获批量提示词和单镜优化两种实际请求作负例，才能关闭 T04；不能只依赖 rg 无匹配。
- 证据边界：确认的是结构化专门消费链缺失；不等于提示词中绝不可能出现相关自然语言，也不等于现有逐镜优化功能不存在。
- 验收方向：导出按镜头绑定的动作/状态/特效快照；优化前后锁定事实，修改创意强度须明确审阅。

### F03 · P1 · 后端接受的连续性容器格式在预演摘要中丢失

**当前状态：已修复 · T03.1，2026-11-23；验证见 §6.2。**

- 后端：`director-plan.ts:244` 接受 `continuityStates: {shots: []}` 或 `{states: []}`，共享归一化函数也支持。
- 前端：`DirectorPreviewDialog.vue:410-413` 只读 `continuityStates` 数组，或 `continuity.shots`，未覆盖上述两种容器。
- 已复现：同一个 `{continuityStates:{shots:[...]}}`，后端解析 1 条、当前前端 computed 解析 0 条。复现直接执行从 SFC 提取的现有表达式。
- 另有展示不足：动作链摘要只列 phase/type/score；连续性摘要只列 changedFields/eventRef/resolution，无法逐项核对 entry/exit、VFX 细节和事件描述。
- 验收方向：前后端共用归一化边界，展示完整事实并可定位具体镜头；不能把“未展示”标成“状态稳定”。

### F04 · P1 · 静音补轨的响度链失败且降级结果未回传

**当前状态：T09.1、T09.2 均已完成。全静音响度链及结构化降级回传/持久化/页面展示已修复；T09.3 后期交接仍待完成。后续实施验证见 §6.3。**

- 定位：`ffmpeg-merge.ts:671-713`，`mergeStoryboardSlices(): Promise<void>`。
- 行为：seamless 合并异常后写 console 并 concat；调用者无法通过结果对象得知实际接缝和降级原因。
- 本次 E2E 日志实际出现两次无缝缝合失败并回退硬切；即使导出成功，也不能自动算“无缝衔接通过”。见 [E2E日志](2026-11-23-short-drama-review/evidence/backend-e2e.log)。
- 新复现：有声 24fps 输入淡化成功（3.30s）；无声 25fps 两段各裁1s后补静音轨，`xfade/acrossfade → loudnorm → AAC` 报 `Input contains (near) NaN/+-Inf`，回退输出2.04s。对同一组重建的补轨输入和相同参数，原滤镜退出1，仅将 loudnorm 换 anull 则退出0。可定位到当前二进制/全静音响度链交互，不能泛化为所有 FFmpeg 版本均失败；这是修复前的诊断对照；后续 T09.1 仅对完整解码后确认为全零的音轨使用 anull，有信号仍保留 loudnorm。
- 测试漏检：`video-slice-merge.test.ts` 用 `abs(duration-3.24)<0.3` 判断 seamless；硬切理论3.40s也满足，因此只测时长会假通过。必须检查实际 seam、边界画面及音轨，单纯缩小容差仍受编码帧量化影响。
- 复现与原始 stderr：[脚本](2026-11-23-short-drama-review/evidence/recheck-media.mjs)、[日志](2026-11-23-short-drama-review/evidence/recheck-media.log)。脚本只在临时目录创建合成媒体和数据库，结束后关闭、删除；无真实模型调用。
- 验收拆分：T09.1 修复/隔离全静音响度链并测试；T09.2 返回并持久化 requested/actual/fallback/reason，页面可见。成功交付与无缝交付分开判定；静音模式当前明确走硬切，若产品需要静音画面淡化须另立能力任务。

### F05 · P2 · 剪辑预览倍速的选择状态语义不完整

**当前状态：已修复 · T08.1，2026-11-23。原生radio暴露唯一checked及组名，点击/键盘/播放速率同步；隐藏右键菜单截键也已修复。新构建的三种宽度验证见 §6.4。以下保留修复前定位。**

- 定位：`frontend/app/components/edit/EditPreview.vue:100-107`。
- `role="radiogroup"` 内用普通 button，只以 CSS `is-on` 标记选择，缺少 radio/aria-checked 或按钮组 aria-pressed 语义。
- 本轮可访问树实际显示 radiogroup 内四个 button，未显示哪项选中。
- 验收方向：采用一致的单选或切换按钮语义，补焦点、方向键/Tab 流程；保留可见选中样式。
- 图标按钮主要使用 title 形成名称，不将其全部误报为“无可访问名称”；后续按规范统一 aria-label 并做实际屏幕阅读器验证。

### F06 · P1 · D1 设计竞争同一 P1 镜头，机位被后写覆盖

**当前状态：已修复 · T05.1，2026-11-23；验证见 §6.2。**

- 定位：`director-shot-map.ts:330-340` 每个 keyShot 独立选取连续目标；`:399-417` 直接修改同一 ShotPlanShot，没有检查已分配机位是否冲突。
- 复现：D1-1 的两步含“全景/平视/固定”，D1-2 同 Beat 指定“特写/俯拍/固定”；二者映射到相同 shotId。最终为特写/俯拍，D1-1 仍被记录已映射，`gate.passed=true`。见 [同一扩展输出的 overlap](2026-11-23-short-drama-review/evidence/recheck-contracts.json)。
- 影响：D1 预览有多机位设计，不代表实际保留全部机位；既有测试只证明单个 coverage 的展开顺序，未检查多个设计争用。
- 修复方向：先规划分配后应用变更；同一目标若事实完全相同可明确合并，机位/动作/Beat 不相容则定位两个 D1 ID、step、shotId 并阻断，或回 P1 补镜再重新规划。不能简单禁止所有复用，亦不能靠最后写入获胜。
- 附带待验：逐步 beatIds 目前校验“引用是否合法”，未证明目标 shot 的 Beat 与步骤相符；作为 T05.2 负例任务，尚不独立计为已复现缺陷。

### O01 · 已定位：非桌面模式的远程管理404

`remote.ts:90-103` 的 `defaultRemoteHostGuard` 要求 `HUOBAO_DESKTOP=1` 及可信本机来源；`:185-195` 失败时主动返回404。隔离后端未启用桌面模式，故该请求被拒绝符合当前约定。`remote-routes.test.ts` 本次重跑包含服务器拒绝/可信来源允许的正反例。保留控制台错误记录，但不将它列为短剧核心故障，也不建议放宽后端守卫。T08.2 只需确认前端在服务器模式是否应跳过此管理请求/将其视为不可用状态；旧构建行为仍需新构建复验。

## 5. 页面观察与证据

| 页面/状态 | 视口与结果 | 证据 |
|---|---|---|
| AI 剧本，有一场三镜 | 1440×1000；document.scrollWidth=1440；三栏及操作可见 | [截图](2026-11-23-short-drama-review/evidence/review-script-1440.png) |
| 视频制作，三镜完成 | 390×844；document.scrollWidth=390；阶段抽屉可导航 | [截图](2026-11-23-short-drama-review/evidence/review-video-390.png) |
| D1 已批准，1 条警告 | 1440 与 390；窄屏弹窗宽370，页面宽390；警告文案已要求例外理由 | [桌面](2026-11-23-short-drama-review/evidence/review-d1-1440.png)、[窄屏](2026-11-23-short-drama-review/evidence/review-d1-390.png) |
| 台词准备，配音未开启 | 390；两句台词、缺音色提示和操作入口可见；未执行真实配音 | [截图](2026-11-23-short-drama-review/evidence/review-lines-390.png) |
| 多轨混音，配音未开启 | 390；三轨、源成片选择、试听范围及响度目标可见；未验证真实混音效果 | [截图](2026-11-23-short-drama-review/evidence/review-mix-390.png) |
| 剪辑只读，一段成片 | 390/1024；页面无横溢；播放后视频1.074s、UI时钟1.083s，readyState=4、无媒体错误 | [窄屏](2026-11-23-short-drama-review/evidence/review-edit-390.png)、[平板播放](2026-11-23-short-drama-review/evidence/review-edit-1024.png) |

截图显示页面层级与当前状态可识别；不能据此宣称整体“美观且所有功能正常”。混音和剪辑时间线有内部横向滚动，这是时间轴交互，不能与整页溢出混为一谈。窄屏阶段导航点击目标后仍需手动关闭，本轮记录为交互观察，是否自动关闭由 T08 决定。

样例声明成片12s而实际色块媒体4s，剪辑按真实探测显示4s；这种 fixture 不一致不能算业务时长缺陷，更不能用于证明整集音画同步。

## 6. 审计与实施验证

Node 使用项目现有 `v22.16.0`，不重编用户原生依赖；不读写生产数据库。

- 后端导演、动作链、连续性、追溯、单段 V3、门禁、听审与切片定向测试：**83/83，退出0**。[日志](2026-11-23-short-drama-review/evidence/backend-contracts.log)
- 前端审批、动作链/连续性展示、站位布局、流水线、听审、交付来源与加载状态契约测试：**58/58，退出0**。[日志](2026-11-23-short-drama-review/evidence/frontend-contracts.log)
- 分段 mock E2E：**19/19，退出0**；后端 TypeScript 类型检查：**退出0**。见 [E2E日志](2026-11-23-short-drama-review/evidence/backend-e2e.log)、[类型检查输出](2026-11-23-short-drama-review/evidence/backend-typecheck.log)、[验证汇总](2026-11-23-short-drama-review/evidence/verification.json)。
- 修复前 F01/F03 复现脚本：断言当时缺陷行为成立；退出0表示“复现成功”，不表示缺陷已修复。
- 上述为修复前审计阶段结果：当时未改业务源码、未重新构建。后续修复和新构建结果见 §6.2；真实模型、桌面打包、Docker 构建和人工听审仍未执行。

### 6.1 第二次复核的新增验证

- `recheck-contracts.mjs`：退出0，复现 F01 映射后覆盖、三人关系覆盖、同 label 混组、F03 两种容器丢失、F06 竞争覆写。断言故意确认缺陷，不能当修复通过。
- `recheck-media.mjs`：退出0；包含有声成功对照、无声补轨失败/回退、同输入去 loudnorm 编码成功对照。媒体和临时数据库已清理。
- `remote-routes.test.ts + storyboard-side-normalizer.test.ts + director-shot-map.test.ts`：**21/21，退出0**。[新增测试日志](2026-11-23-short-drama-review/evidence/recheck-tests.log)。它们与首轮测试有重叠，不把160+21称为181个独立测试。
- 本次没有重新构建或重做浏览器全状态测试；第5节仍是首轮构建的观察。业务源码未修改。复核命令、退出码与证据摘要见 [第二次验证记录](2026-11-23-short-drama-review/evidence/recheck-verification.json)。

### 6.2 前四项修复后的验证（2026-11-23）

本节记录实际实施结果；§6/§6.1 中旧计数保留为审计历史，不与本节相加。证据目录：[implementation-first-four](2026-11-23-short-drama-review/evidence/implementation-first-four/verification.json)。

| 检查 | 实际结果 | 日志 |
|---|---|---|
| 最终后端定向：轴线、映射、落库→提示词、P4、单段V3、合片图与真实FFmpeg | 47/47，退出0 | [最终日志](2026-11-23-short-drama-review/evidence/implementation-first-four/backend-targeted-final.log) |
| FFmpeg 媒体复验，补充记录像素/时长/完整解码音频统计 | 8/8，退出0；与上述47条有重叠 | [媒体日志](2026-11-23-short-drama-review/evidence/implementation-first-four/04-media-final.log) |
| 前端连续性行为与 Docker 跨包构建输入检查 | 11/11，退出0 | [前端定向](2026-11-23-short-drama-review/evidence/implementation-first-four/03-green.log) |
| 后端 TypeScript / 前端 Nuxt generate | 均退出0；未运行 Docker 镜像构建 | [类型检查](2026-11-23-short-drama-review/evidence/implementation-first-four/backend-typecheck.log)、[新构建](2026-11-23-short-drama-review/evidence/implementation-first-four/frontend-build.log) |
| 后端 npm test | 1999条，1998通过、1失败，退出1；运行中补充的最终边界变更由上面的47条再验 | [全量日志](2026-11-23-short-drama-review/evidence/implementation-first-four/backend-full.log) |
| 后端失败项单独复测 | `export-projection.test.ts` 的“视频导出成功后投影成 mix 成片并回写 film_id”原报导出超时；单独复测1/1，退出0。不能据此改写全量为全绿 | [复测](2026-11-23-short-drama-review/evidence/implementation-first-four/backend-export-retry.log) |
| 前端 npm test | 846条，830通过、16失败，退出1；具体名称如下 | [全量日志](2026-11-23-short-drama-review/evidence/implementation-first-four/frontend-full.log) |

F01/F06/F03/F04 均保留修复前失败日志（`01-red`/`02-red`/`03-red`/`04-red`）及修复后日志。F01 落库→实际批量提示词请求另有 [集成日志](2026-11-23-short-drama-review/evidence/implementation-first-four/01-apply-prompt.log)；请求只在 Agent 边界 mock，不调用真实模型。B轴和左右传播不代表 F02 的17项完整状态已进入所有生成请求。

新构建页面从临时数据库读取连续性数组，显示2镜；展开入/出状态17行。1440×900、390×900 整页宽度分别为1440、390，无页面横向溢出。用 Playwright **仅拦截响应副本**改为 shots/states 容器，两者均显示同样2镜；空数组和坏格式明确提示且显示0镜，随后撤销拦截恢复真实响应，未修改数据库。截图：[1440](2026-11-23-short-drama-review/evidence/implementation-first-four/continuity-1440.png)、[390](2026-11-23-short-drama-review/evidence/implementation-first-four/continuity-390.png)。新构建仍出现 O01 的 `/remote/status` 404，属于待处理的服务器模式调用体验，没有放宽守卫。

前端16项失败都检查本轮未改动的小说页面结构，实际页面已使用 `NovelStudioFrame`，断言仍直接搜索旧页内组件/样式或刷新调用；本轮没有为通过检查而改回用户的小说页面。它们仍是全量门槛的未解决项，未据此判断小说运行功能全部失效。

| 失败定位（frontend目录内） | 失败测试名 |
|---|---|
| `tests/novel-compass-structure.test.mjs:90:1` | 详情页提供罗盘 tab 并渲染 InspirationCompass |
| `tests/novel-export-structure.test.mjs:33:1` | 详情页挂载导出 tab |
| `tests/novel-interaction-structure.test.mjs:66:1` | 概览提供架构/大纲动作与继续写作 |
| `tests/novel-story-atlas-structure.test.mjs:75:1` | novel detail shows person and seven-step progress |
| `tests/novel-ui-structure.test.mjs:36:1` | 小说列表页接线 store、卡片、创建弹窗与删除确认 |
| `tests/novel-ui-structure.test.mjs:46:1` | 小说详情路由使用 novel 布局并拉取详情 |
| `tests/novel-ui-structure.test.mjs:53:1` | 小说详情页自适应可用宽度并可独立滚动 |
| `tests/novel-ui-structure.test.mjs:83:1` | 新建与设定弹窗支持题材、背景与文风快照 |
| `tests/novel-visual-structure.test.mjs:57:1` | 小说列表复用短剧首页结构与共享基元 |
| `tests/novel-visual-structure.test.mjs:71:1` | 小说详情复用短剧页签与卡片结构 |
| `tests/novel-visual-structure.test.mjs:107:1` | 小说列表与详情在窄屏下收窄内边距与列数 |
| `tests/novel-writer-structure.test.mjs:73:1` | 详情页提供概览/架构/大纲/写作 tab 并回写 query |
| `tests/remote-realtime-sync.test.mjs:138:1` | 七个页面全部接入同步刷新，且页面卸载会注销 |
| `tests/tablet-browse.test.mjs:119:1` | 首页与小说列表栅格：1180 自适应、900 两列、743 单列 |
| `tests/tablet-browse.test.mjs:150:1` | 小说列表 743 断点保留原窄屏规则 |
| `tests/tablet-browse.test.mjs:196:1` | 小说详情：1180 行宽、900 单列、743 内边距，且无桌面阻断弹窗 |

前四项完成时的边界（T09.2 后续见 §6.3）：T09.2 当时尚未返回、持久化和显示接缝降级结果；音轨检测新增一次完整解码开销；FFmpeg 结论覆盖当前二进制和这些合成输入，未覆盖所有版本。完整九项审查、所有UI状态、真实视听、桌面发布包仍按待办执行。验证使用隔离临时数据，未提交代码或读写生产项目。

### 6.3 T09.2 实施验证（2026-11-23）

已完成返回→任务持久化→API→制作页展示：成功结果写入 `sys_task.params.v3SliceMerge`，包含 requested/actual/fallback/reason；转场异常后成功硬切交付为 `seamless/cut/true/transition_failed`；静音模式为 `silent_audio_mode`。单段及原本硬切不误报降级。原始FFmpeg错误仍供服务端定位，页面只显示稳定原因码对应的四语言文案。

结果先持久化再清理分段；若硬切也失败，不保存成功结果，原分段仍可恢复。现有任务单项与列表API已返回params，不需新建接口或数据库迁移。制作页按正在观看的媒体关联任务，历史降级版本不会被新版本的成功状态覆盖；无记录的旧任务不推断成功。

| 验证 | 本次结果 | 证据 |
|---|---|---|
| 后端定向：合片/恢复/本地mock生成 | 22/22，退出0 | [定向日志](2026-11-23-short-drama-review/evidence/t09-2/backend-targeted.log) |
| 补充正常结果分支及彻底失败→恢复的最终回归 | 13/13，退出0；与上行重叠 | [最终回归](2026-11-23-short-drama-review/evidence/t09-2/backend-final.log) |
| 后端 npm test | 2003/2003，退出0 | [全量日志](2026-11-23-short-drama-review/evidence/t09-2/backend-full.log) |
| 后端 TypeScript | 退出0 | [类型检查](2026-11-23-short-drama-review/evidence/t09-2/typecheck.log) |
| 前端真实Vue组件渲染、结果解析、页行数及i18n守卫 | 9/9，退出0 | [定向日志](2026-11-23-short-drama-review/evidence/t09-2/frontend-targeted-final.log) |
| Nuxt generate 新构建 | 退出0；已有重复自动导入警告，不影响本次构建 | [构建日志](2026-11-23-short-drama-review/evidence/t09-2/frontend-build-verified.log) |
| 浏览器刷新/窄屏 | 1440和390下均显示实际硬切及原因，整页宽度等于视口；窄屏切到“预览”页签 | [1440](2026-11-23-short-drama-review/evidence/t09-2/status-1440.png)、[390](2026-11-23-short-drama-review/evidence/t09-2/status-390.png)、[记录](2026-11-23-short-drama-review/evidence/t09-2/browser.json) |
| 前端 npm test | 849条，833通过/16失败，退出1；失败逐名同 §6.2 的小说页面表，本次未修小说页面 | [全量日志](2026-11-23-short-drama-review/evidence/t09-2/frontend-suite-final.log) |

滤镜失败用例检查真实红/蓝画面的硬切边界；恢复用例先注入concat失败，验证 delivery_failed/原分段存在/未保存成功结果，再解除concat故障恢复，验证完成且无新生成提交，单项/列表API重新读取两次仍有相同降级记录。生成服务为本地HTTP fixture，FFmpeg与SQLite为真实执行。修复前失败见 [合片负例](2026-11-23-short-drama-review/evidence/t09-2/merge-red.log)、[持久化负例](2026-11-23-short-drama-review/evidence/t09-2/persistence-red.log)、[页面负例](2026-11-23-short-drama-review/evidence/t09-2/ui-red.log)。

构建与浏览器最终记录见 [verification.json](2026-11-23-short-drama-review/evidence/t09-2/verification.json)。本次不涉及真实收费生成、生产数据、发布或桌面/Docker打包。T09.3 和真实成片视听质量仍待验收。

### 6.4 T08.1 实施验证（2026-11-23）

`EditPreview.vue` 的四项倍速改为带标签的原生radio，以 `useId()` 区分实例；组使用现有翻译提供 aria-label，checked 与 previewSpeed 一致，选中样式基于 checked，focus-visible 显示2px描边。change 继续走 speed-set → setPreviewSpeed → playbackRate → video.playbackRate，未改变片段变速与预览倍速相乘、夹取0.25–4×的原有规则；浏览器样例片段速度为1×。

实际键盘验证发现第二个根因：两个隐藏的 `ContextMenu` 仍注册全局 keydown，吞掉 ArrowUp/ArrowDown，左右键不受影响。通过临时记录 preventDefault 调用栈定位到该组件，`onKey` 增加 `if (!props.show) return`。修复后四方向键和首尾循环均可选择倍速，焦点跟随已选项，Tab进出组只停一次；空格不会触发工作台播放，方向键不会改变播放头。可见字幕菜单上下选择及 Escape 仍正常。

| 验证 | 本次结果 | 证据 |
|---|---|---|
| 修复前真实组件SSR负例 | 四种倍速均缺失可访问单选/组名；4项失败，退出1 | [red.log](2026-11-23-short-drama-review/evidence/t08-1/red.log) |
| 原生radio后、菜单守卫前的浏览器负例 | ArrowDown超时；停在1.5×；两个隐藏菜单preventDefault | [browser-red.json](2026-11-23-short-drama-review/evidence/t08-1/browser-red.json) |
| 最终定向：真实组件SSR、预览同步/转场、菜单及帧UI | 22/22，退出0；含新增四种倍速选择测试 | [focused.log](2026-11-23-short-drama-review/evidence/t08-1/focused.log) |
| Nuxt generate 新构建 | 退出0；保留已有重复自动导入警告 | [frontend-generate.log](2026-11-23-short-drama-review/evidence/t08-1/frontend-generate.log) |
| 前端 npm test | 853条，837通过/16失败，退出1；逐名与 §6.2 小说页面表一致 | [frontend-test.log](2026-11-23-short-drama-review/evidence/t08-1/frontend-test.log) |
| 浏览器390/1024/1440 | 初始1×及结束2×的可访问树均只有一项checked；点击、Tab/Shift+Tab、四方向键、首尾循环、空格及可见焦点通过；实际播放值为0.5/2，媒体时间推进；整页无横溢 | [browser.json](2026-11-23-short-drama-review/evidence/t08-1/browser.json)、[可重跑脚本](2026-11-23-short-drama-review/evidence/t08-1/browser-check.js) |
| 实际页面截图 | 各宽度倍速组均在视口内；2×键盘焦点可见 | [390](2026-11-23-short-drama-review/evidence/t08-1/speed-390.png)、[1024](2026-11-23-short-drama-review/evidence/t08-1/speed-1024.png)、[1440](2026-11-23-short-drama-review/evidence/t08-1/speed-1440.png) |

验证使用新构建、临时SQLite/合成视频、EDIT_WORKSPACE=readonly；后端源码未变，本轮未重跑后端测试。浏览器记录三个 `/api/v1/remote/status` 404，来自非桌面功能守卫，未宣称控制台零错误；O01前端体验仍属T08.2。本轮没有真实模型调用、生产数据操作、发布、桌面/Docker打包或实际读屏器听验。源码/日志摘要见 [verification.json](2026-11-23-short-drama-review/evidence/t08-1/verification.json)。

### 6.5 T08.2 导出弹窗及其余页面非语音 live 验收（2026-11-24）

按用户“先不要验收语音”，本轮只覆盖 AI 剧本、D0/D1、制作、剪辑和导出的非语音状态。隔离库为 `/tmp/huobao-t082-ui.wLRAks/huobao.sqlite3`，服务 `127.0.0.1:5791`，Chromium `390×844×3,mobile,touch`；readonly/off 临时服务验证后停止。未调用真实模型、未改生产数据、未修改真实四段媒体、未提交或推送。

- 导出弹窗：对话框名称、字幕 radiogroup、初始焦点、Escape/返回/焦点归还、44px 主控件、运行中取消、无成片投影、返回新 `draft_version` 后重试均已 live 验证；定向后端 35/35、前端弹窗 7/7，前端全量与 Node22 Nuxt generate 退出 0。
- 其余非语音状态：AI 空稿/长稿/全文分段/空段保护/资产绑定与跳转；D0/D1 草稿至错误、历史差异、例外、合同与键盘关闭；制作任务状态/恢复/自动保存/验收阻断；剪辑 on/readonly/off、编辑撤销、断网重连、版本冲突、空计划/缺媒体；导出缺失来源/stale、本地 FFmpeg 成功、成片投影/current film/交付血缘均已实际操作。
- 11-24 当轮新发现且未修复：导出成功后侧栏“当前”仍留在旧成片；“查看导出记录”页面没有导出任务/血缘列表；移动端步骤抽屉选择后不关闭；制作任务 queued/cancelled 仍显示“生成中”、取消任务可显示“恢复视频”；任务抽屉焦点管理缺失且关闭按钮无可访问名称；时间线片段/字幕块键盘不可达。根因与证据见[状态矩阵](2026-11-23-short-drama-review/evidence/t08-2-ui-state-matrix.md)；后续修复及最终 live 复验状态见 §6.6。
- 夹具终态：仅原成片 #1、项目 #1/#2、草稿 version 33、revision #7 current、1 片段/2667ms；无本轮渲染记录或临时导出目录。恢复后的 edit/mix 血缘非 stale，fixture 既有 film/export stale 哨兵保留，未改写为通过。

**仍未完成：** 实际 VoiceOver/屏幕阅读器、实体移动设备、完整键盘路径、AI 局部/全文改写落稿与并发保存冲突，以及全部语音状态。T08.2 父任务不关闭；详细执行记录见[执行计划 §1.13](2026-11-23-short-drama-execution-plan.md#113-t082-其余页面非语音-live-验收2026-11-24)。

### 6.6 T08.2 已发现缺陷的后续修复与状态校正（2026-11-24–25）

- §6.5 的七类缺陷已按 owning layer 修复：queued/cancelled 文案和失败恢复边界、任务抽屉焦点/关闭名称、移动端步骤抽屉自动关闭、刷新后的 current film 标记、既有 ExportStage 的记录/检查/血缘入口、时间线片段/字幕键盘选择；全部保留在原页面和工作台，没有另建平行导出页。
- T10 已补实际 `startEditExport` → 等待渲染终态 → 校验文件 → edit 成片/current film → 导出/血缘；并修复派生 edit 成片污染 canonical source hash，导致旧 mix 导出误报 `source_video_changed` 的问题。
- 新构建隔离 live 已复验：任务抽屉语义/名称、初始焦点、首尾 Tab 圈定、Escape 与 `history.back()` 关闭及焦点归还；390×844 移动步骤抽屉选择后关闭；时间线空字幕名称 `未命名 · 00:00.000`、Tab、2px 焦点环、Enter/Space 选中；两次本地 FFmpeg 导出后的 current film；ExportStage 检查、记录 #1/#2 与 `stale 0 项 · 正常 4 项`。
- live 另发现剪辑导出记录显示 `export.kind.edit`，已补中英文 `export.kind.edit`（剪辑/Edit）并先红后绿 4/4；最终构建两条 edit 记录均显示“剪辑”，无内部键。
- §6.6 当轮门禁：后端全量 2035/2035、前端全量 903/903、后端 typecheck 退出 0、structure 72/72、drift 123 PASS/0 WARN/0 FAIL、Node22 Nuxt generate 退出 0。定向剪辑导出 7/7、T10 1/1、血缘 8/8、前端导航 26/26、剪辑/导出/键盘 4/4；集合有重叠，不相加。最新门禁见 §6.7。
- Chromium AX/DOM/布局与行为证据不等于 VoiceOver 或实体设备通过；本轮未保存规范截图，物理键盘返回未验证。§6.6 当轮的完整键盘、AI 改写/并发保存冲突、实际读屏、实体设备、语音状态、T11 四镜真实复验与人工听审尚未关闭；AI 保存边界的后续完成见 §6.7。

### 6.7 AI 剧本保存冲突与隔离复验（2026-11-25）

- 保存服务新增单集单调 `baseVersion` 检查，冲突返回 `SCRIPT_VERSION_CONFLICT`、`current_version` 和 `current_script`；D0/格式校验仍先执行，episode 与 adaptation 仍在同一事务写入。单集/场次 GET 暴露 `script_version`，手动 PUT 和 Agent 保存携带 `base_version`。
- Agent 在模型执行前捕获版本并注入 RequestContext；单段强制 `save_script_segment`，全文工具保存与后端自动提取落稿使用同一版本。新增 fake-Agent 测试证明真实保存工具落稿、全文自动保存竞争失败返回 409、两个保存工具拒绝旧 token；fake-Agent 不等于真实模型质量验收。
- 前端冲突弹窗支持刷新和手动覆盖；取消保留草稿及旧 token，普通保存继续 409，只有明确覆盖才用冲突响应中的版本重试。live 单段复验为 UI v9、并发端 v10、取消后再次保存仍显示 9/10 冲突、覆盖后到 v11，最终草稿存在且并发内容不存在。
- 弹窗初始焦点“取消”，Tab/Shift+Tab 圈定，Escape 关闭并归还“保存全文”焦点，`:focus-visible` 和 `box-shadow` 焦点环可见；分段视图、S01、#01 的 AX `aria-pressed` 正确。合成 `huobao:script-version-conflict` 事件只验证 Agent 事件接线和文案，不冒充真实 Agent 请求。
- 最终门禁：后端全量 **2041/2041**、前端全量 **908/908**、typecheck 退出 0、structure **72/72**、drift **123 PASS/0 WARN/0 FAIL**、Node22 Nuxt generate 退出 0；前端定向冲突测试 **10/10**。`episode.vue` 为 **9436** 行，低于冻结上限 9438；构建仅有既有重复导入和大分包警告。
- 仍未关闭：整页 45 个可见可聚焦控件的完整前后向键盘遍历（后续键盘工具调用被拒绝，未重试）、实际读屏、实体设备、真实模型改写质量、语音/音频状态、T11/T14 音频结论。手动 REST 仍兼容省略 `base_version` 的写入；当前 UI 始终传 token，Agent 在模型执行前固定 token，严格无 token fail-closed 尚未实施。
- 隔离浏览器页已关闭、5791 服务已停止、`/tmp/huobao-t082-keyboard.yuWHZK` 已删除。未写生产数据、未调用真实模型、未修改真实四段媒体、未提交、推送或安装。

## 7. 待完成清单

- [ ] **T01 / P1：剧情来源与局部改编覆盖。** 代码/自动化完成：`coverage.facts` 已覆盖动作/揭示/关系/逐句对白，局部改写按 scriptHash 标 stale（6/6）。A/B/G 固定样例的规划器实跑仍待 T10，故不勾选。
- [x] **T02 / P0：修复 F01 的轴线归一化和人物对覆盖（已完成）。** 保留显式越轴设计；补同名场次、三人场、人物走位重建轴线和无理由翻转用例。
- [x] **T03 / P1：统一调度与连续性展示（完成；真实影像质量 T11）。** T03.1/F03 已完成；T03.2 在隔离服务 1440/329 视口实际显示动作链、17项 entry/exit、覆盖与推断标记，无整页横溢；变化依据由单元测试覆盖。
- [ ] **T04 / P1：补齐结构化状态消费。** 代码/自动化完成：D1 快照带 planId/version/hash，进入批量提示词、Agent 上下文和验收合同；缺失明确标记（3/3、相关32/32）。实际批量提示词请求捕获与真实模型仍待 T10/T11。
- [x] **T05 / P1：映射冲突与同场镜头语言验收（完成；真实影像质量 T11）。** T05.1/F06 已完成；T05.2 的 A/B 配对/切点/左右/插入与 E 越轴例外均有测试，D1-MAP-14 正负例 20/20；A/B/E 镜像表见证据。
- [ ] **T06 / P1：动作、比赛、比拼与特效逐镜优化。** 代码/自动化完成：动作事件→coverage→VFX/SFX、锁定 facts/hash、镜组 API、未解析 VFX 阻断、单镜撤回 UI；管线 50/50、UI 26/26。镜组真实 runner 与 C/D 质量仍待 T11。
- [ ] **T07 / P1：完整声音设计和听审。** 自动化完成：原声/虚拟轨去重、TTS、room tone/群演、混音/响度、听审快照 87/87；真实样片听审仍待 T11。
- [ ] **T08 / P2：UI 全状态与易用性（核心矩阵/导出弹窗/非语音 live 已记录；保存边界已验收）。** T08.1/F05 已完成；T08.2 已完成核心宽度、D1 弹窗、O01、平板/加载、导出弹窗及非语音状态 live 子范围。11-24 发现的制作状态/恢复、任务抽屉焦点、移动抽屉、当前成片、导出记录/血缘和时间线键盘缺陷已修复并 live 复验（§6.6）；全文/单段保存冲突、取消不重基和显式覆盖已完成 fake-Agent/API/live 验收（§6.7）。完整键盘、实际读屏、实体设备、真实模型改写质量和语音状态仍未关闭。
- [x] **T09 / P1：剪辑、混音与导出交接（自动化完成；真实交接 T11）。** T09.1/.2 已完成；T09.3 的 Take/字幕/BGM/剪辑来源 stale、on/readonly/off、export-checks、版本血缘由 54/54 与 T10 全链 1/1 覆盖。
- [ ] **T10 / P1：一条完整隔离 E2E。** 代码/自动化完成：同一 episode 串联 D0→改编→D1→V3确认/落镜→假视频生成→TTS→合片→混音→剪辑→真实 FFmpeg 渲染→edit 成片/current film→导出→血缘 1/1；真实视觉验收、真实模型与浏览器端到端仍待 T11/后续验收。
- [ ] **T11 / P1：真实视听复盘（生成/视觉完成；音频听审未完成）。** local-h3 4 镜 A/C/D/G 已真实生成、下载、抽帧与响度测量；发现跨镜身份不连续、请求 9:16 实际 16:9、C 镜接近削波、D 比分/G 轻雨未兑现；本机离线 ASR 不可用，台词/音色/语义仍待人工听审。
- [ ] **T12 / P2：统一当前文档与最终验收（台账已建，未关闭）。** 收尾台账已建立；更新旧审计/五层/V3状态中的过时描述，逐条核对代码、测试、页面及媒体证据；T11/T14 补偿未完成前不关闭。
- [x] **T13 / P1：小说结构测试迁移（已完成）。** 16 条旧断言迁到 NovelStudioFrame 宿主合同与 sidecar 归属；9 文件 80/80，前端最终全量 908/908；映射见 T13 证据表。
- [ ] **T14 / P1：语义审计缺口处置（决策完成；视觉补偿部分完成，音频待听审）。** 选 B：接受 `semantic_audit_unavailable` 警告，保留门禁/前端显式提示；T11 四镜视觉语义已看，音频语义未验证；策略与决策记录已归档，未宣称语义审计通过。

## 8. 电影语言、模型提示词与 UI 依据

以下是审查依据；项目的具体合同和验收设计属于本报告建议，不宣称资料提供方支持本项目所有模型。

1. [Adobe：Shot-reverse shot](https://www.adobe.com/creativecloud/video/production/cinematography/camera-shots-and-angles/reverse-shot.html)：交替视点、反应镜头、眼线和背景/光线关系用于审阅同场对话覆盖。
2. [Oklahoma State University：Editing](https://open.library.okstate.edu/introfilmtv/part/editing/)：连续性剪辑用于保持时空可理解，核查动作方向、眼线和接动作。
3. [Frame.io：When to break the 180-degree rule](https://blog.frame.io/2016/08/01/180-degree-rule-and-when-to-break-it/)：越轴有创作例外，不能机械抹除；需记录意图并评估观众空间理解。
4. [Google Cloud：Video generation prompt guide](https://cloud.google.com/vertex-ai/generative-ai/docs/video/video-gen-prompt-guide)：主体、动作、环境、摄影与声音分别清楚描述。其建议用于组织提示词；实际参数、引用语法和时长以当前适配器支持为准。
5. [Vercel Web Interface Guidelines](https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md)：可访问名称、焦点、语义、状态和响应式内容处理。

统一查阅日期：2026-11-23。规则是审阅工具；有意识的创作例外允许保留依据，不能把固定镜头数量或固定角度当成电影质量保证。
