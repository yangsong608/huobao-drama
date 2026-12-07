# T08.2 UI 全状态矩阵（2026-11-23；更新：2026-11-25）

状态口径：**PASS**=自动化或 live 证据；**PARTIAL**=只覆盖部分状态；**UNTESTED**=未执行，不能算通过。宽度矩阵另见 [t08-2-ui-matrix.md](t08-2-ui-matrix.md)。11-24 的原始 live 记录保留在下文；11-24–25 的修复与最终 live 复验见末尾“后续修复状态”。

| 页面 | 状态/操作 | 当前 | 证据/缺口 |
|---|---|---|---|
| AI 剧本 | 空稿、长稿、分段/全文、未保存、保存冲突、局部改写、资产绑定、跳回视频 | LIVE_PARTIAL | 已 live：空稿/长稿、全文与分段切换、空段保护、资产绑定/解绑、跳转制作；全文/单段保存冲突、取消不重基、刷新与显式覆盖已通过 fake-Agent/API/隔离 live 验收；未测：真实模型改写质量、实际读屏 |
| D0/D1 | 草稿/批准/stale/警告/错误、例外理由、版本差异、合同展开、键盘关闭/焦点返回 | PARTIAL | 已 live：草稿/通过/批准/stale/警告/错误、历史差异、例外理由、合同展开、异常取消、模态焦点圈定、Escape/返回/焦点归还；畸形 JSON 的本地化错误边界已有回归，但新构建 live 与实际读屏未复验 |
| 制作 | 资产缺失、排队/运行/失败/取消/恢复、提示词编辑、单镜优化、验收阻断与定位 | PARTIAL | 已 live：排队/运行/完成/取消/失败文案、恢复入口、提示词自动保存、缺计划禁止优化、缺视频禁止验收、stale/缺媒体预检；最终构建复验 queued/cancelled/completed/failed 文案、恢复边界和任务抽屉焦点/关闭 |
| 配音/混音 | 未开启/缺音色/部分失败/长台词、试听、Take 切换、拖动、M/S、范围试听、保存版本 | UNTESTED（本轮挂起） | 用户明确“先不要验收语音”；此前自动化结果不作为本轮语音状态通过证据 |
| 剪辑 | off/readonly/on、加载/空/缺媒体、播放/定位/逐帧、裁剪/变速/字幕/叠加/转场、撤销、冲突/返回 | PARTIAL | 已 live：on/readonly/off、断网失败与自动重连、播放/定位/逐帧、裁剪/变速/字幕/叠加/拆分/转场及撤销、冲突丢弃/覆盖、空计划、缺当前媒体；最终构建复验 current film 和空字幕名称/Tab/2px 焦点环/Enter/Space；完整键盘路径未关闭 |
| 导出 | 缺失来源、stale、可导出、进行中、取消、失败恢复、完成/current film、版本血缘 | PARTIAL | 已 live：缺失来源/stale 阻断、运行取消、返回新版本重试、本地 FFmpeg 成功导出、成片投影/current film、交付血缘、空计划阻断、缺媒体提示；最终构建复验 ExportStage 记录 #1/#2、`stale 0 项 · 正常 4 项` 和“剪辑”类型标签 |

## 已 PASS 的通用矩阵

- 6 路由 × 390/1024/1440：整页 `scrollWidth` 均不超过视口，无整页横溢（18/18）。
- D1 弹窗：329/1024/1440 可用，动作链/17 项连续性/推断标记可见。
- O01：服务器模式设置页实际显示“本机手机接力管理不可用”，无通用错误 toast。
- 平板/加载自动化：153/153。

## 导出弹窗子范围（2026-11-24）

- 隔离服务与数据库：`127.0.0.1:5791`、`/tmp/huobao-t082-ui.wLRAks/huobao.sqlite3`；浏览器模拟 `390×844`、触摸开启。
- 模态与键盘：对话框名称“导出剪辑成片”；初始焦点“开始导出”；Escape/浏览器返回关闭并归还焦点；覆盖层根标记清除。已实测开始按钮 Tab 后 Shift+Tab 回到自身，完整逐控件遍历未单独记录。
- 语义与触控：AX 树含 `radiogroup "字幕方式"`，三个单选按钮分别具名；关闭/选择器/开始按钮为 44×44、208×44、82×44。此为 Chromium AX/布局证据，不等于实际 VoiceOver 或实体设备通过。
- 取消与恢复：长夹具导出被取消后，台账 `cancelled`、`output_url=null`、无剪辑成片投影；界面显示“导出已取消”并聚焦重试。重试使用开始接口返回的 `draft_version`，未出现版本冲突；重试后夹具因已知时长偏差失败，不记为渲染质量通过。
- 清理：测试导出行/目录已删除；多轮验收结束后草稿恢复 version 33、revision 7 current、1 片段/2.667s；后端仍只打开隔离 SQLite。
- 未测：运行中 Escape/返回、开始请求返回前取消、实际读屏和实体移动设备。

