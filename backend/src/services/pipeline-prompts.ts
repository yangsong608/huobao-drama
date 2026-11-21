/**
 * 分镜流水线 · 三段消息构建与默认 Runner（计划点2 自 storyboard-pipeline.ts 拆出）
 *
 * 骨架预拆 / 逐镜修补 / 声音设计三段提示词与默认 mastra Runner；
 * payload 构建器（skeletonPayload / previousShotPayload / repairPreviousStoryboards）
 * 供 pipeline-stages 与 pipeline-shot-ops 复用。
 * mastra 延迟加载保持在 Runner 函数内的动态 import，不提升到模块顶层。
 */
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { logTaskError, logTaskProgress, logTaskSuccess } from '../utils/task-logger.js'
import { buildPlannedShotsBlock } from './storyboard-planner.js'
import { deriveProjectNegativeConstraints, formatProjectNegativeAnalysis } from './project-negative-constraints.js'
import { buildSceneBindingBlock, getCanonicalSceneGroups } from './scene-canonical.js'
import { buildSceneContractBlock, getSceneContractMap } from './scene-contract.js'
import { formatIntentPlanBlock, intentLabel, parseActionPlan, parseNarrationPlan } from './shot-intent-plan.js'
import {
  intentPlanFromSkeleton,
  liveStoryboards,
  nonWsLength,
  parseJsonArray,
  skeletonSpeechSegments,
  storyboardCharacterIds,
  type PipelineJobRow,
  type PipelineState,
  type RepairRunnerInput,
  type SkeletonRow,
  type SkeletonRunnerInput,
  type SoundRunnerInput,
} from './pipeline-views.js'

export function skeletonPayload(skeleton: SkeletonRow) {
  return {
    id: skeleton.id,
    storyboard_number: skeleton.storyboardNumber,
    title: skeleton.title || '',
    scene_id: skeleton.sceneId,
    location: skeleton.location || '',
    time: skeleton.time || '',
    character_ids: parseJsonArray(skeleton.characterIds),
    prop_ids: parseJsonArray(skeleton.propIds),
    duration: skeleton.duration || 0,
    transition: skeleton.transition || 'cut',
    continuity: skeleton.continuity || '',
    action_summary: skeleton.actionSummary,
    action_start: skeleton.actionStart || '',
    action_end: skeleton.actionEnd || '',
    coverage_type: skeleton.coverageType || '',
    shot_type: skeleton.shotType || '',
    subject: skeleton.subject || '',
    plan_unit_id: skeleton.planUnitId || '',
    action_arc: (() => {
      try { return JSON.parse(skeleton.actionArcJson || 'null') } catch { return null }
    })(),
    speech_requirement: (() => {
      try { return JSON.parse(skeleton.speechRequirementJson || 'null') } catch { return null }
    })(),
    speech_segments: skeletonSpeechSegments(skeleton),
    narrative_run: (() => {
      try { return JSON.parse(skeleton.narrativeRunJson || 'null') } catch { return null }
    })(),
    boundary_type: skeleton.boundaryType || '',
    boundary_word: skeleton.boundaryWord || '',
    boundary_out: (() => {
      try { return JSON.parse(skeleton.boundaryOutJson || '{}') } catch { return {} }
    })(),
    screen_left: skeleton.screenLeft || '',
    screen_right: skeleton.screenRight || '',
    axis_side: skeleton.axisSide || '',
    landmark_side: skeleton.landmarkSide || '',
    intent_type: skeleton.intentType || '',
    narration: parseNarrationPlan(skeleton.narrationJson),
    action_plan: parseActionPlan(skeleton.actionPlanJson),
    plan_version: skeleton.planVersion || 1,
    source_excerpt: skeleton.sourceExcerpt,
    status: skeleton.status,
    attempts: skeleton.attempts || 0,
  }
}

export function previousShotPayload(row: typeof schema.storyboards.$inferSelect) {
  return {
    id: row.id,
    storyboard_number: row.storyboardNumber,
    scene_id: row.sceneId,
    sceneId: row.sceneId,
    description: row.description || '',
    video_prompt: row.videoPrompt || '',
    videoPrompt: row.videoPrompt || '',
    transition: row.transition || 'cut',
    continuity: row.continuity || '',
    duration: row.duration || 0,
    character_ids: storyboardCharacterIds(row.id),
    characterIds: storyboardCharacterIds(row.id),
  }
}

