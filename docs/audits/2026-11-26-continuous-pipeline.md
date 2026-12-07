# 连续分镜与第二集生产硬化审计（2026-11-26）

## 结论

本轮修复的是结构问题，不是兼容补丁。连续生产现在以 **剧集内的剧本段身份（S01/S02）** 作为落镜、替换、回滚和骨架映射的主键语义；物理 `sceneId` 只用于资产与画面约束，不再单独决定“替换谁”。D1 的显式 Beat 身份、显式切点、计划血缘、资产提取歧义和旧数据迁移都补上了可执行契约与失败路径。

验证结果：

- 新增真实生产验收：`tests/continuous-pipeline.test.ts` **7/7 通过**。
- 受影响回归（含新增文件）：**105/105 通过，0 失败**。
- `npm run typecheck`：通过。
- 旁路守卫 `tests/refactor-budget-guard.test.ts` 仍有既有失败：`src/services/pipeline-views.ts` 622 行，超过冻结上限 600；该文件不在本轮修改范围，未为本任务改动。
- 未调用付费模型、媒体生成、真实渲染或生产数据库；没有视觉 QA 结论。

## 已确认的具体缺陷

1. **物理场景被当成段边界**
   - `createV3ProductionJob` / `applyPlanDocument` 以 `sceneId` 或 `scopeSceneIds` 作为替换范围。
   - S01/S02 共用同一场次资产时，生成 S02 会把 S01 的行当成目标行删除/覆盖。
2. **段归属没有持久化事实**
   - 旧实现依赖原文摘录或“前后补位”推断。摘录相同、空摘录、源文改动都可能让分镜漂移到别的段，无法在不伤害既有数据的前提下审计。
3. **D1 短切点被 P1 时长合并吞掉**
   - 原有 `directorBeatBoundaries` 对 <=6 秒边界一律不切，显式要求的机位切换/插入镜无法保留。
4. **D1 旧 Beat 引用按文本取第一个**
   - 相似文本竞争时没有唯一性约束，可能把镜头静默落到无关 Beat；冲突事实要到更晚才爆出门禁。
5. **确认新 V3 计划会让仍在使用的旧段计划失效**
   - 连续单段生成时，确认 S02 计划会把 S01 已确认计划置为 `superseded`，S01 分镜随后被媒体生产判定 `plan_not_current`。
6. **资产提取在歧义时可能合并**
   - 归一化名称相同但确有多个身份时，原逻辑可能选一个合并，破坏 ID 和链接稳定性。
7. **D0 修订后 D1 可能继续可用**
   - 旧 D0 保持 `approved`，D1 仍引用旧 hash；新 D0 内容变化没有强制使 D1 失效。
8. **显式 V3 Beat ID 写错时仍可能按文本改绑**
   - D1 给出的 `beat-Sxx-...` 不在本场 P1 时，旧逻辑把它当旧式引用继续做文本相似度匹配，等于用显式身份的外壳静默换 Beat。
9. **重复或截短的原文摘录被当成可迁移归属**
   - 同一摘录在 S01/S02 重复出现，或只有前缀仍能命中时，旧逻辑仍标记 `segment_source = excerpt`，可能把旧镜头迁到错误段。

## 最终契约

### 1. 段身份

- `storyboards.segment_key`、`storyboard_skeletons.segment_key` 持久化剧本段（集内唯一，如 `S01`）。
- `storyboard_skeletons.beat_ids_json` 持久化本镜覆盖的 V3 Beat 身份。
- 生产落镜、旧行选择、骨架映射、最终合并和回滚都以段身份为主。
- `sceneId` 只做场次匹配校验和画面/资产关联；不得单独用于跨段替换。
- 旧行没有持久化段时：
  - 只有“原文逐字命中且唯一”才回填；
  - 不按邻居、场景或相似度补位；
  - 目标段存在无法确定归属的旧行时，明确报错并给出分镜 ID 与修复动作，禁止静默替换其他段。

### 2. P1 / D1

- D1 显式 V3 Beat ID 优先，且不再用文本相似度补齐或替换。
- 无显式身份时才允许文本回退，并要求分数达到下限、与次优候选有明显差距且唯一。
- 歧义报 `D1-MAP-17`，无证据报 `D1-MAP-18`，显式 V3 Beat ID 在本场 P1 不存在报 `D1-MAP-19`；三者都阻断落镜并给出行动建议，显式身份缺失时禁止退回文本相似度。
- 显式切点/插入/多步 coverage/切点理由/正反打配对，即使前段 <=6 秒也保留为独立 P1 镜头。
- 短镜门禁通过 `requiredCutStart` / `requiredCutEnd` 与切点理由识别“有意短切”，缺少理由仍报 `P1-G10`，没有放宽门禁。

### 3. 计划血缘

