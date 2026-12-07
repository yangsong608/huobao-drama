# 流水线硬化审计（D0 → 剧本 → 资产 → D1 → V3/P1 → 分镜）

## 父级补充验收：视频提示词漏写

- 确认 S01 已落库的 15 条分镜中 12 条提示词为空、3 条只有编辑器空模板。根因是 V3 `applyPlanDocument` 未写入 `videoPrompt`。
- Qoder DeepSeek 新增确定性提示词编译器；父级接入落库，并修复编译器合并内容时重复追加最后一组的问题。内容来源为原计划动作、对白、调度、时长和资产，不调用媒体模型。
- 父级补充真实 V3 落库断言：所有分镜有调度、非空时间轴、场景引用；绑定道具有 `@军令牌` 引用。
- 父级修正精确场次标签绕过集号检查的问题并加回归断言。
- 最新父级检查：后端类型检查通过；提示词、落库、分段隔离、场次键、D1 映射和资产去重共 47 项测试通过。Windows 临时目录清理仍使用下文所述 shim。
- 生产数据库副本重建整集计划：39 镜，门禁通过，0 错误、6 警告；没有将这份计划写回生产分镜。
- 生产 S01 原 15 条分镜仅补齐视频提示词及更新时间，保留 ID、分镜内容、台词和媒体。只替换空值及精确匹配的空模板。备份：`C:/Users/Administrator/.codex/builds/before-v3-prompt-repair-20261126.sqlite3`。
- 提示词是原计划内容的确定性编排，未做真实视频生成或逐镜可拍性验收。原计划已有的节奏、站位问题不因补齐字段而自动解决。

审计日期：2026-11-26  
范围：单项目、多集、多场次的 D0 → 适配剧本 → 资产提取 → 已批准 D1 → V3/P1 → 分镜生产  
结论：**本轮发现的“静默串场/静默兜底/资产重复/道具不落镜”问题已修复并有行为测试；跨进程并发、真实模型/媒体质量和桌面端未在本轮验证。**

## 0. 执行边界

- 保留脏工作区全部既有改动；未执行 `git reset`、`git checkout`、`git clean`，未提交、未推送。
- 所有测试使用临时 SQLite/数据/存储目录，未打开或修改生产库 `C:/Users/Administrator/AppData/Roaming/HuobaoDrama/data/huobao.sqlite3`。
- 未安装/调用付费模型或媒体生成，未构建桌面端。
- 未削弱任何门禁换取通过；未改写已批准计划内容来“掩盖”错误，失效通过 stale/门禁结果表达。
- 后端测试使用仓库外 Windows 清理辅助程序：`HUOBAO_TEST_CLOSE_HOOK=1` + `closeout-fs-teardown-shim.mjs`，仅处理临时目录 EBUSY 清理，不改测试断言、超时或预算。

## 1. 持久标识与命名空间契约

| 对象 | 持久标识 | 命名空间/规则 | 本轮状态 |
|---|---|---|---|
| 项目 | `dramas.id` | 所有资产、计划、V3 场景查询必须带项目边界；禁止跨项目兜底 | 已验证 |
| 剧集 | `episodes.id` + `episode_number` | 集号只用于展示/命名空间；关联以 `episodeId` 为准 | 已验证 |
| 场次 | `scenes.id` | 剧内跨集复用同一场景 ID；`S01` 是集内场号，不是全局 ID | 已验证 |
| D1 场次键 | `S1` / `SC01` / `EP02-SC01` | `EPnn` 前缀限定集；裸场号仅在本集上下文唯一时匹配；地点只在唯一时兜底 | 已修复 |
| 资产 | `characters.id` / `scenes.id` / `props.id` | 名称归一化去重；复用保留原 ID；集-资产关联走 `episode*` 链接表 | 已修复/验证 |
| D0 关键镜头 | `directorShotId` | D1 通过 `sourceD0ShotId` 回溯 D0；D0 变更会使 D1 stale | 已验证 |
| D1 计划 | `storyboardV2Plans.id` + `version` | 以计划 ID/版本/来源 hash 判断 stale；V3 必须引用已批准 D1 | 已验证 |
| P1 镜头 | `shotId` / `planUnitId` | 场次解析、映射、落镜使用同一稳定键 | 已验证 |
| 分镜骨架 | `storyboardSkeletons.storyboardId` | 通过 `storyboardProps` 绑定 `prop.id` | 已验证 |

关键约定：

