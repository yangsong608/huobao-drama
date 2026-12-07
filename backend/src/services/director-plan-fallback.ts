/**
 * 导演计划交付兜底。
 *
 * 背景：D1（导演拍摄方案）依赖模型在一次多步工具循环里主动调用 save_director_plan。
 * 实测部分快速模型会把完整计划当普通文字返回、或干脆只回一句说明，结果
 * 「生成」跑了十几分钟却没有计划落库，整条主链被一次模型行为卡死。
 *
 * 这里提供两条服务端兜底，把落库权从模型手里收回到服务端：
 * 1. 文本抢救：模型把计划写成 JSON 文本时，服务端解析后自己保存；
 * 2. 结构兜底：仍然没有可用计划时，按已批准 D0（D1）或剧本 BeatSheet（D0）
 *    生成可用草案，保证流程能继续，并在界面明确标注来源。
 */
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { buildBeatSheet } from './beat-shot-plan.js'
import { captureCanonicalSceneGroups, getCanonicalSceneGroups } from './scene-canonical.js'
import { captureSceneContractMap, getSceneContractMap } from './scene-contract.js'
import { captureDirectorPlanContext } from './director-plan-context.js'
import {
  createDirectorPlan,
  getApprovedDirectorPlan,
  type DirectorPlanStage,
  type DirectorPlanView,
} from './director-plan.js'
import { buildD0Plan, buildD1Plan } from './director-legacy-migration.js'
import { auditSegmentPlanContract } from './director-segment-plan.js'

type AnyRecord = Record<string, any>

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const array = (value: unknown): any[] => (Array.isArray(value) ? value : [])

/** 从模型回复里收集所有「像导演计划」的 JSON 对象（容忍代码围栏、前后说明文字）。 */
export function plansFromAgentText(raw: string): AnyRecord[] {
  const source = String(raw || '')
  if (!source.trim()) return []
  const candidates: string[] = []
  for (const match of source.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) candidates.push(match[1])
  candidates.push(source)
  const balanced = balancedObjects(source)
  candidates.push(...balanced)
  const plans: AnyRecord[] = []
  const seen = new Set<string>()
  for (const candidate of candidates) {
    for (const piece of [candidate, ...balancedObjects(candidate)]) {
      const trimmed = piece.trim()
      if (!trimmed.startsWith('{') || seen.has(trimmed)) continue
      seen.add(trimmed)
      try {
        const parsed = JSON.parse(trimmed)
        const plan = planShape(parsed)
        if (plan) plans.push(plan)
      } catch { /* 非 JSON 片段直接跳过 */ }
    }
  }
  return plans
}

function planShape(value: unknown): AnyRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as AnyRecord
  // 有的模型会包一层 { plan: {...} }
  const nested = record.plan && typeof record.plan === 'object' ? record.plan as AnyRecord : record
  if (!Array.isArray(nested.scenes) || !nested.scenes.length) return null
  if (!Array.isArray(nested.keyShots) && !Array.isArray(nested.keyBeats)) return null
  return nested
}

/** 扫描字符串里所有括号配平的 {...} 片段。 */
function balancedObjects(source: string): string[] {
  const found: string[] = []
  for (let start = 0; start < source.length; start++) {
    if (source[start] !== '{') continue
    let depth = 0
    let inString = false
    let escaped = false
    for (let index = start; index < source.length; index++) {
      const char = source[index]
      if (inString) {
        if (escaped) escaped = false
        else if (char === '\\') escaped = true
        else if (char === '"') inString = false
        continue
      }
      if (char === '"') { inString = true; continue }
      if (char === '{') depth++
      else if (char === '}') {
        depth--
        if (depth === 0) {
          if (index - start > 40) found.push(source.slice(start, index + 1))
          start = index
          break
        }
      }
    }
  }
  return found
}

/**
 * 把模型写的计划补齐到本阶段合同：D1 缺 sourceD0ShotId/beatIds 时按 D0 顺序与场次映射，
 * 镜头 ID 统一前缀，避免因为格式细节整份计划作废。
 */
