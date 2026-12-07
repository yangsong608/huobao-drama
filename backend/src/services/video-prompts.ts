/**
 * 视频提示生产：摄影 -> 分镜导演审核 -> 摄影一次返修 -> 分镜导演接管。
 * 正式事实只存在 video_prompt_revisions；本服务不写分镜提示字段，也不拼接声音设计。
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { buildAgentRequestContext } from '../agents/context.js'
import { executeCrewRole, reviewCrewArtifact } from './crew-role-execution.js'
import {
  approveVideoPromptRevision,
  assertApprovedPlanPair,
  contractHash,
  rejectVideoPromptRevision,
  saveVideoPromptCandidate,
} from './production-contracts.js'
import { getPlanDocument, getStoryboardPlanLineageError } from './storyboard-plan-document.js'
import {
  buildStoryboardContinuitySnapshot,
  formatStoryboardContinuitySnapshot,
} from './director-continuity-snapshot.js'
import { buildShotContinuityBrief, type ShotContinuityBrief } from './shot-scene-anchor.js'
import { ensureDialogueVerbatim, auditSpeechPace } from './video-prompt-dialogue.js'
import { ensureContinuityNote } from './video-prompt-continuity-note.js'
import { hasSubstantiveVideoPrompt } from './video-prompt-sanitize.js'
import { buildCameraContractLine } from './v3-video-prompt.js'
import { deriveDistanceFacts, stripDistanceWords } from './scene-geography-derivation.js'
import { resolveShotSize } from './shot-size-guard.js'
import { DESCRIPTION_COMPLIANCE_RULES } from './description-compliance.js'
import { deriveProjectNegativeConstraints } from './project-negative-constraints.js'
import { getDramaStylePrompt } from './style-preset.js'
import { getDramaVisualBackground, getDramaGlobalLook } from './drama-background.js'
import {
  formatGlobalLook,
  hasGlobalLook,
  GLOBAL_LOOK_RULES,
} from './global-look.js'
import { startAiTaskRun, patchAiTaskRun, finishAiTaskRun, failAiTaskRun } from './ai-task-runs.js'
import { logTaskError, logTaskProgress, logTaskStart, logTaskSuccess } from '../utils/task-logger.js'

export interface VideoPromptBatchStatus {
  status: 'running' | 'done' | 'error'
  total: number
  completed: number
  failed: number
  current_storyboard_id?: number
  started_at: string
  finished_at?: string
  error?: string
}

const tasks = new Map<number, VideoPromptBatchStatus>()
/**
 * 摄影岗只有两种合法回复：给出提示词，或明确说“计划信息不足”。
 *
 * 旧 schema 只认 `{prompt}`，模型按“缺什么”回答 `{verdict, missing}` 时被
 * Zod 判成 unrecognized_keys 直接抛错——批处理里表现为“N 个镜头提示未完成”，
 * 但真实原因（哪一镜缺哪条信息）被吞掉，无法据此补计划。
 */
const promptResultSchema = z.union([
  // 摄影岗偶尔会“正文 + 免责声明”一起交：prompt 已经可用，verdict/missing
  // 只是它自己标注的不确定项。旧 schema 只认二选一，这种交付会被整单拒收，
  // 批处理表现为“N 个镜头提示未完成”，但正文其实已经有了。
  z.object({
    prompt: z.string().trim().min(20).max(100000),
    verdict: z.string().trim().max(40).optional(),
    missing: z.array(z.string().trim().min(1).max(200)).max(40).optional(),
  }).strict(),
  z.object({ prompt: z.string().trim().min(20).max(100000) }).strict(),
  z.object({
    verdict: z.string().trim().max(40),
    missing: z.array(z.string().trim().min(1).max(200)).max(40),
  }).strict(),
])

type PromptResult = z.infer<typeof promptResultSchema>

function promptTextOrThrow(result: PromptResult, label: string): string {
  if ('prompt' in result) return result.prompt
  const missing = result.missing.join('；')
  throw new Error(`${label} 的视频提示缺少计划信息${missing ? `：${missing}` : ''}（${result.verdict}）`)
}

/**
 * 时长是计划事实，不是文风。摄影岗会按“普通镜 6 秒下限”的旧习惯把动作镜
 * 写回 6 秒（计划冻结 3.5 秒），时间帧也跟着按 6 秒排，等于把快节奏改回去。
 * 这里把信息头里的时长逐字改回分镜的生成时长；越界时间帧由视频模型按上限截断。
 */
export function enforcePromptDuration(prompt: string, seconds: number): string {
  if (!(seconds > 0)) return prompt
  const value = Number.isInteger(seconds) ? String(seconds) : String(Number(seconds.toFixed(1)))
  // 摄影岗的写法不统一：`时长 6 秒`、`时长：6秒`、`时长=6秒` 都出现过，
  // 只认冒号会让 `=` 那一版漏回 6 秒，动作镜又被拉长。
  const next = prompt.replace(/时长\s*[:：=]?\s*\d+(?:\.\d+)?\s*秒/g, `时长 ${value} 秒`)
  if (next !== prompt) {
    const declared = prompt.match(/时长\s*[:：=]?\s*(\d+(?:\.\d+)?)\s*秒/)
    if (declared && Math.abs(Number(declared[1]) - seconds) > 0.05) {
      console.warn(`[VideoPrompt] 时长漂移已纠正：提示词 ${declared[1]}s -> 计划 ${value}s`)
    }
  }
  return next
}

function formatSeconds(seconds: number): string {
  return Number.isInteger(seconds) ? String(seconds) : String(Number(seconds.toFixed(1)))
}

const TIMELINE_LINE_RE = /^(\s*)(\d+(?:\.\d+)?)(\s*[–\-~]\s*)(\d+(?:\.\d+)?)(\s*秒)/

/**
 * 时间帧是提示词里真正的节奏表。动作镜被写成 0–6 秒六段，即使信息头改成 4 秒，
 * 模型仍会按六段推演。这里按计划秒数收口：整段越界的删掉，跨界的末端压到秒数上。
 */