## 其余页面非语音 live 验收（2026-11-24）

- 范围：AI 剧本、D0/D1、制作、剪辑与导出的非语音状态；配音、混音、语音和音频状态按用户要求挂起。未调用真实模型，未改生产数据，未修改真实四段媒体。
- 隔离环境：`127.0.0.1:5791`、`/tmp/huobao-t082-ui.wLRAks/huobao.sqlite3`、`EDIT_WORKSPACE=on`；浏览器 `390×844×3,mobile,touch`。readonly/off 分别使用临时 5792 服务复验后停止。
- 剪辑模式：on 可编辑并完成本地导出；readonly 显示只读横幅、编辑动作禁用且写接口返回 `EDIT_READONLY`，播放/导航保留；off 页面显示工作台关闭且 API 返回 `EDIT_WORKSPACE_OFF`。
- 编辑操作：播放、定位、逐帧、裁剪/撤销、变速/撤销、字幕/叠加增改撤、拆分、转场/撤销均实际操作；断网出现加载失败，恢复后自动重连。冲突弹窗显示服务端 v29/v30，焦点圈定，刷新丢弃与覆盖持久化均通过。
- 导出链路：缺失来源与 stale V3 血缘阻断；空计划显示“还没有可预览的成片”并提示“时间线没有任何可渲染片段”；当前媒体缺失显示“视频加载失败，请检查素材是否可用”。本地 FFmpeg 导出 #8 完成，成片 #2 带 `provider=edit/kind=edit/origin=export` 及 source/edit/export 血缘，API current film 切到 #2，交付血缘当时对 film/edit/export 均非 stale。
- 导出后页面缺口：API 已切换 current film，但侧栏“当前”仍留在旧成片 #1；原因是侧栏刷新只更新局部 `films`，`currentFilmId` 仍读取未更新的 `topState.films` 并回退到 `source_merge_id`（[EditWorkbench.vue:421](../../../../frontend/app/components/edit/EditWorkbench.vue#L421)、[EditWorkbench.vue:1092](../../../../frontend/app/components/edit/EditWorkbench.vue#L1092)）。
- 导出记录缺口：“查看导出记录/新建拼接成片”只跳到 `panel=export`，该面板实际渲染成片/镜头/转场媒体，没有导出任务或血缘列表（[EditWorkbench.vue:485](../../../../frontend/app/components/edit/EditWorkbench.vue#L485)）。
- 移动端步骤抽屉：点击“拼接导出”会切换底层面板，但抽屉不自动关闭；`goSubStep()` 各分支均未关闭抽屉（[episode.vue:4362](../../../../frontend/app/views/drama/episode.vue#L4362)）。
- 制作页保留缺陷：`queued`/`cancelled` 任务显示“生成中”；已取消且残留 `task_id` 的视频任务可显示“恢复视频”；任务抽屉无焦点进入/圈定/Escape 归还，关闭图标按钮无可访问名称（[TaskCenterDrawer.vue:4](../../../../frontend/app/components/episode/TaskCenterDrawer.vue#L4)、[TaskCenterDrawer.vue:19](../../../../frontend/app/components/episode/TaskCenterDrawer.vue#L19)）。
- 夹具终态：仅原成片 #1、剪辑项目 #1/#2；episode 指向 project #1/revision #7，草稿 version 33，plan hash `16ffdc0becd11bce363af3edd132c4f7`，edit sync hash `3d27344c05f895c7bdf2abdc32cb8872`，1 片段/2667ms、speed 1.5；`edit_renders=0`，仅 fixture 导出行 #1–#4，临时导出目录 #8 已删除。恢复后的 delivery-lineage 显示 edit/mix 非 stale；fixture 的 current film #1/export #4 因既有 `shots_changed`/`source_video_changed` 哨兵标 stale，未改写成通过。

## 未测（不能关闭 T08.2）

- 实际屏幕阅读器（VoiceOver/NVDA 等）、实体移动设备逐控件触摸。
- 除已验证弹窗、任务抽屉和空字幕选择外的完整逐控件键盘路径；运行中 Escape/返回、开始请求返回前取消等边界仍未单独实测。物理键盘返回未验证，`history.back()` 集成已验证。
- AI 剧本真实模型局部/全文改写质量；fake-Agent 与手动 API 的保存/冲突边界已完成，不冒充模型质量。
- 语音、配音、混音及音频状态；按用户要求本轮不验收。

结论：T08.2 的**核心宽度矩阵、O01、导出弹窗及 AI/D0/D1/制作/剪辑/导出的非语音 live 子范围已记录**；11-24 发现的问题保留为历史证据，最终构建复验见下节。AI 保存/冲突边界另见“AI 剧本保存冲突复验”；实际读屏、实体设备、完整键盘、真实模型改写质量与语音状态未关闭，T08.2 父任务保持进行中。

## 后续修复状态（2026-11-24–25）

| 修复项 | 当前 | 验证与剩余边界 |
|---|---|---|
| 制作 queued/cancelled 文案、failed remote video 恢复边界 | LIVE_PARTIAL | 前端导航 26/26；最终构建 live 复验四种状态和恢复边界 |
| 任务抽屉模态语义、初始焦点、Tab 圈定、Escape/返回、焦点归还、关闭名称 | LIVE_PARTIAL | 最终构建 live 复验首尾圈定、Escape、`history.back()` 和焦点归还；实际 VoiceOver、实体设备和物理键盘返回仍 UNTESTED |
| 移动端步骤抽屉选择后关闭 | LIVE_PASS | 390×844 live 复验“视频制作”“拼接导出”选择后关闭并切换阶段 |
| 导出后侧栏 current film 使用刷新后的 films | LIVE_PASS | 两次真实本地 FFmpeg 导出 live 复验未勾选/勾选“设为当前”的分支 |
| 同一导出页接入 ExportStage 的检查/记录/进度/血缘 | LIVE_PASS | 最终构建显示检查、记录 #1/#2、`stale 0 项 · 正常 4 项` |
| 时间线片段/字幕 button 语义、Tab、Enter/Space、可见焦点 | LIVE_PARTIAL | 空字幕 live 名称 `未命名 · 00:00.000`、Tab、2px 焦点环、Enter/Space；完整逐控件键盘路径和实际读屏未关闭 |
| 剪辑导出记录类型显示内部键 | LIVE_PASS | 中英文补 `export.kind.edit`；先红后绿 4/4；最终构建两条 edit 记录显示“剪辑” |
| T10 剪辑真实 FFmpeg 渲染、edit 成片/current film 与血缘 | AUTOMATED_PASS | 隔离全链 1/1、血缘 8/8；非真实模型/非浏览器 E2E |
| 派生 edit/mix 成片不污染 canonical source hash | AUTOMATED_PASS | 修复旧 mix 导出误报 stale；血缘回归通过 |

最终门禁：后端全量 2035/2035、前端全量 903/903、后端 typecheck 退出 0、structure 72/72、drift 123 PASS/0 WARN/0 FAIL、Node22 Nuxt generate 退出 0。隔离服务 `127.0.0.1:5791`、夹具 `/tmp/huobao-t082-final.su89Wa`（验收后已停止服务并清理夹具）；仅有 Chromium AX/DOM/布局与行为证据，未保存规范截图。实际读屏、实体设备、完整键盘、AI 改写/冲突与语音状态仍未关闭。以上为 11-24–25 修复轮记录，最新门禁和 AI 保存冲突结果见下节。

## AI 剧本保存冲突复验（2026-11-25）

| 检查 | 结果 | 证据边界 |
|---|---|---|
| 全文/单段正常保存 | LIVE_PASS | 隔离 Chromium 实际操作；有效格式保存成功，单段只改目标场次 |
| 双端并发 stale 保存 | LIVE_PASS | 全文与单段均返回 409 和 `current_version/current_script`；全文 stale 写入不部分更新标题 |
| 取消冲突 | LIVE_PASS | 草稿保留；普通保存再次返回同一 9/10 冲突，不静默重基 |
| 刷新最新稿 | LIVE_PASS | 服务端最新版本替换本地草稿 |
| 手动覆盖保存 | LIVE_PASS | 只有点击“覆盖保存”才用冲突响应版本重试；v9/v10 序列最终到 v11，草稿存在、并发内容不存在 |
| Agent 落稿与冲突 | AUTOMATED_PASS | fake-Agent 驱动真实保存工具/自动落稿；证明保存边界，不证明真实模型质量 |
| Agent 冲突事件 | LIVE_PARTIAL | 合成 `huobao:script-version-conflict` 验证事件、Agent 文案和仅刷新按钮；不是真实 Agent 请求 |
| 冲突弹窗键盘 | LIVE_PARTIAL | 初始焦点、Tab/Shift+Tab 圈定、Escape、焦点归还、可见 `box-shadow` 焦点环通过；不是整页遍历或读屏验收 |
| 选择状态语义 | LIVE_PASS | AX 树中分段视图、S01、#01 为 pressed，#02/#03 不是 pressed |
| 完整键盘/读屏/实体设备 | UNTESTED | 45 个可见可聚焦控件未完成前后向遍历；后续键盘工具调用被拒绝后未重试；实际读屏和实体设备仍开放 |

最终门禁：后端全量 **2041/2041**、前端全量 **908/908**、后端 typecheck 退出 0、structure **72/72**、drift **123 PASS/0 WARN/0 FAIL**、Node22 Nuxt generate 退出 0；前端定向剧本冲突测试 **10/10**。`episode.vue` **9436** 行，低于冻结上限 9438。隔离服务、浏览器页和 `/tmp/huobao-t082-keyboard.yuWHZK` 已清理；未调用真实模型、未写生产数据、未修改真实四段媒体、未提交/推送/安装。手动 REST 省略 `base_version` 的兼容写入仍存在，当前 UI 始终传 token，Agent 在模型执行前固定 token。