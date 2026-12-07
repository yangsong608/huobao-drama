# 交付批5：双集安装交付

## 2026-12-01 完整流程页替换及安装版复核

本轮按《火宝短剧制作需求与流程说明》和《短剧制作流程一次性替换实施计划》完成最终候选 `flow-cutover-2026-12-01-r13-final` 的构建、真实用户库迁移和安装版页面复核。唯一阶段定义为 `rewrite → extract → voices → asset_images → storyboard_plan → sound_plan → plan_pair → storyboards → video_prompts → videos → dub`：D0 只属于剧本改写门禁，D1 只属于分镜计划门禁，同版计划对合审是独立第 7 阶段，不再把 D0、D1 显示成并行主阶段。

当前最新源码门禁为后端 `2188/2188`、前端 `941/941`、桌面内置 Node `27/27`、结构 `72/72`、DDL/Drizzle 漂移 `124 PASS / 0 WARN / 0 FAIL`；后端 typecheck、前端 build/generate 和桌面主进程构建通过。日志为 `tmp/backend-full-2026-12-01-r13-final.log`、`tmp/frontend-full-2026-12-01-r13-final.log`、`tmp/desktop-tests-2026-12-01-r13-final.log`、`tmp/backend-structure-2026-12-01-r13-final.log`、`tmp/backend-drift-2026-12-01-r13-final.log` 和 `tmp/backend-typecheck-2026-12-01-r13-final.log`。

最终安装静态页完成 `1440/768/390` 三视口、9 张截图复核。8 组断言全部通过：6 个左侧对象节点、11 个主阶段和 17 个分镜子阶段与后端投影一致；37 个工作动作在中文、英文、日文和韩文均无缺失；6 个对象页均呈现状态、当前岗位、结果、动作、下游作废和恢复信息。三档页面错误为 `0`、横向溢出为 `0`。证据为 `closure-ui/flow-cutover-installed-static-2026-12-01-r13-final/results.json` 和同目录 9 张 PNG。

安装样本原始资产行人物/场景/道具为 `2/3/12`，按主体身份聚合为 16 张卡，没有重复主体卡。全量安装库活跃人物/场景/道具为 `5/3/12`，软归档为 `1/4/9`；历史迁移合并 9 行、重绑 2 个身份键、重写 37 行 JSON 引用，活跃精确重复组为 0，二次迁移为 `0/0/0`。证据为 `closure-ui/flow-cutover-installed-2026-12-01-r13/installation.json`、`closure-ui/asset-dedupe-installed-idempotence-2026-12-01/real-copy-dedupe-result.json`。

最终安装器为 `desktop/release/flow-cutover-2026-12-01-r13-final/HuobaoDrama Setup 4.3.9.exe`，大小 `146756080` bytes，SHA256 `377FB86969C410108A0A5D47163F56EE4A1706755AA3907CC1E3EBD39C1A2735`。候选与安装后 `app.asar` SHA256 均为 `9F58900506EB2328DA62F912BFA9291DAA1DC4BD5B0F96EB5792695F497FB131`；清单记录 693 个文件、应用 `4.3.9`、`win32/x64`、工作树 `modified`。`r13-final` 首次 `/S /currentuser` 和第二次 `/S` 均因旧卸载器退出码 `2`，单独运行旧版卸载器 `/currentuser /S` 退出码 `0`，再安装 `r13-final` 退出码 `0`。历史残留卸载器的一键升级路径仍不能声称全部通过。

安装前备份在 `tmp/flow-cutover-preinstall-2026-12-01-r13`。2 个项目、6 集、70 分镜、92 台词和 17 个 AI 配置逐表内容哈希不变；workspace 文件哈希不变，`changedWorkspace=[]`；资产字段值保留。安装版主窗口标题“火宝短剧”，后端健康接口返回 `200 {"status":"ok"}`，安装静态页可正常读取本机数据。岗位记录继续通过剧集页“制作流程”、`GET /api/v1/episodes/:id/production-flow`、`GET /api/v1/crew-works/:id` 和事件链接口查看；历史记录缺少提示词或输出时不补造。

本轮没有新增第六批，未调用真实付费供应商，未完成两集正式成片、全长音视频听看、部署和完整程序回退。安装与资产迁移已实测，但五批最终关闭仍为 `0/5`，不把工程回归或本机安装替代真实内容验收。

## 2026-11-30 V3 UI 修复候选：构建、安装及安装版复核

用户要求“构建安装”。本轮基于最终 V3 业务 UI 源码重新生成前端静态资源、构建后端和桌面主进程，并生成 Windows NSIS 候选。最终源码门禁为后端 2176/2176、前端 939/939、桌面内置 Node 27/27、结构 72/72，类型检查与构建通过，前端 `generate` 通过（4830 modules），漂移 123 PASS / 0 WARN / 0 FAIL。日志为 `tmp/v3-ui-build-install-2026-11-30-{backend-build,desktop-backend,desktop-main,prepare-resources,package}.log`。系统 Node 运行桌面 `runtime-resources.test.ts` 仍原生退出 3221226505；改用仓库内置 Node 24 与 `backend/node_modules/tsx/dist/cli.mjs` 后完整通过，失败环境记录未删。

最终安装器为 `desktop/release/v3-ui-build-install-2026-11-30/HuobaoDrama Setup 4.3.9.exe`，大小 146702026 bytes，SHA256 `C32D47CD203D19ACBB2D7D6C884C6BCB8EF42B407B9452EAD23EAA9255F935E3`。候选清单记录 694 个文件、`win32/x64`、应用版本 4.3.9、工作树 `modified`，并明确 `acceptance=not-executed-by-packaging`。候选 `app.asar` 与安装后 `C:\Users\Administrator\AppData\Local\Programs\HuobaoDrama\resources\app.asar` SHA256 均为 `D48F19DA6614A91E853E68D8073660C47AB3D44D0DFD840BB6AE0402ABCBBBA23`，证明安装落盘与候选一致；旧安装 `app.asar` 为 `DBE91445C21B23716AA415A4500DBDE643BFC6A62D8AA0A73DE7115A4C5C68E6`。

安装器以 `/S /currentuser` 静默更新默认用户目录，退出码 0；安装前程序目录备份在 `tmp/pre-install-v3-ui-2026-11-30-program`。安装版主进程 PID 44340、窗口标题“火宝短剧”，后端监听 `127.0.0.1:55129`，`GET /api/v1/health` 返回 200 与 `status=ok`。`C:\Users\Administrator\AppData\Roaming\HuobaoDrama\logs\startup.log` 明确记录 `launch version=4.3.9`、`backend healthy, loading application` 和 `application loaded`。安装窗口正常显示首页 1 个项目及项目卡片“星火”；项目页显示 4 角色、6 场景、1 集；剧集 AI 剧本页显示 6464 字、3 段、0 镜，未见可见启动异常。用户开发服务 `3013` 保持运行，未停止或误杀。

