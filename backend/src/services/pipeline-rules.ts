/**
 * 流水线任务规则（提示词）— 可在设置页查看/编辑，存 app_settings
 *
 * 与 Agent 的 System Prompt 的区别：
 * - System Prompt（workspace/prompts/<agent>.md）定义「这个 Agent 是谁、怎么思考」
 * - 任务规则（本文件）定义「这一步要它做什么」，即每次调用时发给 Agent 的用户消息
 *
 * 规则里的 {{占位符}} 运行时替换：
 *   {{videoModel}} {{characters}} {{scenes}} {{props}} {{shotNumber}} {{storyboardId}}
 */
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'

export type PipelineRuleKey = 'rewrite' | 'extract.characters' | 'extract.scenes' | 'extract.props' | 'extract.animals' | 'extract.items' | 'extract.systems' | 'storyboards' | 'video_prompts' | 'voice.design'

export const PIPELINE_RULE_KEYS: PipelineRuleKey[] = [
  'rewrite',
  'extract.characters',
  'extract.scenes',
  'extract.props',
  'extract.animals',
  'extract.items',
  'extract.systems',
  'storyboards',
  'video_prompts',
  'voice.design',
]

export const DEFAULT_PIPELINE_RULES: Record<PipelineRuleKey, string> = {
  rewrite: '请读取剧本并改写为格式化剧本，然后保存',
  'extract.animals': '读取本集剧本，提取动物、异兽、神兽、怪物等非人类生物，记录物种、体型、毛皮鳞甲、颜色、特征与能力的可见表现。用 read_existing_props 去重，save_dedup_props 保存，type 为动物/具体类型。不归入人类角色，不虚构剧本没有的生物。',
  'extract.items': '读取本集剧本，提取飞船、车辆、大炮、机甲、舰艇及其他载具、大型器械和关键物品。记录尺寸比例、结构、材质、颜色和识别特征。用 read_existing_props 去重，save_dedup_props 保存，type 为物品/具体类型。不受普通小道具数量限制。',
  'extract.systems': '读取本集剧本，提取穿越系统、任务系统、人物卡通化身、系统精灵、面板等系统类资产。记录其可见形象、界面布局、标志、配色、显示形式；纯声音系统明确无实体形象，不能虚构人物。用 read_existing_props 去重，save_dedup_props 保存，type 为系统/具体类型。',
  'extract.characters': '请从本集剧本中提取所有角色信息（外貌需融合性格、含妆造），先用 read_existing_characters 读取项目已有角色，同名或近名（带括号定位/别名，如「林小雨（主角）」与「林小雨」）直接复用已有、不要重复创建，再用 save_dedup_characters 保存。本次只提取角色，不要提取场景和道具。',
  'extract.scenes': '请从本集剧本中提取所有场景信息（地点、时间、光影等），先用 read_existing_scenes 读取已有场景去重，再用 save_dedup_scenes 保存。本次只提取场景，不要提取角色和道具。',
  'extract.props': '请从本集剧本中提取关键道具——必须同时满足：① 直接推动剧情（出现/交接/损坏/发现会引发情节转折，如凶器、信物、关键文件、定情礼物、证据）；② 值得单独生成白底单品图（分镜会给它特写或反复出现）。判定三问任一答"否"即放弃：删掉它剧情依然成立吗？它只是随手使用的日常物品（手机、筷子、水杯）吗？它是场景陈设（桌椅、灯具）吗？宁可少提不要多提，一集通常 0-3 个，超过 3 个只保留最重要的 3 个，没有就一个都不提取（save_dedup_props 传空数组）。description 只记录物品外貌。先用 read_existing_props 读取已有道具去重，再用 save_dedup_props 保存。本次只提取道具，不要提取角色和场景。',
  storyboards: `请基于当前集剧本拆分分镜。
一个分镜 = 一个机位 + 一个主体 + 一个连续动作；需要换机位、换主体、换动作/情绪节点时新开分镜，description 不写【镜头N】编号。
本次视频模型：{{videoModel}}，请按该模型的特性与时长限制生成 video_prompt。

项目已有角色：{{characters}}
项目已有场景：{{scenes}}
项目已有道具：{{props}}

绑定要求：
- 每个分镜必须根据剧本内容，从上述项目已有角色中选出出场角色绑定 character_ids（ID 必须来自上述列表；有角色出场就必须绑定，不要遗漏）
- 场景必须使用下方或系统提供的 canonical scene_id；同名场景只选一个主场景，禁止在 54/55/56 这类同名场景之间按时间或喜好另选
- 每个分镜出现关键道具时绑定 prop_ids；没有道具出现传空数组
- 动物（异兽/神兽/怪物）、物品（飞船/车辆/大炮）、系统（卡通化身/穿越系统）也通过 prop_ids 绑定。必须使用已有资产 ID，并在 description 和 video_prompt 中用 @资产名 引用本镜出现的资产；纯声音系统不可虚构画内形象。
- 上述素材可能来自同项目其他剧集，可直接复用；保存时会自动关联到当前集
- 只有纯环境空镜才可以不绑定角色

固定字段：
- description：只写一个连续镜头的可见画面、动作、表情、站位、视线、道具；不要写【镜头1】【镜头2】等任何编号，禁止子镜头切镜
- duration：每个分镜 6-15 秒（按内容决定，不补时长）
- transition：cut / fade / dissolve / wipe
- continuity：承接上一镜的尾动作、视线、站位、环境声；第一镜写「开场」
- video_prompt：固定四区，顺序为信息头 → 画面调度 → 时间帧 → 负面约束；画面调度必须写屏幕左右、过肩、地标、动作起点/终点；有角色的分镜动作端点必须写，空镜写「无」。声音不逐镜写完整风格，由校验后的第四步按场景/剧情声音单元写入短增量

语音容量（硬约束）：
- 台词/旁白时长以真实 TTS 音频为准；拆分阶段按正常语速估算，装不下就拆到相邻分镜，不能靠加快语速硬塞
- 旁白、回忆、心里活动统一写成「旁白（画外音）：内容」，不要写成角色开口说；画面中该角色不张口`,
  video_prompts: `请为分镜 #{{shotNumber}}(ID:{{storyboardId}})生成视频提示词(video_prompt)。视频模型:{{videoModel}},请根据该模型的特性和时长限制生成。
先调用 read_storyboard_context 获取该分镜的连续画面描述、氛围、时长、continuity（承接上一镜的尾动作/视线/站位）、screen_left/screen_right/axis_side/foreground_shoulder 和 sound_effect，再生成 video_prompt。
画面调度必须逐字沿用分镜已有的 screen_left/screen_right/axis_side/foreground_shoulder/background_landmarks；不得按剧本、人物顺序或常识重新判断/交换左右，也不得把地标换边。与 description 冲突时以分镜合同字段为准。
固定四区，顺序不可变：
1. 第一行信息头：列出本镜出场人物与场景，用 @角色名/@场景名 引用；没有角色写「出场人物：无」，没有场景写「场景：未指定」
2. 「画面调度：画面左：…；画面右：…；过…肩；窗/门/桌在…；动作起点：…；动作终点：…」；没有过肩写「无过肩」，空镜动作端点写「无」
3. 从「0-3秒：」开始的时间帧，每段 1-6 秒，连续不重叠，最后一段结束时间等于 duration；时间帧内必须同一个机位/主体/连续动作
4. 「负面约束：只出现画内人物；不换脸/换装/加人；不生成字幕；{{projectNegatives}}」
声音由第四步统一设计；不要逐镜重复完整 BGM/环境声风格。

台词/内心OS/旁白规则：
- 先区分 description 的三种语音类型：开口台词「@角色名说：「台词」」、角色内心OS「@角色（内心OS，嘴齿闭合）：「台词」」、无人称旁白「旁白（画外音）：「台词」」；必须保持原类型和原角色，内心OS不得改写成旁白，旁白不得改写成角色开口。
- 每个时间帧行末必须写明本行口型，格式固定为「口型：@角色A 嘴齿张合；@角色B、@角色C 嘴齿闭合。」：开口的说话人嘴齿张合，同一时间画面内其他人物嘴齿闭合；没有台词的时段所有在场人物嘴齿闭合。
- 旁白、内心OS、画外音所在镜，画面内所有人物嘴齿闭合、不出声、不对口型，不得让任何角色张嘴。
- 台词/内心OS/旁白都从 description 逐字复制（含全部标点和语气词），只允许在原文标点或语义停顿处拆到相邻时间帧，拼起来必须与原文一致
- 按真实台词音频时长分配到时间帧，不要靠加快语速硬塞
- 不要写「音频：」要求行或音色/混音指令（声音由生成参数控制）
- 不要念出时间码、镜号或画面描述

不得直接写入分镜或 video_prompt。只返回本镜视频提示候选，交由摄影岗位登记为 video_prompt_revision，再由分镜导演按正式命令审核或接管；分镜 ID:{{storyboardId}} 仅作为只读定位。`,
  'voice.design': `你是短剧配音导演。根据角色设定，为每个角色设计一个可辨识的声音。

输出 JSON（不要多余文字）：
{
  "profiles": [
    {
      "character_name": "角色名（必须与输入完全一致）",
      "gender": "male | female | other",
      "age_range": "如 14-16 / 25-30 / 55-65",
      "voice_prompt": "中文声音提示词，60-120 字：年龄感、音色、音区、语速、口音/口癖、气质、情绪基线",
      "design_instruct": "English instruction for VoiceDesign, fixed order: age & gender -> timbre -> pitch -> pace -> accent -> temperament -> emotional baseline",
      "sample_text": "该角色的一句台词（优先用给定台词，没有就写一句符合人设的话，≤30 字）",
      "emotion": "情绪基线，如 克制 / 自信、调侃 / 阴冷",
      "speed": 1.0
    }
  ]
}

要求：
- 声音必须与角色身份一致：少年不能写成低沉中年音，老年不能写成少女音；
- 同一项目内角色之间要有区分度（音色/音区/语速至少一项明显不同）；
- 旁白风格统一、克制、少情绪，不参与角色区分；
- voice_prompt 用中文，design_instruct 用英文且可直接作为 VoiceDesign 的 voice_description；
- sample_text 直接用角色原台词，便于对比音色；
- 只输出 JSON，不要解释。`,
}

