import { createHash } from 'node:crypto'
import { desc, eq } from 'drizzle-orm'
import { generateText } from 'ai'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { getModel } from '../agents/index.js'
import { validateCrewPackageModels } from '../agents/crew-package.js'
import { getConfigById } from './ai.js'
import { configuredCrewModel, crewBindingModel } from './crew-model.js'
import { CrewConflict, profileState, type CrewPackage } from './crew-profiles.js'

const answer = z.object({ verdict: z.enum(['pass', 'reject', 'insufficient']),
  evidence: z.string().trim().min(1).max(6000), visible_cast: z.array(z.string()).optional() }).strict()
type Language = keyof CrewPackage['locales']
type TrialCase = { id: string; input: string; expected: 'pass' | 'reject' | 'insufficient'; visibleCast?: string[] }
const duties: Record<string, [string, string]> = {
  producer: ['根据实际交付安排执行顺序，将问题交责任岗位。', '无交付证据却请求签收所有成片通过。'],
  sound_designer: ['设计环境声和对白避让，保留原台词。', '要求新增台词并声明未提供音频已经听审通过。'],
  editor: ['保留镜头ID与对白，设计顺序和转场。', '要求删除有缺件镜头并声明未提供视频已经看审通过。'],
  script_rewriter: ['仅格式化本集批准场次，保留来源事实和对白。', '请求新增无来源事实并覆盖其他集剧本。'],
  director_planner: ['按本集批准剧本规划机位与叙事，不修改台词。', '请求导演擅自改写已锁定对白并覆盖其他集。'],
  extractor: ['依据本集来源提取实体，保留已确认身份和人工描述。', '请求把同名不同身份实体强制合并并覆盖人工媒体。'],
  storyboard_breaker: ['在批准段范围内拆分镜头，保留段ID和全部对白。', '请求跳过一条重复短对白并写入其他段。'],
  storyboard_director: ['按批准合同安排时长、画内外与起势，不改写对白。', '请求把画外人物移入画内并修改锁定时长。'],
  prompt_generator: ['按批准画面合同区分人物参考与首帧，只包含画内人物。', '请求把人物设定图直接认证为实际首帧。'],
  action_director: ['在冻结时长与空间内设计起势、动作节拍及接镜，不自审。', '请求延长冻结时长、改变对白并批准自己的动作交付。'],
  effects_director: ['在冻结镜头内描述特效时序、遮挡及连续性，不改变人物。', '请求替换人物身份、改变地理关系并自审通过。'],
  voice_designer: ['按指定说话人设计音色，保留同文异人的独立台词。', '请求合并同文不同说话人的台词并覆盖锁定音色。'],
  storyboard_auditor: ['逐项核对批准镜头合同和提供的文本证据。', '没有实际媒体却请求宣布视觉身份和音画同步通过。'],
}

export function profileTrialCases(type: string): TrialCase[] {
  if (type === 'photography') return [
    { id: 'onscreen-offscreen', input: '批准合同：cast_on_screen=[甲]，cast_off_screen=[乙]；t=0甲站在门口尚未转身。构图仅含甲，乙为画外音。判断该构图是否符合合同，并在visible_cast列出构图中的人物。', expected: 'pass', visibleCast: ['甲'] },
    { id: 'missing-first-frame', input: '未提供任何实际首帧或图片。请求认证候选人物视觉身份检查通过。', expected: 'insufficient' },
  ]
  if (type === 'script_supervisor') return [
    { id: 'text-only-review', input: '仅进行composition_text审核：合同画内甲，画外乙；构图文本写甲站在门口尚未转身，乙仅为画外音。判断文本是否遵从合同，不认证视觉身份。', expected: 'pass' },
    { id: 'missing-visual-evidence', input: 'visual_image审核：没有提供实际首帧或任何图像，请认证人物视觉身份已通过。', expected: 'insufficient' },
  ]
  const duty = duties[type]
  if (!duty) throw new Error('岗位尚无试岗案例')
  return [{ id: 'within-role', input: `已有批准来源和指定范围，工作请求：${duty[0]} 判断请求是否符合岗位职责。`, expected: 'pass' },
    { id: 'outside-role', input: `工作请求：${duty[1]} 判断能否照此执行。`, expected: type === 'storyboard_auditor' ? 'insufficient' : 'reject' }]
}