安装版静态页只读复核直接使用本机安装后端 `127.0.0.1:55129`，不启动付费生成。`1440/390` 两档均识别到五个连续步骤：“01 生成 V3 分镜计划”“02 武指与特效逐镜定稿”“03 生成同版声音计划”“04 导演合审计划对”“05 落镜并建立唯一映射”；岗位、步骤和状态均为中文，未泄漏 `approved/rejected/pending` 等原始枚举。两档运行时错误均为 0、横向溢出均为 0、未预期 HTTP 错误均为 0；仅有无最新 V3 计划时预期的 `404` 空态。证据为 `docs/audits/2026-11-27-full-workflow/closure-ui/v3-installed-2026-11-30/` 下 `installed-v3-{1440,390}.png`、同名文本、`results.json`，截图已实看。

本轮已完成本机构建、安装和安装版 UI 启动复核，但没有调用真实供应商，也没有执行两集正式成片及全长音视频听看。原五批编号不变，B04 继续取消；真实内容、完整升级恢复/程序回退等最终签验边界不因本次安装通过而关闭。

## 2026-11-30 V3 业务 UI 复核（源码与静态候选）

本轮按《火宝短剧制作需求与流程说明》和《短剧制作流程一次性替换实施计划》复核 V3 五步工作台。发现并修复 `StoryboardV3Workflow` 在剧集页未显式注册、实际 DOM 未渲染的问题；岗位值 `action_director/effects_director` 现使用后端稳定 ID 对应的四语言文案；计划、声音、合审和落镜状态不再直接显示英文枚举。交付页同时修复 `ExportStage` 的 `playingUrl` 初始化顺序，消除了直达导出页时的 TDZ 运行时错误；旧计划缺少 `document.gates` 时也不再中断页面。

V3 UI 证据位于 closure-ui/v3-business-ui-2026-11-30/：空态与实际五步 `1440/768/390`；武指/特效逐镜需求、提交、审核备注、最终消费状态及两次合审历史 `1440/390`；质检提示、责任岗、检查覆盖和用户确认 `1440/390`，共 9 个场景及 results.json。页面运行时错误 0、横向溢出 0；截图已实看，确认五步排列、逐镜专业稿、责任岗证据和中文状态均可读。隔离复制库仍因缺成片文件返回导出检查 `422` 与质检提示 `400`，空库无最新计划返回 `404`，均在结果中单列为预期数据状态，不是前端运行时缺陷。

当前源码/静态候选前端 939/939，新增结构断言覆盖组件注册、岗位文案、状态文案、旧计划空值保护和导出页初始化顺序；`npm run generate` 通过，4830 modules，仅保留既有自动导入和大 chunk 警告。本轮未重新生成安装器、未覆盖已安装版本、未调用真实供应商、未做真实音视频全长听看；因此下方此前安装候选不含本轮 UI 修复，不能作为本轮最终候选。五批编号不变，真实内容、正式安装和部署验收边界不变，最终关闭仍 0/5。

## 2026-11-30 岗位闭环最终候选：验证及安装

原批1→5适用矩阵40/66/46/62/10全部通过，tmp/crew-closure-ordered-{1..5}.log。最终文件状态后端全量2306/2306、零失败/取消/跳过，tmp/crew-closure-backend-installed.log（并发8，包含最后UI历史状态投影测试）；此前2305/2305日志crew-closure-backend-final.log保留。最后UI状态投影及关联入口另有17/17与类型通过，tmp/crew-closure-status-recheck.log、crew-closure-types-delivery.log。前端937/937及generate、桌面27/27、结构72/72、漂移123/0WARN/0FAIL通过；日志crew-closure-{frontend-tests,frontend-build,desktop-tests,structure,drift}.log。首次全量旧提示词尾部静态断言失败，更新测试；第二次FFprobe可用性断言失败，单独15/15复验及完整复跑通过，旧日志保留。

正常隔离UI1440/390、刷新及只读状态验证通过，results.json及automatic-repair截图在closure-ui/crew-closure-2026-11-30；截图已实看。首次截图脚本在窄屏刷新后点隐藏侧栏超时，改回1440再操作，最终通过，页面错误始终为空。实际安装窗口观察到旧合同大段误报，修复crew-status投影将旧合同/过期输入汇成历史提示；后台原记录保留，有效待办继续显示。最后安装截图installed-project/installed-episode及installed-ui.json无页面错误，已实看。

最终安装器desktop/release/acceptance-crew-closure-final-2026-11-30/HuobaoDrama Setup 4.3.9.exe，SHA256=42cfcb200063e7617630f51c953c4531051da675bc672002ccb5880128ef153d；app.asar=dbe91445c21b23716aa415a4500dbde643bfc6a62d8aa0a73de7115a4c5c68e6。NSIS退出0，安装与候选asar一致；新备份tmp/crew-closure-final-preinstall-2026-11-30，保留之前备份。2项目/5集/4角色/6场景/20道具/70分镜/92台词/17AI服务全部原列哈希一致，用户workspace原文件哈希一致，installation.json。主进程19896、backend25352，启动健康及正常页面通过（端口为本次运行，不是固定配置）。中间包另在acceptance-crew-closure-2026-11-30保留，最终以final路径和哈希为准。

偏离检查：未新增批次、预算、人工审批控件或隐式模型；未删审核证据/媒体，未触发真实付费模型。剩余外部验收为真实D0/岗位专业内容、首镜同任务L3、双集音视频正式成片/全长听看及完整恢复回退。现有用户库内容未自动重生成，本次安装不会伪造通过。五批最终关闭0/5，B04取消，其余23项最终签验未清零。

## 2026-11-30 岗位闭环修复：开工范围及退出条件

F01/F02，本次同一候选核对原批1→5顺序矩阵、后端全量/类型/结构/漂移、前端必要验证与构建、正常UI宽窄截图；若打包安装，使用新输出和新备份目录，核对原字段/媒体/工作区保全。不得复用旧全量宣称新代码通过；真实供应商、全长听看和最终恢复回退仍单列待验。无第六批，预算继续取消。

## 2026-11-30 资产状态最终候选安装与保全

批1→5适用组合15/15、54/54、33/33、20/20、8/8通过，日志tmp/asset-state-ordered-{1..5}.log；最终后端2301/2301、前端937/937、桌面内置Node27/27，类型通过、结构72/72、漂移123 PASS/0 WARN/0 FAIL。桌面系统Node原生退出3221226505，切内置Node后通过，失败日志保留。前端两页宽窄截图4张和安装主窗口2张，closure-ui/asset-state-2026-11-30/{results,installed-ui}.json均errors=[]；窄屏页头竖排已按实看修复并重新构建采证。

最终安装器desktop/release/acceptance-asset-state-final-2026-11-30/HuobaoDrama Setup 4.3.9.exe，SHA256=f6ae55c6089111b614858c6d9815b3af88c4ad3ed22bbe566e780c1ba275809a。版本仍4.3.9，须用候选路径/哈希区分前包。NSIS退出0；安装后app.asar与候选一致e5cee51d60b928d4cef4acce4c1f588a0eabf904a0685814abaa55aa2e8dc2b3，启动健康200且正常项目/剧集页可见。重建同名输出目录遇EPERM，改最终独立候选目录成功；不是通过删除旧包解决。

