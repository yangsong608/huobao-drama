# 短剧全流程：给接手 AI 的执行手册

版本：2026-11-27。适用于 huobao-drama 的 Windows 工作区。读者不需要此前的聊天记录。目标是在保护已有创作和设置的前提下，让两个独立集从原文走到可播放、可听审的正式成片。本文是工单和验收要求，不是完成报告。

## 1. 立即接手：先确认你操作的是哪一份项目

专业 AI 剧组同时按[岗位、调度与设置实施规格](2026-11-27-professional-ai-crew.md)执行。M0 时完成 C0 调用来源核对；M1 用 C1/C2 跑通摄影交付、场记复核、退回与重交；M2–M5 按 C3–C5 接入其余岗位。每次交接增记主责/审核岗位、实际配置版本、输入签收、产物版本和下游采用证据。只配置知识或提示词不算该岗位已参与制作。

第一次接手按[给开发 AI 的派工单](2026-11-27-crew-implementation-handoff.md)排序：M0 隔离 → C0 追踪 → C1 与 M1A/B → C2 接入 → M1C 用该入口验真实新视频。若已有更新的交接记录，先核实该记录的构建、输入版本、运行任务和证据，再从第一个没有通过的检查点继续。**不要先重拆 S01，也不要把镜头 95 再生成一遍当作基线。** 那样会改变 ID 或花费额度，却丢掉最有价值的新旧对照。

必读：[架构方案与失效矩阵](2026-11-27-short-drama-architecture-roadmap.md)、[实际操作与截图目录](../audits/2026-11-27-full-workflow/README.md)、[分段身份和旧数据迁移约束](../audits/2026-11-26-continuous-pipeline.md)。项目入口及目录说明见 [CLAUDE.md](../../CLAUDE.md)。遇到历史结论不一致，以当前隔离实例、当前输入和对应的媒体文件为准。

| 首次定位用的历史数据 | 能说明什么 | 不能据此认定什么 |
|---|---|---|
| 项目 2、集 ID 3；页面 /drama/2/episode/1；D0 v4、D1 v2 已批准 | 两个短章曾合成一集。S01 为 95–98、S02 为 91–94，共 8 镜、35 秒；11 项资产有参考图 | 路由的集序号不是数据库集 ID；这不证明第二个独立集或并发提取正确 |
| 镜头 95，视频任务 57，视频可播放但开场白底、人物后到 | 这是必须保留的真实失败样本 | completed 不等于画面符合导演要求 |
| 首帧任务 61/62；同一镜头的预检报告 7 为 block、8 为 pass | 第二版首帧的生成前视觉检查（L2）曾通过 | 截图 53/54 是较早首帧，不是报告 8 的证明。L2 不证明存在以该帧生成且通过生成后内容验收（L3）的新视频。旧 L3 的 task_id 为空，不要硬配新任务 |
| S02 镜头 91；配音服务历史端口 18190 | 10 秒与历史 720p 配置的 8 秒上限冲突；真实 TTS 曾无法连接；四句台词曾有排序错误 | 不能依靠缩短镜头或填一段替代音频通过。当前服务、配置和现有媒体均须重查 |

## 2. M0：隔离、备份和首次取证

1. 在 PowerShell 中先执行下列只读定位。记录分支、HEAD、未提交的相关文件和依赖版本。HEAD 不足以重建当前工作区；保存工单相关 diff 或文件指纹，不包含凭据。不能 reset、clean、覆盖别人的修改或自行提交。

~~~powershell
Set-Location 'F:/work/huobao/huobao-drama'
git rev-parse --show-toplevel
git branch --show-current
git rev-parse HEAD
git status --short
node --version
npm --version
~~~