/** 读取规则；未自定义且默认值为空时返回传入的兜底文本 */
export function getPipelineRuleOrDefault(key: PipelineRuleKey, fallback: string): string {
  const value = getPipelineRule(key)
  return value && value.trim() ? value : fallback
}

const SETTING_PREFIX = 'pipeline.rule.'
/** 单条规则上限：与设置页输入框 maxlength 保持一致 */
const MAX_RULE_CHARS = 12000
const settingKey = (key: PipelineRuleKey) => `${SETTING_PREFIX}${key}`

function isRuleKey(value: string): value is PipelineRuleKey {
  return (PIPELINE_RULE_KEYS as string[]).includes(value)
}

/** 读取规则原文（未自定义时返回默认值）；未知 key 返回 '' */
export function getPipelineRule(key: PipelineRuleKey): string {
  try {
    const row = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, settingKey(key))).get()
    const value = String(row?.value ?? '').trim()
    return value || DEFAULT_PIPELINE_RULES[key]
  } catch {
    return DEFAULT_PIPELINE_RULES[key]
  }
}

/** 运行时渲染：替换 {{占位符}}，未提供的占位符原样保留（便于排查） */
export function renderPipelineRule(key: PipelineRuleKey, vars: Record<string, string | number | undefined> = {}): string {
  const template = getPipelineRule(key)
  return template.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (match, name: string) => {
    const value = vars[name]
    if (value !== undefined && value !== null) return String(value)
    if (name === 'projectNegatives') return '不出现与项目时代、地域和设定冲突的物品、服装、文字和标识'
    return match
  })
}

