/**
 * 镜与镜之间的“现场证据”。
 *
 * 摄影岗只拿到「当前镜头」这一份事实，写出来的提示词在镜头内部是自洽的，
 * 但镜头与镜头之间是断的：同场切镜时上一镜里郑铎靠在坡后标记桩、陆昭半跪在
 * 断水泥板后、兽在坡上——这些没人告诉摄影，于是它按新场重建一遍，观众看到
 * 的就是“两个不挨着的画面”。
 *
 * 这里不改计划、不调模型，只把已经定稿的画面事实按镜号顺序接上：
 * - 本场空间锚点：本场第一个落镜的【画面调度】与人物调度原文；
 * - 上一镜承接：上一镜机位、结束状态、画面调度原文，以及末帧参考是否可用。
 *
 * 末帧参考只是增强：上一镜还没出片时，空间锚点与结束状态仍然足以承接。
 */
import { and, asc, desc, eq, isNull, lt } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { isSameShotScene } from './previous-shot-reference-rule.js'

type StoryboardRow = typeof schema.storyboards.$inferSelect

export interface ShotContinuityBrief {
  /** 拼接后直接注入提示词生产上下文的 markdown 块。 */
  text: string
  mode: 'first_shot' | 'same_scene' | 'new_scene'
  sceneLabel: string
  anchorShotNumber: number | null
  previousShotNumber: number | null
  previousHasVideo: boolean
}

function clean(value: string | null | undefined): string {
  return String(value ?? '').replace(/\r?\n/g, ' ').replace(/\s{2,}/g, ' ').trim()
}

/** 从审定稿里取【画面调度】整段：它是这份稿子里唯一写死了空间与光位的部分。 */
export function extractBlockingSection(prompt: string | null | undefined): string {
  const text = String(prompt || '')
  if (!text) return ''
  const match = text.match(/【\s*画面调度\s*】\s*([\s\S]*?)(?=\n\s*【|$)/)
  return clean(match ? match[1] : '')
}

async function approvedPromptOf(storyboardId: number): Promise<string> {
  const rows = await db.select({ prompt: schema.videoPromptRevisions.prompt })
    .from(schema.videoPromptRevisions)
    .where(and(
      eq(schema.videoPromptRevisions.storyboardId, storyboardId),
      eq(schema.videoPromptRevisions.status, 'approved'),
    ))
    .orderBy(desc(schema.videoPromptRevisions.revision))
    .limit(1)
  if (rows[0]?.prompt) return rows[0].prompt
  const latest = await db.select({ prompt: schema.videoPromptRevisions.prompt })
    .from(schema.videoPromptRevisions)
    .where(eq(schema.videoPromptRevisions.storyboardId, storyboardId))
    .orderBy(desc(schema.videoPromptRevisions.revision))
    .limit(1)
  return latest[0]?.prompt || ''
}

function sceneKeyOf(row: StoryboardRow): string {
  return clean(row.segmentKey) || clean(row.location) || (row.sceneId != null ? String(row.sceneId) : '')
}

async function findSceneAnchor(row: StoryboardRow): Promise<StoryboardRow | null> {
  const base = [eq(schema.storyboards.episodeId, row.episodeId), isNull(schema.storyboards.deletedAt)]
  if (row.sceneId != null) {
    const [byId] = await db.select().from(schema.storyboards)
      .where(and(...base, eq(schema.storyboards.sceneId, row.sceneId)))
      .orderBy(asc(schema.storyboards.storyboardNumber))
      .limit(1)
    if (byId) return byId
  }
  const key = sceneKeyOf(row)
  if (!key) return null
  const candidates = await db.select().from(schema.storyboards)
    .where(and(...base))
    .orderBy(asc(schema.storyboards.storyboardNumber))
  return candidates.find(item => sceneKeyOf(item) === key) || null
}

async function findPreviousShot(row: StoryboardRow): Promise<StoryboardRow | null> {
  const [previous] = await db.select().from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.episodeId, row.episodeId),
      isNull(schema.storyboards.deletedAt),
      lt(schema.storyboards.storyboardNumber, row.storyboardNumber),
    ))
    .orderBy(desc(schema.storyboards.storyboardNumber))
    .limit(1)
  return previous || null
}

/** 本场已写定的道具（建立镜的信息头「道具」段 + 计划镜 props），只用于“在场”说明。 */
function propsFromPrompt(prompt: string | null | undefined): string[] {
  const match = String(prompt || '').match(/道具\s*[：:]\s*([^\n｜|]+)/)
  if (!match) return []
  return match[1]
    .split(/[、，,;；\/]/)
    .map(item => clean(item).replace(/^@+/, ''))
    .filter(item => item && !/^(?:无|none|なし|없음|未指定)$/i.test(item))
}