export function normalizeSalvagedPlan(plan: AnyRecord, stage: DirectorPlanStage, d0Plan: AnyRecord | null): AnyRecord {
  const next: AnyRecord = { ...plan }
  const d0Shots = array(d0Plan?.keyShots)
  const d0Scenes = array(d0Plan?.scenes)
  const scenes = array(next.scenes).map((rawScene, sceneIndex) => {
    const scene = (rawScene && typeof rawScene === 'object' ? rawScene : {}) as AnyRecord
    const sceneKey = text(scene.sceneKey) || text(d0Scenes[sceneIndex]?.sceneKey) || `S${String(sceneIndex + 1).padStart(2, '0')}`
    const matched = d0Scenes.find(item => text(item?.sceneKey) === sceneKey) || d0Scenes[sceneIndex]
    const beatIds = array(scene.beatIds).map(text).filter(Boolean)
    return {
      ...scene,
      sceneKey,
      ...(beatIds.length ? {} : { beatIds: array(matched?.beatIds).map(text).filter(Boolean) }),
    }
  })
  next.scenes = scenes
  const shots = array(next.keyShots).map((rawShot, index) => {
    const shot = (rawShot && typeof rawShot === 'object' ? rawShot : {}) as AnyRecord
    const sceneKey = text(shot.sceneKey) || text(scenes[index % Math.max(scenes.length, 1)]?.sceneKey)
    const d0Shot = d0Shots[index] || d0Shots.find(item => text(item?.sceneKey) === sceneKey)
    const prefix = stage === 'production' ? 'D1' : 'D0'
    let directorShotId = text(shot.directorShotId || shot.shotId) || `${prefix}-${String(index + 1).padStart(2, '0')}-SH${index + 1}`
    if (directorShotId === text(d0Shot?.directorShotId || d0Shot?.shotId)) directorShotId = `${prefix}-${String(index + 1).padStart(2, '0')}-SH${index + 1}`
    const beatIds = array(shot.beatIds).map(text).filter(Boolean)
    const scene = scenes.find(item => text(item?.sceneKey) === sceneKey)
    return {
      ...shot,
      directorShotId,
      sceneKey,
      ...(beatIds.length ? {} : { beatIds: array(scene?.beatIds).slice(0, 1) }),
      ...(stage === 'production' && !text(shot.sourceD0ShotId)
        ? { sourceD0ShotId: text(d0Shot?.directorShotId || d0Shot?.shotId) }
        : {}),
    }
  })
  if (shots.length) next.keyShots = shots
  if (scenes.length && !array(next.keyShots).length && stage === 'production' && d0Shots.length) {
    next.keyShots = buildD1Plan({ document: { plan: d0Plan } } as unknown as DirectorPlanView).keyShots
  }
  return next
}

export interface DeterministicPlanResult {
  view: DirectorPlanView
  mode: 'deterministic_from_d0' | 'deterministic_from_script'
  shotCount: number
  sceneCount: number
}

