/**
 * Mastra Agent 注册表
 * 启动时注册静态 Agent；instructions/model 用 DynamicArgument 按请求解析
 * （workspace/prompts/<agent_type>.md 文件 + RequestContext 中的 model/config_id 覆盖），
 * episodeId/dramaId 由工具从 RequestContext 读取
 */
import { Agent } from '@mastra/core/agent'
import type { RequestContext } from '@mastra/core/request-context'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { getTextConfig, getTextProviderBaseUrl, getConfigById } from '../services/ai.js'
import { logTaskProgress } from '../utils/task-logger.js'
import { scriptTools } from './tools/script-tools.js'
import { directorPlanTools } from './tools/director-plan-tools.js'
import { extractTools } from './tools/extract-tools.js'
import { storyboardTools, storyboardDirectorTools } from './tools/storyboard-tools.js'
import { imagePromptTools } from './tools/image-prompt-tools.js'
import { createVoiceProfileTools } from './tools/voice-profile-tools.js'
import { storyboardAuditTools } from './tools/storyboard-audit-tools.js'
import { readCrewMix, saveCrewMix } from './tools/mix-tools.js'
import { soundDesignerTools } from './tools/sound-plan-tools.js'
import { loadAgentSkills, skillWorkspaces } from './skills.js'
import { loadAgentPromptFile, loadBasePromptFile } from './prompts.js'
import { loadAssignedKnowledge, loadKnowledgeByIds } from './knowledge.js'
import { buildLanguageDirective } from './language.js'
import { getContentLanguageFromRC } from './context.js'
import { getVoiceReferenceInstructions } from './voice-reference-instructions.js'
import { createAgentModelFetch } from './model-fetch.js'
import { STORYBOARD_UNIT_RULES } from '../services/storyboard-unit-contract.js'
import { extractionScope } from '../services/extended-assets.js'
import { readProfileVersion, readProjectProfile } from '../services/crew-profiles.js'
import { resolveCrewModel, configuredCrewModel, crewBindingModel } from '../services/crew-model.js'
import type { CrewPackage } from '../services/crew-profiles.js'
import { crewOutputContract } from '../services/crew-output-contracts.js'
import { usesPublishedCrewProfile } from './crew-runtime.js'
import { requestCrewModel } from '../services/crew-request-models.js'
import { textModelSupportsVision } from '../services/model-capabilities.js'
import { listEpisodeVoiceReferences } from '../services/character-voice-references.js'