1. **集号不是场号。** 第 2 集的 `S01` 与第 1 集的 `S01` 是不同场次；不得因为场号相同而回落到另一集。
2. **场号不是数据库主键。** 场次身份以 `scenes.id` 为准，场号只用于在本集内定位。
3. **地点兜底必须唯一。** 多个同地点/同时段候选时失败，不取第一条。
4. **已批准内容不被资产补建静默改写。** 资产变化不自动让已批准 D1 失效；源文/D0 变化仍必须失效。
5. **失败必须可解释。** 歧义、集号错配、无可核对证据都进入门禁错误，而不是“落到同场第一个镜头”。

## 2. 本轮修复

### 2.1 场次键与集命名空间

- 新增共享解析器 `backend/src/services/scene-key.ts`：
  - `parseSceneKey` 支持 `S1_street`、`SC01`、`EP02-SC01`，统一归一化为 `S01`。
  - `resolveSceneLabel` 统一“精确 → 场号 → 地点”解析；`EP` 前缀优先限定集号。
  - `EP02-SC01` 不会在没有第 2 集证据时回落到单集 `S01`；多候选无集上下文时返回 `ambiguous`。
- `backend/src/services/director-plan.ts:70`、`:699-706`：`DirectorPlanView` 增加 `episode_number`，生产映射不再只靠场号猜集。
- `backend/src/services/director-shot-map.ts:330-385`：D1 场次解析走共享解析器；歧义报 `D1-MAP-15`，集号错配报 `D1-MAP-16`。
- `backend/src/services/storyboard-v3-production.ts:52-135`：单段场景归属改为：
  - 本集已关联场景优先；
  - 未关联时只在**同项目**场景中兜底；
  - 弱子串匹配会合并本集/项目候选，避免“面馆”吞掉“面馆后巷”；
  - 多个不同规范地点报 `多个不同场景`，多个时段报 `多个时段`。

### 2.2 资产身份与重复提取

- `backend/src/agents/tools/extract-tools.ts:26-40`：增加进程内资产写串行队列，避免并发 Agent 在“读取已有 → 插入”之间重复建行；明确不是分布式锁。
- `:256-279`、`:359-381`、`:469-499`：
  - 角色/场景/道具重复提取时只写真正变化的字段；
  - 内容未变化不刷新 `updatedAt`，避免下游资产版本无谓失效；
  - 道具描述未变化时保留 `finalPrompt`，只有描述实际变化才清空；
  - 已显式标注 `动物/物品/系统` 类别的道具不会被目标任务改回普通类别。
- `backend/src/services/extended-assets.ts:4-12`：扩展类别只补缺省，不覆盖数据里已有的显式类别，避免 `物品/飞船` 被二次前缀。

### 2.3 D1 可用性与来源有效性

- 已批准 D1 不因后续补建资产而失效（`assetsAreStale` 对 approved 计划跳过资产 hash 检查，见 `director-plan.ts:673-683`）。
- 源文变化、D0 再批准/变化、D1 自身来源 hash 变化仍会使旧计划 stale；V3 入口继续要求“必须先预览并批准 D1”。
- `director-plan.ts` 对 D1 引用 D0 冻结快照证据做了来源校验，适配剧本改写措辞时不会把 D0 原证据误判为伪造；这属于来源链校验，本轮回归覆盖，不改变“已批准内容不可静默改写”。

### 2.4 D1 → P1 映射

- `director-shot-map.ts:178-218`：只有显式 `insert/cutaway/插入` 语义才进入插入分界；普通“特写”不自动拆插入镜。普通锚点若把前段切成不超过 6 秒的短镜，交由 P1 继续合并，避免为追求切点制造过短镜头。
- `director-shot-map.ts:578-590`：没有任何 Beat、来源锚点或文本证据的 D1 关键镜头由 warning 改为 **error**（`D1-MAP-05`），不再“静默落到同场镜头”。
- 既有 `D1-MAP-14`（步骤 Beat 与目标 P1 镜头错配）和冲突/越轴门禁保留；冲突 D1 竞争同一目标仍阻断，不做部分落镜。
- `backend/src/services/storyboard-plan-document.ts:352-360`：项目道具被传入 `buildBeatSheet`。此前未传入时，`shot.props` 永远为空，导致 `storyboardProps`、`storyboardSkeletons.propIds` 和 `@资产` 提示整条链断掉。

## 3. 验收矩阵