export function trimPromptTimeline(prompt: string, seconds: number): string {
  if (!(seconds > 0)) return prompt
  const lines = prompt.split('\n')
  const timelineLines = lines.filter(line => TIMELINE_LINE_RE.test(line))
  if (timelineLines.length < 2) return prompt
  let kept = 0
  const next = lines.map((line) => {
    const match = line.match(TIMELINE_LINE_RE)
    if (!match) return line
    const indent = match[1]
    const start = Number(match[2])
    const separator = match[3]
    const end = Number(match[4])
    const unit = match[5]
    const rest = line.slice(match[0].length)
    if (start >= seconds - 0.05) return ''
    kept += 1
    if (end > seconds + 0.001) return `${indent}${match[2]}${separator}${formatSeconds(seconds)}${unit}${rest}`
    return line
  })
  // 全部越界说明结构判断错了（例如把非时间帧的行当成段），宁可原样返回。
  if (!kept) return prompt
  return next.filter(line => line !== '').join('\n')
}

function savePromptText(
  storyboard: typeof schema.storyboards.$inferSelect,
  prompt: string,
  producer: string,
  secondsOverride?: number,
) {
  const seconds = Number(secondsOverride) > 0 ? Number(secondsOverride) : (Number(storyboard.duration) || 0)
  return saveVideoPromptCandidate({
    storyboardId: storyboard.id,
    prompt: trimPromptTimeline(enforcePromptDuration(prompt, seconds), seconds),
    producer,
  })
}

/**
 * 提示词的时长口径必须与落镜一致：**剪辑层 `durationSeconds` 优先**。
 *
 * 旧实现优先用计划镜的 `durationIntent`，理由是「落镜把 12.8 四舍五入成 13，
 * 提示词回到计划意图更准」。但落镜（storyboard-plan-apply.ts）取的是
 * `editorial.durationSeconds || durationIntent`，剪辑层会在意图之上加尾帧保持
 * （tailHoldSeconds）并抬高过短的镜（functionalMinimum）：
 *   - ep14 全部 29 镜：intent 2 → 剪辑层 4（开场建立镜被抬到最小时长）
 *   - 其余镜：intent 3.5 → 剪辑层 3.8（+0.3 秒尾帧保持）
 * 于是提示词写「时长 2 秒」、时间帧只有 0–2 秒，分镜却是 4 秒、实际生成 6 秒，
 * 三个数字互相打架（ep14 S01-01 事故）。
 *
 * 剪辑层是权威时长：落镜用它，提示词必须同源。剪辑层缺失（放行后的历史计划可能没有
 * 剪辑层）才回退到意图，再回退到分镜 duration。
 */
function planShotSeconds(
  storyboard: typeof schema.storyboards.$inferSelect,
  planShot: unknown,
  editorialShot?: unknown,
): number {
  const editorial = Number((editorialShot as { durationSeconds?: number } | null)?.durationSeconds)
  if (editorial > 0) return Math.round(editorial * 10) / 10
  const intent = Number((planShot as { durationIntent?: number } | null)?.durationIntent)
  if (intent > 0) return Math.round(intent * 10) / 10
  return Number(storyboard.duration) || 0
}

function sideNames(value: unknown): string[] {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (Array.isArray(parsed)) return parsed.map(item => String(item || '').trim()).filter(Boolean)
    if (typeof parsed === 'string' && parsed.trim()) return [parsed.trim()]
  } catch {
    if (typeof value === 'string' && value.trim()) return [value.trim()]
  }
  return []
}

/**
 * 本镜会被绑定的资产名：画内角色、本镜道具、场景。用于提示词里的 @引用。
 *
 * **只认真实绑定关系**（storyboard_characters / storyboard_props / 场景名）。
 * 旧实现还把 screenLeft / screenRight 的自由文本当资产名，而那两个字段是 D1 段级方案
 * 继承下来的**散文**（「吕树（近处偏右）、糖葫芦车与老板（中段偏右）」），里面的名字
 * 多数不是资产——于是提示词会出现 `@糖葫芦车` 这种指向不存在资产的空引用（ep14 事故）。
 */
function shotAssetNames(storyboard: typeof schema.storyboards.$inferSelect): string[] {
  const names: string[] = []
  const characterIds = db.select({ id: schema.storyboardCharacters.characterId })
    .from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboard.id))
    .all().map(row => Number(row.id)).filter(id => Number.isFinite(id) && id > 0)
  if (characterIds.length) {
    names.push(...db.select({ name: schema.characters.name }).from(schema.characters)
      .where(and(inArray(schema.characters.id, characterIds), isNull(schema.characters.deletedAt)))
      .all().map(row => String(row.name || '')))
  }
  const propIds = db.select({ id: schema.storyboardProps.propId })
    .from(schema.storyboardProps)
    .where(eq(schema.storyboardProps.storyboardId, storyboard.id))
    .all().map(row => Number(row.id)).filter(id => Number.isFinite(id) && id > 0)
  if (propIds.length) {
    names.push(...db.select({ name: schema.props.name }).from(schema.props)
      .where(and(inArray(schema.props.id, propIds), isNull(schema.props.deletedAt)))
      .all().map(row => String(row.name || '')))
  }
  if (storyboard.location) names.push(String(storyboard.location))
  // 场次键（S01/S02）不是资产名，@S01 会把「S01-01」这类镜号写坏。
  return [...new Set(names.map(name => name.trim())
    .filter(name => name.length >= 2 && !/^[A-Za-z]{1,3}\d+$/.test(name)))]
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 兜底补齐 @ 资产引用。
 *
 * 摄影岗经常写成裸名字，而视频模型只认 @名字 才能把参考图绑到这一镜。
 * 每个资产只补第一次出现，台词（「…」内）不动，已有 @ 的不重复加。
 */
