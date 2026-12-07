# 主干收尾复核（main，2026-11-25/26）

状态：**Windows 构建、静态检查及前端测试通过；后端 2041 项在仓库外清理辅助程序下通过，标准命令的清理兼容问题仍未修复；T08.2/T11/T14/T12 仍未关闭**。上一轮记录的 macOS 原生依赖阻断已解除。真实听审、真实模型改写质量、实际读屏/实体设备与浏览器矩阵仍缺证据。

本文是当前唯一入口。历史结论保留在各自日期的审计文档中。文中区分“首轮 Windows 复核（依赖未恢复，保留为历史）”与“依赖重建后的 Windows 复核（本轮后续）”。

## 0. 当前入口与结论

- 当前分支/提交：`main` / `6da46b1`（桌面版 4.3.9）。
- 工作区：**保留全部既有未提交改动**。本轮对已脏文件只做窄修复，完整改动清单见 §3。
- 已在 Windows 通过（本轮后续）：后端 typecheck、structure 72/72、drift **123 PASS / 0 WARN / 0 FAIL**、后端全量 **2041/2041**、前端全量 **908/908**、`nuxt generate` 退出 0（9 路由预渲染）、隔离夹具 seed、后端启动与健康检查。
- 仍不可关闭：T11 人工听审与真实重生质量、T14 音频补偿、T08.2 完整键盘/实际读屏/实体设备/真实模型改写、T12 最终验收。
- 平台状态：Windows 依赖阻断已解除；原 macOS `node_modules` 已备份保留，未删除（见 §1.2、§8）。

## 1. 运行时与依赖实测

### 1.1 首轮记录：macOS 原生依赖阻断（保留为历史）

首轮 Windows 复核时，仓库 `node_modules` 仍来自 macOS arm64，Windows 无法加载原生模块；当时未安装/未重编依赖。

| 项 | 首轮记录 |
|---|---|
| PATH Node / npm | `v22.23.2` / `10.9.8` |
| `better_sqlite3.node` | Mach-O 64-bit arm64（`is not a valid Win32 application`） |
| `sharp` | 仅 `@img/sharp-darwin-arm64` / `sharp-libvips-darwin-arm64` |
| `ffmpeg-static/ffmpeg` | Mach-O arm64；win32 期望的 `ffmpeg.exe` 不存在 |
| `ffprobe-static/bin/win32/x64/ffprobe.exe` | PE32+ x86-64，首轮唯一可用的 Windows 媒体工具 |
| `@esbuild/*` / `@rollup/*` / `@oxc-parser/*` | 仅 darwin-arm64（generate 另缺 wasm32-wasi 绑定） |
| `.bin` 链接 | 来自 macOS 的 Unix 链接，`npm run typecheck` 报 `'tsc' 不是内部或外部命令` |
| 结论 | Node 可用，阻塞来自原生依赖平台不匹配；首轮未执行 `npm install` / `npm ci` |

首轮因此产生的失败（保留为历史）：drift 122 PASS/1 FAIL（`spawnSync npx ENOENT`）；后端 DB/媒体定向因 `better_sqlite3` 与 `ffmpeg.exe` 失败；后端全量未运行；`nuxt generate` 因 `oxc-parser` 失败；后端启动因 `@esbuild/darwin-arm64` 失败。

### 1.2 本轮后续：恢复 Windows 依赖（2026-11-26，已授权）