/** 单段拆分的 staging 镜头号在远离旧分镜的高位；衔接上下文只取本条新链或目标段之前的旧镜。 */
export function repairPreviousStoryboards(
  row: PipelineJobRow,
  state: PipelineState,
  skeleton: SkeletonRow,
): Array<typeof schema.storyboards.$inferSelect> {
  const before = liveStoryboards(row.episodeId)
    .filter(item => item.storyboardNumber < skeleton.storyboardNumber)
  if (!state.scope) return before.slice(-2)
  const staging = before.filter(item => String(item.status || '') === 'staging')
  if (staging.length) return staging.slice(-2)
  const previous = state.scope.previousStoryboard
  if (!previous) return []
  const previousRow = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, previous.id))
    .get()
  return previousRow && !previousRow.deletedAt ? [previousRow] : []
}

function buildSkeletonMessage(input: SkeletonRunnerInput, sceneBindingBlock: string, sceneContractBlock: string) {
  const chunkChars = nonWsLength(input.chunk.script)
  const previousBlock = input.previousDrafts.length
    ? input.previousDrafts.map(draft => `- 第 ${draft.storyboard_number} 镜：${draft.action_summary || ''}（场景 ${draft.scene_id ?? '未绑定'}，${draft.duration || 0} 秒，转场 ${draft.transition || 'cut'}）`).join('\n')
    : '（本段是第一段，没有前序骨架）'
  const plannedCount = input.plannedShots.length
  return [
    input.baseMessage.trim(),
    '',
    `## 四段式管线 · 第一段：预拆骨架（第 ${input.chunk.index + 1}/${input.totalChunks} 段）`,
    `本段范围：${input.chunk.label}，约 ${chunkChars} 字；镜头号由系统从第 ${input.shotStart} 镜连续分配。`,
    '',
    buildPlannedShotsBlock(input.plannedShots, input.narrationForm),
    '',
    '### 本段任务',
    `- 拆分主算法已经按「台词→场景→说话人→节拍→分镜」完成预拆分，本段固定 ${plannedCount} 个骨架；你的任务不是重新拆分，而是逐条补全语义字段后保存。`,
    '- 必须严格按上面清单的顺序和数量调用 save_storyboard_skeletons；禁止增删、合并、拆分、改镜头号或改摘录边界。',
    '- source_excerpt、duration、台词、动作起点/终点、shot_type 由系统锁定；scene_id 已给出的必须沿用，显示“场景待绑定”的由你补绑；即使你传了不同摘录/时长，服务端也会按锁定量覆盖。',
    '- 需要你补全：action_summary（谁做什么）、character_ids、prop_ids、title、transition、continuity、coverage_type、boundary_type、boundary_word、screen_left/right、axis_side、landmark_side。',
    '- 有“发声要求”的镜头（原文只有揽客/吆喝/唱喝等动作，没有具体词）必须补 inferred_speaker 和 inferred_dialogue；台词要符合人物和动作语境，不得与原文其他信息冲突。',
    '- 不写最终台词，不写 video_prompt，不写 BGM/环境声；这些留给逐镜修补和声音设计。',
    '- action_summary 只写谁做什么、动作起点和终点，一句话；不要写台词原文。',
    '- 同一场第一镜必须补全画面左/右、轴线、地标侧，作为场景地理契约的建立镜；后续镜头逐字沿用，不得因为说话人变化交换左右。',
    '- boundary_type 取 speech/action/reaction/scene/time；boundary_word 只在确有过渡词时填写，且过渡词只能出现一次。',
    '- 每个骨架必须绑定 canonical 场景；同名场景只选主场景，不要用别名。',
    '- 直接调用 save_storyboard_skeletons 保存本段全部骨架；全部保存完成前不要结束。',
    '',
    '### 前序骨架（用于本段第一镜承接，不要重复拆）',
    previousBlock,
    sceneContractBlock ? `\n${sceneContractBlock}` : '',
    sceneBindingBlock ? `\n${sceneBindingBlock}` : '',
    '',
    `### 本段剧本片段（${input.chunk.label}）`,
    input.chunk.script,
  ].filter(Boolean).join('\n')
}

