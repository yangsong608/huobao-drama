# S0.1 字段真值表

日期：2026-11-23。用途：给 T01/T10 提供同一份分层事实与失效口径；不是新的数据库设计，也不替代现有 schema。

## 1. 使用规则

- 每一层都必须能回答四个问题：**身份**（哪条记录）、**版本**（第几版/哪个 hash）、**来源**（上一条记录或源文）、**失效动作**（上游变化后谁变 stale）。
- 只比较真实存储字段与可重算 hash；不把页面显示值、模型自述或临时文件名当事实。
- “当前”指针只能指向已确认版本；旧导出/旧成片保留来源 ID 与 hash，不随当前指针改写。
- 任何一层缺身份或版本时，下游只能标“未验证/不可比较”，不能默认为通过。

## 2. 分层事实表

| 层 | 存储/字段 | 身份与版本 | 来源与指针 | 失效触发 | 证据边界 |
|---|---|---|---|---|---|
| 源稿 | `episodes.content`、`script_content`、`updated_at`、`source_chapter_no`、`source_part_no`、`source_stale` | episode_id + updated_at；源文 hash 由规划时捕获 | 小说章节/源文件 | 源文改写、章节更新、局部替换 | 现有库没有独立 raw hash 列，规划时必须显式重算并写入 plan.sourceHash |
| 剧本改编 | `script_adaptations.version`、`d0_plan_id`、`d0_hash`、`source_hash`、`script_hash`、`coverage_json`、`status` | version + script_hash + d0_hash | D0 + 当前源稿 | D0 重生成、源稿变化、覆盖记录变化 | coverage 存在不等于情节含义完整；需逐条事实核对 |
| D0 草案 | `storyboard_v2_plans`（plan_kind=director, stage=preproduction）`id/family_id/version/source_hash/plan_hash/status/approved_at` | id + version + plan_hash | 源稿/改编上下文/资产版本 | 源稿或资产/知识版本变化 | approved 是批准事实；draft 不能当批准 |
| D1 设计 | `storyboard_v2_plans`（stage=production）`source_plan_id/version/hash`、`plan_hash`、`status`、`approved_at` | id + version + plan_hash | D0 + 剧本改编 + 资产版本 | D0/改编/资产变化，D1 重生成 | D1 批准与 V3 自动确认是两个环节；不得混写 |
| P1 骨架 | `storyboard_skeletons.storyboard_number`、`source_excerpt`、`action_start/end`、`beat_plan_json`、`action_arc_json`、`boundary_*`、`plan_version`、`status` | id + plan_version + job_id | D1 + Beat/Shot 计划 | D1 变化、场次/Beat 重拆、源文变化 | source_excerpt 必须逐字可回溯；缺失时阻断而非补写 |
| 分镜镜头 | `storyboards.id/storyboard_number/video_url/composed_video_url/final_prompt_override/status/source_hash/contract_version` | id + number + source_hash | P1 骨架 + 批准设计 | 骨架/计划变化，媒体重生，提示词覆盖变化 | 有 video_url 不等于内容符合合同 |
| 台词 | `storyboard_lines.id/line_no/text/text_revision/audio_hash/audio_stale/active_take_id/updated_at` | id + text_revision + active_take_id | 分镜 + 源文/剧本 | 文本、说话人、音色、镜头归属变化 | 文本未变也可能音色/语气变化；看 Take |
| Take | `line_takes.id/take_no/text_revision/audio_url/duration_ms/hash/status/is_active` | id + take_no + hash | 台词 + 音色/模型/参数 | 重新合成、换音色、换文本 | hash 必须对应实际音频；不能用旧 hash 指新文件 |
| 声音计划 | `sound_plans.id/version/fingerprint/status`、`sound_cues.id/unit_key/kind/from_to/start_end/description/delivery/generation_status/asset_id` | plan version + fingerprint + cue id | 分镜/台词/音频模式 | 镜头、台词、BGM、环境声、模式变化 | native/post 交付方式不同；缺失不能推断无声音 |
| 混音版本 | `mix_revisions.id/revision_no/plan_json/plan_hash/is_current/source_film_id/edit_sync_hash/dialogue_sync_hash` | revision_no + plan_hash | 源成片 + 台词/Take/声音 cue | 源成片、台词、cue、音频模式变化 | 当前版本与历史版本都要可比较 |
| 剪辑工程 | `edit_projects.id/source_merge_id/source_url/source_fingerprint` | project id + source_fingerprint | 源成片 | 换源成片、源文件内容变化 | 相同 URL 原位换内容必须重新取材 |
| 剪辑草稿/版本 | `episode_edit_drafts.version/plan_hash/edit_sync_hash/base_revision_id`；`edit_revisions.id/revision_no/plan_hash/edit_sync_hash/render_hash/is_current` | revision + plan_hash + edit_sync_hash | 工程源 + 镜头/Take/字幕 | Take、字幕、裁剪/变速、叠加、转场变化 | 草稿可覆盖；revision 不可变 |
| 渲染缓存 | `edit_renders.id/kind/edit_revision_id/render_hash/edit_sync_hash/dialogue_sync_hash/subtitle_hash/mix_revision_id/cache_key/status` | render id + cache_key + hashes | 剪辑版本 + 混音版本 | 任一 hash 变化 | 缓存命中不能代替最终导出验收 |
| 成片 | `video_merges.id/kind/origin/merged_url/scenes/source_hash/plan_hash/source_merge_id/export_id/edit_revision_id/mix_revision_id/status` | film id + source_hash + plan_hash | 镜头/混音/剪辑/导出 | 镜头、混音、剪辑、导出变化 | current film 是权威指针，不是“最新文件”猜出来的 |
| 导出 | `episode_exports.id/kind/preset/plan_hash/source_video_hash/subtitle_hash/edit_plan_hash/edit_sync_hash/dialogue_sync_hash/film_id/source_merge_id/edit_revision_id/mix_revision_id/is_current/status` | export id + 各来源 hash | 成片 + 混音/剪辑/字幕 | 任一来源 hash 变化 | 导出成功不等于与当前源同版本 |
| 当前指针 | `episodes.current_film_id/mix_revision_id/edit_revision_id/edit_project_id/mix_source_merge_id/edit_plan_hash/edit_sync_hash/source_stale` | episode id + 指针值 | 已确认版本 | 上游失效或用户换源 | 指针不能静默指向未批准版本 |

