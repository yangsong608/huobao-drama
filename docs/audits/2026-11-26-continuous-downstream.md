# 连续流水线下游修复审计（2026-11-26）

## 结论

本轮只改授权文件，修复了单段拆分后的 6 个已确认缺陷：提交标记丢失导致误删、声音阶段整集覆盖、V3 分支绕过注入 runner/autorun、按镜号定位优化计划、复制分镜丢计划/台词、旧工具落库丢段身份与任务归属。

新增测试 6/6 通过，`npm run typecheck` 通过。测试使用隔离临时 SQLite 与确定性注入 runner，未调用付费模型、媒体、网络或生产库。

## 已确认缺陷与修复

### 1. `segmentCommitted` 在重新读盘后丢失，提交后被后续失败误删

- 位置：`backend/src/services/pipeline-views.ts` 的 `parseState`。
- 原因：`PipelineState` 持久化了 `segmentCommitted`，但解析时没有读回，重新读盘后一律视为未提交，`rollbackScopedSplitIfFailed` 会把已经 finalize 的新分镜当作 staging 删除。
- 修复：解析时显式保留 `segmentCommitted: parsed.segmentCommitted === true`。已提交的段即使后续声音阶段失败也不回滚；未提交的段仍走原有幂等回滚。
- 测试：test 3 覆盖跨 `parseState`/`persistState` 的提交标记，以及已提交不回滚、未提交仍回滚。

### 2. 声音阶段整集覆盖，清掉其它段和人工字段

- 位置：`runSoundStage`（`pipeline-stages.ts`）、`jobSoundStoryboards`（`pipeline-views.ts`）、`save_sound_plan`（`agents/tools/storyboard-tools.ts`）。
- 原因：声音阶段直接使用 `liveStoryboards(episodeId)` 整集分镜；`save_sound_plan` 再对整集所有行清空 `finalPromptOverride`/`bgmPrompt`/`soundEffect`，单段重跑会破坏其它段与人工修改。
- 修复：
  - `jobSoundStoryboards` 对带 `state.scope` 的任务只返回本任务通过 `storyboardSkeletons.storyboardId` 产出的普通分镜；整集任务保持原行为。
  - `save_sound_plan` 不再信任调用方列表，必须提供可信任务 ID，并由 `stateJson.scope` 判断范围；范围外的镜头编号直接拒绝并返回错误。
  - 单段任务保存时，把上一版整集计划中与本次范围不重叠的线索带入新计划（按 live 分镜 ID 重算镜号，保留 `assetId`/生成状态/错误/生成时间），保证“最新计划”消费方仍拿到连贯整集声音。
  - 只 patch 本段行，S01 的 `finalPromptOverride`、`bgmPrompt`、`soundEffect` 等人工字段不被动到。
- 测试：test 1 在 S02 处理后校验 S01 人工字段与 `finalPromptOverride` 原样、S01 线索被带入且镜号正确；test 2 校验范围外镜号被拒且不产生新计划。

### 3. V3 分支忽略注入 runner/autorun，并整集重跑提示词批处理

- 位置：`createStoryboardPipelineJob`（`storyboard-pipeline.ts`）。
- 原因：V3 分支固定调用 `defaultSoundRunner`，且在未尊重 `options.autorun` 的情况下继续执行；随后无参调用 `startVideoPromptBatch`，会重生成整集已有/人工提示词。
- 修复：
  - 声音阶段使用 `options.runners?.sound || defaultSoundRunner`，生产默认行为不变。
  - `options.autorun === false` 时只建任务不执行。
  - 自动执行时任务保持 `running`，声音完成后才收尾；prompt 批处理只针对本任务新产出且缺少完整提示词的分镜 ID。
  - `startVideoPromptBatch(..., missingPromptIds)` 只处理缺失项，不覆盖已编译/人工提示词。
  - 新增集级 `splittingEpisodes` 锁，覆盖“检查活动任务 → 等待 V3/声音 → 写库”的 await 间隙；`try/finally` 保证错误时不残留锁。活动任务状态仍作为第二道拦截。

### 4. 优化分镜按镜号找计划，S02 生成后无法优化 S01