2. 历史隔离基线在 C:/Users/Administrator/.codex/qoder-runs/full-workflow-runtime。先验证存在，再用**新的可恢复副本**做实验。在线 SQLite 用一致性 backup API，或先正常停止该隔离写入方后备份；不要只拷正在写 WAL 的单个数据库。核对 static、dramas.storage_dir 自定义目录、选中媒体的内容和路径。凡是仍会往生产目录写的配置，先在副本改为隔离路径。新机器没有该样例时，通过 UI 建新样例并记录 ID，历史 57/95 只作为对照资料。
3. 在 docs/audits/2026-11-27-full-workflow/runs/ 下按日期时间和工单号建独占目录，内建 evidence/、tests/、handoff.md。**不要原样运行旧的 [capture-runtime.mjs](../audits/2026-11-27-full-workflow/capture-runtime.mjs)**：它固定集 ID 和文件名，会覆盖旧快照。按实际 ID 抓取，每次另存。测试库、密钥、原始配置、签名 URL 不放仓库。
4. 启动模板如下。先核实新副本的绝对路径、本地端口占用、构建来源。若前端未构建，在 frontend 执行 npm run generate；后端需 FRONTEND_DIST 才能用同源页面验收。已有监听者不明时换端口，不杀未知进程。不要在生产客户端运行本节。

~~~powershell
$repoPath = 'F:/work/huobao/huobao-drama'
$runRoot = 'C:/替换为新副本的绝对目录'
$dbPath = Join-Path $runRoot 'huobao.sqlite3'
$mediaPath = Join-Path $runRoot 'static'
$wsPath = Join-Path $runRoot 'workspace'
$webPath = Join-Path $repoPath 'frontend/.output/public'
if (!(Test-Path -LiteralPath (Join-Path $wsPath 'skills') -PathType Container)) { throw '先把匹配基线的可写 workspace 完整复制到本次新副本（含 prompts、knowledge、skills 和已有用户配置），避免改到共享目录' }
if (!(Test-Path -LiteralPath $dbPath -PathType Leaf)) { throw '未找到隔离库' }
if (!(Test-Path -LiteralPath $mediaPath -PathType Container)) { throw '未找到媒体目录' }
if (!(Test-Path -LiteralPath (Join-Path $webPath 'index.html'))) { throw '先构建前端' }
$env:HOST = '127.0.0.1'
$env:PORT = '5688'
$env:SQLITE_PATH = $dbPath
$env:HUOBAO_DATA_DIR = $runRoot
$env:STORAGE_PATH = $mediaPath
$env:WORKSPACE_PATH = $wsPath
$env:FRONTEND_DIST = $webPath
$env:MYSQL_AUTO_IMPORT = 'false'
Set-Location (Join-Path $repoPath 'backend')
npm run dev
~~~

5. 在第二个终端查询并从 UI 打开项目。结合项目标题、集 ID、分镜列表及一份已知媒体核实实例；health 正常本身不证明打开了正确的库。

~~~powershell
$api = 'http://127.0.0.1:5688/api/v1'
Invoke-RestMethod -Uri "$api/health"
$episodeId = 3  # 仅对已核对的历史副本成立
(Invoke-RestMethod -Uri "$api/episodes/$episodeId/storyboards").data | Select-Object id,storyboard_number,segment_key,duration
$shotId = 95   # 先确认在上一行的当前列表里
Invoke-RestMethod -Uri "$api/storyboards/$shotId/contract"
Invoke-RestMethod -Uri "$api/storyboards/$shotId/preflight"
Invoke-RestMethod -Uri "$api/storyboards/$shotId/acceptance"
~~~

6. 只在另一份可丢弃副本演练“仅恢复设置”：列出设置页允许导入的类别并预览，对比导入前后项目、分镜、资产 ID 和媒体指纹；非设置数据必须不变，重启后设置仍在。没有范围明确的入口则报缺陷，不用整库覆盖代替。M0 完成条件：可恢复基线、可重启的隔离 URL、历史失败物和当前输入均可定位。

## 3. 所有工单的执行规则

每张工单遵循：留修前现场 → 写能暴露故障的反例 → 最小修复 → 同输入复验 → 用另一种内容检查是否写死 → 留证交接。已有失败视频不必再付费制造一次。真实操作走普通用户入口，API 和只读库用于核对；不能改库制造批准、伪造预检或跳过失败检查。按已授权的服务和额度实测；重复提交前先查已有任务。

每项分五栏登记：自动化、隔离 UI、真实供应商、内容审查、安装版。每栏填通过/失败/阻断/未测/不适用及理由。TTS 连不上是阻断；视频可播放但内容错是失败；无法试听就是待听审。允许并行准备不依赖失败项的离线用例，不得据此关闭依赖它的工单。