## 3. 全局不变量

1. **一次产出保留全部来源 ID**：film/export 至少记录 film_id、source_merge_id、mix_revision_id、edit_revision_id 中实际使用的项。
2. **hash 只对内容负责**：文件替换、Take 替换、字幕改字、剪辑改点都必须改变对应 hash；仅更新时间戳不算。
3. **stale 是关系结论**：`stale=true` 必须能落到具体 reason（source_video_changed、mix_plan_changed、subtitle_changed、edit_plan_changed、edit_timing_changed、source_mix_changed、source_edit_changed 等）。
4. **当前与历史分开**：当前指针只指向已确认版本；旧导出的 stale 由自身来源 hash 判断，不能因为“不是当前”就自动 stale。
5. **缺失不推断**：没有 Take/声音 cue/剪辑版本时标“未验证/未提供”，不显示“稳定/无缝/已完成”。

## 4. T01/T10 引用约定

- T01 的事实覆盖表必须引用本表第 2 节的层名和身份字段；每条源文事实要能落到 D0/剧本/D1/Shot 的具体 ID。
- T10 的串联断言必须使用本表第 3 节的不变量；不能只比较页面文案或测试数量。
- 任何新增字段先补本表，再改代码；本表与 schema 冲突时，以 schema 和迁移为准并同步修正本表。