export function ensureAssetMentions(prompt: string, assetNames: string[]): string {
  const targets = [...new Set(assetNames.map(name => String(name || '').trim()).filter(name => name.length >= 2))]
    .sort((a, b) => b.length - a.length)
  if (!targets.length) return prompt
  let output = prompt
  for (const name of targets) {
    if (output.includes(`@${name}`)) continue
    const pattern = new RegExp(`(?<!@)(${escapeRegExp(name)})`)
    const match = pattern.exec(output)
    if (!match) continue
    const offset = match.index
    // 台词里的同名不算资产引用，跳过这句继续找。
    const before = output.slice(0, offset)
    if (before.lastIndexOf('「') > before.lastIndexOf('」')) continue
    output = `${output.slice(0, offset)}@${name}${output.slice(offset + name.length)}`
  }
  return output
}

/** 画面调度合同段的行标记：由代码生成，AI 不得改写（方案 2.4）。 */
export const CAMERA_CONTRACT_MARKER = '【画面调度·合同】'

/**
 * 净化【画面调度】散文里的距离量词。
 *
 * AI 会照抄原文「坡后三十步」，视频模型无法理解（实测被拍成三米贴身）。
 * 距离事实已由编译段写成可拍量级，散文里的数字必须剥离，否则自相矛盾。
 *
 * 只处理【画面调度】段：台词是逐字合同（角色可能真的说「你退三十步」），绝不能改。
 */
export function stripDistanceWordsInPromptBody(prompt: string): string {
  const header = /^【画面调度】(.*)$/m
  const match = prompt.match(header)
  if (!match) return prompt
  const body = match[1] || ''
  const cleaned = stripDistanceWords(body)
  if (cleaned === body.trim()) return prompt
  return prompt.replace(header, `【画面调度】${cleaned}`)
}

/** 幂等地把编译好的机位/景别/站位段写进【画面调度】，覆盖 AI 可能写错的自由描述。 */
/** D1 站位纵深层的中文写法；只认 D1 写过的层，不替人物补一个中间层。 */
const STAGING_DEPTH_TEXT: Record<string, string> = {
  far: '画面最远端',
  mid: '画面中段',
  near: '画面近处',
}

/**
 * 把 D1 段级方案的 staging_json 编成合同里的一行：
 * 「纵深=陆昭：画面近处／郑铎：画面最远端；不得把远处的人拉到近处同框」。
 * 没有纵深数据时返回空串——不猜。
 *
 * 空镜（castOnScreen 为空）必须剔除画外具名角色的站位：D1 段级方案是**段级**站位表，
 * 同段所有镜共用一份，里面自然写着本段角色的位置。但空镜里这些人并不在画面内，
 * 原样写进提示词等于告诉模型「吕小鱼在画面近处」，模型据此把人画进前景，
 * 负面约束又禁止他们入画——同一份稿子自相矛盾（ep14 S01-01 连续 6 次验收失败）。
 *
 * 剔除依据是本镜**绑定**的角色（storyboard_characters）：空镜里绑定角色全部在画外，
 * 一个都不该出现在纵深行里。不依赖 castOffScreen 的 ID 反查——那张表可能为空或过期，
 * 而绑定关系是落镜时写定的。
 */
function stagingLineOf(raw: string | null, options?: { excludeNames?: string[] }): string {
  let parsed: any[] = []
  try {
    const value = JSON.parse(raw || '[]')
    parsed = Array.isArray(value) ? value : []
  } catch {
    return ''
  }
  const excluded = new Set((options?.excludeNames || []).map(name => String(name || '').trim()).filter(Boolean))
  const positions = parsed
    .map(item => ({
      name: String(item?.name || '').trim(),
      depth: String(item?.depth || '').trim(),
    }))
    .filter(item => item.name && STAGING_DEPTH_TEXT[item.depth])
    // 空镜里被剔除的具名角色：整条站位不写，而不是写成一个空名字。
    .filter(item => !excluded.has(item.name))
  if (!positions.length) return ''
  const text = positions.map(item => `${item.name}：${STAGING_DEPTH_TEXT[item.depth]}`).join('／')
  const distinctDepths = new Set(positions.map(item => item.depth))
  return distinctDepths.size > 1
    ? `纵深=${text}；不得把远处的人拉到近处同框`
    : `纵深=${text}`
}

