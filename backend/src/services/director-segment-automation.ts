/**
 * D1 段级拍摄方案的两岗编排：导演 AI + 摄影（摄像）AI 共同产出。
 *
 * 职责边界（docs/说明.md 3.2）：
 * - 导演 AI 写每段的场景位置、画面调度、镜头切换序列与叙事目的，不写机位三要素；
 * - 摄影 AI 在导演的镜头序列上补每镜的机位三要素（camera）与切换理由（cutReason），
 *   不得改导演写的 beatIds / purpose / blocking / 场景位置；
 * - 两岗产物合并后由确定性校验检查完整性，未通过不进入分镜计划。
 *
 * 与旧的「一个 director_planner 写 keyShots」并行存在：段级方案走本模块，
 * 旧 keyShots 仍是 D1 的向后兼容字段，直到全部分镜都消费段级方案。
 */
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { executeCrewRole } from './crew-role-execution.js'
import { buildBeatSheet } from './beat-shot-plan.js'
import { captureSceneContractMap } from './scene-contract.js'
import { captureCanonicalSceneGroups } from './scene-canonical.js'
import { deriveSceneCoverageRules, ruleForScene } from './scene-coverage-rules.js'
import {
  buildCinematographerSegmentPrompt,
  buildDirectorSegmentPrompt,
  normalizeSegmentPlans,
  resolveSegmentShotCast,
  validateSegmentPlans,
  type SegmentCutType,
  type SegmentPlan,
  type SegmentShot,
} from './director-segment-plan.js'
import {
  CINEMATOGRAPHER_SHAPE,
  DIRECTOR_SEGMENT_SHAPE,
  buildSchema,
  looseParse,
} from './director-segment-contract.js'

/**
 * 导演/摄影的校验 schema 都由契约生成（director-segment-contract.ts），
 * 任务书的 JSON 骨架也来自同一份契约——两边同源，结构上不可能再漂移。
 * looseParse 兼容 AI 多包一层或直接回数组；字段本身仍按契约校验。
 */
const directorSegmentSchema = buildSchema(DIRECTOR_SEGMENT_SHAPE)
// 自修用：AI 偶发漏写 castOnScreen / propsOnScreen / kind / shotFunction 时不整段作废
// （两岗 AI 的钱已经花了），先按同一确定性规则补齐并留痕，而不是把整段成果丢掉让用户重跑。
// cutType 不进 relax：漏写只记 warning，校验不会因此报错，放宽反而会让「无效切换点」失去判据。
const directorSegmentSchemaRelaxedCast = buildSchema(DIRECTOR_SEGMENT_SHAPE, {
  relax: ['castOnScreen', 'propsOnScreen', 'kind', 'shotFunction'],
})
const cameraSegmentSchema = buildSchema(CINEMATOGRAPHER_SHAPE, { relax: ['cutType'] })

/** 摄影岗交来的 cutType 只认契约里的枚举值；非法值当没写，由校验记 warning。 */
function normalizeCutType(raw: unknown): SegmentCutType | '' {
  const value = String(raw || '').trim()
  const allowed: SegmentCutType[] = [
    'scene_change', 'subject_change', 'insert_detail', 'time_jump', 'space_change', 'information_turn',
  ]
  return (allowed.find(item => item === value) || '') as SegmentCutType | ''
}

/** 单段两岗 AI 调用的预算：超时按「这一段没产出」处理，不能让整集卡死。 */
const SEGMENT_BUDGET_MS = 240_000

/**
 * 给不可中断的 AI 调用加预算。原 promise 后续仍会结算，这里先转成永远 resolve 的结果对象，
 * 避免超时后留下未处理的 rejection。
 */