## 4. M1：沿首镜查到实际成片

**M1A：让首帧只读取本镜合同。** 查 [页面](../../frontend/app/views/drama/episode.vue) 的 generateSelectedShotFirstFrame、[帧操作](../../frontend/app/composables/useFrameAssets.js)、[后端合同](../../backend/src/services/storyboard-contract.ts)。用 GET contract 核对 cast_on_screen、cast_off_screen、screen_left/right、action_start/end 与实际时间帧，而不是从列表猜 contract_json。先写“室内空镜”和“仅有画外音”反例，断言两者都不会平白出现另一集人物、步枪或山坡。首帧呈现起始状态，动态提示词才展开后续动作。记录风格和每张参考图用途。页面只负责选择、预览、应用；抽出新增面板或逻辑，不抬高 9438 行守卫。

**M1B：一个候选有一个来源。** 查 [帧资产服务](../../backend/src/services/storyboard-frame-assets.ts) 和 [帧路由](../../backend/src/routes/storyboardFrameAssets.ts)。先抽本镜尾帧，再登记本镜生成首帧，比较两条来源、URL、指纹和实际文件格式；用 PNG 覆盖旧实现写 JPEG 的反例。修后同一完成任务重复登记应复用候选，另一来源不能覆盖旧资产；错集、已删除镜头、未完成任务拒绝。界面分“生成候选、预览、设为首帧”。选中新的首帧后立即标旧报告过期；只生成不应用时仍用原首帧。双击、刷新、切到另一镜时检查结果归属。

**M1C：一条新视频真实取证。** 从 UI 确认当前合同和待用首帧，跑 L2，检查左右站位、起始姿势、画内人物。关键检查跳过不算通过。通过后提交一条视频，保存任务 ID、最终发给供应商的脱敏参数、首帧槽位和参考图顺序；只有 UI 预览不证明首帧被发出。保存返回的视频指纹；实际播放并核对开头、动作转折、结尾，针对该视频跑 L3。镜头 95 的期望是开场已在目标场地、所需两人按合同在场、先起始姿势再发生后续动作；白底设定图闪现即失败。记录旧 57 与新任务的区别。**只有 1A 反例、1B 归属和 1C 新视频内容都通过才关 M1。** 否则说明失败在合同、请求或视频哪一层，保留候选，不扩批。

## 5. M2：从章节到分镜，验证第二独立集

推荐第二集原文（仅作测试，不能进入生产模板）：

> 第一场，清晨的钟表铺空无一人。墙钟敲了一下，柜台上的蓝色信封没有移动。第二场，林岚推门进来，停在柜台左侧，没有打开信封。门外的周宁说：“我看着。”林岚答：“我看着。”随后她把信封放进抽屉。

在同一隔离项目新建独立集，确认 episodeId 不同，避免短章阈值又合为一集。事先写好事实：首场空镜；第二场只有林岚入画；周宁画外；同文两句、说话人不同；答完才收信封。再准备一个共享地点资产和一个同名异物的对照样例。测试前明确哪些对象该复用、哪些必须分开。

| 工单 | 实际动作及入口 | 关闭条件 |
|---|---|---|
| M2A 导演批准 | 从 UI 导入、生成 D0、对照原文；用普通语言修复并看差异，再批准、改编、生成 D1。查 director-plan、script-adaptation 和当前批准来源 | 两句不换说话人，画外不变画内，不偷改事件顺序。D0 仍能追溯原文，D1 同时对应改编和沿用的 D0；不要求正常用户编辑 JSON |
| M2B 场次和 Beat | 跟踪 director-scene-bindings、scene-key、director-shot-map；在批准或落镜时保存集、段、来源 Beat 与计划版本。先建立同地点不同场、两集同为 S01 的负例 | EP01-SC01 与本集 S01 的对应可解释；另一集不能命中。旧 B1 若无唯一证据，显示两处原句/说话人并允许确认一次，后续复用选择。D1 必切镜先保留，再做 P1 时长规划，不能放宽 MAP 门禁 |
| M2C 六类资产 | 分别、同时、重复提取人物、场景、普通道具、动物、物品、系统；记录每次新建/复用/歧义、ID 和 D1 状态；在 UI 看绑定及 @ 引用 | 跨类别同一实体不重复，同名异物不误合并，已有图与人工提示保留。纯声音系统不强制画内实体。参考图更新只影响使用它的镜头，批准的导演意图仍在 |
| M2D 段内提交 | 先保存两集各两段的基线。交替重拆 S01→S02→S01，刷新后核对镜头、提示词、声音、人工编辑和计划版本；再测旧任务晚返回 | 只替换目标段；其余段、另一集相关业务字段零变化。P1–P4 结果可查，镜头都有可执行提示词，逐字台词与标点仍在。失败原因刷新后仍能找到 |

