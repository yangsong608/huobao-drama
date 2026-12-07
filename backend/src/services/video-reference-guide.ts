/**
 * 视频参考图说明
 *
 * 背景：MiniMax H3 同时收到 `first_frame` 与 `reference_image` 时，画面会被首帧独占，
 * 角色 / 场景 / 道具参考图实际上不参与生成。用户的实际需求是“不设置首帧”，
 * 把采用的首帧图当作**第 1 张参考图**送进去，再在提示词里点名“第 1 张是开场画面”，
 * 这样首帧构图仍然锁死，其余参考图也还能用。
 *
 * 本模块只负责三件事：
 * 1. 把 first_frame 降级为参考图首位（纯函数，可单测）；
 * 2. 生成“参考图用途”段落，编号与图片顺序严格对应（H3 的 `<Picture N>`）；
 * 3. 从分镜合同反查每张参考图的名字与角色，供提示词点名。
 */
import { and, desc, eq, inArray, isNull, lt } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { resolveStoryboardReferenceEntries } from './storyboard-reference-resolve.js'

export type ReferenceRole = 'first_frame' | 'scene' | 'character' | 'prop' | 'tail_frame' | 'previous_shot' | 'reference'

export interface ReferenceGuideEntry {
  /** 1 起的参考图位次，对应 H3 的 <Picture N> */
  index: number
  name: string
  role: ReferenceRole
  url: string
}

/** 说明段固定开头，用于幂等判断（避免请求层和任务层各插一遍）。 */
export const REFERENCE_GUIDE_HEADER = '参考图用途'
/**
 * 幂等判据必须是说明段的**真实开头**，不能只匹配「参考图用途」四个字：
 * 审定稿里的同场承接说明（video-prompt-continuity-note.ts）也含这四个字，
 * 旧实现会把承接说明误判成「已插过说明段」，导致同场第 2 镜起全部丢失参考图用途段——
 * 模型收到 4–5 张图却不知道各自用途，于是沿用上一镜构图、把画外人物画进 insert 镜。
 */
export const REFERENCE_GUIDE_SIGNATURE = `${REFERENCE_GUIDE_HEADER}（按图片顺序`
export const FIRST_FRAME_REFERENCE_NAME = '首帧'

const ROLE_RULES: Record<ReferenceRole, string> = {
  first_frame:
    '本镜 0 秒开场画面。视频第一帧必须严格沿用这张图的构图、机位高度、景别、人物位置与朝向、服装、光线和色调；'
    + '随后只按分镜继续动作，不得重新设计构图、换人、增减人物或更换场景。',
  scene: '场景参考，只用于空间结构、材质与光线氛围，不改变首帧构图与人物位置。',
  character: '人物外貌参考，只用于脸型、发型、服装与体态，不改变首帧构图与人物位置。',
  prop: '道具参考，只用于外形、材质与颜色，不改变首帧构图。',
  tail_frame: '镜头末帧参考，只用于本镜结束时的画面状态。',
  previous_shot:
    '上一镜结束画面，只用于对齐同一场景的空间结构、光位、人物站位与道具状态；'
    + '不得沿用它的景别与构图，本镜仍按【画面调度】的机位起画面。',
  reference: '补充视觉参考，不改变首帧构图。',
}

function text(value: string | null | undefined): string {
  return String(value || '').trim()
}

function unique(urls: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const url of urls) {
    const value = text(url)
    if (!value || seen.has(value)) continue
    seen.add(value)
    out.push(value)
  }
  return out
}

export function hasReferenceGuide(prompt: string | null | undefined): boolean {
  return text(prompt).includes(REFERENCE_GUIDE_SIGNATURE)
}

/**
 * 首帧降级：把采用的首帧图移到参考图第 1 位，并清空 first_frame 通道。
 *
 * 保留首尾帧同时存在的情形：那种请求本来就是插值控制，硬拆成参考图会破坏转场。
 * 空镜（没有首帧）原样返回。
 */
export function demoteFirstFrameToReference(input: {
  firstFrame?: string | null
  lastFrame?: string | null
  references?: string[]
}): { references: string[]; firstFrameUrl: string; moved: boolean } {
  const first = text(input.firstFrame)
  const last = text(input.lastFrame)
  const refs = unique((input.references || []).map(text))
  if (!first) return { references: refs, firstFrameUrl: '', moved: false }
  if (last) return { references: refs, firstFrameUrl: first, moved: false }
  const rest = refs.filter(url => url !== first)
  return { references: [first, ...rest], firstFrameUrl: '', moved: true }
}