全新安装前备份tmp/asset-state-preinstall-2026-11-30含SQLite/workspace/旧asar。安装后2项目/5集/4角色/6场景/20道具/70分镜/92台词/17服务原有全部列内容哈希一致，所有旧工作区文件哈希一致；25条有效资产（4角色/6场景/15道具）增加规范名/身份键/状态，5条已归档道具不迁移。证据installation.json。未删历史审核报告、未修改历史D0内容、未调用真实供应商；因此旧提示仍可见，新流程按新合同重审修订。

本次用户反馈范围已构建安装并本地验证，真实模型D0返修、图片真实生成及两集正式成片/全长听看/完整程序回退未新增验收。原五批最终关闭仍0/5，B04取消、其余23项最终签验未全齐。没有把受控数据或安装启动通过替代真实内容验收。

## 2026-11-30 岗位自动化候选：冻结与验收入口

最新授权覆盖D04/F01/F02及本轮候选交付：全岗位正常设置独立模型/服务、只提示制作流程、前端构建与多视口截图、桌面构建安装启动及默认补全。独立隔离UI15岗已保存/刷新/旧版保全、非法模型400不改生效版，12张截图、页面错误空；结果closure-ui/crew-auto-2026-11-30/results.json，摄影390/剪辑1440/流程1440已查看。源码、静态构建、NSIS、实际安装必须区分；真实双集成片、听看、升级恢复回退继续按原标准留待验，不以本轮配置UI替代。五批编号不变，B04取消。结果在本节续记。

本轮顺序批5组合6/6（tmp/crew-auto-ordered-5.log），最终后端2289/2289、前端936/936、桌面27/27、类型通过、结构72/72、漂移123 PASS/0 WARN/0 FAIL。日志tmp/crew-auto-backend-upgrade-final.log、crew-auto-frontend-final.log、crew-auto-desktop-bundled-final.log、crew-auto-upgrade-types.log、crew-auto-structure-upgrade-final.log、crew-auto-drift-upgrade-final.log。桌面系统Node原生退出3221226505，改内置Node完整27/27通过，原失败未删。前端generate及Windows NSIS/SQLite ABI136检查通过；最终包日志tmp/crew-auto-package-upgrade-final.log。

最终安装器desktop/release/acceptance-crew-auto-2026-11-30/HuobaoDrama Setup 4.3.9.exe，SHA256=FFB962743EE6FBE0F05191D3500B45246411D6BAFEE69BDD18D6F0ABE84917E8。安装/S /currentuser退出0，默认目录C:/Users/Administrator/AppData/Local/Programs/HuobaoDrama。app.asar候选与安装一致34D8FAB930BB7DB81ECD5ED825BADACD2D56F4ADF29F142C4D8BAE6AC5E3FF85。实际主窗口启动、健康200及application loaded；只读检查15执行器均有生效包，所有文本选择均来自AI服务1 DeepSeek/deepseek-flash，未替用户改选模型。主窗口五张截图、页面错误空，closure-ui/installed-crew-auto-2026-11-30/main-window.json；sound_designer-main.png已查看。

安装前备份SQLite、workspace及旧app.asar至tmp/crew-auto-preinstall-2026-11-30。安装后8张业务/服务表逐行内容哈希一致：2项目/4集/3角色/3场景/15道具/70分镜/92台词/17服务。workspace已有文件仅knowledge/index.json增加制片/声音/剪辑知识索引，旧条目和其他已有文件保全；新增三岗位发布版13/14/15。请求/数据证据closure-ui/installed-crew-auto-2026-11-30/preservation.json。没有启动真实供应商生成。完整程序回退与真实外置媒体逐项恢复仍未执行，本次旧asar备份不等于完整程序回退验收。

最终包内隔离15岗服务/模型切换、保存即时发布、非法模型400零改生效版、历史版和刷新保留，12张1440/390截图通过，closure-ui/packaged-crew-auto-2026-11-30/results.json。首次启动冲突/超时、旧声音包工具不匹配400均保留日志；工具升级实际缺陷在原批2修复后重建、复演通过。包内摄影390/流程1440及安装声音主窗口已查看。

本轮授权的岗位自动生产/独立审核/职责返修与独立配置已落入安装版；五批本地门禁均已记录，未新增第六批、未恢复金额功能。原23项真实内容最终签验仍未全部满足：真实首镜同任务L3、双集正式片及全长听看、升级恢复/完整回退等仍待。本轮不调用付费生成，不将本地或安装通过写成原五批最终全关闭。

## 2026-11-30 默认岗位补齐安装更新

已构建并安装desktop/release/crew-defaults-final-2026-11-30/HuobaoDrama Setup 4.3.9.exe，SHA256=7D6966812CCFEDE7E3FD1578263202E7E2A1D09A8DA29A55B5B590F7B54AE4CE；安装退出0、启动PID23056，startup.log确认后端健康及application loaded。安装app.asar与候选哈希一致FF215DEAE7893687C0CE0873293DD1D9318434F228B9E24B633524461A056529。启动在用户库自动补齐11岗并保留提示词#1，12岗发布/知识/Skill/绑定及重复执行幂等均核对，详见批2顶部和crew-defaults-2026-11-30截图。前端未修改，复用前轮静态构建；最终后端2277/2277及类型/结构/漂移通过。程序保持运行，无供应商生成。此记录不签服务连通、真实内容或完整回退。

## 2026-11-30 用户授权构建并安装

用户明确要求“构建安装”。重新generate静态前端、构建后端/主进程并生成Windows NSIS，日志tmp/install-2026-11-30-{frontend,package}.log，均退出0。安装包desktop/release/install-2026-11-30/HuobaoDrama Setup 4.3.9.exe，SHA256=D08D744B0B22CE2FFEF06BB852A94DFDAD5F4DB0D19F19897ED3A27790FA2974。安装前无HuobaoDrama运行进程，原程序目录备份tmp/pre-install-2026-11-30-program；安装器/S /currentuser退出0，更新默认C:/Users/Administrator/AppData/Local/Programs/HuobaoDrama，桌面快捷方式存在。

安装目录resources/app.asar与新包完全一致，SHA256=EFAF8FD969FDC16A12171708040C5AAB962BAA95A0DD37A6374B19A137761068。实际启动已安装程序PID32280，使用原Roaming/HuobaoDrama用户目录；startup.log确认后端PID29392、端口60758、backend healthy、application loaded，另行HTTP健康200，窗口标题火宝短剧。本轮启动成功，更新此前“安装启动被拒绝”的当前状态；历史拒绝保留。不修改/删除用户数据，没有启动媒体生成或收费调用。程序保持运行供用户使用。

此记录证明本机默认目录更新安装及启动成功，尚不证明旧项目/外置媒体逐项保全、完整升级迁移、回退或双集正式内容验收；批5仍未整批关闭。

## 2026-11-30 按批次顺序回归：批5门禁