涉及数据库变更：先在副本同步 DDL、Drizzle、迁移；重跑迁移不重复建对象。旧数据按“唯一可证、歧义、缺来源”列清单；只回填可证项，不能按镜号或名称批量猜。保留已批准历史和人工修改。M2 出口是两个实际独立集的前后对照，不是同一集里有两个段。

## 6. M3：时长限制、重试和成本

1. 对照 [视频 UI 参数](../../frontend/app/composables/useVideoGeneration.js)、[模型能力](../../backend/src/services/model-capabilities.ts)、[生成准备](../../backend/src/services/storyboard-generation-prepare.ts)。在单镜/批量入口分别记创作时长、实际请求时长、返回文件时长、时间线使用区间。
2. 选 10 秒镜及实际只支持 8 秒的配置，记录任务列表/请求数，然后点击生成。应在昂贵预检前给持续可读的提示及下一步，零新视频任务。禁止直接改成 8 秒或删台词。
3. 通过 UI 选择明确支持的配置，或按合同分片生成后合并，实际回放 10 秒成片，检查接缝、对白和动作。对 2–4 秒短镜若供应商最短 6 秒，验证剪辑后需要的内容完整。写明容差和理由，如视频时间线允许相差一帧。
4. 先用测试适配器做双击、429、超时、取消、刷新、重启、旧回调；比较任务数与外部提交数，逐项显示失败并只重试失败项，不主动压测供应商。M3 出口：真实 10 秒正例、超限无提交负例、短镜及重试记录。

## 7. M4：真实配音、混音、导出

1. 按镜头顺序从 UI 对照四句原文、说话人和标点；镜头 ID 变化不应打乱次序。草稿音色不算 ready。换音色只使相关句的旧音频失效，其他角色保持有效。
2. 检测**当前配置**的 TTS 服务。连接失败时留错误、时间、服务地址（脱敏）和界面截图；转做离线工单。恢复后真实生成音色试听及各句音频，记录文件、时长与版本。试听内容、说话人、起止和重叠；无听审能力时交人工复核。
3. 从 [导出服务](../../backend/src/services/export-service.ts) 对照检查和实际启动条件。构造缺必需对白：预览可带缺项说明，正式导出应由后端拒绝；无对白镜或已选且合格的原声不能误拦。核对 UI 和直接调用的后端判定一致。
4. 选择有效视频/音轨，混音并导出；保存时间线、选中产物指纹。用配置的 ffprobe 查看流、时长，再播放整片检查同步、字幕和对白。存在音轨不证明对白正确。M4 出口：缺句负例、完整正例、逐句及成片听审记录。

## 8. M5：发布前复演

用第二独立集走完整 UI：原文 → D0 → 改编 → D1 → 资产 → 两段分镜 → 首帧和提示词 → L2 → 实际视频和 L3 → 配音 → 混音 → 导出。可引用相同构建和相同输入的已有证据；输入或实现已变的步骤重验。两集必须各有最终文件及全长播放结论。回到第一集核对第二集未污染其成果。运行全量门禁，在独立测试用户目录验证桌面候选包启动、读取媒体与设置、重启及回退；不覆盖用户现用安装。任何关键项跳过、测试仍红、听审缺失、只有网页证据而无安装候选实测，总工单保持未完成。

## 9. 可执行的测试命令

另开测试终端，使用专用的临时库和媒体目录，确认测试 fixture 隔离，不继承正在做 UI 验收的数据库。以下命令使用本地依赖；按工单选择相关组。在最终候选运行全量，每条分别记录退出码、通过数、失败名和日志路径。Windows 若遇 SQLite 文件锁或 ABI 问题，留原始错误并核对既有兼容处理，不能跳断言。