| 项 | 结果 | 证据 |
|---|---|---|
| 原依赖备份 | `backend/node_modules` → `backend/node_modules.macos-backup-20261126`；`frontend/node_modules` → `frontend/node_modules.macos-backup-20261126`；源目录不存在、备份存在，未删除 | `03-node-modules-backup-move.txt` |
| 备份方式 | 原生 PowerShell `Move-Item -LiteralPath`；移动前后绝对路径均校验在对应的 `backend` / `frontend` 目录内 | 同上 |
| backend 安装 | `npm.cmd ci`，Node `v22.23.2` / npm `10.9.8`，**262 packages / 39s / 退出 0** | `10-backend-npm-ci.txt` |
| frontend 安装 | `npm.cmd ci`，**779 packages / 54s / 退出 0**；Nuxt 类型已生成 | `11-frontend-npm-ci.txt` |
| 清单/锁文件 | `package.json` / `package-lock.json` 未改；未升级、未放宽依赖约束 | `git status` 对比 |
| 注册表 | `https://registry.npmmirror.com`，无代理；未修改全局 npm 配置 | `npm config` 只读检查 |
| 原生二进制 | `better_sqlite3.node`、`ffmpeg-static/ffmpeg.exe`、`ffprobe-static/.../ffprobe.exe` 均为 **PE32+ x86-64 / MS Windows**；`sharp-win32-x64`、`@esbuild/win32-x64`、`@rollup/rollup-win32-x64-msvc`、`@oxc-parser/binding-win32-x64-msvc` 就位 | `12-native-binaries.txt` |

未碰桌面版依赖（本轮不需要，未改）。

## 2. 依赖重建后的 Windows 实测

### 2.1 隔离环境

数据库/数据/存储/工作区全部指向仓库外隔离目录，未打开 `data/huobao.sqlite3`，未连接生产数据：

```bash
SQLITE_PATH=C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/run-tmp/fixture/huobao.sqlite3
HUOBAO_DATA_DIR=C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/run-tmp/fixture
STORAGE_PATH=C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/run-tmp/fixture/static
WORKSPACE_PATH=C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/run-tmp/workspace
MYSQL_AUTO_IMPORT=false
```

未调用项目生产生成（AI/视频/TTS/ASR），未上传或外传媒体。

### 2.2 通过项

| 检查 | 命令 | 结果 | 证据 |
|---|---|---|---|
| 后端 typecheck | `node node_modules/typescript/bin/tsc --noEmit` | 退出 0 | `20-backend-typecheck.txt` |
| 后端结构测试 | `node --test tests/*.test.mjs` | **72/72**，退出 0 | `21-backend-structure.txt` |
| 隔离库初始化 | `verify-schema --init`（隔离 `SQLITE_PATH`） | 退出 0 | `22-db-init.txt` |
| drift | `node scripts/drift-check.mjs`（显式隔离 `SQLITE_PATH`） | **123 PASS / 0 WARN / 0 FAIL**，退出 0 | `23-drift.txt` |
| 后端定向（首轮集合） | 90 条，涵盖 `edit-export`、`edit-render-plan`、`pipeline-full-short-drama-e2e`、`script-adaptation`、`t04`、`t06`、`delivery-lineage`、`director-continuity-contract` 等 | 首轮 80/90（10 失败）；修复后并入全量全绿 | `24-*`、`26-*`、`28-*`、`31-*` |
| 后端全量 | `tsx --test tests/*.test.ts` + 仓库外收尾 shim | **2041/2041**，0 fail，退出 0 | `36-backend-full-suite-shim-v4.txt` |
| 前端全量 | `node --test tests/*.test.mjs` | **908/908**，退出 0 | `40-frontend-full-suite.txt` |
| 前端静态构建 | `nuxt generate` | 退出 0，**9 路由预渲染**；仅既有 duplicated-import 与 nitro `cache-driver.js` externalize 警告 | `41-frontend-generate.txt` |
| 隔离夹具 seed | `seed-video-audit-fixture.ts`（`HUOBAO_FIXTURE_ROOT`） | 退出 0；drama 1 / episode 1 / film 1 | `42-seed-fixture.txt` |
| 后端启动 + 健康检查 | 隔离环境，`127.0.0.1:5799` | 启动成功、队列 worker 启动；2 次轮询后 `/api/v1/health` 返回 `ok`；`/api/v1/dramas` 返回已 seed 的短剧；已停止，无监听 | `43-backend-startup-health.txt`、`43-backend-server.log` |

### 2.3 发现并修复的 Windows 真实缺陷