export function buildReferenceGuideBlock(entries: ReferenceGuideEntry[]): string {
  const list = entries
    .filter(entry => Number.isInteger(entry.index) && entry.index > 0)
    .sort((a, b) => a.index - b.index)
  if (!list.length) return ''
  const lines = [`${REFERENCE_GUIDE_HEADER}（按图片顺序，@图片N 指第 N 张参考图，编号与图片顺序严格对应）：`]
  for (const entry of list) {
    lines.push(`- @图片${entry.index}${text(entry.name)}：${ROLE_RULES[entry.role]}`)
  }
  return lines.join('\n')
}

/** 追加说明；已存在同名段落时保持原样，保证重试不会叠加出两份。 */
export function appendReferenceGuide(prompt: string | null | undefined, block: string): string {
  const source = text(prompt)
  const guide = text(block)
  if (!guide || hasReferenceGuide(source)) return source
  return source ? `${source.replace(/\s+$/, '')}\n\n${guide}` : guide
}

/**
 * 画外人物不进参考图。
 *
 * 落镜时 `storyboard_characters` 会同时关联画面内与画外人物（配音说话人、画外音都要用），
 * 但参考图只能送「画面内」的人物：画外人物一旦作为人物参考图送进去，模型就会把他画进画面。
 * 真实案例：ep11 S01-03 是 insert 镜（画面内无人物），因为带了陆昭的人物图，成片左下角出现陆昭后脑勺。
 *
 * 只在 cast_on_screen 有明确值时过滤；旧数据该字段为空时原样返回，不猜。
 */
export async function filterOffscreenCharacterReferences(
  storyboardId: number,
  urls: string[],
): Promise<{ urls: string[]; removed: Array<{ url: string; name: string }> }> {
  const list = unique(urls)
  const [shot] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
  if (!shot || shot.castOnScreen == null) return { urls: list, removed: [] }
  let onScreen: number[] = []
  try {
    const parsed = JSON.parse(String(shot.castOnScreen))
    if (Array.isArray(parsed)) onScreen = parsed.map(Number).filter(Number.isFinite)
  } catch {
    return { urls: list, removed: [] }
  }
  const links = await db.select().from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboardId))
  if (!links.length) return { urls: list, removed: [] }
  const characters = await db.select().from(schema.characters)
    .where(inArray(schema.characters.id, links.map(link => link.characterId)))
  const offScreenImages = new Map<string, string>()
  for (const row of characters) {
    if (onScreen.includes(row.id)) continue
    const name = text(row.name) || '画外人物'
    const url = text(row.imageUrl)
    if (url) offScreenImages.set(url, name)
    // 资产包变体图同样属于该人物：画外人物的变体也必须剔除，否则模型会把他画进画面。
    const variantRows = await db.select({ imageUrl: schema.assetVariants.imageUrl })
      .from(schema.assetVariants)
      .where(and(
        eq(schema.assetVariants.assetKind, 'character'),
        eq(schema.assetVariants.assetId, row.id),
        isNull(schema.assetVariants.deletedAt),
      ))
    for (const variant of variantRows) {
      const variantUrl = text(variant.imageUrl)
      if (variantUrl) offScreenImages.set(variantUrl, name)
    }
  }
  if (!offScreenImages.size) return { urls: list, removed: [] }
  const removed: Array<{ url: string; name: string }> = []
  const kept = list.filter((url) => {
    const name = offScreenImages.get(url)
    if (!name) return true
    removed.push({ url, name })
    return false
  })
  return { urls: kept, removed }
}

/**
 * 参考图卫生的唯一入口：首次提交与验收失败后的自动重生成共用。
 *
 * 1) 画外人物的人物图不送（模型会把他画进画面）。
 * 2) 上一镜末帧只在「本镜有画面内人物且与上一镜有共同人物」时保留；
 *    insert / 无人物镜或主体完全不同时必须去掉，否则模型会沿用上一镜构图与人物。
 *    判定与 previous-shot-reference-rule.ts 同源，避免两处口径漂移。
 */
export async function sanitizeStoryboardReferenceUrls(
  storyboardId: number,
  urls: string[],
): Promise<{ urls: string[]; removed: Array<{ url: string; name: string }> }> {
  const offScreen = await filterOffscreenCharacterReferences(storyboardId, urls)
  const [shot] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
  if (!shot) return offScreen
  const current = parseCastIds(shot.castOnScreen)
  if (!current.length) return dropPreviousTailAssets(storyboardId, offScreen.urls, offScreen.removed)
  const [previous] = await db.select().from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.episodeId, shot.episodeId),
      isNull(schema.storyboards.deletedAt),
      lt(schema.storyboards.storyboardNumber, shot.storyboardNumber),
    ))
    .orderBy(desc(schema.storyboards.storyboardNumber))
    .limit(1)
  if (!previous) return offScreen
  const previousCast = parseCastIds(previous.castOnScreen)
  if (previousCast.length && current.some(id => previousCast.includes(id))) return offScreen
  if (!previousCast.length && String(previous.shotType || '').trim().toLowerCase() !== 'insert') return offScreen
  return dropPreviousTailAssets(storyboardId, offScreen.urls, offScreen.removed, previous.id)
}