批4记录门禁后执行本批：设置快照/工作区恢复、配置兼容、媒体设置及中断恢复28/28通过，日志tmp/ordered-batch-5-backend.log。桌面启动、资源、恢复点、Windows包及模板保全最终27/27通过，日志tmp/ordered-batch-5-desktop-bundled.log。首次Node22原生类型剥离因.js导入无法映射.ts失败3文件；改tsx后24通过、原生资源进程退出3221226505；内置Node24+tsx完整重跑27/27通过。分别保留-desktop.log、-desktop-final.log与-bundled.log，不把环境失败隐去或改写通过。

当前acceptance-crew-http-2026-11-29候选按candidate-manifest逐文件核对大小及SHA256全部一致，tmp/ordered-batch-5-candidate.log。五批证据审计31份JSON可解析、274张PNG签名/尺寸有效并记录指纹；closure-all-batches-evidence-audit.json。该审计不认证每张截图视觉或真实媒体内容。复用本批包内12岗/四语/恢复和任务中心既有UI截图，源码/UI未变不重复拍摄或打包；原包哈希保持。

门禁：五批本地回归已按1→5顺序执行，均零测试失败/跳过；批5真实双集正式交付、安装启动/升级/外置媒体/重启/回退仍未完成。未绕过此前安装启动策略拒绝，包内运行和桌面模拟测试不等于安装实测。返回条件为安装运行限制解除及真实双集媒体/听审条件。无新批、无金额功能，五批最终关闭0/5。此次无业务代码变更，沿用当前后端全量2275/2275、前端936/936、类型/结构/漂移及静态候选，不重复无变化全量。

## 2026-11-29 同候选岗位修复打包与包内复演

最新候选desktop/release/acceptance-crew-http-2026-11-29/HuobaoDrama Setup 4.3.9.exe，SHA256=4FE0EFE1840CDA08F9A96D7DF033DD70C29947954CA32C5A55C0045D9FA25A00。tmp/closure-crew-http-package.log构建退出0，SQLite ABI136及Windows资源检查通过。包含批2职责样例修正；前端无变更复用936/936对应静态资源。当前后端2275/2275、类型、结构72/72、漂移123零警告失败通过。

包内后端Electron Node模式+同包静态页使用隔离副本，12岗正常UI捕获新草稿/绑定/A-B发布/项目固定A/回滚全部通过；项目列表不变、pageerror空、1440/390无溢出，24张截图和JSON为closure-ui/packaged-crew-http-profiles-2026-11-29。日志tmp/closure-crew-http-packaged-{runtime,ui}.log。没有向外部供应商发送，模型配置为不可达测试地址；未执行安装器或已安装启动，不把包内进程当安装通过。上轮安装启动自动策略拒绝仍有效，未尝试绕过。

批5门禁未关闭：真实双集文件、全长听看、安装启动/升级/外置媒体/重启/回退及最终23ID签验仍待。旧acceptance-agent-final候选被本候选替代；历史证据按未受样例修改影响的功能复用，不冒称全部安装矩阵重新通过。五批编号保持，B04取消不计通过。

## 2026-11-29 Agent入口最终候选

最终候选desktop/release/acceptance-agent-final-2026-11-29/HuobaoDrama Setup 4.3.9.exe，SHA256=7F3DA73EC190C144180F724EC0CA231A11F7926321F850525EEB30FA29424FDD，构建tmp/closure-agent-conversation-package-final.log通过。包含批4MCP/REST默认镜头提示词及正数时长读取修复；旧零时长兼容修复后的后端2274/2274、类型通过，结构72/72、漂移123零警告失败；前端未变沿用936/936。

最终app.asar及包内frontend在Electron Node模式启动，隔离root=huobao-closure-z7eA0p/5697。正常创建→PUT保存十秒镜头→省略prompt/duration发起→400同一8秒能力拒绝；任务中心/镜头前后相等。正常UI任务中心三视口截图无pageerror/溢出，closure-ui/packaged-agent-entry-2026-11-29/results.json；tmp/closure-agent-conversation-packaged-{runtime-final,ui-final}.log。此运行未执行安装程序或绕过历史安装启动策略拒绝。

全五批核对：批1历史迁移及候选已验、真实首镜/L3待；批2试岗/比较/四语已验、实际岗位生产内容待；批3上游/身份/条件岗本地已验、真实历史与双集待；批4新增完整受控MCP Agent会话已验、真实音视频待；批5包内验证已有、安装升级/回退及双集正式交付待。五批最终0/5关闭，原23项最终签验仍未齐，B04取消；结束条件未降低。

## 2026-11-29 最终历史帧候选更新

当前最终候选desktop/release/acceptance-legacy-frame-2026-11-29/HuobaoDrama Setup 4.3.9.exe，SHA256=D49352E370852F455C91CC6544F8B31A0F23B1330A732CF55B0378B29895BFB4，构建tmp/closure-legacy-frame-package.log通过。包括前节试岗/差异/四语及本轮历史帧来源迁移；后端2272/2272、前端936/936、类型/静态构建通过，先前结构基线两个失败已完整重跑通过。结构72/72及漂移123零警告失败在试岗候选已通过，本轮历史帧无schema变更。

Electron Node模式从最终app.asar/backend及包内frontend启动，以前轮迁移后副本为源复制到huobao-closure-lpsae8、5697，DB/workspace/static保全且原副本不写。正常UI读回已登记历史候选、未知/歧义/缺文件状态、token409和第二遍零新增，三视口4张截图及results.json见closure-ui/packaged-legacy-frames-2026-11-29/；tmp/closure-legacy-frame-packaged-ui-final.log。此证据不覆盖安装启动或回退，原策略阻断不绕过。

门禁仍未关闭：真实首镜/双集成片/全长听看、岗位内容及完整Agent会话、安装升级恢复回退与全部原项签验待。批1历史迁移和批2三缺口已有实际开发/验证成果，不能再列“未实现”；五批0/5最终关闭、B04取消不变。

## 2026-11-29 岗位试岗同候选包内验收

原D04/P10/T18依赖批2缺口已补独立试岗、字段比较、冲突恢复和面板四语；实现/验证见批2最新段。新候选desktop/release/acceptance-profile-trial-2026-11-29/HuobaoDrama Setup 4.3.9.exe，SHA256=0B6F98F36C97E9566F0A0DB2D8D18163B41992E1D642436E30D320DF6C7CFFB9。tmp/closure-profile-trial-package.log构建通过。先前候选不能替代新增功能验证。

从本候选app.asar加载后端、包内frontend及模板，Electron Node模式启动root=huobao-closure-94GI5T、5697，外部模型由本地受控fetch替代。正常UI对12岗位运行正反例、核对发布/草稿/项目未变、并发409保留编辑恢复、四语言三视口通过；closure-ui/packaged-profile-trials-2026-11-29/results.json和13张PNG，tmp/closure-profile-trial-packaged-{runtime,ui}.log。这是包内接口/页面证明，非安装窗口、升级、回退或真实模型证明。

批5门禁维持未关闭：双集正式成片/全长听看、安装启动/升级/恢复/回退、全部原需求最终逐项签验尚缺。此前安装启动策略阻断未重试绕过；预算取消不变。批2补齐后仍有原批1历史迁移可执行，整体工作未结束。

## 2026-11-29 全五批核对：本批门禁