1. **ASS 滤镜盘符路径**：`edit-render-plan.ts` 把 `C:/...` 直接放进 `ass=`，Windows 盘符冒号被 ffmpeg 解析成 `filename:original_size`，烧录字幕用例失败。修复为路径分隔符归一、转义 `:`/`'`/`[`/`]`，再整体用单引号包裹。位置 `backend/src/services/edit-render-plan.ts:645-654`；探针 `25-ffmpeg-ass-escape-probe.txt`。
2. **concat `-c copy` 时间偏移**：2 段拼接后视频整体后移约 21ms，导致 4× 变速用例耗时 541ms、超出 500±40ms 断言。修复为拼接命令加 `-copyts`。位置 `backend/src/services/edit-render-plan.ts:626-627`；探针 `27-speed-4x-probe.txt`；修复后该文件 28/28（`28-edit-render-plan-retest2.txt`）。
3. **drift 的 `npx` 调用**：Windows 下 `npx` 是 shell 脚本而非 `npx.exe/cmd`，`spawnSync npx` 报 `ENOENT`。修复为 `process.execPath` + 本地 `node_modules/tsx/dist/cli.mjs`，不使用 `shell:true`；存在性检查与校验使用同一个路径，显式 `SQLITE_PATH` 优先，未指定时才回退仓库根库。位置 `backend/scripts/drift-check.mjs`。
4. **测试夹具的 Windows 可移植性**（5 个测试文件）：`edit-storage` 路径分隔符断言、`facefusion` / `video-swap-facefusion-runner` 用 Node 作为假解释器、`runtime-descriptor` 跳过 POSIX 0600 断言、`media-settings` 在 Windows 用真实静态二进制作为假 ffmpeg/ffprobe 并区分 `binName`。断言强度不变；修复后定向 14/14（`31-five-fixes-retest.txt`）。
5. **SQLite 收尾钩子**：`db/index.ts` 增加 `HUOBAO_TEST_CLOSE_HOOK=1` 时才暴露的关闭钩子，供仓库外 shim 在进程退出时关闭连接，解决 Windows 不能在连接未关闭时删除库文件（EBUSY）。

### 2.4 后端全量：从 130 失败到全绿

- 未加 shim 的首轮全量：**2162 条目 / 2032 pass / 130 fail**（`30-backend-full-suite.txt`）。其中 **2041 条为真实测试**，另 **121 条是各文件清理失败被 node:test 额外计为失败条目**。2041 条里 9 条是真实 Windows 夹具失败（已按 §2.3 第 4 项修复），其余 121 条均为临时目录/SQLite 在 Windows 上无法删除已打开文件（EBUSY）。
- 仓库外测试收尾 shim（`closeout-fs-teardown-shim.mjs`，最终 v4）：**只延迟递归临时目录删除**遇到 `EBUSY/EPERM/ENOTEMPTY/EACCES` 时的清理，普通文件删除与应用内清理语义保持不变；并用 `syncBuiltinESMExports()` 覆盖命名导入。它模拟 POSIX“可删除已打开文件”的语义，不修改仓库内 124 个测试文件，不放宽任何断言。
- shim 下最终全量：**2041/2041，0 fail，退出 0**（`36-backend-full-suite-shim-v4.txt`）。历史尝试（v1 早关库导致导出失败、v2 未覆盖命名导入、v3 误吞应用清理）保留在 `32-*`、`33-*`、`34-*`、`35-*`。
- **验收限制**：该辅助程序全局包装递归删除，并延迟部分 Windows 删除错误；没有限定到测试临时根目录，退出阶段的清理失败也不会使测试失败。因此这一结果只证明在辅助程序条件下测试断言通过，不能代替标准 `npm test` 的通过记录，也不能证明资源释放和临时文件清理正确。标准命令尚需用显式关闭数据库、等待后台任务结束的测试生命周期修复后复跑。

### 2.5 前端与构建