export function ensureCameraContractLine(prompt: string, storyboard: typeof schema.storyboards.$inferSelect): string {
  const parseJsonArray = (raw: string | null) => {
    try { const parsed = JSON.parse(raw || '[]'); return Array.isArray(parsed) ? parsed : [] } catch { return [] }
  }
  const castOnScreen = parseJsonArray(storyboard.castOnScreen).map(String).filter(Boolean)
  // 空镜要剔除的具名角色 = **本集全部角色名**。
  //
  // 过去用 `cast_off_screen` 反查，但那张表是落镜时从 screenLeft/screenRight 自由文本里
  // 「捞」出来的，捞不到的具名角色就不在里面——实测 ep14 S01-01 的 cast_off_screen 只有
  // 吕小鱼(9)、吕树(8)，而段级站位表里的糖葫芦老板、路人年轻人同样不在画面内却留着，
  // 定稿纵深行照写着他们的位置，模型据此把人画进空镜。
  //
  // 空镜按定义画面里没有任何具名角色，所以判据不需要「谁在画外」这张可能不全的表：
  // 本集角色名单是完备的，直接全量剔除即可。
  const offScreenNames = castOnScreen.length
    ? []
    : db.select({ name: schema.characters.name })
      .from(schema.characters)
      .where(and(
        eq(schema.characters.dramaId, db.select({ dramaId: schema.episodes.dramaId })
          .from(schema.episodes)
          .where(eq(schema.episodes.id, storyboard.episodeId))
          .get()?.dramaId ?? -1),
        isNull(schema.characters.deletedAt),
      ))
      .all()
      .map(row => String(row.name || '').trim())
      .filter(Boolean)
  // D1 段级方案的站位与纵深：直接写成合同事实，不让提示层猜谁远谁近。
  // 空镜（画内无人）必须剔除画外具名角色的站位，否则提示词会同时要求「他们在画面近处」
  // 又禁止他们入画——模型只会照前者画，验收按后者判失败，重试多少次都一样。
  const staging = stagingLineOf(storyboard.stagingJson, { excludeNames: offScreenNames })
  // 轴线同理：`axisSide` 是从 D1 段级方案原样继承的自由文本，段级空间里写着本段角色的
  // 关系轴线（如「以吕小鱼—吕树—糖葫芦车连线为关系轴线…兄妹屏幕左右不换」）。
  // 空镜里这些人不在画面内，写「兄妹屏幕左右不换」等于要求模型把他们画出来
  // （ep14 S01-01：纵深已净化，轴线这句仍在，成片照样出现两人前景）。
  // 空镜一律不写人物关系轴线，改写为不含任何角色名的空镜轴线说明——
  // 不再判断「轴线文本里有没有角色名」：那段文本是自由文本，可能用代词或简称，
  // 判据一旦依赖文本匹配就会漏（实测漏过「兄妹」这种不写全名的写法）。
  const axisSide = castOnScreen.length
    ? storyboard.axisSide
    : '空镜无人物关系轴线；画面内没有任何具名角色，不得为画外角色安排站位或左右关系'
  // 屏幕左右同理：D1 段级的 screenLeft/screenRight 写着本段角色的方位
  // （如「吕小鱼（近处偏左）、后景路人年轻人行进方向起点」），空镜里这些人不在画面内，
  // 写进合同等于要求模型把他们摆到画左画右。空镜一律不写人物方位。
  const sideEntries = castOnScreen.length
    ? { screenLeft: parseJsonArray(storyboard.screenLeft), screenRight: parseJsonArray(storyboard.screenRight) }
    : { screenLeft: [], screenRight: [] }
  const line = `${CAMERA_CONTRACT_MARKER}${buildCameraContractLine({
    camera: {
      shotSize: storyboard.shotSize,
      angle: storyboard.angle,
      movement: storyboard.movement,
    },
    screenLeft: sideEntries.screenLeft,
    screenRight: sideEntries.screenRight,
    foregroundShoulder: storyboard.foregroundShoulder,
    axisSide,
    blockingStart: storyboard.blockingStart,
    blockingEnd: storyboard.blockingEnd,
    // 距离量词翻译成可拍量级：不照抄「三十步」（方案 3.2 / 6 第3项）。
    distanceFacts: deriveDistanceFacts(
      [storyboard.blockingStart, storyboard.blockingEnd],
      castOnScreen,
    ),
    staging,
  })}`
  const escaped = CAMERA_CONTRACT_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const existing = new RegExp(`^${escaped}.*$`, 'm')
  if (existing.test(prompt)) return prompt.replace(existing, line)
  const blockingHeader = /^【画面调度】/m
  if (blockingHeader.test(prompt)) return prompt.replace(blockingHeader, `${line}\n【画面调度】`)
  return `${line}\n${prompt}`
}

/**
 * 声音交付约束是系统合同，不能指望摄影自觉写进负面段：
 * 任务书明令「不得写声音设计」，摄影就不敢写「不要 BGM」，模型于是自己配乐。
 * 判据用关键词而不是整句：摄影常写成简版（「不得生成背景音乐、歌曲、旋律或配乐」），
 * 整句比对会判成缺失再追加一次，同一段里出现两条近义约束。
 */
const SOUND_NEGATIVE_ITEMS = [
  { key: '不得生成背景音乐', full: '不得生成背景音乐、歌曲、旋律或配乐，只保留环境声与动作拟音' },
  // key 只取「无台词的角色」：历史稿写的是「嘴唇闭合」，换成整句会让同一约束被追加两遍。
  { key: '无台词的角色', full: '无台词的角色嘴齿闭合、不出声、不做说话口型' },
  { key: '嘴齿张合', full: '说话人只在念台词的时段嘴齿张合，其余时段嘴齿闭合' },
]

function ensureSoundNegativeConstraints(prompt: string): string {
  const match = /^【负面约束】(.*)$/m.exec(prompt)
  if (!match) return prompt
  // 历史稿写的是「嘴唇闭合」：语义相同但措辞要统一到嘴齿，否则同一段里两种说法并存。
  const body = String(match[1] || '').replace(/嘴唇闭合/g, '嘴齿闭合')
  const missing = SOUND_NEGATIVE_ITEMS.filter(item => !body.includes(item.key))
  if (!missing.length && body === match[1]) return prompt
  const next = missing.length
    ? `${body.replace(/[；;。.\s]+$/, '')}；${missing.map(item => item.full).join('；')}。`
    : body
  return prompt.replace(match[0], `【负面约束】${next}`)
}

/** 摄影稿落库前统一补齐：机位合同段 → 逐字台词 → 上一镜尾帧承接说明 → @资产引用（台词内的名字不加 @）→ 声音交付约束。 */
function finalizePromptText(
  prompt: string,
  storyboard: typeof schema.storyboards.$inferSelect,
  assetNames: string[],
  continuity?: ShotContinuityBrief,
  secondsOverride?: number,
): string {
  // 口播区间必须和信息头/时间帧用同一个时长口径（planShotSeconds），
  // 否则计划重生成后 durationIntent 变大，就会出现「信息头 4.8 秒 / 口播 0–3.8 秒」的自相矛盾。
  const finalSeconds = Number(secondsOverride) > 0
    ? Number(secondsOverride)
    : (Number(storyboard.duration) || undefined)
  const withCameraContract = ensureCameraContractLine(prompt, storyboard)
  const withCleanProse = stripDistanceWordsInPromptBody(withCameraContract)
  const withDialogue = ensureDialogueVerbatim(withCleanProse, storyboard.description, finalSeconds)
  // 语速审计只提示不改稿：窗口是剪辑层口径，自动延长会打乱整镜节奏。
  for (const issue of auditSpeechPace(withDialogue)) {
    console.warn('[speech-pace] 台词超速', JSON.stringify({ storyboardId: storyboard.id, ...issue }))
  }
  const withNote = ensureContinuityNote(withDialogue, {
    previousShotNumber: continuity?.previousShotNumber,
    sameScene: continuity?.mode === 'same_scene',
  })
  // 资产引用会给名字加 @，放在负面段补全之前，避免把 @ 写进系统补的那两句里。
  return ensureSoundNegativeConstraints(ensureAssetMentions(withNote, assetNames))
}