function parseCastIds(value: unknown): number[] {
  if (value == null) return []
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : []
  } catch {
    return []
  }
}

async function dropPreviousTailAssets(
  storyboardId: number,
  urls: string[],
  removed: Array<{ url: string; name: string }>,
  previousStoryboardId?: number,
): Promise<{ urls: string[]; removed: Array<{ url: string; name: string }> }> {
  if (!urls.length) return { urls, removed }
  const assets = await db.select().from(schema.assets)
    .where(and(
      eq(schema.assets.category, 'storyboard_frame'),
      inArray(schema.assets.url, urls),
      isNull(schema.assets.deletedAt),
    ))
  if (!assets.length) return { urls, removed }
  const tailUrls = new Set(
    assets
      .filter(row => row.sourceKind === 'extracted_tail'
        && (previousStoryboardId == null || row.storyboardId === previousStoryboardId))
      .map(row => text(row.url))
      .filter(Boolean),
  )
  if (!tailUrls.size) return { urls, removed }
  const kept = urls.filter((url) => {
    if (!tailUrls.has(url)) return true
    removed.push({ url, name: '上一镜末帧' })
    return false
  })
  return { urls: kept, removed }
}

/**
 * 按分镜合同把参考图 URL 映射成“名字 + 角色”。
 * 编号就是数组顺序，和提交给模型的 reference_image_urls 完全一致。
 *
 * 身份识别统一走 `resolveStoryboardReferenceEntries`：资产包变体图、钉图都能被
 * 认成对应主体，不会退化成「补充视觉参考」——否则模型不知道这张图是谁，
 * 会把它当氛围图用，人物一致性随之丢失。
 */
export async function buildStoryboardReferenceGuide(storyboardId: number, urls: string[]): Promise<string> {
  const list = unique(urls)
  if (!list.length) return ''

  const known = new Map<string, { name: string; role: ReferenceRole; label: string | null }>()
  try {
    const resolved = await resolveStoryboardReferenceEntries(storyboardId)
    for (const entry of resolved) {
      known.set(entry.url, {
        name: entry.name,
        role: entry.role === 'pinned' ? 'reference' : (entry.role as ReferenceRole),
        label: entry.variant_label,
      })
    }
  } catch { /* 解析失败时退化成按主体图识别，保证说明段仍可生成 */ }

  const [shot] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
  if (!shot) return ''
  const remember = (url: string | null | undefined, name: string, role: ReferenceRole) => {
    const key = text(url)
    if (!key || known.has(key)) return
    known.set(key, { name, role, label: null })
  }
  // 顺序即优先级：首帧 > 末帧 > 场景 > 人物 > 道具
  remember(shot.firstFrameImage, FIRST_FRAME_REFERENCE_NAME, 'first_frame')
  remember(shot.lastFrameImage, '末帧', 'tail_frame')
  const [scene] = shot.sceneId
    ? await db.select().from(schema.scenes).where(eq(schema.scenes.id, shot.sceneId))
    : []
  remember(scene?.imageUrl, text(scene?.location) || '场景', 'scene')
  const charLinks = await db.select().from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboardId))
  const propLinks = await db.select().from(schema.storyboardProps)
    .where(eq(schema.storyboardProps.storyboardId, storyboardId))
  const chars = charLinks.length
    ? (await db.select().from(schema.characters)).filter(row => charLinks.some(link => link.characterId === row.id))
    : []
  const props = propLinks.length
    ? (await db.select().from(schema.props)).filter(row => propLinks.some(link => link.propId === row.id))
    : []
  for (const row of chars) remember(row.imageUrl, text(row.name) || '人物', 'character')
  for (const row of props) remember(row.imageUrl, text(row.name) || '道具', 'prop')
  // 同场承接带进来的上一镜末帧来自帧资产表：按资产反查名字，避免被当成“补充视觉参考”。
  try {
    const frameAssets = await db.select().from(schema.assets)
      .where(and(
        eq(schema.assets.category, 'storyboard_frame'),
        inArray(schema.assets.url, list),
        isNull(schema.assets.deletedAt),
      ))
    for (const row of frameAssets) {
      remember(row.url, text(row.name) || '上一镜末帧', 'previous_shot')
    }
  } catch { /* 资产表不可用时不影响主流程 */ }

  const entries: ReferenceGuideEntry[] = list.map((url, index) => {
    const hit = known.get(url)
    return {
      index: index + 1,
      url,
      // 变体图点名时带上变体名（如「陈烬·童年」），让模型知道这是同一人物的哪个状态。
      name: hit ? (hit.label ? `${hit.name}·${hit.label}` : hit.name) : '',
      role: hit?.role || 'reference',
    }
  })
  return buildReferenceGuideBlock(entries)
}
