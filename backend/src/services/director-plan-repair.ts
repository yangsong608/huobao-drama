/** AI 导演计划修复：专业上下文 -> 结构化补丁 -> 服务端校验 -> 新 draft。 */
import { and, eq, isNull } from 'drizzle-orm'
import { callTextJson } from './text-call.js'
import { db, schema } from '../db/index.js'
import { loadAgentSkills } from '../agents/skills.js'
import { loadAssignedKnowledge } from '../agents/knowledge.js'
import { executeCrewRole } from './crew-role-execution.js'
import { z } from 'zod'
import { buildAgentRequestContext } from '../agents/context.js'
import { selectedCrewProfile } from '../agents/index.js'
import { requestCrewModel } from './crew-request-models.js'
import { configuredCrewModel, crewBindingModel } from './crew-model.js'
import {
  applyDirectorPlanPatch,
  getDirectorPlan,
  type DirectorPatchOperation,
  type DirectorPlanView,
} from './director-plan.js'

export interface RepairDirectorPlanInput {
  requirement: string
  baseHash?: string
  allowPaths?: string[]
  model?: string
  configId?: number
  lang?: string
  /** Test seam: replace the text model call; production omits it. */
  textCall?: typeof callTextJson
}

export interface RepairDirectorPlanResult {
  view: DirectorPlanView
  operations: DirectorPatchOperation[]
  reason: string
  provider: string
  model: string
}

function promptForPlan(view: DirectorPlanView, requirement: string, allowPaths: string[] | undefined, sourceText: string): string {
  const stageLabel = view.stage === 'preproduction' ? 'D0 剧本导演预演' : 'D1 镜头导演预演'
  return [
    `当前任务：修复 ${stageLabel}。`,
    `用户要求：${requirement}`,
    `当前计划版本：${view.version}；baseHash：${view.plan_hash}`,
    '本次必须处理的校验问题（逐项根据源文修复，不得通过删除依据或伪造引用消除问题）：',
    JSON.stringify(view.issues.map(issue => ({ rule: issue.ruleId, severity: issue.severity, problem: issue.message, evidence: issue.evidence, action: issue.action }))),
    allowPaths?.length ? `只能修改这些路径前缀：${allowPaths.join('、')}` : '只修改与用户要求直接相关的字段。',
    '',
    '硬约束：',
    '- 不得修改场次 sceneKey、关键镜头 directorShotId、D1 的 sourceD0ShotId。已有有效sourceRefs不可更改；错误或缺失引用必须改成下方源文逐字片段及真实start/end，同时保留同组已有的有效引用。不能用概括或改写冒充原文；',
    '- derivations 的 target 必须明确绑定已有 sceneKey、beatId 或 directorShotId，不能只改措辞而保留未绑定问题；',
    '- 不得新增无来源角色/地点/道具；不得改剧本 Beat 边界；',
    '- 输出必须是一个 JSON 对象，不要 Markdown、解释或前后文字：',
    '{"operations":[{"op":"set|add|remove","path":"/相对计划字段","value":...}],"reason":"为什么这样改"}',
    '- path 使用计划 JSON 的相对 JSON Pointer，例如 /scenes/0/goal、/keyShots/0/purpose；新增关键镜头用 /keyShots/-，但必须带完整字段和 sourceD0ShotId/sourceRefs；set 可直接新增不存在的对象字段（如 actionId），remove 只能删除已有字段；',
    '- 不要重写整份计划；只提交必要操作；',
    '',
    '当前计划 JSON：',
    JSON.stringify(view.document.plan),
    '',
    '完整源材料：',
    sourceText,
  ].join('\n')
}

export async function repairDirectorPlanWithAI(
  id: number,
  input: RepairDirectorPlanInput,
): Promise<RepairDirectorPlanResult> {
  const view = getDirectorPlan(id)
  if (!view) throw new Error('导演计划不存在')
  if (view.status === 'superseded') throw new Error('导演计划已被新版本替代')
  if (view.stale) throw new Error('导演计划基于旧源材料/旧剧本，不能修复；请重新生成或重新核对')
  const requirement = String(input.requirement || '').trim()
  if (!requirement) throw new Error('修复要求不能为空')
  if (input.baseHash && input.baseHash !== view.plan_hash) throw new Error('导演计划已变化，请基于最新版本修复')
  const lang = input.lang || 'zh'
  const [skills, knowledge] = await Promise.all([
    loadAgentSkills('director_planner', lang),
    loadAssignedKnowledge('director_planner', lang),
  ])
  if (!skills.trim()) throw new Error('director_planner Skill 缺失，不能进行 AI 修复')
  if (!knowledge.version) throw new Error('director_planner 知识库缺失，不能进行 AI 修复')

  const episode = db.select().from(schema.episodes)
    .where(and(eq(schema.episodes.id, view.episode_id), isNull(schema.episodes.deletedAt)))
    .get()
  const sourceText = view.stage === 'preproduction'
    ? String(view.document.source.snapshot || '')
    : String(episode?.scriptContent || '')
  const d0 = view.stage === 'production' && view.source_plan_id ? getDirectorPlan(view.source_plan_id) : null
  const referenceSource = d0?.document.source.snapshot
    ? `${sourceText}\n\n已批准 D0 的原文（仅用于验证继承的 sourceRefs，不得伪造新引用）：\n${d0.document.source.snapshot}`
    : sourceText
  const system = [
    '你是导演预演修复器。你只能提交受限补丁，不能批准计划，不能直接写数据库。',
    '必须遵守下面注入的专业 Skill 和知识库；优先级：用户明确要求 > 计划结构/源文一致性 > Skill/知识。',
    '',
    skills,
    '',
    knowledge.text,
  ].join('\n')
  const context = input.textCall ? undefined : buildAgentRequestContext({ episodeId: view.episode_id, dramaId: episode!.dramaId })
  const profile = context ? selectedCrewProfile('director_planner', context)! : null
  const config = profile?.content.modelBindings?.textConfigId ? requestCrewModel(context!, profile.content.modelBindings.textConfigId) : null
  const { data, result } = input.textCall ? await input.textCall<{ operations?: DirectorPatchOperation[]; reason?: string }>({
    system,
    prompt: promptForPlan(view, requirement, input.allowPaths, referenceSource),
    model: input.model,
    configId: input.configId,
    maxTokens: 32768,
    responseFormat: 'json',
    role: 'director_repair',
  }) : { data: await executeCrewRole({ type: 'director_planner', episodeId: view.episode_id, stage: 'director.repair',
    context,
    prompt: `${system}\n${promptForPlan(view, requirement, input.allowPaths, referenceSource)}`,
    schema: z.object({ operations: z.array(z.custom<DirectorPatchOperation>()), reason: z.string() }) }),
    result: { provider: config!.provider, model: configuredCrewModel(config!, crewBindingModel(profile!.content, 'text')) } }
  const operations = Array.isArray(data?.operations) ? data.operations : []
  if (!operations.length) throw new Error('AI 没有返回可执行的补丁操作')
  const reason = String(data?.reason || requirement).trim()
  const next = applyDirectorPlanPatch(id, {
    baseHash: view.plan_hash,
    operations,
    reason,
    scope: input.allowPaths?.length ? { allowPaths: input.allowPaths } : undefined,
    createdBy: 'director_planner_ai',
  })
  return {
    view: next,
    operations,
    reason,
    provider: result.provider,
    model: result.model,
  }
}