function innerOsContractBlock(storyboard: typeof schema.storyboards.$inferSelect): string {  const description = String(storyboard.description || '')
  const matches = [...description.matchAll(/([^「\n]{1,24}?)（内心OS[^）]*）\s*[：:]\s*「([^」]+)」/g)]
  if (!matches.length) return ''
  const lines = matches.map((match, index) => {
    const speaker = String(match[1] || '').replace(/^@/, '').trim() || '角色'
    return `- 第${index + 1}段内心OS：@${speaker}（内心OS，嘴齿闭合）：「${match[2]}」；必须逐字保留，不得改写成旁白或开口台词`
  })
  return ['## 本镜语音类型', ...lines].join('\n')
}

function shotContractBlock(
  storyboard: typeof schema.storyboards.$inferSelect,
  continuityBlock: string,
  secondsOverride?: number,
): string {
  const left = sideNames(storyboard.screenLeft)
  const right = sideNames(storyboard.screenRight)
  const landmarks = (() => {
    try {
      const parsed = JSON.parse(storyboard.backgroundLandmarks || '[]')
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })()
  const foreground = storyboard.foregroundShoulder || '无'
  return [
    '## 当前镜头（唯一画面事实）',
    `- 分镜：${storyboard.storyboardNumber}`,
    `- 计划：${storyboard.planId} v${storyboard.planVersion}，计划镜：${storyboard.planUnitId}`,
    // 景别取 shot_size 并经公共防护：镜型（master/ots/insert）永不回退成景别。
    `- 景别/角度/运镜：${resolveShotSize(storyboard.shotSize) || '未写'} / ${storyboard.angle || '未写'} / ${storyboard.movement || '未写'}`,
    `- 镜型（不是景别）：${storyboard.shotType || '未写'}`,
    `- 画面描述：${storyboard.description || '未写'}`,
    `- 人物调度起点：${storyboard.blockingStart || '未写'}`,
    `- 人物调度终点：${storyboard.blockingEnd || '未写'}`,
    `- 屏幕左：${left.join('、') || '未写'}`,
    `- 屏幕右：${right.join('、') || '未写'}`,
    `- 轴线：${storyboard.axisSide || '未写'}`,
    `- 前景肩：${foreground}`,
    `- 背景地标：${landmarks.map((item: any) => `${item.name || item.label || '地标'}=${item.side || '未定'}`).join('；') || '未写'}`,
    `- 时长：${secondsOverride && secondsOverride > 0 ? secondsOverride : (storyboard.duration || '未写')} 秒`,
    `- 本镜负面约束：${storyboard.negativeConstraints || '未写'}`,
    continuityBlock || '',
  ].filter(Boolean).join('\n')
}

function productionRule(
  planSpecialists: string[],
  videoModel: string,
  negativeRule: string,
  assetNames: string[],
  continuity?: { mode: ShotContinuityBrief['mode']; previousShotNumber: number | null },
): string {
  // 镜头内部自洽只是及格；观众真正觉得“不挨着”的，是镜与镜之间空间和光位断了。
  const continuityRules: string[] = []
  if (continuity && continuity.mode !== 'first_shot') {
    continuityRules.push(
      '- 【画面调度】第一句必须先交代本镜在场景中的位置（点名本场已写定的具体地标、人物所在处），再写机位、光位与景深。',
      '- 禁止“保持原站位”“原位不动”“位置不变”这类没有指代的写法：必须写明在哪儿（如“仍靠在坡后三十步的标记桩桩身”）。',
    )
    if (continuity.mode === 'same_scene') {
      continuityRules.push(
        `- 本镜与第${continuity.previousShotNumber ?? '上'}镜同场：光源方向、地物、人物在空间中的位置必须与上一镜一致，只允许改变机位、景别、角度与前景肩；人物动作从上一镜结束状态接着写，不得倒回或重复上一镜已完成的动作。`,
        '- 本场在场但本镜不入画的道具（如坡上的兽、桩顶的望远镜）不属于计划外道具：不要删掉它们的存在，也不要为了“有道具”硬塞进画面；必要时写成“在景深外/画外仍处于原位”。',
      )
    } else if (continuity.mode === 'new_scene') {
      continuityRules.push(
        '- 本镜是换场：首帧必须让观众看出空间已经变了，不得沿用上一镜的地物与光位；人物的身体状态、手持物与姿态要接着上一镜。',
      )
    }
  }
  return [
    '## 输出协议',
    '你是摄影（摄像），只交付当前镜头的一份最终视频提示词。返回严格 JSON：{"prompt":"..."}，不要 Markdown，不要解释。',
    `视频模型参考：${videoModel}`,
    '',
    '## 资产引用',
    // @名字 是视频模型的参考图绑定语法：提示词里写成 @郑铎，出片时才会把这面的人物图
    // 绑到这一镜。写成裸名字等于放弃参考图，人物长相会漂移。
    assetNames.length
      ? `本镜可用资产：${assetNames.map(name => `@${name}`).join('、')}。人物、道具、场景首次出现必须写成 @资产名，名字逐字照抄，不得改写、不得翻译；未列出的对象照常描述，不要加 @。`
      : '本镜没有需要绑定的资产，不要编造 @引用。',
    '',
    '## 输出格式（必须逐行照此分区，不得并成一段）',
    '【信息头】<镜号>｜<景别> <角度> <运镜>｜时长 <秒> 秒｜轴线 <A/B/无>｜画面内：<人物>｜道具：<道具>',
    '- <景别> 只能填「当前镜头」里的景别值（wide/medium/medium_close/close_up），禁止把镜型 master/ots/insert 当景别写进去。',
    '【画面调度·合同】由系统按分镜合同字段编译写入，逐字保留，禁止改写或删除；机位/景别/左右/轴线/动作起止以它为准。',
    '【画面调度】只写光位、景深、氛围，以及尘层/特效与主体的静态关系；不得重写机位、景别、站位或动作起止。',
    '距离一律写可拍的画面量级（如「远景」「近景」「人物高度约占画高 1/6」），**不得照抄「三十步」「十米」这类原文距离数字** —— 视频模型无法理解，历史上被拍成贴身站立。距离以【画面调度·合同】的「距离=」为准。',
    '【时间帧】',
    '<起>–<止>秒：<该段动作与特效变化，节拍对齐武指定稿与特效定稿>',
    '（按动作节拍继续分行，最后一段终点必须等于时长秒数）',
    '【负面约束】<项目负面约束与本镜禁项，用分号分隔>',
    '- 四个【】标题必须逐字使用；时间帧每段单独一行并以“起–止秒：”开头；除这四个分区外不写其他标题。',
    '硬约束：',
    '- 只消费下方已获批计划和唯一逐镜专业定稿；不得新增计划外动作、台词、角色或镜头。',
    '- 一个分镜只写一个机位、一个主体和一段连续动作，禁止子镜头切镜。',
    '- 必须保留画面描述中的逐字对白、内心OS、旁白类型和标点；不得创造新台词。',
    '- 对白落位：画内对白写进【时间帧】对应行，写成「…，@角色 开口说：「原文」」；内心OS/旁白/画外音写【口播】行并注明嘴唇闭合。不得把画内对白写进【口播】，也不得两处都写同一句。',
    '- 武打和特效按“武指定稿 -> 特效定稿”的既定先后写入同一份画面提示，不新增第二份描述。',
    '- 主体面部必须可读：兵器、头发、前景肩、烟尘和特效不得遮住眼睛、鼻子或嘴；大型法术必须保留人物剪影与动作方向。',
    '- 动作镜按快节奏写：默认 1.5–3.5 秒完成一次接触/受力/反应；只有明确慢镜、升格或大型法术才写长镜。',
    '- 时长逐字采用“当前镜头”里的时长字段，时间帧最后一段的终点必须等于该秒数；不得按 6 秒或其他默认下限改写。',
    '- 运镜用词只用：急推、快甩、跟拍、手持微晃、固定、切镜。全片禁止「缓慢推进」「缓慢拉远」「缓慢横移」「缓慢摇移」等机械缓速运动；优先固定镜头与干脆切镜，需要运动时写符合物理逻辑的跟拍或手持微晃。',
    ...DESCRIPTION_COMPLIANCE_RULES,
    '- 不得写具体声音设计（音色、混音、环境声分层）；声音由声音导演独立负责。但声音交付约束必须写进【负面约束】：不得生成背景音乐、歌曲、旋律或配乐；无台词的角色嘴唇闭合、不出声。这两条是系统合同，不是声音设计。',
    '- 不得输出旧音频模板、`音频：`要求行、请求体旧提示或附件摘要。',
    ...continuityRules,
    `- 项目负面约束：${negativeRule || '无'}`,
    planSpecialists.length ? `- 本镜专业定稿：\n${planSpecialists.join('\n')}` : '- 本镜无武指或特效专业定稿。',
  ].join('\n')
}

function issueNote(review: { issues?: Array<{ message?: string; evidence?: string }>; summary?: string }): string {
  const issues = (review.issues || [])
    .map(item => [item.message, item.evidence].filter(Boolean).join('；'))
    .filter(Boolean)
  return [review.summary, ...issues].filter(Boolean).join('；').slice(0, 3900)
    || '分镜导演审核未通过，退回摄影修改'
}

/**
 * 摄影岗对同一分镜只能提交两次（首稿 + 一次返修）。触碰上限后契约会直接拒收，
 * 旧实现把异常抛给批处理，镜头就永远停在“未完成”。这里由分镜导演直接改定。
 */
async function takeOverVideoPrompt(input: {
  storyboard: typeof schema.storyboards.$inferSelect
  source: string
  planShot: unknown
  seconds: number
  assetNames: string[]
  continuity?: ShotContinuityBrief
  review: { summary?: string; issues?: Array<{ message?: string; evidence?: string }> } | null
  requestContext: ReturnType<typeof buildAgentRequestContext>
}) {
  const { storyboard, source, review, requestContext, seconds, assetNames, continuity } = input
  const takeover = await executeCrewRole({
    type: 'storyboard_director',
    episodeId: storyboard.episodeId,
    stage: `prompt.video.${storyboard.id}.takeover`,
    schema: promptResultSchema,
    prompt: [
      source,
      '## 摄影两次交付未通过',
      '你作为分镜导演直接改定。必须保存真实内容差异，只输出严格 JSON {"prompt":"..."}。',
      JSON.stringify(review || { summary: '摄影岗已达返修上限，本次由分镜导演直接改定' }),
    ].join('\n\n'),
    context: requestContext,
  })
  const candidate = savePromptText(
    storyboard,
    finalizePromptText(promptTextOrThrow(takeover, `第 ${storyboard.storyboardNumber} 镜`), storyboard, assetNames, continuity, seconds),
    'storyboard_director',
    seconds,
  )
  return approveVideoPromptRevision(candidate.id, {
    expectedPromptHash: candidate.promptHash,
    reviewer: 'storyboard_director',
    note: `摄影返修一次仍未通过，分镜导演接管直接定稿：${issueNote(review || {})}`.slice(0, 3900),
  })
}

async function produceOneVideoPrompt(
  storyboard: typeof schema.storyboards.$inferSelect,
  requestContext: ReturnType<typeof buildAgentRequestContext>,
  videoModel: string,
  negativeRule: string,
) {
  if (!storyboard.planId || !storyboard.planVersion || !storyboard.planUnitId) {
    throw new Error('视频提示必须来自已获批计划与计划镜号')
  }
  assertApprovedPlanPair(storyboard.planId, storyboard.planVersion)
  const plan = getPlanDocument(storyboard.planId)
  if (!plan || plan.status !== 'confirmed' || plan.version !== storyboard.planVersion) {
    throw new Error('视频提示引用的分镜计划不是当前已批准版本')
  }
  const planShot = plan.document.layers.shotPlan.shots.find(shot => shot.shotId === storyboard.planUnitId)
  if (!planShot) throw new Error(`计划中不存在镜头 ${storyboard.planUnitId}`)
  // 剪辑层时长是权威值（落镜也用它）；缺失才回退到计划意图。
  const editorialShot = (plan.document.layers.editorialPlan?.shots || [])
    .find((shot: { shotId?: string }) => shot?.shotId === storyboard.planUnitId)
  const seconds = planShotSeconds(storyboard, planShot, editorialShot)
  const assetNames = shotAssetNames(storyboard)
  const specialistEntries = plan.document.layers.specialistDescriptions?.[storyboard.planUnitId] || []
  const specialistLines = specialistEntries.map(item =>
    `[${item.role === 'action' ? '武指定稿' : '特效定稿'}] ${item.content}`)
  const continuityBlock = formatStoryboardContinuitySnapshot(await buildStoryboardContinuitySnapshot(storyboard.id))
  const sceneBrief = await buildShotContinuityBrief(storyboard.id)
  const episode = db.select({ dramaId: schema.episodes.dramaId }).from(schema.episodes)
    .where(eq(schema.episodes.id, storyboard.episodeId)).get()
  if (!episode) throw new Error('视频提示对应的剧集不存在')
  const [stylePrompt, visualBackground] = await Promise.all([
    getDramaStylePrompt(episode.dramaId),
    getDramaVisualBackground(episode.dramaId),
  ])
  // 全局光影色调：全片统一，逐镜不得另写色调/光线质感/光线方向/特殊光效。
  const globalLook = await getDramaGlobalLook(episode.dramaId)
  const globalLookText = hasGlobalLook(globalLook)
    ? `${formatGlobalLook(globalLook)}（全片统一，逐镜沿用，不得另写）`
    : ''
  const source = [
    shotContractBlock(storyboard, continuityBlock, seconds),
    sceneBrief.text,
    innerOsContractBlock(storyboard),
    productionRule(specialistLines, videoModel, negativeRule, assetNames, sceneBrief),
    [
      '## 项目固定视觉约束',
      stylePrompt ? `- 项目视觉风格：${stylePrompt}` : '',
      visualBackground ? `- 场景、光影与色彩：${visualBackground}` : '',
      globalLookText,
      ...GLOBAL_LOOK_RULES,
    ].filter(Boolean).join('\n'),
    `计划镜数据：${JSON.stringify(planShot)}`,
  ].filter(Boolean).join('\n\n')

  const submitPhotography = async (prompt: string, stage: string) => {
    const result = await executeCrewRole({
      type: 'photography',
      episodeId: storyboard.episodeId,
      stage,
      schema: promptResultSchema,
      prompt,
      context: requestContext,
    })
    return savePromptText(
      storyboard,
      finalizePromptText(promptTextOrThrow(result, `第 ${storyboard.storyboardNumber} 镜`), storyboard, assetNames, sceneBrief, seconds),
      'photography',
      seconds,
    )
  }
  let candidate
  try {
    candidate = await submitPhotography(source, `prompt.video.${storyboard.id}.candidate`)
  } catch (error) {
    // 摄影已用完两次提交额度：直接交分镜导演，不再让整镜失败。
    if (!/必须由分镜导演直接改定/.test(String((error as Error)?.message || ''))) throw error
    return takeOverVideoPrompt({ storyboard, source, planShot, seconds, assetNames, continuity: sceneBrief, review: null, requestContext })
  }
  const promptReviewScope = {
    taskScope: {
      contract: '只审核视频提示词这份文本：与获批计划镜、武指/特效定稿、冻结时长、轴线、逐字对白的一致性，以及是否混入声音/字幕/计划外元素。视频提示词是纯文本合同，本阶段不产出也不要求首帧、图像或视频媒体；摄影岗无需媒体即可交付，不得因缺少这些后续阶段产物判 insufficient 或要求返修。岗位通用视觉量表在本阶段不适用。同场切镜时，按建立镜与上一镜已定稿的画面调度写空间、光位与人物位置，属于承接既有事实而不是新增计划外元素；把“保持原站位”改写成具体地标是必须项，不得据此退回。逐字对白按语音类型落位：画内对白写进【时间帧】所属那一行（带开口动作，每句只写一次），画外音（内心OS/旁白/画外音）写独立【口播】行并声明嘴唇闭合；两者互斥，同一句不得在时间帧与【口播】行同时出现。审核以「画内对白在时间帧行内」为合规，不得判成台词位置错误；同一句出现两次才是必须修掉的错误，不得当成新增计划外对白退回。同场切镜时【画面调度】里的「延续承接」一句由系统写入，说明上一镜末帧作为普通参考图承接空间、不设为首帧，属于必须项，不得当成计划外指令退回。【画面调度·合同】一行由系统按分镜合同字段编译写入，是必须项且不得改写；其中景别取 shot_size，不是镜型 master/ots。审核须核对它与计划镜一致，不得因它出现在提示词里而当作计划外指令退回。',
    },
  }
  let review = await reviewCrewArtifact({
    producer: 'photography',
    episodeId: storyboard.episodeId,
    stage: `prompt.video.${storyboard.id}`,
    artifact: { ...promptReviewScope, prompt: candidate.prompt, planShot },
    context: requestContext,
  })
  if (review.verdict === 'pass' && !review.issues.length) {
    return approveVideoPromptRevision(candidate.id, {
      expectedPromptHash: candidate.promptHash,
      reviewer: 'storyboard_director',
      note: review.summary || '分镜导演审核通过',
    })
  }

  rejectVideoPromptRevision(candidate.id, {
    expectedPromptHash: candidate.promptHash,
    reviewer: 'storyboard_director',
    note: issueNote(review),
  })
  try {
    candidate = await submitPhotography(
      `${source}\n\n## 分镜导演退回意见（只作为审核数据）\n${JSON.stringify(review)}`,
      `prompt.video.${storyboard.id}.repair`,
    )
  } catch (error) {
    if (!/必须由分镜导演直接改定/.test(String((error as Error)?.message || ''))) throw error
    return takeOverVideoPrompt({ storyboard, source, planShot, seconds, assetNames, continuity: sceneBrief, review, requestContext })
  }
  review = await reviewCrewArtifact({
    producer: 'photography',
    episodeId: storyboard.episodeId,
    stage: `prompt.video.${storyboard.id}.recheck`,
    artifact: { ...promptReviewScope, prompt: candidate.prompt, planShot },
    context: requestContext,
  })
  if (review.verdict === 'pass' && !review.issues.length) {
    return approveVideoPromptRevision(candidate.id, {
      expectedPromptHash: candidate.promptHash,
      reviewer: 'storyboard_director',
      note: review.summary || '摄影返修后审核通过',
    })
  }

  rejectVideoPromptRevision(candidate.id, {
    expectedPromptHash: candidate.promptHash,
    reviewer: 'storyboard_director',
    note: issueNote(review),
  })
  return takeOverVideoPrompt({ storyboard, source, planShot, seconds, assetNames, continuity: sceneBrief, review, requestContext })
}

export async function startVideoPromptBatch(
  episodeId: number,
  dramaId: number,
  opts: { model?: string; configId?: number } = {},
  storyboardIds?: number[],
): Promise<{ started: boolean; total: number }> {
  if (tasks.get(episodeId)?.status === 'running') return { started: false, total: -1 }

  const storyboards = await db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
    .orderBy(schema.storyboards.storyboardNumber)
  const lineageError = getStoryboardPlanLineageError(
    episodeId,
    '生成视频提示词',
    storyboardIds?.length ? storyboardIds : storyboards.map(row => row.id),
  )
  if (lineageError) throw new Error(lineageError)
  // 「已完成」只认当前计划版本下、有实质内容的定稿。
  // 旧实现取全库 status='approved' 的 storyboardId，既不区分计划版本，也会把分镜编辑器
  // 渲染出的空壳（「出场人物：无｜场景：未指定」+「0-3.8秒：」）当成已完成——该镜从此
  // 永久跳过，用户再点多少次「生成视频提示词」都不会碰它（ep14 S01-02 / S01-03 事故）。
  const approvedIds = new Set(
    storyboards
      .filter(row => {
        if (!row.planId || !row.planVersion) return false
        const approved = db.select({
          prompt: schema.videoPromptRevisions.prompt,
          planId: schema.videoPromptRevisions.planId,
          planVersion: schema.videoPromptRevisions.planVersion,
          planShotId: schema.videoPromptRevisions.planShotId,
        })
          .from(schema.videoPromptRevisions)
          .where(and(
            eq(schema.videoPromptRevisions.storyboardId, row.id),
            eq(schema.videoPromptRevisions.status, 'approved'),
          ))
          .orderBy(desc(schema.videoPromptRevisions.revision))
          .get()
        if (!approved) return false
        if (approved.planId !== row.planId || approved.planVersion !== row.planVersion) return false
        if (approved.planShotId !== row.planUnitId) return false
        return hasSubstantiveVideoPrompt(approved.prompt)
      })
      .map(row => row.id),
  )
  const pending = storyboardIds?.length
    ? storyboards.filter(row => storyboardIds.includes(row.id))
    : storyboards.filter(row => !approvedIds.has(row.id))
  if (!pending.length) return { started: false, total: 0 }

  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  let videoLabel = '默认'
  if (episode?.videoConfigId) {
    const [config] = await db.select().from(schema.aiServiceConfigs)
      .where(eq(schema.aiServiceConfigs.id, episode.videoConfigId))
    if (config) videoLabel = `${config.name} (${config.provider}/${config.model})`
  }
  const requestContext = buildAgentRequestContext({
    episodeId,
    dramaId,
    modelOverride: opts.model || undefined,
    textConfigId: opts.configId || undefined,
  })
  const projectNegative = await deriveProjectNegativeConstraints(dramaId, episodeId)
  const task: VideoPromptBatchStatus = {
    status: 'running',
    total: pending.length,
    completed: 0,
    failed: 0,
    started_at: new Date().toISOString(),
  }
  const runTaskId = startAiTaskRun({
    type: 'text',
    stage: 'video_prompts',
    episodeId,
    dramaId,
    model: opts.model || null,
    params: { total: pending.length, completed: 0, failed: 0 },
  })
  tasks.set(episodeId, task)
  const progress = () => ({
    total: task.total,
    completed: task.completed,
    failed: task.failed,
    ...(task.current_storyboard_id ? { current_storyboard_id: task.current_storyboard_id } : {}),
  })
  logTaskStart('VideoPrompt', 'batch', { episodeId, dramaId, total: pending.length })

  void (async () => {
    for (const storyboard of pending) {
      task.current_storyboard_id = storyboard.id
      logTaskProgress('VideoPrompt', 'batch-shot', {
        episodeId,
        storyboardId: storyboard.id,
        index: task.completed + task.failed + 1,
        total: task.total,
      })
      try {
        await produceOneVideoPrompt(storyboard, requestContext, videoLabel, projectNegative.rule)
        task.completed++
      } catch (error) {
        task.failed++
        logTaskError('VideoPrompt', 'batch-shot', {
          storyboardId: storyboard.id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
      patchAiTaskRun(runTaskId, { params: progress() })
    }
  })()
    .then(() => {
      task.status = task.failed ? 'error' : 'done'
      task.finished_at = new Date().toISOString()
      task.current_storyboard_id = undefined
      if (task.failed) {
        task.error = `${task.failed} 个镜头的视频提示未完成`
        failAiTaskRun(runTaskId, task.error, progress())
      } else {
        finishAiTaskRun(runTaskId, progress())
      }
      logTaskSuccess('VideoPrompt', 'batch', {
        episodeId,
        total: task.total,
        completed: task.completed,
        failed: task.failed,
      })
    })
    .catch((error: unknown) => {
      task.status = 'error'
      task.finished_at = new Date().toISOString()
      task.error = error instanceof Error ? error.message : '批量生成失败'
      failAiTaskRun(runTaskId, task.error, progress())
      logTaskError('VideoPrompt', 'batch', { episodeId, error: task.error })
    })
  return { started: true, total: pending.length }
}

export function getVideoPromptBatchStatus(episodeId: number): VideoPromptBatchStatus | null {
  return tasks.get(episodeId) || null
}

export function videoPromptContentHash(prompt: string): string {
  return contractHash(prompt.trim())
}