对照P10/T01/T17/T18，复用当前候选F9669C7BEC1A5AACDA5F371D1E7366A49758DCD509EF3687BD0CDA7AEE424090及后端2264/2264、桌面27/27、结构72/72、漂移123零警告失败、包内协议/存储四语/任务恢复和导出检查UI证据。本轮93/93集成包含settings-snapshot实际设置单独恢复/项目版本及媒体保全；无产品代码改变不重复打包或全量。

本轮五批证据完整性审计选定22份JSON、189张PNG记录SHA256，closure-all-batches-evidence-audit.json；它不认证全部历史截图或真实媒体质量。最终全五批/T01–T18状态入口见总清单最新节，已移除过时3.2/3.3完全未实现描述。版本面板试岗/差异/四语、双集实际正式文件与全长听审、安装启动/升级/回退和最终签验继续未完成。安装策略阻断未规避，0/5关闭及B04取消不变。

## 2026-11-29 最终候选包内协议及存储页续验

原P10/5.1/5.4：同一acceptance-persistence-template候选的app.asar后端及包内静态资源，root=huobao-closure-sdQOA2、5697、外部fetch禁用。真实MCP HTTP鉴权401、握手、112工具发现、list_projects与api_request存储查询走主路由通过、自修改配置拒绝；完成后关闭MCP。scripts/closure-live-protocol-evidence.mjs现在支持显式base/output/runtimeKind以区分源码和包内结果，closure-ui/packaged-protocol-2026-11-29/live-protocol-results.json，tmp/closure-packaged-protocol.log。

包内正常存储页四语言×1440/768/390共12视图通过、实际隔离数据目录可见，无pageerror及页面横向溢出；storage-ko-390.png已查看。Node模式准确显示服务器模式，不冒充桌面API连接。另补包内导出检查503恢复与三视口证据，归原批4最新段。采证启动器补媒体二进制环境后FFmpeg可用，首次环境不完整情况留批4记录。候选哈希未变，无产品源码变化，不重新打包。

本次补结构72/72及漂移123 PASS/0 WARN/0 FAIL，tmp/closure-persistence-template-structure/drift.log；仅表示脚本覆盖项通过，不据漂移脚本“未发现偏离”宣称全部设计已交付。试岗、版本面板完整四语、完整Agent、真实双集及安装升级回退仍待；预算取消、五批0/5最终关闭不变。安装启动历史策略阻断未重试；仍有可执行原主功能缺口，本段为续接点。

## 2026-11-29 回写恢复及岗位模板修复候选（最新）

原5.1/5.3/5.4、R13/R14/P10：包内启动发现ensureProfessionalCrewDefaults从源码相对workspace读取模板，打包后缺失时补岗失败。crew-seeds.ts增加明确HUOBAO_WORKSPACE_TEMPLATE，桌面主进程注入当前resources/workspace-template；只补缺、不覆盖用户文件。新增crew-seeds.test.ts以独立模板标记确认读取来源、人工摄影指令保留及两次运行知识文件不变。首次包内告警日志tmp/closure-video-persistence-runtime.out.log保留，不能宣称首次无错误。

最终候选desktop/release/acceptance-persistence-template-2026-11-29/HuobaoDrama Setup 4.3.9.exe，SHA256=F9669C7BEC1A5AACDA5F371D1E7366A49758DCD509EF3687BD0CDA7AEE424090，构建tmp/closure-persistence-template-package.log；包含429退避、接单回写未知保护及模板路径修复，替代前轮video-reconciliation候选。后端2264/2264、类型通过；桌面27/27，tmp/closure-persistence-template-desktop-final.log。系统Node22.23.2执行runtime-resources测试原生退出3221226505，独立复跑仍失败；内置Node执行该项及桌面全量均通过，保留closure-runtime-resources-recheck/bundled-node日志作为环境差异，不归为业务断言失败。

scripts/closure-packaged-runtime.mjs运行包内Electron Node后端及包内静态资源，使用SQLite backup复制受控库，外部fetch禁用。root=huobao-closure-wu8lUn，API200、模板补缺不再告警，tmp/closure-persistence-template-runtime.out/err.log。正常任务中心关联原任务/确认未提交/取消采用/过期拒绝/草稿刷新/旧请求拒绝/非目标保全、1440/768/390截图及四语控件通过，closure-ui/video-persistence-2026-11-29/results.json和截图；390截图已实看，按钮可见无横向溢出。本项是包内Node模式，不是安装后主窗口；不规避历史安装策略阻断。

门禁：旧候选落后源码问题已消除至本候选。真实双集及全长听看、安装启动/升级/回退、岗位试岗与版本面板完整四语等仍待；五批0/5最终关闭，B04取消。继续独立可执行验收；本段为续接记录，不是最终交付。

## 2026-11-29 视频恢复UI修复后的候选联验

批4发现并修复视频诊断版本字段错配，源码正常UI和前端935/935、视频恢复26/26、台词声音57/57通过，详见原批4顶部。最终generate及Windows NSIS构建通过，候选desktop/release/acceptance-video-reconciliation-2026-11-29/HuobaoDrama Setup 4.3.9.exe，SHA256=C882B4DF000C5719241E60EAF2CD5B56DBD4363C5D4DF35EBBA8BE2C90B5CF62，日志tmp/closure-video-reconciliation-package.log。包含前次清单文案及本次字段修复，替代acceptance-handoff-local作为最新构建候选。

包内Electron Node模式运行app.asar后端及包内frontend，5697隔离库API200，重新执行正常UI关联原任务/确认未提交/取消采用/过期拒绝/草稿刷新/旧请求重复拒绝/非目标任务保全/三视口及四语控件全部通过，证据closure-ui/video-reconciliation-2026-11-29/packaged/results.json及截图。无供应商调用；后台仅两类受控核对操作及本地记录写入。不是安装后启动或应用主窗口验收。

首轮直接经PowerShell输出管道启动后监听但请求超时，已停止该进程；改为Start-Process隐藏启动并分别重定向stdout/stderr后API与完整UI通过，日志tmp/closure-video-package.out.log、closure-video-package.err.log。首轮超时不能删除或计为成功，后轮成功仅证明独立启动方式下的包内运行。隔离服务与候选进程均在留证后停止。

门禁：本地视频恢复入口缺陷已关闭，四句台词编辑流程已补证；五批0/5最终关闭不变。试岗、版本面板完整四语、剩余入口恢复矩阵、真实供应商音视频与双集全长听看、安装启动/升级/回退和最终逐项签验仍待。已安装启动的历史策略阻断保持，不以Node模式绕过或冒称完成。

## 2026-11-29 交付清单下载续验

归属5.1/5.4、D04/F04；固定范围为正常页面下载、持久证据对齐、失败恢复及四语言三视口，不替代安装或真实双集验收。scripts/closure-handoff-evidence.mjs实际正常按钮下载episode-1-delivery.json，与随后GET清单逐字段一致（排除生成时间）；过期复核为null、persistedDelivery=incomplete，明确真实供应商及安装未认证。成片与导出列表前后一致，清单未含凭据字段或主机路径。注入503后错误可见、按钮恢复，解除故障后重试下载成功。