export async function buildShotContinuityBrief(storyboardId: number): Promise<ShotContinuityBrief> {
  const [row] = await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, storyboardId))
  if (!row || row.deletedAt) {
    return { text: '', mode: 'first_shot', sceneLabel: '', anchorShotNumber: null, previousShotNumber: null, previousHasVideo: false }
  }

  const sceneLabel = clean(row.segmentKey) || clean(row.location) || (row.sceneId != null ? `场景${row.sceneId}` : '')
  const anchor = await findSceneAnchor(row)
  const previous = await findPreviousShot(row)
  // 与末帧参考、批量排序共用同一个同场口径：sceneId 严格相等才算同场。
  // 不能拿 location/segmentKey 兜底——两个不同场可能写着同一个地点名，
  // 那会让提示词要求承接空间、末帧参考却判不同场，前后打架。
  const sameScene = Boolean(previous && isSameShotScene(row.sceneId, previous.sceneId))

  const blocks: string[] = []

  // ① 本场空间锚点：本场建立镜已定稿的画面调度，只有它不是本镜自己时才有意义。
  if (anchor && anchor.id !== row.id) {
    const anchorPrompt = await approvedPromptOf(anchor.id)
    const anchorVisual = extractBlockingSection(anchorPrompt)
    const props = propsFromPrompt(anchorPrompt)
    const lines = [
      `## 本场空间锚点（${sceneLabel || '本场'} 建立镜 第${anchor.storyboardNumber}镜${anchor.planUnitId ? ` / ${anchor.planUnitId}` : ''}）`,
      '这是本场已经定稿的画面事实。本镜与它同处一个空间：地物、光源方向、人物在空间中的位置只能沿用，不得另行构想新的场景布局。',
    ]
    const castPositions = [clean(anchor.blockingStart), clean(anchor.blockingEnd)].filter(Boolean)
    if (castPositions.length) lines.push(`- 建立镜人物调度原文：${castPositions.join(' → ')}`)
    if (anchorVisual) lines.push(`- 建立镜画面调度原文：${anchorVisual}`)
    if (props.length) lines.push(`- 本场已写定道具（在场，可按本镜景别决定是否入画）：${props.map(name => `@${name}`).join('、')}`)
    blocks.push(lines.join('\n'))
  }

  // ② 上一镜承接：同场是“换机位”，换场是“换空间”，两种话术完全不同。
  if (previous) {
    const previousPrompt = await approvedPromptOf(previous.id)
    const previousVisual = extractBlockingSection(previousPrompt)
    const previousHasVideo = Boolean(clean(previous.videoUrl))
    const lines: string[] = []
    if (sameScene) {
      lines.push(`## 上一镜承接（第${previous.storyboardNumber}镜 → 本镜，同场切镜）`)
      lines.push('本镜不是换场，是把机位挪到同一空间里的另一个位置。景别、角度、前景肩可以变；场景地物、光源方向、人物所处的位置不能变。')
      lines.push(`- 上一镜机位：${clean(previous.shotType) || '未写'} / ${clean(previous.angle) || '未写'} / ${clean(previous.movement) || '未写'}；前景肩：${clean(previous.foregroundShoulder) || '无'}；轴线：${clean(previous.axisSide) || '未写'}`)
      const endState = clean(previous.blockingEnd)
      if (endState) lines.push(`- 上一镜结束时的人物状态：${endState}`)
      if (previousVisual) lines.push(`- 上一镜画面调度原文：${previousVisual}`)
      lines.push(previousHasVideo
        ? '- 上一镜已成片，末帧作为普通参考图附在本镜参考图末尾：只用于对齐空间、光位、人物站位与道具状态，不得沿用它的景别与构图。'
        : '- 上一镜尚未出片，没有末帧可参考：按上面的空间锚点与结束状态承接，不得因为缺参考图就重新构想现场。')
    } else {
      lines.push(`## 上一镜（第${previous.storyboardNumber}镜，另一个场景）`)
      lines.push(`上一镜属于${sceneKeyOf(previous) || '另一场景'}，本镜换场到${sceneLabel || '新场景'}：不需要承接上一镜的空间与光位，但换场必须在首帧就让人看出场景已经变了。`)
      const endState = clean(previous.blockingEnd)
      if (endState) lines.push(`- 上一镜结束状态（只用于人物状态衔接）：${endState}`)
    }
    blocks.push(lines.join('\n'))
  }

  if (!blocks.length) {
    return { text: '', mode: 'first_shot', sceneLabel, anchorShotNumber: anchor?.storyboardNumber ?? null, previousShotNumber: null, previousHasVideo: false }
  }

  return {
    text: blocks.join('\n\n'),
    mode: !previous ? 'first_shot' : sameScene ? 'same_scene' : 'new_scene',
    sceneLabel,
    anchorShotNumber: anchor?.storyboardNumber ?? null,
    previousShotNumber: previous?.storyboardNumber ?? null,
    previousHasVideo: Boolean(previous && clean(previous.videoUrl)),
  }
}