~~~powershell
# 在 backend/，使用 PowerShell 执行本地命令
& ./node_modules/.bin/tsx.cmd --test tests/generation-prepare.test.ts tests/storyboard-frame-assets.test.ts
& ./node_modules/.bin/tsx.cmd --test tests/director-shot-map.test.ts tests/asset-extract-dedup.test.ts tests/segment-ownership-regression.test.ts tests/v3-segment-lineage-regression.test.ts
& ./node_modules/.bin/tsx.cmd --test tests/video-slice-merge.test.ts tests/lines-routes.test.ts tests/voice-profile.test.ts tests/export-service.test.ts
npm run typecheck
npm test
npm run test:structure
npm run drift
~~~

~~~powershell
# 在 frontend/
node --test tests/episode-video-frames-structure.test.mjs tests/storyboard-frame-assets-ui.test.mjs tests/refactor-budget-guard.test.mjs
npm test
npm run generate
~~~

新增行为断言优先覆盖：生成首帧和尾帧互不覆盖、重拆不改其他段、10 秒不静默变短、正式导出缺必需对白被拒。仅匹配源码字符串或得到构建成功不证明按钮可用。

## 10. 必交证据及交接模板

每次真实操作记输入版、按钮、期望、结果和截图；失败增加错误现场及恢复后截图。命名示例：M1C-ep3-sb95-a02-play-start.jpg。保存新证据，不覆盖前次。媒体较大可记相对路径、指纹和时间码，不上传原始凭据。

| 步骤 | 最少交什么 |
|---|---|
| 导入、D0、改编、D1 | 新集 ID、章节划分、必保事实表、修复前后对比、批准快照和版本 |
| 资产与分镜 | 六类提取结果、歧义或复用、参考图；两段提交前后 ID 与内容差异、合同与 @ 绑定 |
| 图和视频 | 候选预览、应用后旧结果过期、新 L2 明细；请求参考槽位、任务/文件指纹、首中末帧、实际播放及同一视频的 L3 |
| 声音与导出 | 失败/就绪状态、逐句试听记录、混音设置、预览/正式负例、导出探测和完整播放结论 |
| 安装与恢复 | 候选包版本、隔离数据路径、重启前后设置、非设置数据前后对照与回退结果 |

每次交接在该 run 的 handoff.md 填以下模板。每个“通过”对应可打开的证据。下一位 AI 先看最后两行，避免重复提交或破坏失败现场。

~~~text
工单、执行者、日期与时区：
构建/未提交改动标识、URL、副本标识：
作用域：项目 / 集ID / 段 / 镜头 / 计划与合同版本：
步骤 | 输入版本 | UI动作 | 期望 | 实得 | 任务/报告/媒体指纹 | 证据相对路径
改动文件、失败反例、实际命令/退出码及失败数：
自动化 / 隔离UI / 真实供应商 / 内容审查 / 安装版：
非目标段、另一集、人工修改、设置：前后对比结果
阻断、恢复条件、已用生成次数、是否有任务正在运行：
下一个唯一动作（到页面/按钮/测试文件）和禁止重复的操作：
~~~

需要委派给 Qoder CLI CN 时一次一张工单，指定允许修改的文件、反例、命令、预期交付及数据范围。优先 deepseek-flash、glm-5.3-flash，以本机列出的模型 ID 为准。记录实际模型、退出码、权限拒绝和变更；主审自行打开文件、复验测试及 UI。开发 CLI 使用哪个模型，与产品实际选中的视觉/视频供应商是两件事。

## 11. 可直接发给接手 AI

> 请先读[开发 AI 派工单](2026-11-27-crew-implementation-handoff.md)、本文件第 1、2、3、10 节及最近一份 handoff.md。没有更新证据就从 M0/C0 开始。先核实调用与隔离，再按派工单逐项实现；达到 C2 集成条件后才以 M1C 提交新视频。每项返回变更、正反例、证据及下一动作。两集业务验收、剧组岗位实际交付与安装候选检查均通过才关闭全流程。