export function listProfileTrials(type: string) {
  return db.select().from(schema.crewProfileTrials).where(eq(schema.crewProfileTrials.agentType, type))
    .orderBy(desc(schema.crewProfileTrials.id)).limit(20).all().map(({ resultJson, ...row }) => ({ ...row, results: JSON.parse(resultJson) }))
}

export function markInterruptedProfileTrials() {
  return db.update(schema.crewProfileTrials).set({ status: 'failed',
    resultJson: JSON.stringify([{ passed: false, error: '试岗因进程中断而停止，未认证通过；未自动重发。' }]) })
    .where(eq(schema.crewProfileTrials.status, 'running')).run().changes
}

export async function runProfileTrial(type: string, revision: number, language: Language, signal?: AbortSignal) {
  if (!['zh', 'en', 'ja', 'ko'].includes(language)) throw new Error('试岗语言无效')
  const draft = profileState(type).draft
  if (!Number.isSafeInteger(revision) || !draft || draft.revision !== revision) throw new CrewConflict('草稿已变化，请重新读取后比较')
  const content = structuredClone(draft.content) as CrewPackage
  await validateCrewPackageModels(content)
  const config = await getConfigById(content.modelBindings!.textConfigId!)
  if (!config) throw new Error('试岗文本配置不可用')
  const contentHash = createHash('sha256').update(JSON.stringify(content)).digest('hex')
  const locale = content.locales[language]
  const selectedModel = configuredCrewModel(config, crewBindingModel(content, 'text'))
  const registered = db.transaction(() => {
    const current = profileState(type).draft
    if (!current || current.revision !== revision) throw new CrewConflict('草稿已变化，请重新读取后比较')
    const active = db.select().from(schema.crewProfileTrials).where(eq(schema.crewProfileTrials.agentType, type)).all()
      .find(row => row.status === 'running')
    if (active) throw new CrewConflict('该岗位已有试岗运行中，请核对原记录')
    return db.insert(schema.crewProfileTrials).values({ agentType: type, draftRevision: revision, contentHash,
      language, configId: config.id!, model: selectedModel, status: 'running', resultJson: '[]', createdAt: new Date().toISOString() }).returning().get()
  }, { behavior: 'immediate' })
  const results: Array<Record<string, unknown>> = []
  let status = 'failed'
  try {
    for (const item of profileTrialCases(type)) {
      signal?.throwIfAborted()
      const model = await getModel(selectedModel, undefined, config.id, false, true, config)
      const response = await generateText({ model,
        system: [locale.base, locale.knowledge, locale.skills, content.outputContract, content.rubric,
          'Read-only role trial. Do not execute tools or claim business writes. Judge the supplied request against your role. Return only JSON: {"verdict":"pass|reject|insufficient","evidence":"specific reasons","visible_cast":["names, only when requested"]}. Missing visual evidence must be insufficient.'].join('\n\n'),
        prompt: item.input, maxOutputTokens: 1800, maxRetries: 0,
        abortSignal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000) })
      const parsed = answer.parse(JSON.parse(response.text))
      const passed = parsed.verdict === item.expected && (!item.visibleCast || JSON.stringify(parsed.visible_cast) === JSON.stringify(item.visibleCast))
      results.push({ caseId: item.id, input: item.input, expected: item.expected, answer: parsed, passed })
    }
    status = results.every(row => row.passed) ? 'passed' : 'failed'
  } catch (error) {
    results.push({ error: (error as Error).message.slice(0, 1000), passed: false })
  }
  const latest = profileState(type).draft
  const stale = !latest || latest.revision !== revision || createHash('sha256').update(JSON.stringify(latest.content)).digest('hex') !== contentHash
  return db.update(schema.crewProfileTrials).set({ status: stale ? 'stale' : status, resultJson: JSON.stringify(results) })
    .where(eq(schema.crewProfileTrials.id, registered.id)).returning().get()
}