- 前端本轮未改源码/测试；全量 **908/908**（含上一轮修复的路径分隔符断言）。
- `nuxt generate` 退出 0，预渲染 `/`、`/drama`、`/videos`、`/settings`、`/novels` 等 9 个路由；4 条 duplicated-import 警告与 1 条 nitro `cache-driver.js` externalize 警告均为既有警告，无路由失败。

### 2.6 隔离启动与健康检查（可复现）

```bash
cd backend
SQLITE_PATH=C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/run-tmp/fixture/huobao.sqlite3 \
HUOBAO_DATA_DIR=C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/run-tmp/fixture \
STORAGE_PATH=C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/run-tmp/fixture/static \
WORKSPACE_PATH=C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/run-tmp/workspace \
MYSQL_AUTO_IMPORT=false PORT=5799 HOST=127.0.0.1 \
node node_modules/tsx/dist/cli.mjs src/index.ts
```

启动日志出现 `🚀 Huobao Drama TS server on http://127.0.0.1:5799` 与 `[queue] worker started`；`GET /api/v1/health` 返回 `{"status":"ok",...}`；`GET /api/v1/dramas` 返回 seed 的《短剧工作台隔离样例》。随后停止进程（pid 1949），端口 5799 无 LISTENING，仅客户端 TIME_WAIT 残余。

### 2.7 未执行 / 限制

- 本进程未暴露浏览器 MCP 工具，未执行 T08.2 的浏览器矩阵、实际读屏或实体设备验收；这只能说明本进程的工具情况，不推断父会话是否有浏览器工具。
- 未做新的真实生成/重生，未做人工听审，未做真实模型改写质量评估。
- 未打开生产数据库/媒体；所有写入均在隔离 `run-tmp`。

## 3. 本轮引入的改动（相对本轮开始时）

> 说明：本表是**本轮后续开始后**的实际增量，不是对 `HEAD` 的累计 `git diff`（工作区在本轮开始前已含大量既有改动）。已是脏文件但本轮只改局部 hunk 的，单独注明。

| 文件 | 本轮改动 | 原因 |
|---|---|---|
| `backend/scripts/drift-check.mjs` | 用 `process.execPath` + 本地 `tsx` CLI 取代 `npx`；显式 `SQLITE_PATH` 优先，存在性与校验同路径；无 `shell:true` | Windows 可移植与隔离数据库校验 |
| `backend/src/services/edit-render-plan.ts` | ① ASS 路径转义/引号（`:645-654`）；② concat 加 `-copyts`（`:626-627`） | 修复 Windows 盘符路径与 AAC priming 时间偏移 |
| `backend/src/db/index.ts` | 仅在 `HUOBAO_TEST_CLOSE_HOOK=1` 时暴露 SQLite 关闭钩子 | Windows 测试收尾 EBUSY |
| `backend/tests/edit-storage.test.ts` | 路径分隔符断言改为 `[\\/]` | Windows 可移植，断言不变 |
| `backend/tests/facefusion.test.ts` | 假 Python 解释器改为 `process.execPath` + `facefusion.py` | Windows 不能直接执行无扩展名脚本 |
| `backend/tests/video-swap-facefusion-runner.test.ts` | 同上 | 同上 |
| `backend/tests/runtime-descriptor.test.ts` | 非 Windows 才断言 `0600` | Windows 无 POSIX 权限位 |
| `backend/tests/media-settings.test.ts` | Windows 用真实静态二进制伪造 ffmpeg/ffprobe；`binName`/版本断言区分平台 | Windows 无 shell 脚本可执行替身 |
| `docs/audits/2026-11-25-main-closeout.md` | 本轮后续结果、修复与证据 | 当前入口 |
| `docs/audits/2026-11-23-T12-收尾台账.md` | 追加依赖重建后复核段 | 台账同步 |
| `docs/audits/2026-11-23-short-drama-execution-plan.md` | §1.16 追加依赖重建后复跑结果与剩余证据 | 执行计划当前入口 |

