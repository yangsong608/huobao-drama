/**
 * 动作/VFX 逐镜优化上下文：从已批准 D1 的动作链与覆盖解析目标镜头组、锁定事实和快照。
 * 只读解析；优化仍复用 storyboard-pipeline 的单镜修补入口。
 */
import { createHash } from 'node:crypto'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getApprovedDirectorPlan } from './director-plan.js'
import {
  normalizeDirectorActionChains,
  type DirectorActionCoverage,
  type DirectorActionEvent,
} from './director-plan-action-chains.js'
import { buildStoryboardContinuitySnapshot } from './director-continuity-snapshot.js'

export interface ActionOptimizationGroupShot {
  storyboardId: number
  storyboardNumber: number
  directorShotIds: string[]
}

export interface ActionOptimizationContext {
  schemaVersion: 1
  storyboardId: number
  storyboardNumber: number
  actionIds: string[]
  kind: string
  /** spell 的规模：personal / scene / large。 */
  scale: string
  events: DirectorActionEvent[]
  coverage: DirectorActionCoverage[]
  vfx: string[]
  sfx: string[]
  score: string
  round: string
  equipment: string[]
  boundary: string
  safety: string
  participants: string[]
  props: string[]
  lockedFacts: Record<string, unknown>
  lockedFactsHash: string
  group: ActionOptimizationGroupShot[]
  planId: number
  planVersion: number
  planHash: string
  continuitySnapshotHash: string | null
  missingVfxDefinitions: string[]
  warnings: string[]
}

function parseIds(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.map(item => String(item || '').trim()).filter(Boolean) : []
  } catch {
    return []
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export async function buildActionOptimizationContext(
  storyboardId: number,
  options: { actionId?: string } = {},
): Promise<ActionOptimizationContext | null> {
  const row = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()
  if (!row) return null
  const plan = getApprovedDirectorPlan(row.episodeId, 'production')
  if (!plan) return null
  const document = plan.document.plan as Record<string, any>
  const chains = normalizeDirectorActionChains(document.actionChains)
  const directorShotIds = parseIds(row.directorShotIdsJson)
  const actionId = String(options.actionId || '').trim()
  const matched = chains.filter(chain =>
    (actionId && chain.actionId === actionId)
    || chain.coverage.some(item => directorShotIds.includes(item.shotRef)),
  )
  if (!matched.length) return null
  const coverageShotRefs = unique(matched.flatMap(chain => chain.coverage.map(item => item.shotRef)))
  const episodeStoryboards = db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, row.episodeId), isNull(schema.storyboards.deletedAt)))
    .orderBy(schema.storyboards.storyboardNumber)
    .all()
  const group = episodeStoryboards
    .map(storyboard => ({
      storyboardId: storyboard.id,
      storyboardNumber: storyboard.storyboardNumber,
      directorShotIds: parseIds(storyboard.directorShotIdsJson),
    }))
    .filter(item => item.directorShotIds.some(id => coverageShotRefs.includes(id)))
  const groupStoryboardIds = group.map(item => item.storyboardId)
  const dialogueLines = groupStoryboardIds.length
    ? db.select().from(schema.storyboardLines)
      .where(and(
        eq(schema.storyboardLines.episodeId, row.episodeId),
        inArray(schema.storyboardLines.storyboardId, groupStoryboardIds),
        isNull(schema.storyboardLines.deletedAt),
      ))
      .orderBy(schema.storyboardLines.lineNo, schema.storyboardLines.id)
      .all()
    : []
  const keyShots = array(document.keyShots)
    .map(item => item && typeof item === 'object' ? item as Record<string, any> : null)
    .filter((item): item is Record<string, any> => Boolean(item))
    .filter(item => directorShotIds.includes(String(item.directorShotId || '')))
  const vfxCueIds = unique(keyShots.flatMap(item => array(item.vfxCueIds).map(value => String(value || '').trim()).filter(Boolean)))
  const vfx = unique(matched.flatMap(chain => chain.vfx))
  const sfx = unique(matched.flatMap(chain => chain.sfx))
  const missingVfxDefinitions = vfxCueIds.filter(id => !vfx.some(value => value === id || value.includes(id)))
  const snapshot = await buildStoryboardContinuitySnapshot(row.id)
  const events = matched.flatMap(chain => chain.events)
  const participants = unique(matched.flatMap(chain => chain.participants))
  const props = unique(events.flatMap(event => event.props))
  const lockedFacts = {
    actionIds: unique(matched.map(chain => chain.actionId)),
    kind: unique(matched.map(chain => chain.kind)).join('/'),
    scale: unique(matched.map(chain => chain.scale)).join('/'),
    participants,
    eventResults: events.map(event => ({
      phase: event.phase,
      description: event.description,
      stateBefore: event.stateBefore,
      stateAfter: event.stateAfter,
      cuttableAt: event.cuttableAt,
    })),
    props,
    score: unique(matched.map(chain => chain.score)).join('/'),
    round: unique(matched.map(chain => chain.round)).join('/'),
    equipment: unique(matched.flatMap(chain => chain.equipment)),
    boundary: unique(matched.map(chain => chain.boundary)).join('；'),
    safety: unique(matched.map(chain => chain.safety)).join('；'),
    vfx,
    sfx,
    screenLeft: row.screenLeft,
    screenRight: row.screenRight,
    axisSide: row.axisSide,
    dialogue: dialogueLines.map(line => ({ id: line.id, speaker: line.speakerName, text: line.text })),
    continuitySnapshotHash: snapshot?.hash ?? null,
  }
  const warnings: string[] = []
  return {
    schemaVersion: 1,
    storyboardId: row.id,
    storyboardNumber: row.storyboardNumber,
    actionIds: unique(matched.map(chain => chain.actionId)),
    kind: unique(matched.map(chain => chain.kind)).join('/'),
    scale: unique(matched.map(chain => chain.scale)).join('/'),
    events,
    coverage: matched.flatMap(chain => chain.coverage),
    vfx,
    sfx,
    score: unique(matched.map(chain => chain.score)).join('/'),
    round: unique(matched.map(chain => chain.round)).join('/'),
    equipment: unique(matched.flatMap(chain => chain.equipment)),
    boundary: unique(matched.map(chain => chain.boundary)).join('；'),
    safety: unique(matched.map(chain => chain.safety)).join('；'),
    participants,
    props,
    lockedFacts,
    lockedFactsHash: hash(lockedFacts),
    group,
    planId: plan.id,
    planVersion: plan.version,
    planHash: plan.plan_hash,
    continuitySnapshotHash: snapshot?.hash ?? null,
    missingVfxDefinitions,
    warnings,
  }
}