状态说明：**已修复** = 本轮有代码改动 + 行为测试；**已覆盖** = 既有门禁，本轮回归确认；**部分** = 仅有分层验证，未覆盖完整生产路径；**未验证** = 本轮没有证据。

| # | 场景 | 期望 | 证据 | 状态 |
|---|---|---|---|---|
| A01 | 同一集 `S01` / `S02` 独立 | 场号各自定位，不互相覆盖 | `scene-key.test.ts` 场号/地点用例；回归 205 项 | 已覆盖 |
| A02 | 第 2 集也有 `S01` | 第 2 集取第 2 集场景，不回落到第 1 集 `S01` | `pipeline-hardening.test.ts`：EP02 `S01` 返回茶馆而非面馆；`scene-key.test.ts` EP02 用例 | 已修复 |
| A03 | 新项目也有相同场号/地点 | 只在当前项目内兜底，不跨项目绑定 | `pipeline-hardening.test.ts`：其他项目“面馆”不进入 EP01 结果；`segmentSceneIds` 带 `dramaId` | 已修复 |
| A04 | D1 写 `EP02-SC01` 但当前是第 1 集 | 明确阻断，不静默落到本集 `S01` | `director-shot-map.test.ts`：0 映射 + `D1-MAP-16` | 已修复 |
| A05 | D1 场次同时匹配多个 P1 场次 | 明确 `D1-MAP-15`，不取第一条 | `director-shot-map.test.ts`；`scene-key.test.ts` ambiguous 用例 | 已修复 |
| A06 | 段落地点弱匹配到“面馆”和“面馆后巷” | 报“多个不同场景”，不合并落镜 | `pipeline-hardening.test.ts` | 已修复 |
| A07 | 同地点存在日/夜/黄昏多个时段 | 目标时段缺失时报“多个时段”，不猜 | `pipeline-hardening.test.ts` | 已修复 |
| A08 | 跨集重复提取同一场景（地点/时段措辞差异） | 复用同一 `scenes.id`，并自动关联新集 | `asset-extract-dedup.test.ts` | 已覆盖/验证 |
| A09 | 同地点不同大时段（夜 vs 白天） | 视觉不同，新建场景 | `asset-extract-dedup.test.ts` | 已覆盖/验证 |
| A10 | 跨集重复提取同一道具（空白/标点差异） | 合并到同一 `props.id` | `asset-extract-dedup.test.ts` | 已覆盖/验证 |
| A11 | 重复提取未变化资产 | 不刷新 `updatedAt`，不清空 `finalPrompt` | `asset-extract-dedup.test.ts` | 已修复 |
| A12 | 同一进程并发提取同名道具 | 只创建一条 | `asset-extract-dedup.test.ts` Promise.all 用例 | 已修复（进程内） |
| A13 | 不同类别同名资产 / 显式扩展类别 | 同名复用；显式 `动物/物品/系统` 不被双重前缀或改类 | `asset-extract-dedup.test.ts`、`extended-assets.test.ts` | 已修复 |
| A14 | D1 批准后才补建场景/道具 | 已批准 D1 继续可用，V3 可落镜 | `pipeline-hardening.test.ts` | 已修复/验证 |
| A15 | 源文变化 | `getApprovedDirectorPlan` 返回 null，V3 拒绝 | `pipeline-hardening.test.ts`；`director-plan.test.ts` 源文 stale 用例 | 已覆盖/验证 |
| A16 | D0 再批准/变化 | 旧 D1 stale，不能继续作为已批准计划 | `director-plan.test.ts`：新 D0 批准后旧 D1 stale | 已覆盖 |
| A17 | D1 无 Beat/锚点/文本证据 | 映射门禁 error，不静默兜底 | `director-shot-map.test.ts` `D1-MAP-05` | 已修复 |
| A18 | 普通特写被误当插入分界 | 只有显式插入才拆；普通锚点不得切出 ≤6 秒短镜 | `director-shot-map.test.ts` 插入/时长守卫用例 | 已修复 |
| A19 | 冲突 D1 竞争同一目标 / 后续 coverage 冲突 | 阻断，不产生部分变更 | `director-shot-map.test.ts` 冲突/合并用例 | 已覆盖 |
| A20 | 实际 V3 生产落镜 | `createV3ProductionJob` 产生骨架，`propIds` 含新道具，`storyboardProps` 有链接 | `pipeline-hardening.test.ts` 端到端用例 | 已修复/验证 |
| A21 | `@资产` 提示 | 扩展类别资产名进入提示且不重复 | `extended-assets.test.ts` helper 测试 | 部分：helper 已验证，未在本轮触发完整视频提示词落库 |
| A22 | 跨进程并发提取 | 多进程也只建一条 | 本轮只有进程内队列 | 未验证 |
| A23 | 真实模型改写 / 真实媒体生成 | 内容质量、镜头可拍性 | 未调用付费模型/媒体 | 未验证 |
| A24 | 前端/桌面端 | UI 状态与最终验收 | 本轮未改前端，未构建桌面 | 未验证 |