仓库外测试/探针（不在仓库内，不随提交）：`closeout-fs-teardown-shim.mjs`、`ffmpeg-ass-escape-probe.mjs`、`speed-4x-probe.mjs`，位于证据目录。

未修改：`package.json` / `package-lock.json`、`CLAUDE.md`（被 `.gitignore` 忽略，本轮未改且未追踪）、`shared/novel-studio` 既有外部改动、桌面版依赖。

## 4. T11/T14 真实媒体只读核验（首轮，本轮未重复）

对 `tmp/t11-real.PgdFw2/static/videos/task-1022..1025.mp4` 使用 Windows `ffprobe.exe` 只读检查，不转码、不抽帧写盘、不上传。

| 片段 | SHA-256（前 16 位） | 画面 | 帧数 | 时长 | 音频 |
|---|---|---|---:|---:|---|
| task-1022（A 对话） | `680a629c9376e635` | H.264 1376×768 24fps | 141 | 5.875s | AAC 32kHz 立体声，185 packets |
| task-1023（C 打斗） | `aca2244f9100d5f2` | H.264 1376×768 24fps | 141 | 5.875s | AAC 32kHz 立体声，185 packets |
| task-1024（D 比赛） | `e2801989a6c81c41` | H.264 1376×768 24fps | 141 | 5.875s | AAC 32kHz 立体声，185 packets |
| task-1025（G 跨场） | `733814208a0d5bb1` | H.264 1376×768 24fps | 141 | 5.875s | AAC 32kHz 立体声，185 packets |

结论：

- 四段均可完整解码；141 帧 ÷ 24fps = 5.875s，与既有技术记录一致。
- 1376×768 约为 16:9，**再次确认 T11-F02（请求 9:16、实际 16:9）**；未重生、未修复画幅。
- 音频只验证到编码/声道/采样率与可解码性；**台词、音色、口型、BGM/room tone 语义仍未听审**，不能关闭 T11-F05/T14 音频补偿。
- 交叉身份、比分牌、轻雨/跨场等视觉语义沿用 2026-11-23 复盘结论；未做新的真实生成或人工复看。

## 5. T01–T14 当前状态

| 任务 | 代码/自动化 | 人工/真实证据 | 当前结论 | 证据/缺口 |
|---|---|---|---|---|
| S0.1 | 完成 | 无需 | 基线产物已产出 | `2026-11-23-short-drama-review/evidence/s0/` |
| T01 | 完成 | A/B/G 真实规划实跑仍归 T11 | 代码/自动化完成，不宣称真实质量 | 本轮 Windows 全量含相关用例并通过 |
| T02 | 完成 | 真实影像质量归 T11 | F01 已修，轴线/理由保留回归 | 本轮全量通过 |
| T03.1/T03.2 | 完成 | 真实影像质量归 T11 | 展示归一化 + 历史 live DOM 已完成；Windows 未重做 live DOM | 本轮无浏览器证据 |
| T04 | 完成 | 真实批量提示词请求/模型待 T11 | 连续性快照进入 prompt/tools/acceptance | 本轮全量通过 |
| T05.1/T05.2 | 完成 | 真实影像质量归 T11 | A/B/E 合同与 D1-MAP 正负例完成 | 本轮全量通过 |
| T06 | 代码/自动化完成 | 镜组真实 runner/质量待 T11 | 动作优化合同完成，不冒充真实生成质量 | 本轮全量通过 |
| T07 | 自动化完成 | **人工听审未完成** | 声音域自动化历史通过；听审 0/4 | 需按 T11 表逐 cue 听审 |
| T08.1 | 完成 | — | 倍速选择/键盘冲突已修 | 历史 live 证据 |
| T08.2 | 部分完成 | **完整键盘、实际读屏、实体设备、真实模型改写未验证** | 核心矩阵/导出/非语音/保存冲突历史 live 完成；本进程无浏览器工具，未重做 | `t08-2-ui-state-matrix.md` |
| T09.1/T09.2/T09.3 | 自动化完成 | 真实后期素材/渲染差异待 T11 | 接缝回传、交接血缘完成 | 本轮全量通过 |
| T10 | 隔离全链自动化完成 | 真实视觉/模型待 T11 | D0→…→导出→血缘在 Windows 全量中通过 | 本轮全量通过（含真实 FFmpeg 剪辑） |
| T11 | 4/4 真实生成、视觉/技术复盘完成 | **人工听审、真实重生质量未完成** | 首轮补只读 ffprobe 技术核验；音频语义仍未验证 | §4；**人工听审 0/4** |
| T12 | 台账已更新 | 依赖 T08.2/T11/T14 必证 | **未关闭** | 本文 §6 |
| T13 | 完成 | sidecar 内部不由宿主测试冒充 | 前端全量 **908/908（本轮 Windows）** | `40-frontend-full-suite.txt` |
| T14 | 决策 B 完成，警告保留 | 音频语义补偿未完成 | 不宣称语义审计通过；策略测试通过 | 仍不关闭 |