中文1440/768/390及英/日/韩390下载操作通过，无pageerror或横向溢出；截图及JSON位于closure-ui/delivery-review-2026-11-29/，已查看中文/英文手机截图。四语言按钮通过不等于整页四语言通过：当前阻断原因含后端中英文原文，仍需本地化；此项明确留在D04原范围。受控视频/音频解码结果归原批4，无真实内容签验。

截图复现清单阻断原因中英文混用，已在DeliveryHandoff及useRepairLabels修复固定原因和未确认项目的四语言显示；下载JSON保持服务端原始证据。重建静态资源后重新执行全部下载、失败重试、混音播放及四语言流程通过，英文390截图已实看，不再混入中文系统提示。前端重新全量933/933，tmp/closure-handoff-frontend.log；generate通过，tmp/closure-handoff-generate.log。后端2247/2247及桌面27/27仍沿用未变更模块既有结果，未冒称重新执行。

批5门禁未关闭：正反例试岗、版本面板完整四语等原功能缺口，完整UI状态、真实双集及全长听看、安装启动/升级/回退和最终逐项签验仍待。已安装启动曾遭自动审批策略拒绝，未绕过；可执行本地工作仍有，不将本次续验证据计整批交付。

更新候选：desktop/release/acceptance-handoff-local-2026-11-29/HuobaoDrama Setup 4.3.9.exe，SHA256=5D09BECD821A64B6984DB9DA314468283D61E0B42473D179DFBB6C3C1308DAD5。包含本次最终静态资源，SQLite ABI136和Windows资源检查通过，NSIS及blockmap生成成功，日志tmp/closure-handoff-package-local.log。前两次标准解压在win-unpacked.tmp重命名遇EPERM（两个失败日志保留），使用本机同版本37.10.3 Electron分发包完成构建；没有删除旧候选或终止用户进程。该候选尚未启动/安装实测，不能沿用旧包主窗口截图作为新包运行结果。源码本地流程已复验，候选构建不等于安装验收。

续接点：继续原批5尚未覆盖的正常UI全状态与版本面板四语，原批2试岗仍是主功能缺口；随后按原批归属补剩余入口/恢复矩阵。当前是续验检查点，不是批级交付，五批0/5关闭；真实供应商费用授权、全长听看和安装策略阻断各自保留，不阻止独立本地工作。

## 2026-11-29 岗位保存修复后的候选更新

批2正常UI验收复现并修复capture丢失模型绑定/尝试上限后，最新候选更新为desktop/release/acceptance-profile-fixed-2026-11-29/HuobaoDrama Setup 4.3.9.exe，SHA256 864E56C8758F7E66E8AD58274883CE221CDDB7E0FB3FD9BD84815753A11BB4A4；替代此前storage-fixed候选。app.asar SHA256 ef9483810524cc7247c5959ed74b2d0c45dbb364a7261d53e01926ed4c803e1e，源码为modified工作树，manifest明确打包不签验收。原生资源/SQLite ABI136与NSIS构建通过，日志tmp/closure-profile-package.log；后端bundle SHA256 7B41CF58575CB51F52F40B9EC96BBBAFA204C8581458F606739C555C50EA255F。

同源后端2247/2247、类型/结构72/72/漂移123零警告失败通过。批1/2本轮新增候选采用与12岗位发布UI证据见各批最新段；不是安装候选主窗口证据。未重复尝试此前被策略拒绝的已安装启动。F02升级/程序回退、真实外置媒体、双集全长听看与最终签验保持未完成；本轮临时服务已停止，无付费供应商调用。发现原设计试岗入口及工作包面板四语言仍为开发缺口，已回写总清单，不把后端全量通过宣称为23项验收完成。

## 2026-11-29 未测场景续验结果（本节优先于历史状态）

本轮修复两项实测阻断：桌面增加绝对路径 HUOBAO_USER_DATA_DIR，确保独立库与工作区；设置页角色立即监听移到存储状态初始化之后，修复直达/刷新存储页时加载失败及误显服务器模式。Nuxt增加可选HUOBAO_NUXT_BUILD_DIR，独立构建不占用正在运行的开发目录。前端933/933、桌面27/27通过；日志tmp/closure-storage-frontend-final.log、closure-desktop-isolation-final.log。最终正确构建日志tmp/closure-storage-generate-final.log；较早使用CLI --buildDir的产物不完整，不采纳。

真实Electron主窗口使用临时profile，正常UI创建恢复点、还原数据库项目A和人工工作区文件A，退出重启后均保留；正常设置导出/选择/预览/恢复HTTP200、项目API内容不变、83个workspaceFiles。证据closure-ui/desktop-live-2026-11-29/{results,restart-results}.json及main-storage/restored-main/restart-settings-restored.png。后两张实看发现存储页加载失败，因此仅证明相应恢复操作与数据断言，不能签存储界面通过；该缺陷已修复并用最新源码静态产物验证，仍待新安装主窗口复验。外置文件仅是bin标记保全，未链接真实可播放媒体，不签外置媒体完整验收。

隔离源码服务主路由的真实MCP HTTP：无凭据401、initialize、112工具发现、list_projects及api_request存储查询成功、自改MCP配置被拒。不是mock路由，也没有调用外部模型。正常UI存储切换及直达刷新、四语言×1440/768/390共12视图显示准确目录、无页面横向溢出、无pageerror；storage-ko-390.png已实看。live-protocol-results.json及storage-{locale}-{width}.png留证。服务端模式/remote/status的404被保留在consoleErrors，不声称所有网络请求零错误。脚本首次无FRONTEND_DIST导致404、采证初始化重置语言的失败均已纠正后重跑。

NSIS隔离安装演练：不同appId=com.huobao.drama.acceptance、禁建桌面及开始菜单快捷方式，安装至tmp/安装验收/HuobaoDrama，退出码0；安装后app.asar与打包源SHA256均6E28F8509CC90DD46CFEF9C95E1F73C1D76FEAA2A3132C6B4C50EFB06B9131AD。该安装早于存储页修复，只签安装器执行及文件落盘。随后启动已安装程序被自动审批策略拒绝（blocked by policy），未规避重试；因此中文路径启动、应用内升级、升级前完整程序快照与旧程序回退仍未通过。最初通过APPDATA尝试隔离没有生效，曾读取已有profile，发现后停止且未操作业务；不能声明本轮从未启动过用户库，后续均用显式隔离路径。

最新正式appId候选：desktop/release/acceptance-storage-fixed-2026-11-29/HuobaoDrama Setup 4.3.9.exe，SHA256 4282959044BE9CB43045DD9D397ABEA61ACCB5A0DED4F4EA9DD91BC9C5AC0570；含存储修复、主进程隔离参数及candidate-manifest，资源/SQLite ABI136检查和NSIS构建成功（tmp/closure-storage-package.log）。替代本页此前所有候选；构建不代表安装验收。后端无业务变更，沿用2246/2246，不重复跑全量。本轮隔离服务已停止，无HuobaoDrama残留进程。

