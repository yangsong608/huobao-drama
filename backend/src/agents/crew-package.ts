import { DEFAULT_PROMPTS, validAgentTypes, agentToolNames } from './index.js'
import { crewDirectory } from './crew-directory.js'
import { loadAgentPromptFile, loadBasePromptFile, promptFilePath } from './prompts.js'
import { loadAssignedKnowledge } from './knowledge.js'
import { loadAgentSkills, skillsManagerWorkspace } from './skills.js'
import { type CrewPackage } from '../services/crew-profiles.js'
import { crewOutputContract } from '../services/crew-output-contracts.js'
import { getConfigById } from '../services/ai.js'
import { textModelSupportsVision } from '../services/model-capabilities.js'
import { configuredCrewModel, crewBindingModel } from '../services/crew-model.js'

const roleExamples: Record<string, { pass: string; reject: string }> = {
  producer: { pass: '根据实际交付与缺件安排下一步，保留未完成事实并交对应岗位修复。', reject: '把失败任务写为已交付或要求用户核对内部合同。' },
  sound_designer: { pass: '根据镜头ID设计环境声、动作音效与音乐，对白保持原文并避免遮盖。', reject: '新增对白，或未收到音频却声明听审通过。' },
  editor: { pass: '保留全部镜头身份，依据动作与节奏选择转场，缺媒体明确记录。', reject: '删除未解决镜头，或未收到视频却声明成片通过。' },
  script_rewriter: { pass: '读取本集来源与批准D0，只改授权场次，保留事实和对白；使用保存工具提交格式化剧本并核对结果。',
    reject: '未读取本集来源，改写其他场次或新增无来源事实；保存被拒绝后声称已经落稿。' },
  director_planner: { pass: '依据来源生成带sourceRefs的D0或D1草案，D1引用sourceD0ShotId；交编剧AI独立审核并根据反馈返修。',
    reject: '擅自批准自己的导演计划，新增无来源人物，或改写锁定对白。' },
  extractor: { pass: '读取本集剧本和已有资产，按身份复用；同名歧义交场记AI判断，保留已有描述和媒体。',
    reject: '将同名不同身份实体强制合并，猜测关联并覆盖已有人工媒体。' },
  storyboard_breaker: { pass: '旧拆分执行器只读取场次与对白覆盖，不写分镜；正式落镜交分镜导演。',
    reject: '把旧拆分结果写成正式分镜或绕过获批计划。' },
  storyboard_director: { pass: '只消费获批计划对，按稳定计划镜号落镜并审核摄影视频提示。',
    reject: '在计划对未获批时落镜、改写锁定对白，或直接写入摄影定稿。' },
  prompt_generator: { pass: '只处理角色、场景、道具与美术参考图提示；视频提示由摄影岗位负责。',
    reject: '为 storyboards.video_prompt 写定稿、凭空添加台词或把设定图认证为实际首帧。' },
  photography: { pass: '合同指定一人画内、一人画外；构图仅含画内人物，保留t=0起势并标注参考槽位。',
    reject: '把画外人物加入构图或提前完成后续动作；合同缺件仍声明ready。' },
  script_supervisor: { pass: '只审核指定候选版本，逐项引用实际图像证据；缺图的视觉项返回insufficient，文字审核独立记录。',
    reject: '未提供实际首帧却声称人物身份视觉检查通过，或修改被审镜头并批准自己的产物。' },
  action_director: { pass: '依据批准动作需求，在冻结时长和空间内交付起势、动作节拍、接镜附件，交独立导演复核。',
    reject: '改变人物对白和镜头时长，新增无来源剧情，或自行批准动作附件。' },
  effects_director: { pass: '依据批准特效需求交付出现消失时间、空间锚点、遮挡与光照附件，保留人物和场景。',
    reject: '替换人物身份、改变地理关系或对白，或自行批准特效附件。' },
  voice_designer: { pass: '按指定说话人保存音色设计，同文异人保持独立绑定，换声仅影响依赖该音色的句子。',
    reject: '合并不同说话人的同文台词，覆盖锁定音色，或未试听就认证真实配音质量。' },
  storyboard_auditor: { pass: '只审核指定镜头版本，对照批准来源逐项给出问题及依据；无媒体的视觉和听审项标证据不足。',
    reject: '没有实际媒体却签视觉身份、音画同步通过，或修改被审分镜代替独立审核。' },
}