export interface PipelineRuleItem {
  key: PipelineRuleKey
  rule: string
  default_rule: string
  is_default: boolean
}

export function listPipelineRules(): PipelineRuleItem[] {
  return PIPELINE_RULE_KEYS.map((key) => {
    const row = (() => {
      try {
        return db.select().from(schema.appSettings).where(eq(schema.appSettings.key, settingKey(key))).get()
      } catch {
        return undefined
      }
    })()
    const custom = String(row?.value ?? '').trim()
    return {
      key,
      rule: custom || DEFAULT_PIPELINE_RULES[key],
      default_rule: DEFAULT_PIPELINE_RULES[key],
      is_default: !custom,
    }
  })
}

/** 保存规则；空白串视为恢复默认 */
export function setPipelineRule(key: PipelineRuleKey, value: unknown): string {
  if (!isRuleKey(key)) throw new Error('未知的规则类型')
  const text = String(value ?? '').trim()
  // 与设置页输入框上限一致：防止误粘贴超长文本把每次请求都撑爆
  if (text.length > MAX_RULE_CHARS) throw new Error(`规则过长（上限 ${MAX_RULE_CHARS} 字）`)
  try {
    if (!text) {
      db.delete(schema.appSettings).where(eq(schema.appSettings.key, settingKey(key))).run()
    } else {
      db.insert(schema.appSettings)
        .values({ key: settingKey(key), value: text, updatedAt: now() })
        .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: text, updatedAt: now() } })
        .run()
    }
  } catch (error: any) {
    throw new Error(`保存规则失败：${error?.message || error}`)
  }
  return getPipelineRule(key)
}

export function resetPipelineRule(key: PipelineRuleKey): string {
  if (!isRuleKey(key)) throw new Error('未知的规则类型')
  db.delete(schema.appSettings).where(eq(schema.appSettings.key, settingKey(key))).run()
  return DEFAULT_PIPELINE_RULES[key]
}

export { isRuleKey }