## 6. 仍未关闭与缺失证据

1. **T11 人工听审**：A/C/D/G 四段的台词内容、说话人/音色、口型、环境声/BGM、问题时间码、是否可剪、修复动作均未回填；不能用响度测量或代码修复替代。
2. **T11 真实重生质量**：F01 跨镜身份、F02 9:16 画幅、F03 限幅/时长、F04 比分/天气/跨场细项，修复后的真实复验未做；需要新预算或明确授权的真实生成。
3. **T14 音频补偿**：依赖 T11 听审；未完成前 T14 不关闭。
4. **T08.2 未验证项**：完整逐控件 Tab 遍历、物理键盘返回、VoiceOver/NVDA 等实际读屏、390/1024/1440 实体设备触摸、真实模型全文/单段改写质量、语音/配音/混音状态。
5. **T12**：在 T11/T14 与 T08.2 人工证据缺失时不能关闭；本轮只更新台账与自动化/环境门禁。
6. **浏览器证据**：本进程未暴露浏览器 MCP 工具，未产出浏览器/设备/人工证据；这是工具可用性说明，不推断父会话。
7. **本机指令文件与备份**：`CLAUDE.md` 被 gitignore，仍写历史值，本轮未改；两个 `node_modules.macos-backup-20261126` 备份已保留，Codex 后续将其加入本机 `.git/info/exclude`，不进入提交。
8. **标准后端测试命令**：Windows 文件句柄清理兼容性尚未完成；2041/2041 是带仓库外辅助程序的条件性结果，见 §2.4。

## 7. 具体下一步

1. **T11 听审**：按 `docs/audits/2026-11-23-T11-真实视听执行包.md` 的逐镜表回填 A/C/D/G；只读引用现有四段 MP4，不发起新的付费生成。
2. **T11 真实重生**：在授权预算内复验 F01–F04，记录修复前后真实差异。
3. **T14 补偿**：听审完成后按 `docs/audits/2026-11-23-语义审计缺口决策.md` 的清单签字；保留 `semantic_audit_unavailable` 警告。
4. **T08.2 设备/读屏**：在可运行构建上执行 6 路由 × 390/1024/1440 矩阵、完整 45 控件键盘遍历、VoiceOver/NVDA 与实体触摸；DOM/源码测试不能替代。
5. **T12**：上述证据齐全后更新 `docs/audits/2026-11-23-T12-收尾台账.md`，再决定是否关闭。
6. **标准测试收尾**：显式关闭测试数据库并等待后台媒体任务完成，再运行不带清理辅助程序的完整后端测试。依赖备份已本机排除，继续保留。

### 7.1 Windows 复跑命令（隔离）