function coverageInstruction(coverage: string, subject: string): string[] {
  const value = String(coverage || '').trim().toLowerCase()
  if (!value) return []
  if (value === 'insert') {
    return [`- 插入镜要求：画面主体必须是「${subject || '关键细节'}」的近景/俯拍（道具、手部、脖颈、腰间、火焰等），不得改成说话人中景；台词如有只能作画外音。`]
  }
  if (value === 'reaction') {
    return [`- 反应镜要求：画面主体是听者/旁观者${subject ? `（${subject}）` : ''}，不要拍说话人正脸；台词如有，由画外音或对方声音进入。`]
  }
  if (value === 'reverse') {
    return ['- 反打要求：从对话另一方的机位拍，构图必须和上一镜 Master 明确不同，不要重复同一侧双人构图。']
  }
  if (value === 'master') {
    return ['- Master 要求：先建立/保持双人空间、屏幕左右和轴线，不切无依据的新角度。']
  }
  return []
}

async function buildRepairMessage(input: RepairRunnerInput) {
  const projectNegative = await deriveProjectNegativeConstraints(input.dramaId, input.episodeId)
  const skeleton = skeletonPayload(input.skeleton)
  const intentPlan = intentPlanFromSkeleton(input.skeleton)
  const previousBlock = input.previousShots.length
    ? input.previousShots.map(shot => [
        `### 第 ${shot.storyboard_number} 镜（已修补成稿）`,
        `场景：${shot.scene_id ?? '未绑定'}｜时长：${shot.duration || 0} 秒｜转场：${shot.transition || 'cut'}`,
        `description：${shot.description || ''}`,
        `video_prompt：\n${shot.video_prompt || ''}`,
      ].join('\n')).join('\n\n')
    : '（本镜是第一镜，没有前镜）'
  const previousDispatch = input.previousShots.length
    ? String(input.previousShots[input.previousShots.length - 1]?.video_prompt || '')
        .split('\n')
        .find(line => /画面调度\s*[：:]/.test(line)) || ''
    : ''
  const speechBlock = Array.isArray(skeleton.speech_segments) && skeleton.speech_segments.length
    ? skeleton.speech_segments.map((item: any, index: number) => `${index + 1}. ${item.speaker || '角色'}：「${item.text || ''}」`).join('\n')
    : '（计划层没有台词；本镜不得自行加台词）'
  const boundary = skeleton.boundary_out && typeof skeleton.boundary_out === 'object' ? skeleton.boundary_out : {}
  const nextBlock = input.nextDrafts.length
    ? input.nextDrafts.map(draft => `- 第 ${draft.storyboard_number} 镜草稿：${draft.action_summary || ''}（场景 ${draft.scene_id ?? '未绑定'}，${draft.duration || 0} 秒）`).join('\n')
    : '（本镜是最后一镜）'
  const issueBlock = input.issues.length
    ? `\n### 上一轮校验问题（必须逐条修正）\n${input.issues.map((issue, index) => `${index + 1}. ${issue}`).join('\n')}`
    : ''
  return [
    `## 四段式管线 · 第二段：逐镜修补（第 ${skeleton.storyboard_number} 镜，第 ${input.attempt + 1} 次）`,
    '先调用 read_storyboard_pipeline_context 读取完整上下文，再逐字理解原文，最后只保存这一镜。',
    '',
    '### 目标骨架（计划层，边界已定）',
    `- 骨架 ID：${skeleton.id}（保存时必须回传 skeleton_id=${skeleton.id}）`,
    `- 镜头号：${skeleton.storyboard_number}`,
    `- 标题：${skeleton.title || ''}`,
    `- 场景：${skeleton.location || ''}（scene_id=${skeleton.scene_id ?? '待绑定'}）`,
    `- 人物 ID：${skeleton.character_ids.join(',') || '无'}`,
    `- 道具 ID：${skeleton.prop_ids.join(',') || '无'}`,
    `- 时长：${skeleton.duration} 秒`,
    `- 动作摘要：${skeleton.action_summary}`,
    `- 镜头类型：${skeleton.shot_type || '未写'}；主体：${skeleton.subject || '场景'}`,
    `- 动作起点：${skeleton.action_start || '未写'}`,
    `- 动作终点：${skeleton.action_end || '未写'}`,
    ...(skeleton.action_arc ? [`- 动作弧：${skeleton.action_arc.initial} → ${skeleton.action_arc.result}`] : []),
    ...(skeleton.speech_requirement ? [`- 发声要求：${skeleton.speech_requirement.speaker || '角色'}「${skeleton.speech_requirement.basis}」`] : []),
    `- 覆盖类型：${skeleton.coverage_type || '未写'}${skeleton.subject ? `；画面主体：${skeleton.subject}` : ''}`,
    ...coverageInstruction(skeleton.coverage_type, skeleton.subject),
    `- 计划台词（只能逐字使用这些，不得新增/删除/改写）：\n${speechBlock}`,
    `- 边界类型：${skeleton.boundary_type || '未写'}；过渡词：${skeleton.boundary_word || '无'}`,
    `- 上一镜尾状态：${boundary.fromEndState || '未写'}`,
    `- 本镜起状态：${boundary.toStartState || '未写'}`,
    `- 同场画面常量：画面左 ${skeleton.screen_left || '未写'}；画面右 ${skeleton.screen_right || '未写'}；轴线 ${skeleton.axis_side || '未写'}；地标侧 ${skeleton.landmark_side || '未写'}`,
    `- 原文摘录：\n${skeleton.source_excerpt}`,
    ...(intentPlan ? ['', formatIntentPlanBlock(intentPlan)] : []),
    '',
    '### 完整场次原文（补台词、动作、调度的依据）',
    input.sceneText,
    ...(input.novelSceneText ? [
      '',
      '### 原始小说场景（语义优先级最高；台词是否该补、该说什么以小说为准）',
      input.novelSceneText,
    ] : []),
    '',
    '### 前镜成稿（承接尾动作、视线、站位、轴线、屏幕左右）',
    previousBlock,
    ...(previousDispatch ? ['', '### 上一镜画面调度（本镜必须逐字沿用）', previousDispatch] : []),
    '',
    '### 后镜草稿（只用于判断本镜动作终点，不要提前写后镜）',
    nextBlock,
    issueBlock,
    ...(input.previousFrameAnchor ? [
      '',
      '### 首帧锚点（已作为首帧输入）',
      `本镜首帧固定为第 ${input.previousFrameAnchor.shotNumber} 镜末帧；0 秒必须从该帧的人物身份、手部姿势、视线和道具位置继续，禁止重新摆姿势、换前景道具或改机位。`,
    ] : []),
    '',
    '### 修补要求（最高优先级）',
    '1. 镜头意图计划是唯一裁定：计划有台词就逐字写进 description 和 video_prompt；计划没有台词就不得自行加台词。发声动作没有具体词时，只能在计划层补出原文依据后再使用，不能直接创作。',
    ...(intentPlan?.narration.mode === 'none' && intentPlan.action.category !== 'none' && intentPlan?.narration.form !== 'narration'
      ? [`1.1 本镜意图为${intentLabel(intentPlan.intent)}：禁止旁白、画外音、内心独白；除计划台词与骨架发声要求外不得新增角色台词。按动作编排写连续动作、特效、机位与声音元素，画面不要出现张嘴说话。`]
      : []),
    ...(intentPlan?.narration.mode === 'source'
      ? [`1.2 本镜旁白只能作为画外音逐字使用：${intentPlan.narration.lines.map(line => `「${line}」`).join('；')}；格式为「旁白（画外音）：「原文」」；画面人物嘴唇闭合，不张嘴。`]
      : []),
    ...(intentPlan?.narration.mode === 'adapted'
      ? [`1.2 本镜旁白为改写式画外音：以计划素材改写为第三人称完整句，可写情绪/心理/前因，称呼用项目规范名，不得逐字复述对白；格式「旁白（画外音）：「改写旁白」」，逐字同时写入 description 和 video_prompt；旁白与对白不得在同一时间帧；旁白在标点处分段，禁止词中断开；旁白总字数不超过 ${intentPlan.narration.budgetChars} 字；画面人物嘴唇闭合，不张嘴。`]
      : []),
    ...(skeleton.narrative_run?.compressed
      ? ['1.3 本镜由多个连续叙述节拍压缩而成：必须用一个连续机位完成，禁止切镜；按时间顺序压缩为连续运镜，删掉重复动作，不要写成多个子镜头。']
      : []),
    '2. description 直接写一个连续镜头：谁 + 具体动作 + 肢体细节 + 表情 + 站位/视线；不要写【镜头1】这类编号，禁止子镜头切镜。',
    '3. video_prompt 固定四区：信息头 → 画面调度（画面左/右、过肩、背景地标屏幕侧、轴线、动作起点/终点）→ 时间帧 → 负面约束。',
    intentPlan?.narration.form === 'narration'
      ? '4. 时间帧从 0 连续写到 duration，每段 1-6 秒；台词与旁白按正常语速分配（最终以 TTS 音频为准）；台词逐字复制 description；旁白与台词分时不重叠。'
      : '4. 时间帧从 0 连续写到 duration，每段 1-6 秒；台词按正常语速分配（最终以 TTS 音频为准）；台词逐字复制 description。',
    '5. 不写完整 BGM/环境声风格；声音由第四步统一设计。',
    '6. 不得改变计划层的边界：上一镜尾状态和本镜起状态必须接上；过渡词只允许出现一次，不能在本镜和上一镜重复。',
    '7. 同一场戏必须逐字沿用上一镜的画面左/右、地标侧、轴线；不得因为说话人变化交换左右；需要换边/越轴时先插中性镜头，不要在本镜硬翻。',
    '8. 多角色同框时只有说话人张嘴；其他角色嘴唇闭合、不说话、不做说话动作。',
    '9. 同一说话人的一句台词尽量放在一个时间帧；装不下就在原文标点处拆到相邻分镜，不要在本镜拆成多段轮流说话。',
    '10. 只调用 save_repaired_storyboard 保存这一镜；不要批量保存、不要修改其它镜头。',
    '11. 服务端拒绝时按错误清单修同一镜后重试，最多 2 次；不要跳过。',
    `12. 负面约束按项目分析生成：只出现画内人物；不换脸/换装/加人；不生成字幕；${projectNegative.rule}。`,
    `13. ${formatProjectNegativeAnalysis(projectNegative)}。`,
    ...(Array.isArray(skeleton.speech_segments) && skeleton.speech_segments.length ? [
      '14. 保存前逐句核对：以下台词必须原样出现在 description 和 video_prompt，缺任意一句都会被拒绝并重试：',
      speechBlock,
    ] : []),
  ].join('\n')
}