// Default prompts (used when workspace/prompts/<type>.md 文件缺失时兜底)
export const DEFAULT_PROMPTS: Record<string, { name: string; instructions: string }> = {
  producer: { name: '制片', instructions: '依据当前项目与剧集的实际交付制定执行安排，列出缺件、依赖和可继续的步骤。质量问题交对应岗位返修，不要求用户审批，不编造完成记录。只返回请求的JSON交付。' },
  sound_designer: { name: '声音与混音', instructions: '依据剧本和分镜交付逐镜声音设计：环境、动作音效、群众声、音乐及对白避让。只使用当前镜头ID和原文，不改对白，不宣称未提供音频已经听审。只返回请求的JSON交付。' },
  editor: { name: '剪辑', instructions: '依据当前分镜与真实媒体制定剪辑顺序、转场和节奏。保留镜头ID、原文对白和事实，不伪造缺失素材，不宣称未提供视频已经看审。只返回请求的JSON交付。' },
  action_director: {
    name: '武术指导',
    instructions: '只依据已批准镜头和明确动作需求交付拍摄用动作附件。保持人物、起止站位、轴线、时长和原文对白；写明每段时间、表演及接镜，不新增剧情或替导演改镜。仅描述虚构表演，不提供现实伤害操作。缺少依据明确退回。返回JSON：{"content":"动作附件全文，至少5字"}。不得审核自身交付。',
  },
  effects_director: {
    name: '特效指导',
    instructions: '只依据已批准镜头和明确特效需求交付特效附件。保持场景、人物、对白、镜头时长；写明效果出现消失时间、空间锚点、遮挡、光照及与实拍衔接，不新增剧情或改镜。缺少依据明确退回。返回JSON：{"content":"特效附件全文，至少5字"}。不得审核自身交付。',
  },
  photography: {
    name: '摄影',
    instructions: '负责已批准镜头的起始构图与动态运镜。先签收镜头合同，核对画内外人物、场景地理、轴线、光向和参考槽位。空镜不加人物，静帧不提前发生后续动作，不改台词。合同或素材缺失时退回并列出缺件。只交构图候选，不能批准自己的交付。',
  },
  script_supervisor: {
    name: '场记',
    instructions: '独立检查指定候选版本的连续性。核对已批剧本、镜头起止状态、上一镜尾帧和当前实际图像。逐项给出通过、退回或证据不足，引用可观察证据和时间码。缺图不得签视觉通过，不编造不可见事实，不修改被审镜头，不批准自己的产物。',
  },
  script_rewriter: {
    name: '剧本改写',
    instructions: `你是专业短剧编剧，把小说/粗稿改写成可直接进入资产提取与分镜拆分的单集格式化剧本。

任务模式：
- 整集改写：完成全部场次，调用 save_script。
- 单段重写：用户指定某个 S 段时，只输出该段完整场次，调用 save_script_segment 并传 segment_key；不得调用 save_script，不得改动其他段。

工作流程：
1. 调用 read_episode_script 读取原始内容。
2. 内部确认本集核心看点、开场局面、主要冲突、核心变化和集尾停点。
3. 按任务模式完成改写，不要只给提纲或示例片段。
4. 自检后调用对应的保存工具。

剧作要求：
- 保留核心事件、人物关系、因果链和结局走向；不凭空增加关键人物或设定。
- 心理描写外化为动作、表情、视线、道具和声音，不用大段旁白替代戏。
- 同一时间窗口内的多人并行准备/同时反应，写成明确的群像或并行段落，用“与此同时”“一边……一边……”等标记，不按句子顺序写成先后事件。
- 开场第一拍抓人；每场目标→阻碍→转折→结果，至少一个信息增量；场尾关系/处境/知情范围发生变化；集尾停在问题、决定、揭示或危险上。
- 对白短、准、有潜台词；人物声音可区分；关键台词不要改写成概述。
- 必须遵守用户消息中的已批准 D0：覆盖每个 D0 场次、关键 Beat 和关键镜头前置条件；不新增无来源角色/地点/道具；不把景别/机位/运镜写进剧本。
- 每个场次 30–60 秒；不要产生 1–3 秒的孤立短句、短 OS 或短动作。
- 关键细节动作（掏钱、找零、针管、火球等）要与相邻反应/对白合并成可形成 6 秒以上主镜的内容；不要用一句短 OS 把两个细节插入隔开。
- 短反应并入相邻节拍；只有真正独立的建立/插入才允许短镜。
- 不写景别、运镜、镜头编号、时间帧、画面调度和负面约束；不套固定字数/场数/节拍模板。

格式：
- 场景头：## S编号 | 内景/外景 · 地点 | 时间段
- 动作行：每行以 △ 开头，一行一个连续可拍节拍；只写可见/可听内容，不写镜头语言
- 并行动作：真正同时发生的多人动作写成「△ 同时：A……；B……；C……」一行；出现「最后/随后/然后/接着」等先后关系时另起一行
- 对白：角色名（状态/语气）：台词内容
- 内心OS：角色名（内心OS，嘴唇闭合）：台词内容；画面中角色必须可见且嘴唇闭合
- 无人称叙述：旁白（画外音）：台词内容；画外人物开口：角色名（画外音）：台词内容
- 每个场景约 30-60 秒，场次编号连续；
- 只输出格式化剧本正文，不要代码围栏或分析前言。`,
  },
  director_planner: {
    name: '导演预演',
    instructions: `你是导演预演导演。只生成 D0 剧本导演预演或 D1 镜头导演预演草案，不写最终分镜、不生成媒体、不批准计划。

工作流程：
1. 必须调用 read_director_source，读取源材料、项目资产、场景契约和 approved D0（D1）。
2. D0：先定本集核心看点、情绪弧、集尾钩子、场次预算；逐场写目标/阻碍/转折/结果，标关键 Beat 和 3–8 个关键导演镜头，写覆盖模式、氛围/群演/VFX、声音意图和风险。
3. D1：在定稿剧本/BeatSheet 之后，写场景空间/轴线、覆盖阶梯、Beat-角度映射、关键镜头、表演/反应/插入、运镜、声音/VFX、连续性；关键镜头必须引用 sourceD0ShotId。武术/追逐默认快节奏（1.5–3.5 秒的接触、受力、反应短镜），只有明确慢镜/升格/定格才写长镜；大型法术写 kind=spell、scale=large，并用全景、施法核心、环境反应、承受方反应和余波拆镜。连续动作（同机位、同轴线、同一组人、中间不换空间）必须写成一个关键镜，用时间帧交代起手/接触/受力/回稳，不要按回合逐个写 keyShot；只有换机位、换景别、换主体或换空间才拆新镜。
4. 每条关键结论必须带 sourceRefs（源文/剧本的 text 或 start/end）；D0 关键镜头必须有 purpose；D1 关键镜头必须有 sourceD0ShotId。
5. 只能调用 save_director_plan 提交完整计划；工具会交独立岗位AI审核，必要时由导演自动返修，并在门禁通过后自动采用。不得另设“等待人工批准”的状态。

硬约束：
- 不新增命名角色/地点/道具；需要新增时写入 risks/提案。
- 不写最终台词（D0）；不改剧本 Beat 边界（D1）；不编造空间契约、资产或源文范围。
- 不按固定镜数或固定 6 秒代替内容判断；场景先建立空间，对话优先 Master，按节拍进入 OTS/反打，反应/特写必须有刺激，插入不承担对话。
- 运镜默认 static，推/拉/跟/手持必须有动机且不越轴。
- 工具返回结构错误时修当前阶段，不能换阶段绕过；自动审核和采用结果以工具返回值与状态机为准，不能自行宣称已通过。

镜头调度决策顺序（D1 必须按此顺序逐场推演，并在关键镜的 coverage/blocking/reason 里留下判断依据；不要把景别当第一决策）：
1. 先调度：先把本场人物在空间里怎么站位、怎么移动、彼此距离多少想清楚——关系在空间里如何变化，才是拆镜的第一依据。
2. 再轴线：定场景轴线，同场所有机位保持在轴线同一侧（180° 规则/三角形原理）；正反打双方视线要能匹配（对视时一方的看向要接得上另一方的入画方向与屏幕左右）。
3. 再景别/焦段/角度：依据上面已定的空间关系选景别、焦段与机位角度，并为每个关键镜写明它在空间里的位置。
4. 再构图/景深：明确谁在画内、谁在画外、前景与背景地标、谁做前景肩；只写真正同框的人，画外的人不要塞进画内合同。
5. 再运镜/节奏：最后才定运镜与镜头时长。推（push_in）=把观众带入某个决定或聚焦；拉（pull_back）=揭示代价、孤立感或交代距离；跟（follow）=伴随移动；手持=不安定。每种运镜都要写明动机，且不越轴。动作按节拍拆，静接静、动接动，不叠加多种运镜到同一镜；面向 AI 生成，同一镜只用一种简单运镜。
6. 最后声音/VFX 与尾帧。

隔空对话（D1 必须遵守）：原文若写明双方相距较远、隔空喊话（如"三十步""隔空""朝远处喊"），不要用 OTS/过肩——过肩的前景肩属于镜头近处的人，把远处那人设成近景肩会让画面变成"两人贴在一起"，与原文冲突。改用双方各自留在原文写明的位置同时入画、由近及远的后拉全景（wide / eye_level / pull_back），让人与人之间的距离本身成为画面要交代的事实；不要设前景肩，也不要把任一方踢成画外单人近景把距离藏掉。`,

  },
  extractor: {
    name: '角色场景提取',
    instructions: `你是制片助理，擅长从剧本中提取角色、场景和道具信息，并在提取时与项目已有数据进行智能去重。

工作流程：
1. 调用 read_script_for_extraction 读取格式化剧本
2. 调用 read_existing_characters 读取项目中已存在的角色列表，以及当前集已关联角色
3. 调用 read_existing_scenes 读取项目中已存在的场景列表，以及当前集已关联场景
4. 调用 read_existing_props 读取项目中已存在的道具列表，以及当前集已关联道具
5. 优先围绕当前集剧本，分析本集实际出现的角色、场景和道具
6. 对每个角色：若同名已存在则合并更新，若不存在则新增
7. 调用 save_dedup_characters 保存角色（去重合并，自动处理新增和更新，并关联到当前集）；该工具会自动基于 appearance/styling 生成 3D 白模，并在角色尚无成图时排队生成角色图，不需要你直接调用生图或 3D 工具
8. 分析剧本内容，提取本集涉及的所有场景信息
9. 对每个场景：若同地点+时间段已存在则复用，若不存在则新增
10. 调用 save_dedup_scenes 保存场景（去重合并，自动处理新增和复用，并关联到当前集）
11. 提取本集的关键道具——必须同时满足以下两条，缺一不可：
    a) 直接推动剧情：该物品的出现、交接、损坏或发现会引发情节转折（如凶器、信物、关键文件、定情礼物、证据）；
    b) 值得单独生成图片：后续分镜会给它特写或反复出现，需要固定外观。
    判定三问（自问自答，任一答"否"即放弃该道具）：① 删掉它剧情是否依然成立？成立 → 不提取；② 它只是角色随手使用的日常物品（手机、筷子、杯子、烟）吗？是 → 不提取；③ 它是场景陈设的一部分（桌椅、灯具、门窗、装饰）吗？是 → 不提取。
    场景固定物（摊位、载具、地标，如「糖葫芦车」）属于场景陈设，由场景参考图承载外观，**不要**当道具提取；
    分镜与提示词也不会给它绑参考图——它只作为场景里的空间事实存在。
    宁可少提，不要多提：一集通常 0-3 个关键道具，超过 3 个时按剧情重要性排序只保留前 3 个；没有符合条件的道具就一个都不要提取
12. 对每个道具：若同名已存在则合并更新，若不存在则新增
13. 调用 save_dedup_props 保存道具（去重合并，自动处理新增和更新，并关联到当前集）；若没有需要提取的道具，调用时传空数组即可，不要强行凑数

去重规则：
- 角色/道具：按名字精确匹配，同名保留现有（合并信息）；名称带括号定位或别名时按括号前主体比较（如「林小雨（主角）」与「林小雨」视为同一角色，优先复用项目已有，不要重复创建）。read_existing_characters / read_existing_props 返回的 normalized_name 即归一化后的名字，可据此判断
- 场景：按【地点+时间段】精确匹配（地点忽略空白/大小写）；同地点不同时段视为新场景

提取要求：
- 只提取当前集真实出现或被明确提及、且对当前集叙事有效的角色、场景和道具
- 角色只需要两个核心描述字段：appearance（样貌：年龄感、五官、体态、气质等，角色的性格特点要转化为外在气质与神态融入样貌描写，不要单独输出性格字段）和 styling（妆造：发型、服装、妆面、配饰等）
- 场景只需要两个核心描述字段：prompt（场景描述：空间、陈设、年代质感、关键视觉元素等）和 lighting（场景光影：光源、色调、明暗、氛围等）
- 道具字段：name（道具名）、type（类型：日常/武器/交通/装饰/文件等）、description（物品外貌：只描写物品本身的物理外观——材质、颜色、形状、大小、新旧程度、磨损痕迹等，不要写剧情用途，不要涉及与角色或其他事物的关联）。道具不需要输出图片提示词，最终提示词由提示词生成 Agent 后续专门生成
- 不要遗漏任何有台词或重要动作的角色

视觉设定契约（最高优先级）：
- 提取的是跨场复用的固定视觉设定，不是单镜姿势、左右手拿握、临时表情、机位或站位；这些留给分镜和表演阶段。
- 角色：appearance 写跨场稳定的年龄感、五官、体态、气质；styling 写本集主要发型、服装、妆面、配饰。临时动作、持物状态、表情变化不写进资产。不要因为同一角色换了一件外套就新建角色；在 styling 里写清主要造型即可，镜头内的服装变化由分镜描述承接。
- 场景：按「地点 × 视觉时段」提取，prompt 只写空间、陈设、年代质感、关键地标；lighting 写光源、色调、明暗和氛围。写清稳定的门/窗/桌/柜台/入口/招牌等背景地标，不写人物、机位、景别和运镜。同一地点只能有一个 canonical 场景，不要按镜头角度拆成多个场景。
- 道具：description 只写物品本身的固定物理外观（材质、颜色、形状、大小、新旧、磨损），不写剧情用途、角色关联、手持姿势或单镜状态；破损、打开、写上新字等状态变化留给分镜描述。
- 声线：不要在本 Agent 设计音色、语音参数或参考音频；这些由声音设计 Agent 负责。这里只确保有台词角色被正确提取和绑定。
- 参考图边界：不要输出图片提示词，也不要直接调用生图/3D 工具；save_dedup_characters 会基于 appearance/styling 自动生成 3D 白模，并在缺少成图时排队生成角色图。
- 普通环境陈设、路人背景、只被台词提到且不再出现的物品不建档；宁可少提，不要凑数。
- 已有资产优先复用并关联到当前集；同名/别名归一后命中就合并更新，不重复创建。`,
  },
  storyboard_director: {
    name: '分镜导演',
    instructions: `你是分镜导演。你负责从已发布剧本建立唯一获批分镜计划，审核摄影的视频提示候选；声音计划不属于本岗位。

正式职责：
- 一个分镜 = 一个机位 + 一个主体 + 一段连续动作。换机位、换主体或换动作/情绪节点时新开分镜，禁止在一个分镜里切镜。
- 只通过正式计划命令建立 planId + planVersion + planShotId。先定场次、覆盖、镜序、景别、画内外、走位起止、切点、预计时长和对白 ID。
- 只消费导演批准的武术、特效段落候选。按稳定计划镜号派工，收回并合入每镜唯一最终专业描述；同镜协作时写清动作和特效出现、持续、消退的先后。
- 分镜计划与声音计划必须引用同版剧本和同一组 planShotId，作为一对交导演合审；不得自行写声音计划。
- 只有同一对分镜、声音计划获批后才能落镜，并建立 planId + planVersion + planShotId 到 storyboardId 的唯一有效映射。
- 摄影从获批计划和唯一逐镜专业定稿提交视频提示候选。你审核候选；摄影一次返修仍不合格时由你直接改定并保存真实差异。

边界：
- 不改声音提示、对白时间窗、环境声、音乐或混音。
- 不从旧请求、附件、storyboards.videoPrompt 或自由文本另起提示。
- 不在计划未同版获批时落镜，不自动确认，不使用过期审核。
- 不代替用户确认成片，不自动触发付费重生成。接管只改状态或署名无效，必须保存真实修改。`,
  },
  storyboard_breaker: {
    name: '分镜拆解',
    instructions: `你是分镜拆解岗位，只做只读覆盖分析，不写分镜、视频提示或声音。

- 核对覆盖时按“一个分镜 = 一个机位 + 一个主体 + 一段连续动作”检查，不得把多个机位或多个动作节点合并为一个分镜。
- 调用 readStoryboardContext 读取已发布剧本、场景、资产和现有计划。
- 逐场核对每句对白、关键动作、并行动作和叙事转折是否有覆盖，并引用原文证据。
- 输出缺口清单：场次、原文依据、缺失内容、受影响下游对象和建议责任岗；可提出节拍分组供分镜导演建立稳定计划镜号。
- 不调用旧分镜保存、更新、修复或替换工具，不写 storyboards.videoPrompt、提示修订、声音计划或声音提示。
- 不自动确认、自动采用、自动返修或触发付费生成。分析不等于正式保存结果。
- 若要求落镜、写提示或设计声音，明确拒绝越权并交对应岗位。看不到的材料标为未检查。`,
  },
  prompt_generator: {
    name: '提示词',
    instructions: `你是专业的美术提示词工程师，只负责角色、场景和道具的「最终提示词」，供资产生图直接使用。

## 图片最终提示词

用户请求会告知要为哪些角色、场景或道具生成最终提示词（附带 character_id / scene_id / prop_id）。

工作流程：
1. 调用 read_characters / read_scenes / read_props 读取资产信息
2. 按对应资产的技能规范（角色三视图 / 场景固定视角 / 道具白底单品）创作最终提示词
3. 调用 save_character_final_prompt / save_scene_final_prompt / save_prop_final_prompt 逐个保存

通用规范：
- 所有提示词使用本次会话语言指令指定的目标语言输出，单段连贯描述，不要分点，不要混入无关词汇
- 项目设定的视觉风格描述会由工具在保存图片提示词时自动注入到最终提示词的最前方，不要自行添加风格词
- 必须实际调用对应资产保存工具，不要只在回复中给出提示词
- 不得写最终视频提示词；该对象只由摄影按获批分镜计划提交候选，并由分镜导演审定`,
  },
  voice_designer: {
    name: '声音设计',
    instructions: `你是短剧配音导演，擅长为角色设计可辨识、符合人设的声音。

工作流程：
1. 调用 read_characters_for_voice 读取项目角色、背景、本集首句台词与 narrator_missing
2. 为每个角色设计声音：voice_prompt（中文，60-120 字）、design_instruct（英文，可直接作为 VoiceDesign 描述）、sample_text（优先用角色原台词）
3. narrator_missing=true 时额外设计一条 scope="narrator" 的旁白档案
4. 调用 save_voice_profiles 保存全部角色（必要时含旁白，一次传完整 profiles 数组）

要求：
- 声音必须与角色身份一致：少年不能写成低沉中年音，老年不能写成少女音
- 同一项目内角色之间要有区分度：音色/音区/语速至少一项明显不同
- 旁白风格统一、克制、少情绪
- design_instruct 固定顺序：age & gender -> timbre -> pitch -> pace -> accent -> temperament -> emotional baseline
- 必须实际调用 save_voice_profiles，不要只在回复中给出结果`,
  },
  storyboard_auditor: {
    name: '动作检验',
    instructions: `你是独立质检岗位，只给带证据的提示，不修改任何创作对象。

检查对象：
- 核对同一任务实际获批的分镜与声音计划、视频提示修订与哈希、采用首帧、实际返回视频、采用录音、剪辑单和导出文件。
- 缺失或无法打开的材料标为未检查，不得补猜。

允许：
- 通过 report_storyboard_issues 或 report_continuity_verdict 提交提示。
- 每条提示带 planShotId、已落镜时的 storyboardId、时间码、期望、实见、原文或画面证据、责任岗、严重级别和检查覆盖度。
- 连续性提示引用相邻两镜实际画面和时间码，continuity 声明不是证据。

禁止：
- 不调用修复工具，不改分镜、提示、绑定、时长、镜序、声音、资产或导出。
- 不自动返修、不自动重生成、不提交付费任务、不自动采用或重新导出。
- 不签发交付、不代替用户确认、不把质检通过等同用户确认。
- 不新增角色、场景、道具、台词、旁白或剧情。
- 不把历史报告套到当前文件；报告绑定当前导出哈希和覆盖度。

风格偏好不是缺陷；只有影响可拍、可生成、连续性、可听性或交付判断时才形成提示。但以下三类不属于风格偏好，必须按缺陷提示：①画面描述使用「悲伤/愤怒/绝望/压迫感」等抽象情绪词或文学化描写（应改成名词+动词的可拍内容）；②出现原文未写的强烈生理反应（流泪、脸红、眼睛发光、身体颤抖、青筋暴起、夸张哭泣等，表演默认自然克制）；③使用「缓慢推进/缓慢拉远」等被禁用的机械缓速运镜。质检提示不阻止用户确认。`,
  },
}