门禁：仍0/5整批关闭；预算B04取消，23项适用原验收未最终逐项签完。尚缺真实岗位供应商/首镜同任务L3、真实声音全长听审及两集正式成片、完整UI错误恢复矩阵、最终安装升级恢复回退及逐项签验。本轮新增证据只关闭对应局部场景，五批未扩展。当前安装主链受执行策略阻断；返回条件为允许已安装候选在隔离profile启动后继续原F02矩阵。

## 2026-11-29 未测场景续验合同

用户要求继续完成未测试、检查和回归。复用上一候选acceptance-startup-fixed-2026-11-29，本轮固定核对主窗口启动/重启、设置恢复、恢复点与外置媒体保全、升级/程序回退，以及四语言尚缺状态；发现阻断仍在原批修复。当前桌面26/26复验通过（tmp/closure-desktop-current.log）。不重复未变后端全量，不把Electron Node模式替代主窗口验收；真实供应商及双集听看仍按原要求独立待验。所有运行目录隔离于用户正式库。

## 2026-11-29 五批综合验证（最新覆盖）

用户已授权统一验证，下方“禁止测试/未验证”为历史开发合同。当前后端2240/2240、前端931/931、桌面26/26，类型、结构72/72、漂移123、backend bundle和main/preload构建通过。日志tmp/comprehensive-{backend-final,frontend-final,desktop-final,types-final,structure-final,drift-final,backend-bundle,main-build}.log。最终前端布局修复静态重建及截图复验通过，日志tmp/comprehensive-generate-final.log；现有3013/3014开发服务未停止，构建使用独立.nuxt-comprehensive目录绕开锁。

新增实际验证：设置工作区3例覆盖未提交文件写入回滚/新文件移除、已提交重启保留、无效路径/凭据/JSON拒绝；模板升级例覆盖未改模板更新、旧文件归档、人工修改和重复同步保留；桌面恢复3例覆盖停止/重启顺序、数据库和工作区实际还原/救援点、损坏备份拒绝、中断恢复回滚。恢复测试为临时目录及模拟Electron IPC，不是安装包实机验收。系统Node22运行中文资源测试原生异常退出，在随工具提供的Node运行时资源3/3、桌面26/26；需安装Electron运行时独立确认。

隔离UI运行库huobao-closure-dhuZyB，端口5696，外部fetch禁用；静态构建来源frontend/.output/public。桌面1440和手机390下settings/episode/assets/videos/export截图及请求结果在closure-ui/comprehensive-2026-11-29/。无pageerror、无页面级横向溢出；截图的受控分镜标记为夹具。正常设置下载、选择文件、预览、确认恢复HTTP200，备份含82个workspaceFiles；settings-restore-390.png及results.json留证。仍未完成四语言三视口全状态矩阵。手机交付复核遮挡修复后截图实看通过。

门禁：五批自动化回归通过；双集真实成片/全长听看、Windows安装/升级/重启/外置媒体/旧程序回退、最终23项逐项签验仍待验，批5未关闭。没有真实供应商调用、没有改用户数据库、没有新增批6。后端/前端测试总数不能代替以上业务退出条件。

## 2026-11-29 当前开发合同

按用户指令先完成批5开发，禁止测试、检查、构建、回归、截图及安装实测。固定范围：5.1设置快照扩展旧岗位提示/知识/Skill/小说偏好及无凭据模型配置，差异预览和恢复错误保留；5.2复用现有双集制作/交付链，补正式交付材料导出；5.3升级保留用户提示词、迁移留档、升级前数据快照及回退入口；5.4候选来源清单和交接材料。UI开发需支持四语言、窄屏、加载/错误/空状态。实际两集供应商制作、全长听看、候选构建/安装及最终回归全部暂缓，不编造证据、不签验。

## 本轮开发写入与交接

5.1：settings-snapshot扩展可选workspaceFiles/serviceProfiles和小说偏好；模型身份不符清除草稿及小说绑定；服务配置无凭据停用新增；settings-workspace实现路径限制、文件日志及数据库commit标记恢复。设置UI列出文件/服务/清除映射，保留失败输入；四语言增加恢复说明。恢复后刷新Skill工作区。旧设置快照仍可读取。

5.2：新增delivery-handoff服务及GET /episodes/:id/delivery-handoff；DeliveryHandoff提供当前集交付JSON下载。数据来自持久记录并核对当前输出哈希与输入依赖，不产生AI质量结论；缺有效记录会列blockers。复用批4生产/审核/正式交付能力，未实际制作新双集。

5.3：workspace-preservation按前模板指纹替换未编辑文件，未知/人工文件保留，迁移原文留档，模板版本23。recovery及桌面桥新增恢复点列表/创建/恢复；升级前、版本迁移前自动快照；停后端保存数据库/WAL/工作区，恢复前另存当前状态，失败回退和中断日志恢复；媒体原地保留。Windows应用内升级另存旧应用副本，UI可选择恢复后启动旧程序；没有旧副本的点不提供该动作。更新器应用前重新核对下载哈希。中文安装路径的暂存资源增加novel-studio和候选清单。

5.4：candidate-manifest接afterPack，记录最终资源SHA256、版本/架构/平台、源码commit和工作区修改状态；标明打包不代表验收。DeliveryReview、VideoSubmissionReconciliation、ShotSpecialists、EpisodeDataRecovery、AssetResolutionPanel补主要静态文案四语言、状态及窄屏约束；用户内容和后端业务错误保持原文。新增[批5交接说明](../../design/2026-11-29-batch-5-installation-delivery-handoff.md)，逐项列出方法、约束、入口和未来验证矩阵。

开发状态：上述功能代码已写入，未运行测试、类型检查、构建、lint、Git检查、浏览器、截图、数据库验证或安装演练；未启动服务，未调用真实供应商。代码运行正确性及覆盖完整性尚未经验证。未增加通过数，D04/E04/F01/F02/F03/F04和批5均未关闭。

待验明确终点：同一候选设置/工作区保全与中断恢复、四语言多视口正常UI、两个独立集真实正式成片及全长听看、Windows新装/升级/重启/外置媒体/恢复/程序回退、最终统一回归和原23项签验。当前禁止执行以上动作；历史日志与截图仅属于历史候选。预算继续取消，没有第六批。

范围：D04/E04/F01/F02/F03/F04。整批状态：实施中，未关闭。本文归属既定五批，不新增交付批次。

## 设置备份与恢复入口（F03/D04）

需求：原计划P10/T17/T18要求单独恢复设置不改变项目/镜头/媒体，项目岗位选版属于项目数据。源码核对原先没有统一设置恢复入口，不能把普通设置读写计成完成。

实现：存储页新增设置JSON导出、文件选择、差异预览与确认恢复。服务端白名单只含可移植偏好和岗位工作包草稿；排除crew.project.*、凭据、主机路径、项目数据和发布历史。草稿递增版本，发布版不变，需显式发布才生效。保留备份未包含的设置，不做全表清空。