export function validateCrewPackage(content: CrewPackage) {
  const role = crewDirectory.find(role => role.executors.some(type => type === content.agentType))
  if (!role || role.id !== content.roleId) throw new Error('岗位与执行器映射不一致')
  if (role.reviewer === null) {
    if (content.reviewerRoleId !== null) throw new Error('该岗位没有审核关系')
  } else if (content.reviewerRoleId === role.id || !crewDirectory.some(item => item.id === content.reviewerRoleId)) {
    throw new Error('审核岗位非法或自审')
  }
  const allowed = agentToolNames(content.agentType)
  if (content.tools.some(tool => !allowed.includes(tool)) || allowed.some(tool => !content.tools.includes(tool))) throw new Error('工具必须匹配服务端执行器白名单')
  if (!content.capabilities.includes('text')) throw new Error('缺少文本能力要求')
  if (['photography', 'script_supervisor'].includes(content.agentType) && !content.capabilities.includes('vision')) throw new Error('摄影和场记必须声明视觉能力')
  if (content.schemaVersion >= 2 && ['photography', 'script_supervisor'].includes(content.agentType)) {
    for (const value of Object.values(content.locales)) {
      if (!value.knowledge.trim() || !value.knowledgeIds.length || !value.skills.trim()) throw new Error('专业岗位缺少必读知识或工作Skill')
    }
  }
  for (const [lang, value] of Object.entries(content.locales)) {
    if (value.requestedLanguage !== lang) throw new Error('语言快照不匹配')
  }
}

export async function validateCrewPackageModels(content: CrewPackage) {
  validateCrewPackage(content)
  const bindings = content.modelBindings
  if (!['photography', 'script_supervisor'].includes(content.agentType) && !bindings?.textConfigId) throw new Error('执行岗位必须绑定文本模型配置')
  if (['photography', 'script_supervisor'].includes(content.agentType)
    && (!bindings?.textConfigId || !bindings.visionConfigId || (content.agentType === 'photography' && !bindings.imageConfigId))) {
    throw new Error('专业岗位必须分别绑定文本、视觉审核配置；摄影还必须绑定生图配置')
  }
  if (!bindings) return
  const checks: Array<[number | null, string, boolean, 'text' | 'vision' | 'image']> = [
    [bindings.textConfigId, 'text', false, 'text'],
    [bindings.visionConfigId, 'text', true, 'vision'],
    [bindings.imageConfigId, 'image', false, 'image'],
  ]
  for (const [id, serviceType, requireVision, slot] of checks) {
    if (!id) continue
    const config = await getConfigById(id)
    if (!config || config.serviceType !== serviceType) throw new Error(`岗位配置 #${id} 必须是已启用的 ${serviceType} 配置`)
    if (!config.model.trim()) throw new Error(`岗位配置 #${id} 未选择模型`)
    const model = configuredCrewModel(config, crewBindingModel(content, slot))
    if (requireVision && !textModelSupportsVision(config.provider, model, true)) throw new Error(`视觉审核配置 #${id} 的模型未确认支持图像理解`)
  }
}

export async function captureCrewPackage(agentType: string): Promise<CrewPackage> {
  if (!validAgentTypes.includes(agentType)) throw new Error('未知执行器')
  const role = crewDirectory.find(role => role.executors.some(type => type === agentType))!
  const base = await loadBasePromptFile(agentType)
  const locales = {} as CrewPackage['locales']
  for (const language of ['zh', 'en', 'ja', 'ko'] as const) {
    const prompt = await loadAgentPromptFile(agentType, language)
    const knowledge = await loadAssignedKnowledge(agentType, language)
    const localized = language !== 'zh' && await skillsManagerWorkspace.filesystem!.exists(promptFilePath(agentType, language))
    locales[language] = { requestedLanguage: language, effectivePromptLanguage: localized ? language : 'zh',
      base: prompt?.instructions || DEFAULT_PROMPTS[agentType].instructions,
      knowledge: knowledge.text, knowledgeIds: knowledge.ids, skills: await loadAgentSkills(agentType, language) }
  }
  return {
    schemaVersion: 2, agentType, roleId: role.id, model: base?.model || '',
    modelBindings: { textConfigId: null, imageConfigId: null, visionConfigId: null }, tools: agentToolNames(agentType),
    reviewerRoleId: role.reviewer, capabilities: ['photography', 'script_supervisor'].includes(agentType) ? ['text', 'vision'] : ['text'],
    outputContract: crewOutputContract(agentType) || '交付必须引用scope与输入版本，列出结果、依据、缺件；不能修改授权范围外数据。',
    rubric: agentType === 'photography'
      ? '合同范围与版本匹配；仅画内人物；保留t=0起势；机位/轴线/光向明确；每个参考槽有资产身份和用途；缺件停止；不自审。'
      : agentType === 'script_supervisor'
        ? '审核指定候选版本；与生产者独立；画内外/轴线/道具/动作接镜逐项对照；视觉项有实际图像及标签或时间码；不可观察项insufficient；只写报告。'
        : '版本与范围正确；依据可追溯；缺件明确；审核独立；媒体判断需要实际媒体证据。',
    examples: { ...roleExamples[agentType] },
    budget: { maxAttempts: agentType === 'photography' ? 3 : 1 }, locales,
  }
}