- 单段生产确认新计划时，只淘汰**不再被任何 live 分镜引用**的旧确认计划。
- 仍被其他段引用的计划保持 `confirmed`，先落好的段可继续媒体生产。
- D1 跟随 D0 的最新真实内容：旧 D0 即使仍保留历史 `approved`，只要最新 D0 内容 hash 与 D1 捕获值不同，D1 即失效。
- 资产新增、场景渲染提示变化不使已批准 D1 失效；源文变化或 D0 真实修订才失效。

### 4. 资产提取

- 提取的读 + 写 + 集关联放在事务内。
- 精确同名多行，或归一化后多候选且无唯一精确命中，一律返回 `ambiguous`，不写、不合并、不新增链接。
- 未变化描述保留 `finalPrompt` 与 `updatedAt`。
- 动物/系统等分类在复用时保留既有类型，不被普通 `道具` 覆盖。

## 数据库与迁移

新增列：

- `storyboards.segment_key`
- `storyboard_skeletons.segment_key`
- `storyboard_skeletons.beat_ids_json`

同步位置：

- `src/db/ddl/core.ts`
- `src/db/ddl/pipeline-tasks.ts`
- `src/db/sqlite-schema.ts`
- `src/db/migrations/column-migrations.ts`
- `src/db/schema.ts`

迁移特性：

- `initSqliteSchema` 可重复执行，只做 `IF NOT EXISTS` 与缺列补齐，不删数据。
- 旧行不会在启动时被批量猜测赋值；迁移函数只回填逐字唯一命中的行。
- 旧行仍可读取、可参与显示；只有进入目标段的替换流程时，无法唯一定位才会显式失败。

## 验收用例与结果

真实入口：`createDirectorPlan` / `approveDirectorPlan` / `createV3ProductionJob` / `saveDedupProps` / `buildEpisodeSegmentShotMap` / `rollbackScopedSegmentSplit`，未伪造门禁或计划。

1. **同物理场景 S01/S02 隔离与重生成**
   - S01、S02 共用同一个 `sceneId`，分别带不同文本/Beat。
   - 生成 S01，快照 ID、标题、描述、`videoPrompt`、媒体/台词/角色/道具链接。
   - 生成 S02 后 S01 完全不变；重生成 S02 只替换 S02；重生成 S01 时 S02 不变。
   - 编号唯一连续、无 staging 残留、骨架段身份与分镜一致、提示词含时间轴与 `画面调度：`。
2. **第 2 集与共享资产**
   - 第 2 集复用第 1 集物理场景；共享 `军令牌` 复用不新增。
   - 新 `黑猫` 归类为动物、`系统面板` 归类为系统，并进入 `@` 提示和 `propIds`。
   - 第 2 集不修改第 1 集；第二个项目同名场景/资产完全隔离，ID 不串库。
3. **D1 显式短切点**
   - `D1-SH01` 显式插入、`D1-SH02` 短切点、`D1-SH03` 反应切点、`D1-SH05` 第二处插入，分别落到不同 P1 镜头。
   - `directorShotIdsJson` 精确对应；短切/插入镜 <=6 秒仍有非空提示词。
4. **提取幂等与歧义**
   - 并发 5 次带标点/括号差异的名称，ID、计数、链接、`finalPrompt`、`updatedAt` 稳定。
   - 两个既有身份归一化同名时返回 `ambiguous=1`，不新增、不合并、不建链接。
   - 已批准 D1 在场景渲染提示变化和资产新增后仍有效。
5. **D1 旧引用失败**
   - 两个高度相似 Beat 竞争时 `D1-MAP-17` 阻断。
   - 旧 Beat 无可用证据时 `D1-MAP-18` 阻断。
   - 错误信息包含 V3 Beat ID / 逐字 sourceRefs 修复建议，不按文本取第一个。
6. **失效与原子性**
   - 源文变化使 D1 失效。
   - D0 真实修订使 D1 失效；场景渲染变化不失效。
   - 目标段不存在时先失败，既有分镜不变。
   - 用 SQLite trigger 在骨架写入阶段强制失败：任务标记 failed，staging 回滚，既有分镜不变。
   - 回滚只删除目标段 staging，其他段 staging 保留。
7. **旧行与迁移**
   - 无新归属旧行仍可读。
   - 逐字唯一命中回填 `S01`，空摘录保持持久化 `NULL`，只被标记为 `inferred` 供显示。
   - `initDb()` 连续执行两次不删数据、不清除已迁移归属。

## 验证命令

Windows 下使用临时 SQLite 与既有 teardown shim，避免测试进程退出时文件句柄阻塞：

```bash
export HUOBAO_TEST_CLOSE_HOOK=1
node node_modules/tsx/dist/cli.mjs \
  --import file:///C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/closeout-fs-teardown-shim.mjs \
  --test tests/continuous-pipeline.test.ts
```

结果：`tests 7 / pass 7 / fail 0`。

受影响回归：