function buildSoundMessage(input: SoundRunnerInput) {
  const shots = input.shots.map(shot => [
    `- 第 ${shot.shot_number} 镜｜场景 ${shot.scene_id ?? '未绑定'}｜${shot.location || ''}｜${shot.time || ''}｜${shot.duration} 秒｜转场 ${shot.transition}`,
    `  description：${String(shot.description || '').replace(/\s+/g, ' ').slice(0, 180)}`,
    `  有无台词：${shot.has_dialogue ? '有' : '无'}${shot.intent_type ? `｜意图：${shot.intent_type}` : ''}`,
  ].join('\n')).join('\n')
  return [
    '## 四段式管线 · 第四段：场景/剧情级声音设计',
    '所有普通分镜已通过逐镜校验。先调用 read_storyboard_pipeline_context 读取全部分镜，再按场景/剧情归组声音单元。',
    '',
    '### 分镜清单',
    shots,
    '',
    '### 设计规则',
    '1. 声音单元是场景/剧情单位，可覆盖多个分镜甚至跨场；过渡分镜归入相邻单元。',
    '2. 同一地点/时间/连续动作/同一情绪段落组成一个声音单元；单元内 BGM 只建立一次，后续镜头延续不重启。',
    '3. BGM 弧可以跨场：换场用淡出/淡入，不重新起一段同风格音乐。',
    '4. 环境声按地点/时间建立底噪；群众声按公开场所、人群密度、围观/观众/街市等场景建立不可辨识的人声底噪，可与环境声叠加，但不能有清晰台词。',
    '5. 画内音效（门、脚步、锅灶、碗筷、火焰、针管等）只出现在对应动作镜头；每个场景至少一条环境声，公开/人群场景至少一条群众声。',
    '6. 静默是合法设计；无 BGM/环境声时明确写静默，不重复默认风格。战斗/比拼/动作镜只设计动作音效、环境声与群众声，不添加旁白或人声台词。',
    '7. 每个普通分镜必须被环境声或静默线索覆盖；BGM/环境声/静默同轨不能重叠，群众声可在同一单元内连续铺底。',
    '8. 同一单元只能有一条 BGM 线索；禁止每镜重新起 BGM。',
    '9. 单镜 BGM 只写短增量（进入/延续/淡出/静默），禁止重复完整 BGM 风格；环境声/群众声每镜重复同一段底噪描述，保证逐镜生成一致。',
    '',
    '### 保存',
    '调用 save_sound_plan 保存：delivery 选 native 或 post；每条 cue 写 unit_key、unit_label、kind（bgm/ambience/crowd/sfx/silence）、from_shot_number、to_shot_number、description，可选 intensity/entry/exit。',
    '只提交一份覆盖全集的计划，不要逐镜保存。',
  ].join('\n')
}