async function withBudget<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  const tracked = promise.then(
    value => ({ ok: true as const, value }),
    error => ({ ok: false as const, error }),
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })
  try {
    const result = await Promise.race([tracked, timeout])
    if (!result.ok) throw result.error
    return result.value
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export interface ProduceSegmentPlanResult {
  plans: SegmentPlan[]
  issues: ReturnType<typeof validateSegmentPlans>
  producer: { director: string; cinematographer: string }
}

/**
 * 为一个剧本段产出 D1 段级拍摄方案（导演 + 摄影两岗）。
 *
 * 先按剧本段拿到稳定的 BeatSheet 节拍（beat-S01-x），交给导演 AI 决定这一段的
 * 空间、镜头切换与调度；再把导演的镜头序列原样交给摄影 AI 补机位；最后确定性校验。
 * 摄影 AI 只返回 camera 与 cutReason，合并时只取这两个字段，从结构上杜绝改导演内容。
 */
export async function produceSegmentPlanForSegment(input: {
  episodeId: number
  segmentLabel: string
  /** 段级方案由导演与摄影共同产出，阶段标识写进工单便于追溯 */
  stage?: string
  /** 上一次被门禁拦下的条目：重试时逐条写进任务书，否则同一份输入只会得到同一份结果 */
  repairRequirements?: string[]
}): Promise<ProduceSegmentPlanResult> {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, input.episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const script = String(episode.scriptContent || '').trim()
  if (!script) throw new Error('剧集还没有已发布的剧本，不能产出段级拍摄方案')
  const drama = db.select().from(schema.dramas).where(eq(schema.dramas.id, episode.dramaId)).get()
  const characters = db.select().from(schema.characters)
    .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const props = db.select().from(schema.props)
    .where(and(eq(schema.props.dramaId, episode.dramaId), isNull(schema.props.deletedAt)))
    .all()
  // 本集道具资产清单：优先用已关联到本集的道具；一个都没关联时退回项目道具，
  // 免得「资产明明存在、只是没关联」时导演连名字都拿不到，落镜也就绑不上参考图。
  const linkedPropIds = new Set(db.select({ propId: schema.episodeProps.propId })
    .from(schema.episodeProps)
    .where(eq(schema.episodeProps.episodeId, input.episodeId))
    .all()
    .map(row => Number(row.propId))
    .filter(id => Number.isFinite(id) && id > 0))
  const knownProps = (linkedPropIds.size
    ? props.filter(item => linkedPropIds.has(Number(item.id)))
    : props
  ).map(item => String(item.name || '').trim()).filter(Boolean)
  const sceneGroups = captureCanonicalSceneGroups(episode.dramaId)
  const contracts = captureSceneContractMap(episode.dramaId)
  const sheet = buildBeatSheet({
    script,
    characters: characters.map(item => ({ id: item.id, name: item.name })),
    props: props.map(item => ({ id: item.id, name: item.name })),
    sceneGroups,
    sceneContracts: contracts,
  })
  const scene = sheet.scenes.find(item => item.label === input.segmentLabel)
  if (!scene) throw new Error(`剧本里没有 ${input.segmentLabel} 段，不能产出段级拍摄方案`)
  // 覆盖策略与场次镜型规则必须传给导演：不传的话它会写出本场禁用的镜型
  // （实测 ep14 S03 写了 reverse，P1-COVERAGE-01 判 error，整份计划卡在 P1）。
  const approvedD1ForRules = getApprovedD1(input.episodeId)
  const coverageMode = String((approvedD1ForRules as any)?.coverageMode || '')
  const coverageRule = approvedD1ForRules
    ? ruleForScene(deriveSceneCoverageRules({ document: { plan: approvedD1ForRules } }), input.segmentLabel)
    : null
  const stage = input.stage || `director.segment.${input.segmentLabel}`
  // D0 在本段的关键镜头意图：段级序列必须落实它，但不要求一镜对一镜。
  const approvedD0 = getApprovedD0(input.episodeId)
  // 已批准的 D1：提供真实 sceneKey 与原文片段，段级方案要挂到同一个场次上。
  const approvedD1 = getApprovedD1(input.episodeId)
  const d1Scene = pickD1Scene(approvedD1, scene, input.segmentLabel)
  const sceneKey = String(d1Scene?.sceneKey || scene.sceneId || scene.label)
  const d0KeyShots = (Array.isArray(approvedD0?.keyShots) ? approvedD0.keyShots : [])
    .filter(shot => String(shot?.sceneKey || '') === sceneKey)
    .map(shot => ({ purpose: String(shot?.purpose || ''), blocking: String(shot?.blocking || '') }))
  // 场景契约：已有左右/轴线优先沿用，避免段级方案与资产层冲突。
  const contract = contracts.get(Number(scene.sceneId))
  const sceneContract = contract
    ? {
        screenLeft: String((contract as any).screenLeft || ''),
        screenRight: String((contract as any).screenRight || ''),
        axisSide: String((contract as any).axisSide || ''),
        geography: String((contract as any).geography || (contract as any).layout || ''),
      }
    : undefined
  // 原文片段：D1 场次里冻结的逐字引用优先；没有就用节拍自带的原文文本——
  // BeatSheet 的场次没有 sourceRefs，但每个节拍的 text 就是剧本原文，
  // 导演写位置与调度必须以原文为准，不能只给节拍 ID 让模型自己编。
  const sourceExcerpts = (Array.isArray(d1Scene?.sourceRefs) ? d1Scene.sourceRefs : [])
    .map((ref: any) => String(ref?.text || '')).filter(Boolean)
  if (!sourceExcerpts.length) {
    sourceExcerpts.push(...scene.beats
      .map(beat => String((beat as any).text || '').trim())
      .filter(Boolean))
  }

  // 1. 导演 AI：这一段怎么拍——空间、调度、镜头切换序列、叙事目的；不写机位。
  const directorPrompt = buildDirectorSegmentPrompt({
    segmentLabel: scene.label,
    sceneKey,
    location: String(scene.location || ''),
    time: String(scene.time || ''),
    cast: [...scene.cast],
    beats: scene.beats.map(beat => ({
      beatId: beat.beatId,
      kind: beat.kind,
      text: String((beat as any).text || ''),
      estimatedSeconds: numeric((beat as any).estimatedSeconds),
    })),
    coverageMode,
    sourceExcerpts,
    d0KeyShots,
    props: knownProps,
    sceneContract,
    repairRequirements: input.repairRequirements,
    coverageRule,
  })
  // executeCrewRole 只负责取回 JSON；形状校验交给契约（looseParse），
  // 这样既能兼容 AI 的外层包装差异，报错时也能带出具体字段路径。
  // 输出不可用（空返回 / 非 JSON / 截断）时重试一次并把要求写死成「只输出 JSON」。
  // 实测 ep14：S01/S02 的导演岗 1 秒内返回不含 JSON，一次失败就让整段成果归零。
  // 注意：必须把 executeCrewRole 的返回值原样交给 looseParse——
  // 它既可能是已解析的对象，也可能是原始文本，looseParse 两种都认。
  // 这里若先 String(raw) 一下，对象会变成 "[object Object]"，解析必然失败。
  const parseDirector = (raw: unknown) => {
    const strict = looseParse<Record<string, any>>(directorSegmentSchema, raw, 'segments')
    if (strict.ok) return strict
    // 只有「漏写 castOnScreen / propsOnScreen / kind」这几种情况才放宽重解；其它结构错误照旧报错。
    if (/castOnScreen|propsOnScreen|kind/.test(strict.issues)) {
      const relaxed = looseParse<Record<string, any>>(directorSegmentSchemaRelaxedCast, raw, 'segments')
      if (relaxed.ok) return relaxed
    }
    return strict
  }
  let directorRaw = await callRoleWithRetry({
    type: 'director_planner',
    episodeId: input.episodeId,
    stage: `${stage}.director`,
    prompt: directorPrompt,
  })
  let parsed = parseDirector(directorRaw)
  if (!parsed.ok) {
    // 结构不合规（不是空返回）也要带条目重来一次：实测 ep14 S01，模型返回的段对象
    // 没有 segmentLabel，系统只有一句「不符合契约」就放弃了这一段——而它其实只是把
    // 外层包装写歪了。把具体字段错误写回任务书，比直接丢掉整段便宜得多。
    const retryPrompt = buildDirectorSegmentPrompt({
      segmentLabel: scene.label,
      sceneKey,
      location: String(scene.location || ''),
      time: String(scene.time || ''),
      cast: [...scene.cast],
      beats: scene.beats.map(beat => ({
        beatId: beat.beatId,
        kind: beat.kind,
        text: String((beat as any).text || ''),
        estimatedSeconds: numeric((beat as any).estimatedSeconds),
      })),
      coverageMode,
      sourceExcerpts,
      d0KeyShots,
      props: knownProps,
      sceneContract,
      coverageRule,
      repairRequirements: [
        ...(input.repairRequirements || []),
        `上一次返回不符合结构：${parsed.issues}。每个段对象必须带 segmentLabel（原样写 "${input.segmentLabel}"）与 sceneKey，并严格按下面的骨架返回。`,
      ],
    })
    directorRaw = await callRoleWithRetry({
      type: 'director_planner',
      episodeId: input.episodeId,
      stage: `${stage}.director.retry`,
      prompt: retryPrompt,
    })
    parsed = parseDirector(directorRaw)
  }
  if (!parsed.ok) {
    throw new Error(`导演 AI 返回的段级方案不符合契约：${parsed.issues}`)
  }
  const rawSegments = parsed.items
  const picked = rawSegments.find(item =>
    item?.segmentLabel === input.segmentLabel || item?.segment === input.segmentLabel) || rawSegments[0]
  const directorPlan = normalizeSegmentPlans([picked ?? {}])[0]
  if (!directorPlan) throw new Error('导演 AI 没有产出可用的段级拍摄方案')

  // 2. 摄影 AI：只补机位与切换理由；合并时只取这两个字段。
  const cinematographerPrompt = buildCinematographerSegmentPrompt(directorPlan, coverageMode)
  const cameraRaw = await callRoleWithRetry({
    type: 'photography',
    episodeId: input.episodeId,
    stage: `${stage}.cinematographer`,
    prompt: cinematographerPrompt,
  })
  const cameraParsed = looseParse<Record<string, any>>(cameraSegmentSchema, cameraRaw, 'shots')
  if (!cameraParsed.ok) {
    throw new Error(`摄影 AI 返回的机位不符合契约：${cameraParsed.issues}`)
  }
  const cameraShots = cameraParsed.items
  const byId = new Map<string, Record<string, any>>()
  for (const raw of cameraShots) {
    const id = String(raw?.shotId || '')
    if (id) byId.set(id, raw as Record<string, any>)
  }
  const merged: SegmentPlan = {
    ...directorPlan,
    shots: directorPlan.shots.map(shot => {
      const camera = byId.get(shot.shotId)
      const rawCamera = camera?.camera && typeof camera.camera === 'object' ? camera.camera as Record<string, any> : {}
      return {
        ...shot,
        // 只取摄影写的 camera、cutReason 与 cutType；导演字段一个不改。
        camera: {
          shotSize: String(rawCamera.shotSize || ''),
          angle: String(rawCamera.angle || ''),
          movement: String(rawCamera.movement || ''),
        },
        cutReason: String(camera?.cutReason || shot.cutReason || ''),
        cutType: (normalizeCutType(camera?.cutType) || shot.cutType) as SegmentShot['cutType'],
      }
    }),
  }

  // 3. 节拍归属归一：导演 AI 决定「在哪切」，但节拍 ID 的归属是机械事实，
  // 不该让模型自己算。实测模型会把同一节拍写进两个镜（ep13 的 beat-S01-1-1 被 SH01 和 SH02 重复覆盖）。
  // 这里按剧本顺序把每个节拍唯一归给第一个声称它的镜：切点仍是导演定的，只是归属不再重复。
  // 归属后出现空镜（该镜所有节拍都被别人先占了）说明导演的切点自相矛盾，交给校验报错，不静默删镜。
  const beatOrder = new Map(scene.beats.map((beat, index) => [beat.beatId, index]))
  const claimed = new Set<string>()
  for (const shot of merged.shots) {
    const unique = [...new Set(shot.beatIds)]
      .filter(id => beatOrder.has(id) && !claimed.has(id))
      .sort((left, right) => (beatOrder.get(left) ?? 0) - (beatOrder.get(right) ?? 0))
    for (const id of unique) claimed.add(id)
    shot.beatIds = unique
  }

  // 4. 画内人物自修：导演没写 castOnScreen 的镜，按同一确定性规则补齐并留痕。
  // 补齐后这个字段就是 D1 的定稿事实（分镜层直接继承，不再从调度文本猜），
  // 同时用 warning 让审核与界面看得到「这几镜的画内人物是系统补的」。
  const castBackfilled: string[] = []
  for (const shot of merged.shots) {
    if (shot.castOnScreen !== null) continue
    const beats = shot.beatIds
      .map(beatId => scene.beats.find(beat => beat.beatId === beatId))
      .filter(Boolean) as Array<any>
    shot.castOnScreen = resolveSegmentShotCast({
      blocking: shot.blocking,
      cast: [...scene.cast],
      beats,
      positions: merged.space.positions,
    })
    castBackfilled.push(shot.shotId)
  }

  // 5. 确定性完整性校验：段内节拍不重不漏、每镜三要素、每段空间与轴线、
  //    单镜不超时长上限、切换点必须是内容变化。
  const expectedBeats = new Map<string, string[]>([[scene.label, scene.beats.map(beat => beat.beatId)]])
  const beatSeconds = new Map(scene.beats.map(beat => [beat.beatId, Number(beat.estimatedSeconds) || 0]))
  const issues = validateSegmentPlans([merged], expectedBeats, { knownProps, beatSeconds })
  const backfillIssues = castBackfilled.map(shotId => ({
    ruleId: 'D1-SEG-CAST-BACKFILL',
    severity: 'warning' as const,
    message: `${merged.segmentLabel}/${shotId} 导演没有写画内人物，已按调度文本与节拍参与者补齐为：${(merged.shots.find(shot => shot.shotId === shotId)?.castOnScreen || []).join('、') || '无（空镜）'}`,
    evidence: shotId,
    action: '导演补 castOnScreen 后重做该段；系统补齐只是兜底，不替代声明',
  }))
  void drama
  return {
    plans: [merged],
    issues: [...issues, ...backfillIssues],
    producer: { director: 'director_planner', cinematographer: 'photography' },
  }
}

function numeric(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** 一次岗位调用的输出不可用（空返回 / 非 JSON / 截断）时重试一次。 */
const RETRYABLE_OUTPUT_RE = /不含 JSON|JSON 无法解析|未返回正文|达到长度上限|返回 4\d\d|返回 5\d\d|超时|timeout|ECONN|fetch failed/i

/**
 * 岗位 AI 调用 + 输出不可用时重试一次。
 *
 * 只重试「模型没给出可用 JSON」这一类；契约不匹配（字段写错）不重试——
 * 那是提示词与 schema 的问题，重试只是再花一次钱。
 * 重试时把要求写死成「只输出 JSON，不要任何解释」，这是实测最常见的漂移。
 */
async function callRoleWithRetry(input: {
  type: string
  episodeId: number
  stage: string
  prompt: string
}): Promise<unknown> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await executeCrewRole({
        type: input.type,
        episodeId: input.episodeId,
        stage: attempt === 0 ? input.stage : `${input.stage}.retry`,
        schema: z.unknown(),
        prompt: attempt === 0
          ? input.prompt
          : `${input.prompt}\n\n【重要】上一次返回没有可解析的 JSON。这一次只输出一个 JSON 对象，`
            + '不要任何解释、前后缀、Markdown 围栏或省略号。',
      })
    } catch (error) {
      lastError = error
      const message = error instanceof Error ? error.message : String(error)
      if (!RETRYABLE_OUTPUT_RE.test(message)) break
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

/** 同一集的段级方案产出必须串行：自动链路与手动入口同时触发会互相抢 AI 配额。 */
const segmentProduction = new Map<number, Promise<unknown>>()

/**
 * 按集串行：前一次没跑完就排队等它结束再跑。
 * 自动链路与手动「按剧本段补齐」共用这把锁——不共用的话两者仍会并发，
 * 实测并发下两段在 1 秒内拿到空返回。
 */
async function withSegmentLock<T>(episodeId: number, run: () => Promise<T>): Promise<T> {
  const active = segmentProduction.get(episodeId)
  if (active) await active.catch(() => undefined)
  const task = run()
  segmentProduction.set(episodeId, task)
  try {
    return await task
  } finally {
    if (segmentProduction.get(episodeId) === task) segmentProduction.delete(episodeId)
  }
}

/**
 * 等本集正在跑的导演链任务结束。
 *
 * 段级补齐会在 D1 刚采用时立刻发起 AI 调用，而此时 D1 的审核/修复链可能还没收尾——
 * 实测 ep14：段级调用与 10 万字提示的 director.repair 并发，两段在 1 秒内拿到空返回。
 * 只等有限时间：等不到就照常进行，不能因为一条挂死的任务把整集卡住。
 */
async function waitForDirectorChainToSettle(episodeId: number, maxWaitMs = 90_000): Promise<void> {
  const deadline = Date.now() + maxWaitMs
  for (;;) {
    // 只关心导演链（段级自身的调用也以 director. 开头）；其它类型的任务与本流程无关。
    const rows = db.select({ stage: schema.sysTask.stage })
      .from(schema.sysTask)
      .where(and(
        eq(schema.sysTask.episodeId, episodeId),
        eq(schema.sysTask.status, 'processing'),
      ))
      .all()
      .filter(row => String(row.stage || '').startsWith('director.'))
    if (!rows.length || Date.now() >= deadline) return
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
}

/** 取剧集（不存在就抛错）：落库需要 dramaId 来捕获上下文。 */
function episodeOf(episodeId: number): { dramaId: number } {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  return { dramaId: episode.dramaId }
}

/** 已批准的 D0（剧本导演方案）；没有就返回 null，段级方案不因此失败。 */
function getApprovedD0(episodeId: number): Record<string, any> | null {
  return getApprovedPlanOfStage(episodeId, 'preproduction')
}

/** 已批准的 D1（导演拍摄方案）：提供真实 sceneKey 与冻结的原文片段。 */
function getApprovedD1(episodeId: number): Record<string, any> | null {
  return getApprovedPlanOfStage(episodeId, 'production')
}

function getApprovedPlanOfStage(episodeId: number, stage: 'preproduction' | 'production'): Record<string, any> | null {
  try {
    const row = db.select().from(schema.storyboardV2Plans)
      .where(and(
        eq(schema.storyboardV2Plans.episodeId, episodeId),
        eq(schema.storyboardV2Plans.planKind, 'director'),
        eq(schema.storyboardV2Plans.stage, stage),
        eq(schema.storyboardV2Plans.status, 'approved'),
      ))
      .orderBy(desc(schema.storyboardV2Plans.version))
      .get()
    if (!row) return null
    return (JSON.parse(row.planJson || '{}')?.plan || null) as Record<string, any> | null
  } catch {
    return null
  }
}

/**
 * 把 BeatSheet 的段对到 D1 场次。D1 场次顺序与剧本场次一致，
 * 优先按顺序对；顺序对不上时按场次键里的集/场数字兜底，绝不凭空造场次。
 */
function pickD1Scene(
  d1Plan: Record<string, any> | null,
  scene: { label: string; sceneId?: number | null },
  segmentLabel: string,
): Record<string, any> | null {
  const scenes = Array.isArray(d1Plan?.scenes) ? d1Plan.scenes as Array<Record<string, any>> : []
  if (!scenes.length) return null
  const bySegmentField = scenes.find(item =>
    String(item?.segmentLabel || '') === segmentLabel || String(item?.segmentKey || '') === segmentLabel)
  if (bySegmentField) return bySegmentField
  const index = Number(String(segmentLabel).replace(/\D/g, '').replace(/^0+/, '') || '0') - 1
  if (index >= 0 && scenes[index]) return scenes[index]
  void scene
  return null
}

/**
 * 为指定段产出段级拍摄方案，并落成新的 D1 版本。
 *
 * 这是「先把一段做好」的入口：只处理传入的段，其他段保留原有内容。
 * 新版本会把 segmentPlans 写进 D1 的 plan，P1 据此划分大分镜。
 *
 * 关键约束：
 * - 必须先有已批准的 D1（提供场次 sceneKey 与既有内容），否则没有可挂靠的场次；
 * - 段级方案的 segmentLabel 用 BeatSheet 的段标签（S01），sceneKey 用 D1 场次的 sceneKey；
 * - 校验有 error 时不落库，把问题原样返回，不静默采用。
 */
export async function produceSegmentPlansForEpisode(input: {
  episodeId: number
  /** 要产出的剧本段标签，如 ['S01']。空则处理全部段。 */
  segments?: string[]
  createdBy?: string
}): Promise<{
  planId: number
  version: number
  status: string
  produced: string[]
  issues: Array<{ ruleId: string; severity: string; message: string; evidence: string; action: string }>
}> {
  // 手动入口与自动链路共用同一把锁：不锁的话两者并发，会互相抢 AI 配额。
  return withSegmentLock(input.episodeId, () => produceSegmentPlansInternal(input))
}

/** 真正的产出流程；调用方必须已经持有本集的段级锁。 */
async function produceSegmentPlansInternal(input: {
  episodeId: number
  segments?: string[]
  createdBy?: string
}): Promise<{
  planId: number
  version: number
  status: string
  produced: string[]
  issues: Array<{ ruleId: string; severity: string; message: string; evidence: string; action: string }>
}> {
  // 发起 AI 调用前等本集的导演链（审核/修复）收尾：实测 ep14 段级调用与 10 万字提示的
  // director.repair 并发时，两段在 1 秒内拿到空返回。手动入口同样走这里。
  await waitForDirectorChainToSettle(input.episodeId)
  const { getApprovedDirectorPlan, getLatestDirectorPlan, createDirectorPlan } = await import('./director-plan.js')
  const approved = getApprovedDirectorPlan(input.episodeId, 'production')
  if (!approved) throw new Error('本集还没有已批准的导演拍摄方案，不能产出段级拍摄方案')
  const basePlan = approved.document.plan as Record<string, any>
  const baseScenes = Array.isArray(basePlan.scenes) ? basePlan.scenes as Array<Record<string, any>> : []
  if (!baseScenes.length) throw new Error('已批准的导演拍摄方案没有场次，不能产出段级拍摄方案')

  // BeatSheet 段标签 ↔ D1 场次 sceneKey：按场次顺序对齐（D1 场次必须来自 D0，顺序与剧本一致）。
  const allLabels = await beatSheetSegmentLabels(input.episodeId)
  const existing = new Map<string, any>()
  for (const plan of Array.isArray(basePlan.segmentPlans) ? basePlan.segmentPlans : []) {
    const label = String(plan?.segmentLabel || '')
    if (label) existing.set(label, plan)
  }
  // 不传 segments 时只补还没有段级方案的段：每段两次 AI 调用，
  // 已经有的段重跑一遍只是浪费，不会让结果更准。显式传段才强制重做。
  const labels = input.segments?.length
    ? input.segments
    : allLabels.filter(label => !existing.has(label))
  const targetScene = (label: string): Record<string, any> | null => {
    // 场次对应关系必须按全集算：labels 可能只是「还缺的段」，不能拿它的下标去索引场次。
    const index = allLabels.indexOf(label)
    if (index >= 0 && baseScenes[index]) return baseScenes[index]
    // 段标签与场次顺序不一致时按 sceneKey 前缀兜底（S1- / S01-）。
    return baseScenes.find(scene => {
      const key = String(scene.sceneKey || '')
      const digits = label.replace(/\D/g, '').replace(/^0+/, '')
      return digits && key.replace(/\D/g, '').startsWith(digits)
    }) || null
  }

  const produced: string[] = []
  const allIssues: Array<{ ruleId: string; severity: string; message: string; evidence: string; action: string }> = []
  for (const label of labels) {
    const scene = targetScene(label)
    if (!scene) {
      // 这一段没有可挂靠的场次：只影响这一段，不能连累已经产出的段。
      allIssues.push({
        ruleId: 'D1-SEG-SCENE', severity: 'error',
        message: `段 ${label} 在已批准的导演拍摄方案里找不到对应场次`,
        evidence: label, action: '先让 D1 覆盖该场次，再产出段级方案',
      })
      continue
    }
    const attempt = (repairRequirements?: string[]) => withBudget(
      produceSegmentPlanForSegment({
        episodeId: input.episodeId,
        segmentLabel: label,
        stage: `director.segment.${label}`,
        repairRequirements,
      }),
      SEGMENT_BUDGET_MS,
      `段 ${label} 的两岗 AI 超过 ${Math.round(SEGMENT_BUDGET_MS / 1000)} 秒没有返回`,
    )
    let result = await attempt().catch((error: unknown) => {
      // 单段失败只影响这一段：记成 error 交给回执与界面，但绝不阻断其它段落库。
      allIssues.push({
        ruleId: 'D1-SEG-FAILED', severity: 'error',
        message: `段 ${label} 的段级拍摄方案没有产出：${error instanceof Error ? error.message : String(error)}`,
        evidence: label, action: '重试该段；缺的段由下游门禁显式阻断并提示单独补齐',
      })
      return null
    })
    if (!result) continue
    const ownErrorsOf = (value: ProduceSegmentPlanResult) =>
      value.issues.filter(issue => issue.severity === 'error' && issue.ruleId !== 'D1-SEG-MISSING')
    // 自修一次：这一段被门禁拦下时，把「哪一镜超了多少秒、哪两镜该合并、谁的调度写了不入画」
    // 逐条写回任务书重跑这一段。不重试就直接丢整段，等于让用户白花两岗 AI 的钱再从头来一遍；
    // 而只说「再试一次」不给条目，同一份输入只会得到同一份结果。
    if (ownErrorsOf(result).length) {
      const requirements = ownErrorsOf(result)
        .map(issue => `${issue.message}${issue.action ? `（${issue.action}）` : ''}`)
      const retried = await attempt(requirements).catch(() => null)
      if (retried) result = retried
    }
    const plan = result.plans[0]
    if (!plan) continue
    allIssues.push(...result.issues)
    // 自修后仍不合格：不采用这一段，其它段照常落库。
    const ownErrors = ownErrorsOf(result)
    if (ownErrors.length) {
      allIssues.push({
        ruleId: 'D1-SEG-REJECTED', severity: 'error',
        message: `段 ${label} 的段级方案自修一次后仍未通过完整性校验，未采用`,
        evidence: ownErrors.map(issue => issue.message).slice(0, 3).join('；'),
        action: '按提示修正后重做该段',
      })
      continue
    }
    // sceneKey 用 D1 场次的真实 key，段标签用 BeatSheet 标签：两者都写清楚，避免下游匹配不到。
    existing.set(label, { ...plan, sceneKey: String(scene.sceneKey || ''), segmentLabel: label })
    produced.push(label)
  }

  // 产出多少落多少：某一段失败或不合格，只丢那一段。
  // 实测 ep13：S03 一次「模型返回不含 JSON」，S01/S02 的 29 镜成果全部不落库；
  // 实测 ep14：S01/S02 失败、S03 两岗都成功，却因为「本次有 error」把 S03 一起丢掉——
  // 三段互相拖累，等于白跑两段的钱。
  //
  // 落库后缺的段由门禁显式阻断（D1-MAP-SEGMENT / P1-G1），界面能看到「还缺哪段」并单独补；
  // 这比「全部丢弃、什么都不留」更符合「系统自动做的动作不得让用户白做」。
  // 只有一种情况不落库：本次一段都没产出（那落库等于只把旧内容重写一遍，纯属噪音）。
  if (!produced.length) {
    return {
      planId: approved.id,
      version: approved.version,
      status: approved.status,
      produced: [],
      issues: allIssues,
    }
  }

  const nextPlan = {
    ...basePlan,
    segmentPlans: [...existing.values()],
  }
  // 段级方案也是导演计划，必须带 Skill/知识上下文才能落库（createDirectorPlan 的硬要求）。
  // 复用本集已批准 D1 的上下文版本，不重新捕获：段级方案是同一份导演计划的长出内容，
  // 换上下文会让「同一版 D1 的两批内容」记录成不同依据。
  const { captureDirectorPlanContext } = await import('./director-plan-context.js')
  const planContext = approved.document.context && (approved.document.context as any).skills?.hash
    ? approved.document.context as any
    : await captureDirectorPlanContext(episodeOf(input.episodeId).dramaId, 'zh', { episodeId: input.episodeId, stage: 'production' })
  // 落库的不合格段已经在上面逐段剔除，这里不再有「整批不落库」的闸门：
  // 只要本次有合格的段，就落库并采用，缺的段交给下游门禁显式阻断。
  const saved = await createDirectorPlan({
    episodeId: input.episodeId,
    stage: 'production',
    plan: nextPlan,
    sourceKind: 'formatted_script',
    sourcePlanId: approved.document.source.sourcePlanId || undefined,
    createdBy: input.createdBy || 'director_planner:segment',
    expectedInputFingerprint: undefined,
    context: planContext,
  })
  // 段级方案的完整性已由确定性校验把过（节拍不重不漏、每镜三要素、每段空间与轴线）。
  // 这里直接采用新版本，否则 P1 读到的仍是上一版 approved（没有段级方案），
  // 等于白生成一次。采用备注写清依据，不冒充 AI 语义审核。
  //
  // 采用条件是「除缺段外没有 error」：缺段说明还有段没产出，那是要继续补的工作，
  // 不该让已经产出的段在库里躺着不生效——那正是 ep13 里 S01/S02 白跑的原因。
  const { approveDirectorPlan } = await import('./director-plan.js')
  let adopted = saved
  const nonMissingErrors = (saved.issues || []).filter(
    issue => issue.severity === 'error' && issue.ruleId !== 'D1-SEG-MISSING',
  )
  if (!nonMissingErrors.length) {
    try {
      adopted = approveDirectorPlan(saved.id, {
        approvedBy: 'system:director_segment',
        note: `段级拍摄方案（${produced.join('、')}）已按确定性完整性校验采用：段内节拍不重不漏、每镜有 purpose/blocking/camera、每段有场景位置与轴线。`
          + (allIssues.some(issue => issue.ruleId === 'D1-SEG-FAILED' || issue.ruleId === 'D1-SEG-REJECTED' || issue.ruleId === 'D1-SEG-SCENE')
            ? ' 仍有段未产出或未通过校验，由下游门禁阻断并提示单独补齐。'
            : ''),
      })
    } catch {
      // 采用失败时保留草案，返回给调用方处理，不静默当成功。
    }
  }
  return {
    planId: adopted.id,
    version: adopted.version,
    status: adopted.status,
    produced,
    issues: allIssues,
  }
}

/** 本集 BeatSheet 的段标签列表（按剧本顺序）。 */
async function beatSheetSegmentLabels(episodeId: number): Promise<string[]> {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) return []
  const script = String(episode.scriptContent || '').trim()
  if (!script) return []
  const characters = db.select({ id: schema.characters.id, name: schema.characters.name })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const props = db.select({ id: schema.props.id, name: schema.props.name })
    .from(schema.props)
    .where(and(eq(schema.props.dramaId, episode.dramaId), isNull(schema.props.deletedAt)))
    .all()
  const sheet = buildBeatSheet({
    script, characters, props,
    sceneGroups: captureCanonicalSceneGroups(episode.dramaId),
    sceneContracts: captureSceneContractMap(episode.dramaId),
  })
  return sheet.scenes.map(scene => scene.label)
}

/**
 * 自动补齐本集的段级拍摄方案：只处理还没有方案的段，失败不阻断主链。
 *
 * 这是 D1 自动链路的收尾步骤。设计依据（docs/说明.md 3.2）：
 * D1 本身就是「按剧本段的段级拍摄方案」，段级方案不是可选增强，而是分镜划分的唯一依据。
 * 因此自动流程必须在拿到已批准 D1 后补齐它，而不是等用户去点按钮。
 *
 * 不阻断的理由：某一段 AI 超时或校验不过时，整集不该卡死。保留上一版 D1，
 * 让分镜走启发式回退并在计划里标 segments_missing_d1，界面上给「按剧本段补齐」入口。
 * 失败原因写进回执，用户能看到是哪一段没产出。
 */
export async function ensureSegmentPlansForEpisode(input: {
  episodeId: number
  createdBy?: string
}): Promise<{ produced: string[]; skipped: boolean; reason: string }> {
  const receiptKey = `crew.director.segment.${input.episodeId}`
  const writeReceipt = (value: Record<string, unknown>) => {
    const at = new Date().toISOString()
    db.insert(schema.appSettings).values({ key: receiptKey, value: JSON.stringify(value), updatedAt: at })
      .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: JSON.stringify(value), updatedAt: at } })
      .run()
  }
  try {
    const { getApprovedDirectorPlan } = await import('./director-plan.js')
    // 同一集串行：自动链路与手动「按剧本段补齐」同时触发会互相抢 AI 配额，
    // 实测并发下两段在 1 秒内拿到空返回。排队后重新算缺段，通常直接全部命中。
    return await withSegmentLock(input.episodeId, async () => {
      const approved = getApprovedDirectorPlan(input.episodeId, 'production')
      if (!approved) {
        return { produced: [], skipped: true, reason: '本集还没有已批准的导演拍摄方案' }
      }
      const existing = Array.isArray((approved.document.plan as any)?.segmentPlans)
        ? (approved.document.plan as any).segmentPlans as Array<Record<string, any>>
        : []
      const covered = new Set(existing.map(plan => String(plan?.segmentLabel || '')).filter(Boolean))
      const allLabels = await beatSheetSegmentLabels(input.episodeId)
      let missing = allLabels.filter(label => !covered.has(label))
      if (!missing.length) {
        // 全部段都已有方案：清掉历史失败回执，避免界面一直挂着旧原因。
        db.delete(schema.appSettings).where(eq(schema.appSettings.key, receiptKey)).run()
        return { produced: [], skipped: true, reason: '所有剧本段都已有段级拍摄方案' }
      }
      // 缺段自动补跑：AI 输出不可用是偶发的，第二轮只补还缺的段，不重跑已成功的段。
      const produced: string[] = []
      const issues: Array<{ ruleId: string; severity: string; message: string }> = []
      for (let round = 0; round < 2 && missing.length; round += 1) {
        // 已持有本集锁，这里直接走内部流程，避免重复加锁把自己锁死。
        const result = await produceSegmentPlansInternal({
          episodeId: input.episodeId,
          segments: missing,
          createdBy: input.createdBy || 'director_planner:auto_segment',
        })
        produced.push(...result.produced)
        issues.push(...result.issues)
        const refreshed = getApprovedDirectorPlan(input.episodeId, 'production')
        const nowCovered = new Set(
          (Array.isArray((refreshed?.document.plan as any)?.segmentPlans)
            ? (refreshed!.document.plan as any).segmentPlans as Array<Record<string, any>>
            : []).map(plan => String(plan?.segmentLabel || '')).filter(Boolean),
        )
        missing = allLabels.filter(label => !nowCovered.has(label))
      }
      const errors = issues.filter(issue => issue.severity === 'error')
      if (errors.length) {
        const reason = errors.map(issue => issue.message).slice(0, 3).join('；')
        writeReceipt({ status: 'partial', message: reason, at: new Date().toISOString() })
        return { produced, skipped: false, reason }
      }
      db.delete(schema.appSettings).where(eq(schema.appSettings.key, receiptKey)).run()
      return { produced, skipped: false, reason: '' }
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    writeReceipt({ status: 'failed', message: reason, at: new Date().toISOString() })
    return { produced: [], skipped: false, reason }
  }
}