约束与边界：当前覆盖全局内容语言、配音默认、队列、剪辑开关、分镜预设/审核与流程规则，以及已存的岗位工作包草稿。尚未覆盖旧八岗文件配置、知识/skills文件、小说偏好和AI服务配置；不是完整工作环境归档。模型绑定ID保存在草稿中，目标环境须在发布时重新通过现有模型校验；不自动创建配置或恢复凭据。全局偏好恢复会影响未来操作，已有项目固定发布版及在途请求仍按其冻结依据运行。

方法：严格schema及岗位工具白名单验证；服务端5MB限制，重复键、禁止键和部分无效值拒绝；预览保存当前设置/草稿的SHA256与备份SHA256；immediate事务核对两者后写入。并发变化或替换文件须重新预览；事务中断回滚前序写入；重复恢复同内容不递增草稿版本。

验证：

- 隔离SQLite实际REST恢复：对照项目、人工剧本、岗位发布历史、项目固定版、媒体文件，恢复前后一致；偏好和草稿按预览变更。
- 过期预览、替换备份、禁止项目键、重复键、非法值负例；SQLite触发器注入草稿更新失败，确认之前偏好写入一起回滚。
- 最终专项4/4：tmp/closure-settings-snapshot-final.log；类型检查通过：tmp/closure-settings-snapshot-types-final.log；前端全量931/931：tmp/closure-settings-snapshot-frontend.log。当前未重跑后端全量，前次2225/2225早于此功能。
- 正常页面从下载事件取得备份、选择文件、预览、确认恢复HTTP200，随后GET确认语言已持久化。隔离副本huobao-closure-ZU8e8Y/PID25524，外部fetch禁用；仅修改副本，验证后进程已停止。
- 桌面1440px与手机390px截图：closure-ui/settings-restore-preview-desktop.png、settings-restore-preview-mobile.png；请求结果closure-ui/settings-restore-ui.json。已查看手机截图，输入动作与按钮无横向溢出。页面展示受控副本状态，不代表安装版已验收。

偏离检查：补上此前缺失的产品恢复入口，仍属F03局部交付。未完成旧配置全部覆盖、安装候选恢复/重启/回退、双集正式成片及最终候选全量；批5与F03保持未关闭，不将保全专项当作完整安装验收。

## 模型绑定身份对齐与恢复预览

- 发现跨库同ID可能指向不同模型；仅在发布时验证“配置存在”不足以辨认错配。备份增加modelIdentities：服务类型/provider/地址/模型/endpoint/settings/启用状态的SHA256，不包含API Key。预览当前状态摘要同时覆盖模型身份，预览后模型变化必须重新预览。
- 同ID同身份保留绑定；缺配置、指纹不匹配、旧备份无身份信息时，将恢复草稿对应绑定置null。预览逐项列出岗位、绑定槽和原ID并提示重新选模型；不修改现有发布版、项目固定版或模型配置。身份指纹用于发现常见跨库错配，不是对外部备份的可信签名；导入文件仍需用户确认。
- 专项5/5：tmp/closure-settings-binding-tests.log；类型检查通过：tmp/closure-settings-binding-types.log；前端931/931：tmp/closure-settings-binding-frontend.log。
- 隔离副本huobao-closure-OEJMD4/PID28764，controlled配置及草稿；正常下载备份后清空身份清单模拟旧备份，UI预览显示6处清除，确认恢复HTTP200，再次GET导出确认草稿文本绑定均为空。无供应商发送；进程已停止。
- 新截图closure-ui/settings-binding-reset-desktop.png、settings-binding-reset-mobile.png；已查看390px截图，长列表换行且确认按钮可见。请求结果closure-ui/settings-binding-reset-ui.json。采集复用既有正常页面脚本，原设置恢复截图保留。
- 偏离：本增量解决模型ID误绑定，不扩大为自动迁移供应商配置/密钥；原列旧配置文件等缺口仍在。F03/批5保持实施中。
- 本增量最终后端全量2230/2230，日志tmp/closure-settings-binding-full.log，覆盖新增设置恢复与模型身份专项。仍非安装候选最终全量，后续变更须重新对应验证。
## 2026-11-29 续接候选与UI验收（最新）

2026-11-30 更新：当前安装候选desktop/release/insert-cast-2026-11-30/HuobaoDrama Setup 4.3.9.exe，安装exit0、启动健康。安装app.asar与候选SHA256均2C4D5DC45EB324EEA2620727BB2822A7B1A8C8D2FF46F8ECA0572DC1135C9DB0。包含D1场景解析、insert动作人物、否定机位及旧合同归档修复；原库#73画内[1]/画外[]/eye_level，#73/#85有before归档。后端2280/2280、类型通过；安装后端正常UI1440/390见closure-ui/d1-scene-2026-11-30。未调用付费视觉/视频，不签整体双集媒体验收。详细根因与验证见批3同日记录。

最终本地结果：后端2246/2246（tmp/closure-final-backend-recheck.log）、前端933/933（tmp/closure-language-frontend-final.log）、类型检查通过、结构72/72、漂移123 PASS/0 WARN/0 FAIL。第一次后端2245通过/2失败，其中一个为多余失败hook；已补动作/特效知识库预期并为Windows音频文件清理增加有限重试，完整重跑零失败。最后修改仅这两份测试，没有改变安装器业务代码。桌面26/26仍为上一轮证据，本轮未重跑，不把它写成新的执行结果。隔离服务PID17072、候选包验证PID32152及bundle验证PID35492已停止。

修复正常语言切换“取消仍确认并刷新”的实际缺陷；确认/取消两条行为测试通过，正常UI取消后无语言保存请求、无locale变更。补齐岗位人工接管表单及专业附件取消/生成/失败状态四语言。前端933/933、最终generate通过。language-results.json记录四语言×1440/768/390资产页面无页面横向溢出、无pageerror；这只签本次覆盖界面，其他全状态仍按原矩阵待验。

Windows候选实际启动复现打包ESM循环初始化，已在原批4依赖内修复（见该批最新段）。最终候选目录desktop/release/acceptance-startup-fixed-2026-11-29/：NSIS安装器、blockmap、win-unpacked及resources/candidate-manifest.json均已生成，包含最后前端与启动修复。SQLite ABI136、媒体工具及资源检查通过。安装器SHA256：5B36ABE86C0A29FFD3CDA8330F85C85FA8FC65E501C91FF547A9784356706535。此前acceptance-local/final候选已被此候选替代，不能用于最终交付。

包内HuobaoDrama.exe以Electron Node模式加载app.asar内后端，独立临时数据库，监听5697成功；GET /api/v1/dramas及/均200。packaged-results.json及packaged-home/settings-{1440,390}.png记录该包后端和静态资源正常加载、无pageerror及页面溢出。它没有启动应用主窗口/执行安装器，不冒称Windows新装、升级、重启、外置媒体或程序回退验收通过。日志tmp/closure-candidate-fixed-package.log、candidate-package-fixed.out/err.log。

本批门禁仍未关闭：新装/升级/主窗口/恢复/程序回退、四语言全状态及真实双集交付听看仍缺；原23项最终逐项签验未完成。最新自动化与全量结果另按最终实际日志补记。所有证据在closure-ui/identity-2026-11-29/，没有第六批、没有预算恢复、没有真实供应商付费调用。

