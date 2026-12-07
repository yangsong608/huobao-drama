# 第一批 P00/C0：隔离基线、验证与偏离检查

日期：2026-11-27，Asia/Shanghai。状态：基线验证通过，C0 真实模型调用追踪尚未完成；不是全部修复完成。

## 范围与基线

- main，HEAD `6da46b139145aee2f6acca6c67d43eb92847af11`，大量用户既有修改；未提交、推送、重置或清理。
- 本批仅新增本 run 审计脚本、报告及截图；业务代码未修改。
- 来源：`C:/Users/Administrator/.codex/qoder-runs/full-workflow-runtime`。
- 新副本：`C:/Users/Administrator/.codex/qoder-runs/repair-20261127-2309-P00`。一致性备份为 baseline.sqlite3，恢复检查为 restore-check.sqlite3。
- 前端已以当前源码执行 `npm run generate` 成功，index 指纹见 tests/runtime-verification.json。
- 隔离控制：MCP 和队列关闭，运行任务表无 pending/running/processing/queued 项。业务对象 pending 不等于正在执行的任务。

## 验证结果

| 验证 | 结果/证据 |
|---|---|
| 来源、备份副本及恢复库 integrity_check | 均 ok，tests/baseline.json |
| 媒体复制 | 36 文件、30,986,416 字节，逐文件 SHA-256 一致，tests/media-manifest.json |
| workspace 复制及隔离写 | 74 文件一致；副本技能写入后原文件不变，副本已还原，tests/workspace-manifest.json |
| 前端生成 | 退出 0；保留重复自动导入、大包和 Nitro 外部依赖警告，不认为警告已修复 |
| API | health、集 3、8 镜列表、镜头 95 合同/L2/L3 均 200，tests/runtime-verification.json |
| 任务 57/61/62 媒体 | HTTP 返回与副本文件内容指纹一致；不重复生成 |
| 数据无意外变更 | dramas/episodes/storyboards/characters/scenes/props/assets/sys_task 共八表全行比较与备份相等 |
| 重启 | 首次进程 22072 停止后以进程 14588 重启，重复 API/数据/媒体验证通过 |
| UI | 真实打开项目 2、集 3；工作台和 D0 v4 已批准状态截图，见 evidence/ |
| Qoder | DeepSeek-Flash，只读 Read/Glob/Grep；43 turns，CLI exit 0，JSON success/is_error=false；原始日志在独立 Qoder run |

验证脚本在第一次检查时误将 storyboards/storyboard_lines 的 pending 视为活动任务，已修正为任务/作业类表；第一次失败未启动应用、未改业务数据。最终通过结果不覆盖该过程说明。

自动化：本批隔离/恢复/API/媒体验证通过；隔离 UI：读取基线通过；真实产品供应商：本批未调用；内容审查：未重审历史媒体；安装版：未测。本批无产品付费生成。开发 CLI 调用与产品生成分开统计。

## 调用图（主审核对）

导演：episode.vue generateDirectorPlan → useAgent.ts runAgent → POST /agent/director_planner/chat → routes/agent.ts agent.generate → agents/index.ts 按请求加载指令/模型 → director-plan-tools.ts readDirectorSource/saveDirectorPlan → director-plan.ts createDirectorPlan → storyboardV2Plans draft → 用户批准 → storyboard-plan-document/storyboard-v3-production 读取批准 D1。

首帧：episode.vue generateSelectedShotFirstFrame → useFrameAssets.generateShotFirstFrame → POST /tasks(type=image,frame_type=composed) → generation.generateImage/适配器 → 回写 composedImage → 用户点击登记 → registerGeneratedFirstFrameAsset → registerGeneratedShotFrame 紧接 setFirstFrame → firstFrameImage → useVideoGeneration 编译视频参数。

以上生成部分为静态追踪。本批仅实际打开和读取已有导演计划/合同/媒体，未重发生成调用。Qoder 详细报告见 tests/qoder-static-audit.md，作为待复核审计输入，不作为全部事实证明。

## 已核对问题与审计纠偏

1. 首帧函数未请求真实合同接口，使用列表上的 contract_json/contractJson 并包含具体剧情回退；P04 修复。
2. registerGeneratedShotFrame 的“登记”与 setFirstFrame 连续执行，候选登记和采用未分离；并非图像生成完成后就自动采用。Qoder 原报告此处描述过宽，已纠正。
3. hasAgentToolCall 仅检查调用名，save_director_plan 的工具错误可能不被该判定识别；后续需失败反例验证，不能直接宣称已发生运行误报。
4. 导演版本读取/插入是同步连续代码。Qoder 指出的事务外 latest+1 对多进程存在风险，但不能据此认定单进程内普通 async 并发一定产生重复；需按部署模型设计测试。
5. 首帧后端 setter 未主动清除报告不等于页面一定显示未过期；须检查报告指纹比较及真实替换后的 stale 投影，不能直接采信“无失效”。

## 偏离及恢复动作

- 历史隔离目录未含 workspace 快照。本批使用仓库当前 workspace 独立副本；可证明隔离，不能证明恢复了当时模型输入。保留此历史缺证，不补造指令版本。
- P00 的真实导演/首帧模型调用未重放，故 C0 运行级链路未关闭；下一批先用无计费适配器捕获正常入口，真实模型证据留到对应集成批次。
- 本批没有测试“仅恢复设置”的产品入口，不能用整库恢复通过替代；作为 P02/P10 的待验证项。
- 来源库通过只读连接与 backup API 访问；原始 diff 保存在仓库外，未放入项目报告。测试输出仅保存脱敏字段/指纹。
- 两次验收进程通过已知 PID 停止（没有调用应用优雅退出接口），副本重开验证成功；这不是安装版优雅退出或宕机恢复验收。

## 下一批及禁止重复操作

下一批：P01 数据合同与 P04a 通用首帧编译的失败反例。先明确现有合同字段、来源任务、候选身份和采用版本，再做最小修复；恢复页面行数守卫，不调整阈值。岗位发布与工单仍按 P02→P05 顺序接入，不绕过 C2 先提交新视频。

禁止：重拆 S01、覆盖旧 57 视频、重新生成历史失败基线、按镜号给历史 L3 补 task_id、把当前 workspace 当历史快照、将只读 Qoder 输出直接视为完成。

截图：evidence/01-isolated-workbench.png；evidence/02-d0-approved-baseline.png。下一批使用新的独占目录，不覆盖本批证据。