## 4. 执行命令与结果

工作目录：`F:/work/huobao/huobao-drama/backend`。

| 检查 | 命令 | 结果 |
|---|---|---|
| 后端类型检查 | `npm run typecheck` | 退出 0，无 TS 错误 |
| 硬化专项 | `HUOBAO_TEST_CLOSE_HOOK=1 node node_modules/tsx/dist/cli.mjs --import file:///C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/closeout-fs-teardown-shim.mjs --test tests/scene-key.test.ts tests/extended-assets.test.ts tests/asset-extract-dedup.test.ts tests/director-shot-map.test.ts tests/pipeline-hardening.test.ts` | **39 pass / 0 fail** |
| 导演/分镜回归 | 同上启动参数，运行 `director-plan*`、`director-action-chains`、`director-continuity-contract`、`director-legacy-migration`、`director-traceability`、`storyboard-plan*`、`storyboard-planner`、`storyboard-bindings`、`storyboard-continuity`、`storyboard-v3-segment`、`episode-asset-scope`、`scene-contract`、`scene-key`、`scene-planning`、`beat-shot-plan`、`editorial-plan`、`t04-continuity-snapshot`、`pipeline-hardening`、`asset-extract-dedup`、`director-shot-map`、`extended-assets` | **205 pass / 0 fail** |
| V3/V2 生产回归 | 同上启动参数，运行 `storyboard-pipeline`、`storyboard-v2-production*`、`storyboard-v3-segment`、`storyboard-bindings`、`storyboard-plan-document`、`storyboard-management`、`automation` | **55 pass / 0 fail** |

说明：三组测试存在重叠（例如 `director-shot-map`、`pipeline-hardening` 同时进入专项和回归），计数不可简单相加。未运行后端全量、前端测试或桌面构建。

## 5. 未验证项与风险

1. **跨进程并发**：`withAssetWriteLock` 只覆盖单 Node 进程。多进程/多实例同时提取同名资产仍可能重复建行，需要数据库唯一约束或事务级 upsert 才能关闭。
2. **`@资产` 完整链路**：`assetMentionHeader` 的行为已验证，但本轮没有通过真实视频提示词保存/生成链路触发；只证明 helper 会去重并插入 `@名称`。
3. **真实模型与媒体**：未调用付费模型、视频/TTS/ASR，未验证真实 D0/D1 文本质量、镜头可拍性和媒体时长。
4. **前端/桌面**：本轮未改前端，未运行前端测试、浏览器矩阵或桌面构建；父级需做最终验收。
5. **全量回归**：仅运行上述定向/回归集合；脏工作区中其他未提交改动可能与全量测试存在交互，本轮不对其背书。
6. **既有未提交改动**：`director-plan.ts`、`storyboard-plan-document.ts` 等文件在本轮开始前已有用户改动。本报告只把本轮新增/验证的行为列入“已修复”，父级应以 diff 逐项复核。

## 6. 改动文件

本轮窄修复（含新增测试）：

- `backend/src/services/scene-key.ts`（新增，工作区未跟踪）
- `backend/src/services/director-shot-map.ts`
- `backend/src/services/director-plan.ts`（本轮主要新增 `episode_number` 暴露）
- `backend/src/services/storyboard-v3-production.ts`
- `backend/src/services/storyboard-plan-document.ts`（道具进入 BeatSheet）
- `backend/src/services/extended-assets.ts`（工作区未跟踪文件，修正扩展类别保留）
- `backend/src/agents/tools/extract-tools.ts`
- `backend/tests/scene-key.test.ts`（新增，工作区未跟踪）
- `backend/tests/pipeline-hardening.test.ts`（新增，工作区未跟踪）
- `backend/tests/extended-assets.test.ts`（新增，工作区未跟踪）
- `backend/tests/director-shot-map.test.ts`
- `backend/tests/asset-extract-dedup.test.ts`

未改：生产数据库、依赖锁文件、前端源码、桌面端构建配置。