```bash
export HUOBAO_TEST_CLOSE_HOOK=1
node node_modules/tsx/dist/cli.mjs \
  --import file:///C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/closeout-fs-teardown-shim.mjs \
  --test \
  tests/continuous-pipeline.test.ts \
  tests/director-shot-map.test.ts \
  tests/director-plan.test.ts \
  tests/director-plan-apply.test.ts \
  tests/beat-shot-plan.test.ts \
  tests/pipeline-hardening.test.ts \
  tests/storyboard-v3-segment.test.ts \
  tests/asset-extract-dedup.test.ts \
  tests/script-segments.test.ts \
  tests/v3-segment-lineage-regression.test.ts \
  tests/segment-ownership-regression.test.ts \
  tests/storyboard-plan-document.test.ts
```

结果：`tests 105 / pass 105 / fail 0`。

额外旁路回归（V3 生产、分镜管线、提案/绑定与提示词）：

```bash
export HUOBAO_TEST_CLOSE_HOOK=1
node node_modules/tsx/dist/cli.mjs \
  --import file:///C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/closeout-fs-teardown-shim.mjs \
  --test \
  tests/storyboard-v2-production-pipeline.test.ts \
  tests/storyboard-pipeline.test.ts \
  tests/pipeline-acceptance-e2e.test.ts \
  tests/pipeline-chain.test.ts \
  tests/v3-video-prompt.test.ts \
  tests/storyboard-bindings.test.ts
```

结果：`tests 42 / pass 42 / fail 0`。

`npm run typecheck`：通过。

## 修改文件

核心：

- `src/db/schema.ts`
- `src/db/ddl/core.ts`
- `src/db/ddl/pipeline-tasks.ts`
- `src/db/sqlite-schema.ts`
- `src/db/migrations/column-migrations.ts`
- `src/services/script-segments.ts`
- `src/services/storyboard-segment-map.ts`
- `src/services/storyboard-v3-production.ts`
- `src/services/storyboard-plan-apply.ts`
- `src/services/storyboard-segment-split.ts`
- `src/services/storyboard-plan-document.ts`
- `src/services/director-shot-map.ts`
- `src/services/director-plan.ts`
- `src/services/beat-shot-plan.ts`
- `src/agents/tools/extract-tools.ts`

测试与记录：

- `tests/continuous-pipeline.test.ts`（新增）
- `docs/audits/2026-11-26-continuous-pipeline.md`（本文件）

## 限制与风险

### Codex 独立验收补充

- Qoder CLI CN 使用 DeepSeek-Flash 完成结构修复、独立审计和下游修复三个任务；结果均由主代理检查源代码并独立执行回归。
- staging 新增 staging_job_id，合并、回滚与清理只操作归属明确的任务行。未知归属或其他运行中任务的草稿不会被删除或重排。
- 分段替换与 segmentCommitted 在同一数据库事务提交，后续声音阶段失败不能删除已经替换成功的新分镜。
- 历史 V3 分镜可通过原计划 ID、镜头单元 ID、剧本指纹和唯一分段恢复归属；版本不同或身份不唯一时不猜测。继承原文跨动作与对白时保留有逐字证据的全部 Beat。
- 独立执行 14 个测试文件共 140 项回归，全部通过；后端 TypeScript 检查通过。
- 修复版已构建并静默安装，安装器退出码 0，启动后 /api/v1/health 返回 ok。安装前备份：C:/Users/Administrator/.codex/builds/before-continuous-install-20261126.sqlite3。生产库 15 条分镜归属已安全回填 S01，描述与视频提示词与备份一致；D1 #8 仍 approved，计划血缘无问题；ai_service_configs 与 app_settings 逐行比对未变化。
- 使用用户数据库的隔离副本连续生成 S02（17 镜）和 S03（9 镜），全部包含视频提示词；原 S01 的 15 条描述和视频提示词逐条与生产库比对一致。整集计划门禁为 0 错误、6 警告。生产库未执行这些生成任务。
- 前端单段入口已核对传递 segment_key。原有声音线索只有完全不跨目标段且端点分镜仍存活时自动继承；跨越被替换分镜的旧声音设计仍需重新设计，未承诺自动恢复其剪辑语义。

- 本轮没有调用付费模型/媒体服务，因此“提示词和 @ 资产落入数据库”已验证，“实际生成画面质量”未验证。
- 未改前端；如果前端仍按 `sceneId` 或旧 `scopeSceneIds` 组织单段操作，需要在接入层改用 `segmentKey`。既有旧参数仍兼容，但不应作为新调用方式。
- 历史骨架可能指向已被替换的分镜行（历史快照），当前 live 分镜与其最新骨架已验证一致；未做历史骨架的批量清理，以免误删审计证据。
- 旁路守卫 `pipeline-views.ts` 行数超限是既有问题，本任务未处理。
- 第 2 个项目验证的是数据库隔离与同名资产不串库，不包含真实多租户网络/权限部署验证。