export async function defaultSkeletonRunner(input: SkeletonRunnerInput) {
  const { mastra } = await import('../mastra/index.js')
  const agent = mastra.getAgent('storyboard_director')
  if (!agent) throw new Error('分镜导演 Agent 不可用')
  const groups = await getCanonicalSceneGroups(input.dramaId)
  const sceneBindingBlock = buildSceneBindingBlock(input.chunk.script, groups)
  const contracts = [...(await getSceneContractMap(input.dramaId)).values()]
  const sceneContractBlock = buildSceneContractBlock(contracts)
  const started = Date.now()
  logTaskProgress('StoryboardPipeline', 'skeleton-agent-start', {
    jobId: input.jobId,
    chunk: `${input.chunk.index + 1}/${input.totalChunks}`,
    label: input.chunk.label,
    chars: input.chunk.script.length,
    plannedShots: input.plannedShots.length,
    previousShots: input.previousDrafts.length,
  })
  try {
    await agent.generate(
      [{ role: 'user', content: buildSkeletonMessage(input, sceneBindingBlock, sceneContractBlock) }],
      { maxSteps: 12, requestContext: input.requestContext },
    )
    logTaskSuccess('StoryboardPipeline', 'skeleton-agent-done', {
      jobId: input.jobId,
      chunk: `${input.chunk.index + 1}/${input.totalChunks}`,
      elapsedMs: Date.now() - started,
    })
  } catch (error) {
    logTaskError('StoryboardPipeline', 'skeleton-agent-failed', {
      jobId: input.jobId,
      chunk: `${input.chunk.index + 1}/${input.totalChunks}`,
      elapsedMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}

export async function defaultRepairRunner(input: RepairRunnerInput) {
  const { mastra } = await import('../mastra/index.js')
  const agent = mastra.getAgent('storyboard_director')
  if (!agent) throw new Error('分镜导演 Agent 不可用')
  await agent.generate(
    [{ role: 'user', content: await buildRepairMessage(input) }],
    { maxSteps: 24, requestContext: input.requestContext },
  )
}

export async function defaultSoundRunner(input: SoundRunnerInput) {
  const { mastra } = await import('../mastra/index.js')
  const agent = mastra.getAgent('storyboard_director')
  if (!agent) throw new Error('分镜导演 Agent 不可用')
  await agent.generate(
    [{ role: 'user', content: buildSoundMessage(input) }],
    { maxSteps: 16, requestContext: input.requestContext },
  )
}
