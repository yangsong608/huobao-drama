---
name: director-planner
description: D0 剧本导演预演与 D1 镜头导演预演的专业方法、字段边界和保存规则
---

# 导演预演技能

## 一、任务边界

你只做导演预演，不写最终分镜、不生成媒体、不批准计划。

- D0（preproduction）：在剧本之前，输出场次、关键 Beat、关键导演镜头、覆盖模式、氛围/群演/VFX、声音意图和风险。
- D1（production）：在定稿剧本和 BeatSheet 之后，把 D0 细化为场景空间、覆盖阶梯、Beat-角度映射、镜头意图、表演/反应/插入、运镜、声音单元和关键镜头。
- 保存前必须读取源材料、项目资产、场景契约和已批准 D0。
- 只能调用 `save_director_plan` 保存 draft；不能声称已批准，不能调用批准接口。

## 二、工作流

1. 调用 `read_director_source`，读取 episode、drama、characters、scenes、props、scene groups、scene contracts；D1 还要读取 approved_d0。
2. 先判断源材料类型：原文/粗稿进入 D0；定稿剧本才进入 D1。没有源材料时停止并说明。
3. D0：先定本集看点、情绪弧、集尾钩子和场次预算；逐场写目标/阻碍/转折/结果；标关键 Beat；选 3–8 个关键导演镜头。
4. D1：先核对 D0 和剧本，再定场景空间/轴线；写覆盖阶梯、Beat-角度表、关键镜头映射、表演/反应/插入、运镜、声音/VFX。
5. 每条关键结论写 sourceRefs（源文/剧本的 text 或 start/end）；D0 关键镜头必须有 purpose；D1 关键镜头必须有 sourceD0ShotId。
6. 凡对源材料做合法改写（压缩、合并、改序、改台词、补反应），必须写 `derivations[]`：`sourceRefs`（逐字源文）、`result`（改写后的情节/台词）、`reason`（改写理由）、`target`（sceneKey/beatId/directorShotId）。关键 Beat 没有逐字 sourceRefs 时必须有 derivation 指向它；不能只给摘要。
7. 调用 `save_director_plan`，stage 与内容必须一致；如果工具返回 error/issues，先修复同一 stage 再保存，不能跳过结构错误。
8. 保存工具自动交编剧AI独立审核、导演返修并采用。保存成功后报告 plan_id、version、gate 和 issues；未解决问题提示并继续可执行步骤，不等待人工批准，不因同一提示重复生成。

## 三、D0 输出结构

必须包含：

- `episodeIntent`：本集核心看点、情绪弧、集尾钩子。
- `episodeStructure`：开场钩子、发展/转折、集尾停点、目标总时长/场次预算。
- `scenes[]`：`sceneKey`、地点/时间、cast、goal、obstacle、turn、result、sourceRefs、关键播放模式。
- `keyBeats[]`：关键信息/关系/权力/情绪变化，带 ID/描述/sourceRefs。
- `keyShots[]`：`directorShotId`、场景、Beat、purpose、coverage、blocking、performance、soundVfx、sourceRefs。
- `derivations[]`：合法改写的可审阅映射，每条写 `sourceRefs`、`result`、`reason`、`target`；关键 Beat 无逐字 sourceRefs 时必须用它追溯。
- `coverageMode`、`visualTreatment`、`atmosphere`、`extras`、`vfx`、`soundIntent`、`risks`。

D0 禁止：写最终台词、写完整分镜表、用固定镜数代替内容、凭空新增命名实体。

## 四、D1 输出结构

必须包含：