- 位置：`optimizeStoryboardShot`（`pipeline-shot-ops.ts`）。
- 原因：先取本集最新任务，再按 `storyboard_number` 找 skeleton；S02 生成或重排编号后，S01 的镜号可能对应到别的 skeleton。
- 修复：优先用 `storyboard_skeletons.storyboardId` 关联定位所属任务与 skeleton（同任务取最新关联）；仅当没有关联时才按镜号回退，且回退前检查该镜号是否已指向别的分镜、段身份是否冲突。没有拆分记录时明确报错。
- 测试：test 5 构造 S01/S02 两个已完成任务并重排编号，验证优化 S01 命中 S01 自己的 skeleton。

### 5. 复制分镜丢计划身份、段身份与台词

- 位置：`routes/storyboards.ts` 复制路由。
- 修复：复制时携带 `planId`/`planKind`/`planVersion`/`segmentKey`；复制未删除的 `storyboard_lines`，保留台词内容与排序，`activeTakeId` 置空以避免指向源分镜的 take。原有角色/道具关系复制与顺序不变。
- 测试：test 6 通过真实路由创建副本，校验计划/段身份、台词行内容与顺序、角色/道具关系。

### 6. 旧工具落库丢段身份与任务归属

- 位置：`saveStoryboardSkeletons`、`saveRepairedStoryboard`（`agents/tools/storyboard-tools.ts`）。
- 修复：增加 `pipelineScopeForJob`，只信任任务 `stateJson.scope`（旧任务 `parametersJson` 不一定有）。skeleton 与修复后的分镜写入 `segmentKey`；任务归属继续由 skeleton 的 `jobId`/`storyboardId` 维护，未新增 schema、未做跨任务清理。

## 验证

命令（Windows Git Bash，隔离临时库 + teardown shim）：

```bash
HUOBAO_TEST_CLOSE_HOOK=1 node node_modules/tsx/dist/cli.mjs \
  --import file:///C:/Users/Administrator/.codex/qoder-runs/main-closeout-evidence/closeout-fs-teardown-shim.mjs \
  --test tests/continuous-pipeline-downstream.test.ts
```

结果：

```
# tests 6
# pass 6
# fail 0
# duration_ms 3646.3372
```

类型检查：

```bash
npm run typecheck
```

结果：`tsc --noEmit` 无输出（通过）。执行时其它进程负责的文件未出现类型错误。

## 未解决风险

1. **跨段线索的重建边界**：单段保存时只携带“与本次范围完全不重叠”的旧线索。若旧线索横跨本段与其它段，会被丢弃并由本段重新生成，跨段人工音频字段可能丢失。这是为避免新计划出现重复/错位线索的保守取舍。
2. **旧任务缺少 `state.scope`**：范围识别依赖 `stateJson.scope`。历史单段任务若没有该字段，会回落为整集行为（与修复前一致），无法享受严格范围保护。
3. **进程内锁**：`splittingEpisodes` 是进程内集合，多实例/多进程部署时不能互斥；单实例内可覆盖 await 间隙。数据库活动任务状态仍是跨请求的第二道保护。
4. **优化回退分支**：完全没有 `storyboardId` 关联的极旧数据仍按镜号回退。已加“镜号已指向别处/段身份冲突”保护，但无法在编号冲突且无关联时百分百判定归属。
5. **V3 prompt 批处理异步失败**：自动执行时批处理在任务收尾后异步启动，失败只记录日志，不回退任务状态。提示词缺失会保留到下次编译，不影响已提交分镜。
6. **复制语义**：复制台词但 `activeTakeId` 置空，不复制音频 take/媒体资产本身；需要媒体级复制时应另行处理。

## 改动文件

- `backend/src/services/pipeline-views.ts`
- `backend/src/services/storyboard-pipeline-locks.ts`
- `backend/src/services/pipeline-stages.ts`
- `backend/src/services/storyboard-pipeline.ts`
- `backend/src/services/pipeline-shot-ops.ts`
- `backend/src/agents/tools/storyboard-tools.ts`
- `backend/src/routes/storyboards.ts`
- `backend/tests/continuous-pipeline-downstream.test.ts`（新增）
- `docs/audits/2026-11-26-continuous-downstream.md`（新增）