/** 按 D0/剧本结构生成可用草案；不伪造剧情，只把已有场次、Beat 与关键镜头结构化。 */
export async function buildDeterministicDirectorPlan(
  episodeId: number,
  stage: DirectorPlanStage,
  lang = 'zh',
): Promise<DeterministicPlanResult> {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const script = String(episode.scriptContent || '').trim()
  if (!script) throw new Error('该集还没有格式化剧本，无法生成导演预演')
  const context = await captureDirectorPlanContext(episode.dramaId, lang, { episodeId, stage })

  if (stage === 'production') {
    const d0 = getApprovedDirectorPlan(episodeId, 'preproduction')
    if (!d0) throw new Error('导演拍摄方案需要先批准导演剧本方案')
    const plan = buildD1Plan(d0)
    plan.episodeIntent = plan.episodeIntent || formatFallbackIntent(episode.title)
    plan.coverageLadder = { ...(plan.coverageLadder || {}), note: '由系统按已批准 D0 的关键镜头结构生成；可直接在镜头板上调整，或重试 AI 生成更细的调度。' }
    plan.deliveryProvenance = { mode: 'deterministic_from_d0', at: new Date().toISOString(), d0PlanId: d0.id, d0Version: d0.version }
    // 段级拍摄方案是分镜划分的唯一依据（docs/说明.md 3.2），且由两岗 AI 逐段产出——
    // 兜底版只补「整集关键镜头」这一层，绝不能把已经产出的段级方案抹掉。
    // 实测：重做 D1 时 AI 未交付，兜底版把 42 镜的段级方案覆盖成 0，分镜退回启发式切碎。
    // 继承条件有两条：
    //   ① 段标签仍属于本集剧本段（剧本改了就不继承，避免留下过期方案）；
    //   ② 段级方案必须满足**当前契约**的必填事实（kind / propsOnScreen / shotFunction / cutType）。
    // ② 是踩过坑才加的：契约升级后旧段级方案缺这些字段，原样继承会让新门禁判它不合格，
    // 于是「重做 D1」永远采用不了、段级补齐也永远跑不到——死循环（ep14 v12 实测）。
    // 不合格的段丢掉，交给段级补齐按新契约重新产出；合格的段照常沿用，不白花 AI 的钱。
    const previous = getApprovedDirectorPlan(episodeId, 'production')
    const inherited = Array.isArray((previous?.document.plan as any)?.segmentPlans)
      ? (previous!.document.plan as any).segmentPlans as Array<Record<string, any>>
      : []
    if (inherited.length) {
      const validLabels = new Set(beatSheetLabels(episodeId))
      const byLabel = inherited.filter(item => validLabels.has(String(item?.segmentLabel || '')))
      const audit = auditSegmentPlanContract(byLabel)
      if (audit.compatible.length) {
        plan.segmentPlans = audit.compatible
        plan.deliveryProvenance = {
          ...plan.deliveryProvenance,
          inheritedSegmentLabels: audit.compatible.map(item => String(item?.segmentLabel || '')),
        }
      }
      if (audit.dropped.length) {
        plan.deliveryProvenance = {
          ...plan.deliveryProvenance,
          droppedSegmentPlans: audit.dropped,
        }
      }
    }
    const view = await createDirectorPlan({
      episodeId, stage, plan, sourceKind: 'formatted_script', sourcePlanId: d0.id,
      createdBy: 'system:director_delivery_fallback', context,
    })
    return { view, mode: 'deterministic_from_d0', shotCount: array(plan.keyShots).length, sceneCount: array(plan.scenes).length }
  }

  const characters = db.select({ id: schema.characters.id, name: schema.characters.name }).from(schema.characters)
    .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt))).all()
  const props = db.select({ id: schema.props.id, name: schema.props.name }).from(schema.props)
    .where(and(eq(schema.props.dramaId, episode.dramaId), isNull(schema.props.deletedAt))).all()
  const [sceneGroups, contracts] = await Promise.all([
    getCanonicalSceneGroups(episode.dramaId),
    getSceneContractMap(episode.dramaId),
  ])
  const beatSheet = buildBeatSheet({
    script,
    characters: characters.map(item => ({ id: item.id, name: item.name })),
    props: props.map(item => ({ id: item.id, name: item.name })),
    sceneGroups,
    sceneContracts: contracts,
  })
  const built = buildD0Plan(episode, beatSheet, [], script, characters.map(item => item.name))
  const plan: AnyRecord = {
    ...built.plan,
    episodeIntent: formatFallbackIntent(episode.title),
    deliveryProvenance: { mode: 'deterministic_from_script', at: new Date().toISOString() },
  }
  const view = await createDirectorPlan({
    episodeId, stage, plan, sourceKind: 'formatted_script',
    createdBy: 'system:director_delivery_fallback', context,
  })
  return { view, mode: 'deterministic_from_script', shotCount: array(plan.keyShots).length, sceneCount: array(plan.scenes).length }
}

function formatFallbackIntent(title: string) {
  return `本集（${title || '未命名'}）按剧本场次与关键节拍自动建立导演预演结构；本次由系统生成基础版，可在页面直接补充或重试 AI 生成。`
}

/**
 * 本集剧本段的标签集合（BeatSheet）。
 * 兜底版继承旧段级方案前用它过滤：剧本改了段，旧方案就不能留。
 */
function beatSheetLabels(episodeId: number): string[] {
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
  try {
    const sheet = buildBeatSheet({
      script, characters, props,
      sceneGroups: captureCanonicalSceneGroups(episode.dramaId),
      sceneContracts: captureSceneContractMap(episode.dramaId),
    })
    return sheet.scenes.map(scene => scene.label)
  } catch {
    return []
  }
}