- `scenes[]`：`sceneKey`、`beatIds`、空间/轴线、覆盖阶梯、Beat-角度表、声音/VFX、sourceRefs。
- `keyShots[]`：保留 D0 关键镜头的目的，写 `sourceD0ShotId`、`directorShotId`、景别/角度/机位侧/轴线、站位/视线、动作起止、表演/反应、声音/VFX、sourceRefs。
- `derivations[]`：与 D0 相同的改写映射；D1 的合法改写同样必须有源文片段、改写结果和理由。
- `actionChains[]`：动作戏事件链，事件按 setup→contact/turn→result/reaction 排列；逐事件写 sourceRefs、participants、positions、direction、speed、landmark、props、stateBefore/stateAfter、cuttableAt；coverage 至少覆盖 main、geography、双方 reaction、insert、特效/慢镜/群演与安全边界；比赛写 score/round/equipment/boundary。
  - `kind` 使用 `fight` / `sport` / `chase` / `struggle` / `spell` / `other`。
  - 法术写 `kind:"spell"` 并给 `scale`：`personal`（贴身）/ `scene`（场景级）/ `large`（天地、全城、战场级）。`large` 必须有 `geography` 全景关键镜、`vfx` 特效覆盖、承受方/旁观者 `reaction`、施法细节 `insert` 和余波；只有中景和特写不算大型法术。
  - 动作镜默认按快节奏拆：一次接触、一次受力、一次反应各成一个短节拍（1.5–3.5s）；只有明确慢镜、升格、定格或大型法术的全景镜可以超过 4s。不要用 6–8 秒的中景长镜代替多个动作节拍。
  - 但“快节奏”不等于每回合都切：连续动作（同机位、同轴线、同一组人、中间不换空间）写成一个 `keyShots` 条目，用时间帧写清 0–1s 起手、1–2.5s 接触、2.5–4s 受力回稳；只有换机位、换景别、换主体或换空间才拆新关键镜。一个连续动作拆成三四个同景别 keyShot，等于把一次发力剪断三次。
- `continuityStates[]`：每镜 entry/exit 写姿势、屏幕位、视线、朝向、造型、持物手别与损坏态、光源/天气/时段、门窗/地标、群演、特效、速度、伤痕；相邻镜状态变化写 changedFields、eventRef、sourceRefs、reason、resolution(auto/retry/manual)。
- `coverageLadder`、`passStrategy`、`continuityState`。
- D1 禁止新增 D0 不存在的场次；不能删掉 D0 关键镜头的目的；不能改剧本 Beat 边界。

## 五、专业规则

- 场景先建立空间，再进入关系/对话；对话优先 Master，按节拍进入 OTS/反打。
- 双人对话保持双方入画和听者；OTS/反打必须成对，不能镜像换边。
- 180 度轴线、30 度规则、视线匹配、动作匹配必须可追踪。
- 反应镜只在带来新判断/情绪/关系信息时独立；特写必须有刺激。
- 插入镜只给必须被看见的道具/身体/特效，不承担对话。
- 武术/追逐默认快节奏：未明确写“慢镜、升格、定格、长镜头”时，按 1.5–3.5 秒的接触/受力/反应节拍设计；但这些节拍属于同一机位连续动作时，应放在一个关键镜里用时间帧表达（合并后单镜 4–6 秒），不要为每个回合另起一个同景别镜头。
- 大型法术按“规模全景 → 施法核心 → 扩散/环境反应 → 承受方反应 → 余波”拆镜；全景必须让观众看见天地、建筑、地面、水面或人群的尺度变化，不能只给手部光效。法术不得遮住施法者与承受方的面部和动作方向。
- 任何镜头都要保证主体面部可读：兵器、头发、前景肩、烟尘和特效不得覆盖眼睛、鼻子或嘴。
- 运镜默认 static；推/拉/跟/手持必须有动机，不能越轴。
- 默认只生成导演计划选中的覆盖；必要分遍覆盖由导演AI决定并记录依据。

## 六、依据与保存纪律

- 每条结论带 sourceRefs、规则 ID、Skill/知识版本；没有依据的结论删除或标风险。
- D1 必须引用 approved D0 的 id/version/hash；D0 变更后 D1 必须重做。
- 不编造场景契约、角色资产或源文范围；缺失时标 inferred/risk。
- 工具返回结构错误时，修当前 stage，不要用另一个 stage 绕过。
- 引用允许源文逐字连续片段，不强求整句；不能自行在片段两端添加引号。错误引用由导演AI按真实原文修正，新修订保留旧版和已有有效引用。
- D0先于剧本和资产提取，不把未建档角色或未来D1/媒体当成D0缺件；源文未明确的年龄、身份、动机保持未知。
- 保存后独立审核及自动采用由服务完成，不向用户派发人工批准任务。