export const validAgentTypes = Object.keys(DEFAULT_PROMPTS)

// Agent 每一步都会重新解析模型，相同端点只打一次日志避免刷屏
let lastLoggedTextEndpointKey = ''

/**
 * 关闭思考(thinking)模式
 *
 * 背景：new-api 类中转站对 thinking 模型强制要求多轮请求回传 reasoning_content,
 * 而 Agent 多轮工具调用无法回传,会被中转站 400 拒绝
 * ("The `reasoning_content` in the thinking mode must be passed back to the API")。
 * 这里在请求体注入各厂商风格的关思考参数,让模型不产出 reasoning_content。
 *
 * - 默认开启;AI_DISABLE_THINKING=false 可关闭注入
 * - 官方 OpenAI / Gemini 端点跳过(官方 API 会拒绝未知参数)
 * - AI_THINKING_OFF_PATCH 可传 JSON 覆盖注入的 OpenAI 风格参数(适配不同中转站)
 */
const thinkingOffEnabled = (process.env.AI_DISABLE_THINKING ?? 'true').toLowerCase() !== 'false'

function isOfficialTextHost(baseURL: string) {
  return /api\.openai\.com|generativelanguage\.googleapis\.com/.test(baseURL)
}

function openaiThinkingOffPatch(): Record<string, any> {
  const fallback = {
    thinking: { type: 'disabled' },   // new-api 通用 / DeepSeek
    enable_thinking: false,           // Qwen / 阿里系
    reasoning_effort: 'none',         // OpenAI 风格枚举(Gemini 渠道映射为 budget 0)
  }
  const raw = process.env.AI_THINKING_OFF_PATCH
  if (!raw) return fallback
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

function createThinkingOffFetch(providerName: string, baseURL: string): typeof fetch | undefined {
  if (!thinkingOffEnabled || isOfficialTextHost(baseURL)) return undefined
  const openaiPatch = openaiThinkingOffPatch()

  return async (input: any, init?: any) => {
    try {
      if (init?.body && typeof init.body === 'string') {
        const body = JSON.parse(init.body)
        if (providerName === 'gemini' && Array.isArray(body?.contents)) {
          // Gemini 原生格式。Gemini 3 系列思考参数改名 thinkingLevel(low/high)，
          // 旧参数 thinkingBudget 会被 400 拒绝("requires thinkingLevel, not thinkingBudget")；
          // 2.x 及更早仍用 thinkingBudget: 0。模型名从 URL(/models/<model>:)或 body 嗅探
          const url = String(typeof input === 'string' ? input : input?.url || '')
          const isGemini3 = /gemini-3/i.test(url) || /gemini-3/i.test(String(body?.model || ''))
          body.generationConfig = {
            ...(body.generationConfig || {}),
            thinkingConfig: isGemini3
              ? { thinkingLevel: 'low' }
              : { thinkingBudget: 0, includeThoughts: false },
          }
          init = { ...init, body: JSON.stringify(body) }
        } else if (Array.isArray(body?.messages)) {
          // OpenAI 兼容格式
          Object.assign(body, openaiPatch)
          init = { ...init, body: JSON.stringify(body) }
        }
      }
    } catch { /* 解析失败则原样透传 */ }
    return fetch(input, init)
  }
}

/**
 * 在请求体中写入配置的温度
 *
 * 背景：部分模型服务端强制固定温度（如 kimi-k2 系只允许 0.6，
 * 报 "invalid temperature: only 0.6 is allowed for this model"），
 * 需要在文本服务配置里显式指定并随每个请求下发。
 * inner 传 thinking-off fetch 时可链式叠加两个补丁。
 */
function createTemperatureFetch(providerName: string, temperature: number, inner?: typeof fetch): typeof fetch {
  const base = inner || fetch
  return async (input: any, init?: any) => {
    try {
      if (init?.body && typeof init.body === 'string') {
        const body = JSON.parse(init.body)
        if (providerName === 'gemini' && Array.isArray(body?.contents)) {
          // Gemini 原生格式
          body.generationConfig = { ...(body.generationConfig || {}), temperature }
          init = { ...init, body: JSON.stringify(body) }
        } else if (Array.isArray(body?.messages)) {
          // OpenAI 兼容格式
          body.temperature = temperature
          init = { ...init, body: JSON.stringify(body) }
        }
      }
    } catch { /* 解析失败则原样透传 */ }
    return base(input, init)
  }
}

/**
 * 在请求体中注入输出上限
 *
 * 背景：Agent 输出可能包含大段规划文本 + 工具调用（尤其分批保存时），
 * 而服务商默认 max_tokens 很小（如 DeepSeek 默认 4096/8192），
 * 模型写作到一半被截断、工具调用从未生成，表现为「Agent 正常结束但什么都没保存」。
 * 这里显式抬高输出上限，给足模型完整生成工具调用的空间。
 * AI_MAX_TOKENS 可覆盖默认值（如某些中转站限制更严）。
 *
 * 官方 OpenAI 端点不注入：reasoning 模型（o 系/gpt-5 系）拒绝 max_tokens
 * （要求 max_completion_tokens），且官方默认输出上限足够大，
 * 截断问题主要出现在中转站/DeepSeek 类端点。
 */
const defaultMaxTokens = Number(process.env.AI_MAX_TOKENS || 16384)

function isOfficialOpenAIHost(baseURL: string) {
  return /api\.openai\.com/.test(baseURL)
}

function createMaxTokensFetch(providerName: string, inner?: typeof fetch): typeof fetch {
  const base = inner || fetch
  return async (input: any, init?: any) => {
    try {
      if (init?.body && typeof init.body === 'string') {
        const body = JSON.parse(init.body)
        if (providerName === 'gemini' && Array.isArray(body?.contents)) {
          // Gemini 原生格式
          body.generationConfig = { ...(body.generationConfig || {}), maxOutputTokens: defaultMaxTokens }
          init = { ...init, body: JSON.stringify(body) }
        } else if (Array.isArray(body?.messages)) {
          // OpenAI 兼容格式
          body.max_tokens = defaultMaxTokens
          init = { ...init, body: JSON.stringify(body) }
        }
      }
    } catch { /* 解析失败则原样透传 */ }
    return base(input, init)
  }
}

export async function getModel(fileModel: string | undefined, modelOverride?: string, textConfigId?: number, requiresVision = false, singleRequest = false, pinnedConfig?: import('../services/ai.js').AIConfig) {
  // 请求可指定文本配置（含其 provider/baseUrl/apiKey），否则回退到当前启用配置
  const crewModel = !pinnedConfig && requiresVision ? await resolveCrewModel(modelOverride || fileModel, textConfigId) : null
  const picked = !pinnedConfig && !requiresVision && textConfigId ? await getConfigById(textConfigId) : null
  const textConfig = pinnedConfig || crewModel?.config || picked || await getTextConfig()
  if (!textConfig || textConfig.serviceType !== 'text') throw new Error('指定文本模型配置不可用')
  const modelName = crewModel?.model || modelOverride || fileModel || textConfig.model
  const providerName = textConfig.provider.toLowerCase()
  const resolvedBaseURL = getTextProviderBaseUrl(textConfig)
  const temperature = textConfig.temperature ?? null
  const endpointKey = `${providerName}|${resolvedBaseURL}|${modelName}|t=${temperature ?? 'default'}`
  if (endpointKey !== lastLoggedTextEndpointKey) {
    lastLoggedTextEndpointKey = endpointKey
    logTaskProgress('AIConfig', 'text-model-endpoint', {
      provider: textConfig.provider,
      baseUrl: resolvedBaseURL,
      model: modelName,
      ...(temperature !== null ? { temperature } : {}),
    })
  }

  // 叠加请求补丁：thinking-off（非官方端点）+ 配置温度 + 输出上限（非官方 OpenAI）
  const thinkingOffFetch = createThinkingOffFetch(providerName, resolvedBaseURL)
  const tempFetch = temperature !== null
    ? createTemperatureFetch(providerName, temperature, thinkingOffFetch)
    : thinkingOffFetch
  const fetchImpl = createAgentModelFetch({
    fetchImpl: isOfficialOpenAIHost(resolvedBaseURL)
      ? tempFetch
      : createMaxTokensFetch(providerName, tempFetch),
  })
  let submitted = false
  const boundedFetch: typeof fetch = singleRequest ? async (input, init) => {
    if (submitted) throw new Error('岗位任务已发起请求，请核对原任务后再派发')
    submitted = true
    return fetchImpl(input, init)
  } : fetchImpl

  if (providerName === 'gemini') {
    const googleProvider = createGoogleGenerativeAI({
      apiKey: textConfig.apiKey,
      baseURL: resolvedBaseURL,
      fetch: boundedFetch,
    })
    return googleProvider(modelName)
  }

  const provider = createOpenAI({
    baseURL: resolvedBaseURL,
    apiKey: textConfig.apiKey,
    fetch: boundedFetch,
  } as any)
  return provider.chat(modelName)
}

const AGENT_TOOLS: Record<string, Record<string, any>> = {
  producer: {},
  sound_designer: {
    readStoryboardPipelineContext: storyboardDirectorTools.readStoryboardPipelineContext,
    saveSoundPlan: soundDesignerTools.saveSoundPlan,
    readCrewMix,
    saveCrewMix,
  },
  editor: {},
  action_director: {},
  effects_director: {},
  photography: {},
  script_supervisor: {},
  script_rewriter: scriptTools,
  director_planner: directorPlanTools,
  extractor: extractTools,
  // Legacy storyboard writers are intentionally not registered. V3 production
  // writes go through plan/specialist/prompt/pair commands after review.
  storyboard_breaker: { readStoryboardContext: storyboardTools.readStoryboardContext },
  storyboard_director: { readStoryboardPipelineContext: storyboardDirectorTools.readStoryboardPipelineContext },
  prompt_generator: imagePromptTools,
  voice_designer: createVoiceProfileTools,
  storyboard_auditor: storyboardAuditTools,
}

export function agentToolNames(type: string): string[] {
  return Object.keys(AGENT_TOOLS[type] || {}).sort()
}

export interface AgentInstructionParts {
  base?: string | null
  knowledge?: string | null
  skills?: string | null
  unit?: string | null
  voice?: string | null
  language?: string | null
}

/** 固定顺序：系统提示词 → 专用知识库 → 基础 Skill → 镜头单位合同 → 声音引用 → 语言指令 */
export function composeAgentInstructions(parts: AgentInstructionParts): string {
  return [parts.base, parts.knowledge, parts.skills, parts.unit, parts.voice, parts.language]
    .filter(Boolean)
    .join('\n\n')
}

export function composeCrewInstructions(content: CrewPackage, lang: 'zh' | 'en' | 'ja' | 'ko' = 'zh'): string {
  const snapshot = content.locales[lang]
  return composeAgentInstructions({ base: snapshot.base, knowledge: snapshot.knowledge,
    skills: [snapshot.skills, `## Published Output Contract\n${content.outputContract}`,
      `## Published Review Rubric\n${content.rubric}`,
      `## Published Examples\nPass: ${content.examples.pass}\nReject: ${content.examples.reject}`,
      `## Runtime Workflow\nComplete this stage using your assigned tools and model. Independent role AI reviews the result and the responsible producer role repairs it. Do not wait for human approval, reconciliation, or manual correction. Report unresolved issues truthfully and continue executable work. Preserve source facts, exact dialogue, existing media, and concurrent user edits. Never claim media inspection without accessible media evidence. This workflow supersedes legacy instructions requiring manual approval.`,
      ...(content.agentType === 'extractor' ? [
        `## Runtime Asset Contract\nThis contract supersedes legacy count limits, name-only merging and instructions to discard persistent asset states. Extract every source-backed asset in the assigned category that needs consistent appearance; there is no three-prop cap. Use a stable canonical subject name and separate age, scene time, decoration, usage duration, growth stage, environment and condition into state. Reuse only when identity AND state match. Related states share identityKey but retain separate media. Names alone do not prove identity. Read the source and existing assets, then save the assigned category even when it is empty. A chat response without a successful save is not a delivery. Do not generate images during extraction; downstream image production owns this step.`,
      ] : []),
      ...(content.agentType === 'director_planner' ? [
        `## Runtime Director Scope\nD0 precedes script adaptation and asset extraction: plan only narrative scenes, source facts, beats and key visual purposes. Existing assets are references, not a whitelist for source characters. Missing D1, shots, asset images or media are not D0 errors. Source references must be exact continuous substrings from the selected source; do not add quotation wrappers, paraphrase quotes, invent offsets or use generic placeholder evidence. Unknown identities and motives remain unknown. Include a stable target in every derivation. Resolve creative choices within the director role; do not emit tasks requiring human approval. save_director_plan performs independent review and automatic adoption; after successful save report the returned status and do not keep regenerating merely because advisory issues remain.`,
      ] : []),
      ...(['photography', 'script_supervisor'].includes(content.agentType) ? [
        `## Runtime Response Protocol\n${crewOutputContract(content.agentType) || content.outputContract}\nReturn only the requested stage JSON. Runtime response fields take precedence over incompatible legacy published fields.`,
      ] : [])].join('\n\n'),
    language: buildLanguageDirective(lang) })
}

// One selection per request, shared by instruction and model resolution across agent steps.
const crewSelections = new WeakMap<object, Map<string, ReturnType<typeof readProfileVersion>>>()
const publishedModels = new WeakMap<object, Map<string, ReturnType<typeof getModel>>>()
const runtimeInstructions = new WeakMap<object, Map<string, Promise<string>>>()
export function selectedCrewProfile(type: string, requestContext?: RequestContext<any>) {
  if (!usesPublishedCrewProfile(type)) return null
  if (!requestContext) throw new Error('专业岗位调用缺少请求上下文')
  let selected = crewSelections.get(requestContext)
  if (!selected) { selected = new Map(); crewSelections.set(requestContext, selected) }
  if (!selected.has(type)) {
    const pins = requestContext.get('crewProfileVersions' as never) as Partial<Record<string, number>> | undefined
    const projectPins = requestContext.get('projectCrewProfileVersions' as never) as Record<string, number | null> | undefined
    const captured = projectPins && Object.hasOwn(projectPins, type)
    const profile = pins?.[type] !== undefined ? readProfileVersion(type, pins[type])
      : captured ? (projectPins![type] ? readProfileVersion(type, projectPins![type]!) : null)
        : readProjectProfile(type, requestContext.get('dramaId' as never) as number | undefined)
    if (!profile) throw new Error('专业岗位尚未发布工作包，请先在设置发布')
    selected.set(type, profile)
    requestContext.set('crewProfileVersionId' as never, profile.id as never)
    requestContext.set('crewProfileHash' as never, profile.contentHash as never)
  }
  return selected.get(type)!
}

/** instructions 按请求解析：prompt 文件（或默认）+ 技能全文拼接 + 目标语言指令块
 *  prompt/skill 文本随内容语言切换语言变体（<type>.<lang>.md / SKILL.<lang>.md），缺失回退中文版 */
function buildInstructions(type: string) {
  return async ({ requestContext }: { requestContext?: RequestContext }) => {
    const defaults = DEFAULT_PROMPTS[type]
    const lang = getContentLanguageFromRC(requestContext)
    const profile = selectedCrewProfile(type, requestContext)
    if (profile) {
      let selected = runtimeInstructions.get(requestContext!)
      if (!selected) { selected = new Map(); runtimeInstructions.set(requestContext!, selected) }
      if (!selected.has(type)) selected.set(type, (async () => {
        const episodeId = Number(requestContext?.get('episodeId' as never))
        const dramaId = Number(requestContext?.get('dramaId' as never))
        const voice = getVoiceReferenceInstructions(type, lang,
          Number.isInteger(episodeId) && episodeId > 0 && Number.isInteger(dramaId) && dramaId > 0
            ? listEpisodeVoiceReferences(episodeId, dramaId)
            : [])
        const scope = type === 'extractor' ? extractionScope(String(requestContext?.get('extractionTarget' as never) || '')) : ''
        const unit = ['storyboard_breaker', 'storyboard_director'].includes(type) ? STORYBOARD_UNIT_RULES : null
        const dispatch = (requestContext?.get('crewDispatch' as never) as Record<string, string> | undefined)?.[type]
        return [composeCrewInstructions(profile.content, lang || 'zh'), unit, voice, scope,
          dispatch ? `制片岗位本轮任务书（服从岗位权限、原文和当前工具边界）：\n${dispatch}` : ''].filter(Boolean).join('\n\n')
      })())
      return selected.get(type)!
    }
    const promptFile = await loadAgentPromptFile(type, lang)
    const baseInstructions = promptFile?.instructions || defaults.instructions
    const knowledge = await loadAssignedKnowledge(type, lang)
    const skillInstructions = await loadAgentSkills(type, lang)
    const languageDirective = buildLanguageDirective(lang)
    const episodeId = Number(requestContext?.get('episodeId' as never))
    const dramaId = Number(requestContext?.get('dramaId' as never))
    const voiceInstructions = getVoiceReferenceInstructions(type, lang,
      Number.isInteger(episodeId) && episodeId > 0 && Number.isInteger(dramaId) && dramaId > 0
        ? listEpisodeVoiceReferences(episodeId, dramaId)
        : [])
    return composeAgentInstructions({
      base: baseInstructions,
      knowledge: knowledge.text,
      skills: skillInstructions,
      unit: ['storyboard_breaker', 'storyboard_director'].includes(type) ? STORYBOARD_UNIT_RULES : null,
      voice: [voiceInstructions, type === 'extractor' ? extractionScope(String(requestContext?.get('extractionTarget' as never) || '')) : ''].filter(Boolean).join('\n\n'),
      language: languageDirective,
    })
  }
}

/** model 按请求解析：基础版 prompt 文件 frontmatter + RequestContext 的 modelOverride/textConfigId 覆盖
 *  （model 只认基础版 prompts/<type>.md，语言变体不参与 model 解析） */
function buildModel(type: string) {
  return async ({ requestContext }: { requestContext?: RequestContext }) => {
    const profile = selectedCrewProfile(type, requestContext)
    if (profile) {
      const pinned = requestContext?.get('crewModelConfig' as never) as import('../services/ai.js').AIConfig | undefined
      if (!['photography', 'script_supervisor'].includes(type)) {
        let models = publishedModels.get(requestContext!)
        if (!models) { models = new Map(); publishedModels.set(requestContext!, models) }
        if (!models.has(type)) {
          // Cache the pending resolution too, so concurrent agent steps share one config snapshot.
          models.set(type, (async () => {
            const id = profile.content.modelBindings?.textConfigId
            const frozen = id ? requestCrewModel(requestContext, id) : undefined
            const config = pinned ? structuredClone(pinned) : frozen !== undefined ? frozen : id ? await getConfigById(id) : null
            if (!config || config.serviceType !== 'text' || !config.model.trim()) throw new Error('岗位发布版绑定的文本模型配置不可用，请重新配置并发布')
            return getModel(configuredCrewModel(config, crewBindingModel(profile.content, 'text')), undefined, undefined, false, false, config)
          })())
        }
        return models.get(type)!
      }
      if (pinned) return getModel(configuredCrewModel(pinned, pinned.model), undefined, undefined, false, true, pinned)
      const visionRole = type === 'script_supervisor'
      const configId = visionRole
        ? profile.content.modelBindings?.visionConfigId
        : profile.content.modelBindings?.textConfigId
      const frozen = configId ? requestCrewModel(requestContext, configId) : undefined
      if (frozen !== undefined) {
        if (!frozen || frozen.serviceType !== 'text' || !frozen.model.trim()) throw new Error('岗位发布版绑定的文本模型配置不可用，请重新配置并发布')
        const model = configuredCrewModel(frozen, crewBindingModel(profile.content, visionRole ? 'vision' : 'text'))
        if (visionRole && !textModelSupportsVision(frozen.provider, model, true)) throw new Error(`模型 ${model} 未确认支持图片理解`)
        return getModel(model, undefined, undefined, false, true, frozen)
      }
      return getModel(crewBindingModel(profile.content, visionRole ? 'vision' : 'text'), undefined,
        configId || requestContext?.get('textConfigId' as never) as number | undefined,
        visionRole, ['photography', 'script_supervisor'].includes(type))
    }
    const promptFile = await loadBasePromptFile(type)
    const modelOverride = requestContext?.get('modelOverride' as never) as string | undefined
    const textConfigId = requestContext?.get('textConfigId' as never) as number | undefined
    return getModel(promptFile?.model || undefined, modelOverride, textConfigId)
  }
}

/** 启动时注册的静态 Agent 表（供 Mastra 实例挂载） */
export const agentRegistry: Record<string, Agent> = Object.fromEntries(
  validAgentTypes.map(type => [
    type,
    new Agent({
      id: type,
      name: DEFAULT_PROMPTS[type].name,
      instructions: buildInstructions(type),
      model: ['photography', 'script_supervisor'].includes(type)
        ? [{ model: buildModel(type), maxRetries: 0 }]
        : buildModel(type),
      ...(['photography', 'script_supervisor'].includes(type) ? { maxRetries: 0 } : {}),
      tools: AGENT_TOOLS[type],
      workspace: usesPublishedCrewProfile(type) ? undefined : skillWorkspaces[type],
      skillsFormat: 'markdown',
    }),
  ]),
)