export function formatActionOptimizationContext(context: ActionOptimizationContext | null | undefined): string {
  if (!context) return ''
  const lines = [
    `## 动作/VFX 优化上下文（D1 #${context.planId} v${context.planVersion}，锁定 hash ${context.lockedFactsHash.slice(0, 12)}）`,
    `- 动作链：${context.actionIds.join('、') || '未命名'}；类型：${context.kind || '动作'}${context.kind === 'spell' ? `；规模：${context.scale === 'large' ? '大型法术（天地/环境级）' : context.scale === 'personal' ? '贴身法术' : '场景级法术'}` : ''}`,
    `- 参与者：${context.participants.join('、') || '未写'}；道具：${context.props.join('、') || '未写'}`,
    `- 比分/回合：${context.score || '无'} / ${context.round || '无'}；器材：${context.equipment.join('、') || '未写'}`,
    `- 边界：${context.boundary || '未写'}；安全：${context.safety || '未写'}`,
    `- VFX：${context.vfx.join('；') || '未写'}；SFX：${context.sfx.join('；') || '未写'}`,
  ]
  if (context.kind === 'spell' && context.scale === 'large') {
    lines.push(
      '- 大型法术的写作顺序：规模锚点（天地/建筑/地面/水面/人群）→ 核心起势 → 扩散与镜头运动 → 环境反应 → 承受方反应 → 余波消退。',
      '- 每个时间点必须能回答“观众看见多大的东西在动”；不得只写手部发光、屏幕泛白或满屏粒子。',
      '- 法术可以经过人物身后或身侧，不得盖住面部、眼睛与口鼻；施法者与承受方的剪影必须可读。',
    )
  }
  for (const event of context.events) {
    lines.push(`- 事件 ${event.phase || '未阶段'}：${event.description || '—'}；前→后：${event.stateBefore || '—'} → ${event.stateAfter || '—'}；可剪点：${event.cuttableAt || '—'}`)
  }
  for (const coverage of context.coverage) {
    lines.push(`- 覆盖：${coverage.type || 'coverage'} → ${coverage.shotRef || '未绑定'}；${coverage.participant || '—'}；${coverage.purpose || '—'}`)
  }
  if (context.group.length) {
    lines.push(`- 动作镜组：${context.group.map(item => `#${item.storyboardNumber}(${item.storyboardId})`).join('、')}`)
  }
  lines.push(
    '- 以上动作结果、比分/回合、手别/道具、对白、屏幕左右与轴线是锁定事实；只允许调整光影、冲击感、粒子/烟尘/水花、节奏、景深和可执行运镜。',
    '- 默认快节奏：未明确慢镜/升格/定格时，一个镜头只完成一次接触、受力或反应（1.5–3.5 秒），不把多个动作节拍塞进一个长镜。',
    '- 不得新增/删除角色、武器、得分或结局；改变镜头数/时长/切点必须回计划层重新审阅。',
  )
  if (context.missingVfxDefinitions.length) {
    lines.push('- 警告：存在未解析的 VFX cue，必须回 D1 补定义；本次不得生成特效细节，也不得猜测裸 ID 的含义。')
  }
  if (context.warnings.length) lines.push(`- 警告：${context.warnings.join('；')}`)
  return lines.join('\n')
}

export interface StoryboardOptimizationSnapshot {
  storyboardId: number
  updatedAt: string
  description: string | null
  videoPrompt: string | null
  shotType: string | null
  duration: number | null
  transition: string | null
  continuity: string | null
  screenLeft: string | null
  screenRight: string | null
  axisSide: string | null
  foregroundShoulder: string | null
  actionStart: string | null
  actionEnd: string | null
  castOnScreen: string | null
  castOffScreen: string | null
  negativeConstraints: string | null
}

export function captureStoryboardOptimizationSnapshot(storyboardId: number): StoryboardOptimizationSnapshot | null {
  const row = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()
  if (!row) return null
  return {
    storyboardId: row.id,
    updatedAt: row.updatedAt,
    description: row.description,
    videoPrompt: row.videoPrompt,
    shotType: row.shotType,
    duration: row.duration,
    transition: row.transition,
    continuity: row.continuity,
    screenLeft: row.screenLeft,
    screenRight: row.screenRight,
    axisSide: row.axisSide,
    foregroundShoulder: row.foregroundShoulder,
    actionStart: row.actionStart,
    actionEnd: row.actionEnd,
    castOnScreen: row.castOnScreen,
    castOffScreen: row.castOffScreen,
    negativeConstraints: row.negativeConstraints,
  }
}

export function undoStoryboardOptimization(
  storyboardId: number,
  snapshot: StoryboardOptimizationSnapshot,
  expectedUpdatedAt?: string,
): boolean {
  const current = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()
  if (!current) throw new Error('分镜不存在')
  if (snapshot.storyboardId !== storyboardId) throw new Error('快照与目标分镜不一致')
  if (expectedUpdatedAt && current.updatedAt !== expectedUpdatedAt) {
    throw new Error('分镜在优化后已再次修改，不能直接撤回')
  }
  db.update(schema.storyboards).set({
    description: snapshot.description,
    videoPrompt: snapshot.videoPrompt,
    shotType: snapshot.shotType,
    duration: snapshot.duration,
    transition: snapshot.transition,
    continuity: snapshot.continuity,
    screenLeft: snapshot.screenLeft,
    screenRight: snapshot.screenRight,
    axisSide: snapshot.axisSide,
    foregroundShoulder: snapshot.foregroundShoulder,
    actionStart: snapshot.actionStart,
    actionEnd: snapshot.actionEnd,
    castOnScreen: snapshot.castOnScreen,
    castOffScreen: snapshot.castOffScreen,
    negativeConstraints: snapshot.negativeConstraints,
    updatedAt: new Date().toISOString(),
  }).where(eq(schema.storyboards.id, storyboardId)).run()
  return true
}