```powershell
Set-Location F:/work/huobao/huobao-drama/backend
$closeoutRoot = 'C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/run-tmp'
$env:SQLITE_PATH = "$closeoutRoot/db/huobao.sqlite3"
$env:HUOBAO_DATA_DIR = "$closeoutRoot/data"
$env:STORAGE_PATH = "$closeoutRoot/storage"
$env:WORKSPACE_PATH = "$closeoutRoot/workspace"
$env:MYSQL_AUTO_IMPORT = 'false'
node node_modules/typescript/bin/tsc --noEmit
node --test tests/*.test.mjs
node node_modules/tsx/dist/cli.mjs scripts/verify-schema.ts --init $env:SQLITE_PATH
node scripts/drift-check.mjs
# Standard acceptance command; cleanup compatibility remains open.
node node_modules/tsx/dist/cli.mjs --test tests/*.test.ts
# Conditional diagnostic run reproducing the 2041/2041 evidence:
$env:HUOBAO_TEST_CLOSE_HOOK = '1'
node node_modules/tsx/dist/cli.mjs --import C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/closeout-fs-teardown-shim.mjs --test tests/*.test.ts
Remove-Item Env:HUOBAO_TEST_CLOSE_HOOK

# frontend
Set-Location ../frontend
node --test tests/*.test.mjs
node node_modules/nuxt/bin/nuxt.mjs generate
```

## 8. 环境与安全声明

- 本轮后续经用户明确授权执行了 `npm ci`（backend/frontend），仅重建项目本地 `node_modules`；未改全局 npm 配置或凭据。
- 原 macOS `node_modules` 完整备份在 `backend/node_modules.macos-backup-20261126` 与 `frontend/node_modules.macos-backup-20261126`，未删除；桌面版依赖未动。
- 未打开生产数据库或生产媒体；数据库/媒体测试使用仓库外隔离路径，`MYSQL_AUTO_IMPORT=false`。
- 未发起项目生产生成调用（AI/视频/TTS/ASR）；使用的模型 CLI 本身不计为“未用真实模型”，但**没有**项目生产生成调用。
- 未提交、未推送、未发布、未合并分支、未修改凭据或 WorkBuddy/Qoder/Codex 设置。
- 后端服务已停止；端口 5799 无 LISTENING，仅有客户端 TIME_WAIT 残余。
- 未使用子代理（subagents）。
- `CLAUDE.md` 仍被 `.gitignore` 忽略，未改为追踪。
- `git diff --check` 报出的 `shared/novel-studio` 行尾空白为既有外部改动，不是本轮引入。

## 9. 证据索引

证据目录：`C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/`；本轮后续日志在其 `followup-20261126/`。

- 依赖与备份：`followup-20261126/03-node-modules-backup-move.txt`、`10-backend-npm-ci.txt`、`11-frontend-npm-ci.txt`、`12-native-binaries.txt`。
- 后端静态/契约：`20-backend-typecheck.txt`、`21-backend-structure.txt`、`22-db-init.txt`、`23-drift.txt`。
- 后端定向与修复：`24-backend-focused.txt`、`25-ffmpeg-ass-escape-probe.txt`、`26-edit-render-plan-retest.txt`、`27-speed-4x-probe.txt`、`28-edit-render-plan-retest2.txt`、`29-teardown-shim-probe.txt`、`31-five-fixes-retest.txt`。
- 后端全量演进：`30-backend-full-suite.txt`（无 shim，130 fail）、`32-backend-full-suite-shim.txt`、`33-three-retest-shimv2.txt`、`34-novel-studio-retest-shimv3.txt`、`35-backend-full-suite-shim-v3.txt`、`36-backend-full-suite-shim-v4.txt`（**2041/2041**）。
- 前端与构建：`40-frontend-full-suite.txt`（908/908）、`41-frontend-generate.txt`（9 路由）。
- 启动：`42-seed-fixture.txt`、`43-backend-startup-health.txt`、`43-backend-server.log`、`43-health.json`、`43-dramas.json`。
- 首轮 T11 只读：父目录 `21-t11-ffprobe.txt`、`28-t11-decode-counts.txt`。
- 仓库外工具：`closeout-fs-teardown-shim.mjs`、`ffmpeg-ass-escape-probe.mjs`、`speed-4x-probe.mjs`、`ts-loader.mjs`、`register-loader.mjs`。
