/**
 * 镜头合同解析与落库
 *
 * 合同字段的一部分可以从固定分区视频提示词确定性解析：
 * - 信息头 → 画内人物；
 * - 画面调度 → 屏幕左右、过肩；
 * - 时间帧 → segment_plan；
 * - 负面约束 → negative_constraints。
 * 解析失败或旧格式不阻断保存；contract_version=0 表示未解析，1 表示已解析。
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { parsePromptSections, parsePromptSegments } from './storyboard-audit-rules.js'

export interface ContractSegment {
  start: number
  end: number
  text: string
}

export interface ParsedContract {
  castOnScreen: number[]
  castOffScreen: number[]
  screenLeft: string[]
  screenRight: string[]
  foregroundShoulder: string | null
  axisSide: string | null
  backgroundLandmarks: Array<{ name: string; side: string }>
  negativeConstraints: string | null
  actionStart: string | null
  actionEnd: string | null
  segments: ContractSegment[]
  contractVersion: number
}

export interface ContractCharacter {
  id: number
  name: string
}

/** 从视频提示词信息头解析画内人物名；没有信息头或解析失败返回空 */
export function parsePromptCastNames(videoPrompt: string | null | undefined): string[] {
  const first = String(videoPrompt || '').split(/\r?\n/, 1)[0]?.trim() || ''
  const split = (value: string) => value
    .split(/[、，,；;｜|／/]+/)
    .map(name => name.trim().replace(/^@+/, '').trim())
    .filter(Boolean)
  // 结构化定稿：首行是【信息头】…｜画面内：郑铎、陆昭｜…
  if (first.startsWith('【信息头】')) {
    const inFrame = /画面内\s*[：:]\s*([^｜|]+)/.exec(first)
    if (inFrame) return split(inFrame[1])
  }
  const match = /^(?:出场人物|登场人物|登場人物|人物|characters?|인물|등장인물)\s*[：:]\s*(.*?)(?:[｜|]\s*(?:场景|scene|シーン|장면)\s*[：:]|$)/i.exec(first)
  if (!match) return []
  return split(match[1])
}

function parseNames(text: string): string[] {
  if (!text) return []
  return text
    .split(/[、，,；;和与及]/)
    .map(name => name.trim().replace(/^@+/, '').replace(/[。；;，,]+$/, '').trim())
    .filter(Boolean)
    .filter(name => !/^(?:画面|左侧|右侧|左边|右边|前景|背景|中景|无)$/.test(name))
}

function extractSideNames(blocking: string, side: '左' | '右'): string[] {
  if (!blocking) return []
  const sideKey = side === '左' ? '(?:画面左|screen\\s*left|화면\\s*왼쪽)' : '(?:画面右|screen\\s*right|화면\\s*오른쪽)'
  const shortKey = side === '左' ? '(?:左|left|왼쪽)' : '(?:右|right|오른쪽)'
  const patterns = [
    new RegExp(`${sideKey}[：:]\\s*([^；;。\\n]+)`, 'i'),
    new RegExp(`(?:^|[；;。\\n])\\s*${shortKey}[：:]\\s*([^；;。\\n]+)`, 'i'),
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(blocking)
    if (match) return parseNames(match[1])
  }
  return []
}

function leadingCharacterName(text: string, characters: ContractCharacter[]): string | null {
  const trimmed = text.trim().replace(/^@+/, '')
  const bare = trimmed.replace(/^(?:画面[左右]的?|左侧|右侧|左边|右边)/, '')
  const parenthesized = /[（(]([^）)]+)[）)]/.exec(trimmed)?.[1] || ''
  const sorted = [...characters].sort((a, b) => b.name.length - a.name.length)
  for (const character of sorted) {
    if (bare.startsWith(character.name) || parenthesized.includes(character.name)) return character.name
  }
  return null
}

function normalizeSideNames(names: string[], characters: ContractCharacter[]): string[] {
  const result: string[] = []
  for (const raw of names) {
    const text = raw.trim()
    if (!text) continue
    // 只认该侧子句开头的角色；“视线落在某人脸上”里的对侧角色不能算到这一侧。
    const name = leadingCharacterName(text, characters)
    if (name) {
      if (!result.includes(name)) result.push(name)
    } else if (!characters.length && !result.includes(text)) {
      result.push(text)
    }
  }
  return result
}

function normalizeLandmarkSide(value: string): string {
  if (/左/.test(value)) return 'left'
  if (/右/.test(value)) return 'right'
  if (/中|正/.test(value)) return 'center'
  if (/后/.test(value)) return 'back'
  if (/前/.test(value)) return 'front'
  return 'unknown'
}

function extractBackgroundLandmarks(blocking: string): Array<{ name: string; side: string }> {
  if (!blocking) return []
  const found: Array<{ name: string; side: string }> = []
  const re = /(炊饼摊|摊子|高灶|灶台|长队|队列|窗子|桌子|摊|灶|窗|门|桌|柜台|入口|匾|招牌|墙|柱)(?:在|位于)?(?:画面)?(左后|右后|左前|右前|左侧|右侧|左边|右边|左方|右方|中间|正中|中央|后景|前景)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(blocking))) {
    found.push({ name: match[1], side: normalizeLandmarkSide(match[2]) })
  }
  const unique = new Map<string, { name: string; side: string }>()
  for (const item of found) {
    if (!unique.has(item.name)) unique.set(item.name, item)
  }
  return [...unique.values()]
}

function extractAxisSide(blocking: string): string | null {
  if (!blocking) return null
  const match = /(?:主?轴线|axis|軸線|축선)\s*[：:]?\s*([AB])(?![A-Za-z])/i.exec(blocking)
    || /(?:^|[；;。\s])([AB])\s*侧/.exec(blocking)
  return match ? match[1].toUpperCase() : null
}

function extractShoulder(blocking: string): string | null {
  if (!blocking) return null
  const match = /过\s*@?([^，。；;\n\s]+?)\s*肩/.exec(blocking)
  if (match) return match[1].replace(/^@+/, '').replace(/[左右]$/, '').trim()
  const english = /over\s+([^,.;\n]+?)(?:'s)?\s+shoulder/i.exec(blocking)
  return english ? english[1].trim() : null
}

/** 动作起点/终点：画面调度里显式写「动作起点：… / 动作终点：…」，供同场动作匹配 */
function extractActionPoint(blocking: string, point: 'start' | 'end'): string | null {
  if (!blocking) return null
  const labels = point === 'start'
    ? ['动作起点', '动作开始', '起始动作', '起势', '動作開始', '동작\\s*시작', 'action\\s*start']
    : ['动作终点', '动作结束', '结束动作', '收势', '動作終了', '동작\\s*끝', 'action\\s*end']
  const pattern = new RegExp(`(?:${labels.join('|')})\\s*[：:]\\s*([^；;。\\n]+)`, 'i')
  const match = pattern.exec(blocking)
  return match ? match[1].trim().replace(/^[，,、]+|[，,、]+$/g, '') || null : null
}

function matchCharacterIds(names: string[], characters: ContractCharacter[]): number[] {
  const ids: number[] = []
  for (const name of names) {
    const hit = characters.find(character =>
      character.name === name
      || character.name.includes(name)
      || name.includes(character.name),
    )
    if (hit && !ids.includes(hit.id)) ids.push(hit.id)
  }
  return ids
}

function baseCharacterName(name: string): string {
  return name.replace(/[（(][^）)]*[）)]/g, '').trim()
}

/** 前景肩可能写成“黑衣人（右前景肩）”或“黑衣人、沈砚”，拆成可解析的人名。 */
function splitShoulderNames(value: unknown): string[] {
  const raw = typeof value === 'string' ? value : ''
  return raw.split(/[、,，/]/).map(item => item.trim()).filter(Boolean)
}

/** 原始合同 JSON 里的角色名 → ID：只认全名或去掉括注的基名，不做模糊包含匹配。 */
function resolveCharacterIdsByName(names: string[], characters: ContractCharacter[]): number[] {
  const ids: number[] = []
  for (const raw of names) {
    const name = String(raw || '').trim().replace(/^@+/, '')
    if (!name) continue
    const base = baseCharacterName(name)
    const hit = characters.find(character =>
      character.name === name
      || baseCharacterName(character.name) === (base || name),
    )
    if (hit && !ids.includes(hit.id)) ids.push(hit.id)
  }
  return ids
}

function jsonStringValues(value: unknown): string[] {
  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      return []
    }
  }
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
}

function jsonNumberValues(value: unknown): number[] {
  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      return []
    }
  }
  return Array.isArray(parsed)
    ? parsed.filter((item): item is number => typeof item === 'number' && Number.isInteger(item) && item > 0)
    : []
}

/** 纯函数：从提示词解析合同；boundCharacterIds 用于计算画外人物 */
export function parseContractFromPrompt(
  videoPrompt: string | null | undefined,
  characters: ContractCharacter[],
  boundCharacterIds: number[] = [],
): ParsedContract {
  const prompt = String(videoPrompt || '')
  const sections = parsePromptSections(prompt)
  const segmentList = parsePromptSegments(prompt).map(segment => ({
    start: segment.startSec,
    end: segment.endSec,
    text: segment.text,
  }))
  const castNames = parsePromptCastNames(prompt)
  const castOnScreen = matchCharacterIds(castNames, characters)
  const bound = [...new Set(boundCharacterIds.filter(Boolean))]
  const castOffScreen = bound.filter(id => !castOnScreen.includes(id))
  const screenLeft = normalizeSideNames(extractSideNames(sections.blocking, '左'), characters)
  const screenRight = normalizeSideNames(extractSideNames(sections.blocking, '右'), characters)
  const actionStart = extractActionPoint(sections.blocking, 'start')
  const actionEnd = extractActionPoint(sections.blocking, 'end')
  // 固定合同必须同时有画面调度、负面约束、时间帧和动作端点；只有时间帧的旧提示词不再算完整合同
  const hasFixedContract = sections.hasBlockingMarker
    && Boolean(sections.blocking.trim())
    && sections.hasNegativeMarker
    && Boolean(sections.negative.trim())
    && segmentList.length > 0
    && Boolean(actionStart)
    && Boolean(actionEnd)
  return {
    castOnScreen,
    castOffScreen,
    screenLeft,
    screenRight,
    foregroundShoulder: extractShoulder(sections.blocking),
    axisSide: extractAxisSide(sections.blocking),
    backgroundLandmarks: extractBackgroundLandmarks(sections.blocking),
    negativeConstraints: sections.negative || null,
    actionStart,
    actionEnd,
    segments: segmentList,
    contractVersion: hasFixedContract ? 1 : 0,
  }
}

function jsonArray(value: unknown): string | null {
  return Array.isArray(value) ? JSON.stringify(value) : null
}

/** 同步解析并写回分镜合同字段（better-sqlite3 同步事务，供落镜等同步链路复用） */
export function syncStoryboardContractSync(storyboardId: number): ParsedContract | null {
  const storyboard = db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.id, storyboardId), isNull(schema.storyboards.deletedAt)))
    .get()
  if (!storyboard) return null
  const approvedPrompt = db.select({ prompt: schema.videoPromptRevisions.prompt })
    .from(schema.videoPromptRevisions)
    .where(and(
      eq(schema.videoPromptRevisions.storyboardId, storyboardId),
      eq(schema.videoPromptRevisions.status, 'approved'),
    ))
    .orderBy(desc(schema.videoPromptRevisions.revision))
    .get()
  // V3 landed rows intentionally have no video prompt until photography
  // submits and the storyboard director approves a revision. Keep the
  // immutable plan projection intact in the meantime instead of parsing an
  // empty prompt over cast, axis and blocking fields.
  if (!approvedPrompt && (storyboard.planKind === 'v3' || Number(storyboard.planId) > 0)) {
    return null
  }
  const effectivePrompt = approvedPrompt?.prompt
    || (storyboard.planKind === 'v3' || Number(storyboard.planId) > 0
      ? ''
      : storyboard.finalPromptOverride || storyboard.videoPrompt)
  const episode = db.select({ dramaId: schema.episodes.dramaId })
    .from(schema.episodes)
    .where(eq(schema.episodes.id, storyboard.episodeId))
    .get()
  const links = db.select().from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboardId))
    .all()
  const linkedIds = [...new Set(links.map(link => link.characterId).filter(Boolean))]
  let characters: ContractCharacter[] = episode?.dramaId
    ? db.select({ id: schema.characters.id, name: schema.characters.name })
      .from(schema.characters)
      .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt)))
      .all()
    : []
  if (!characters.length && linkedIds.length) {
    characters = db.select({ id: schema.characters.id, name: schema.characters.name })
      .from(schema.characters)
      .where(and(inArray(schema.characters.id, linkedIds), isNull(schema.characters.deletedAt)))
      .all()
  }
  if (!characters.length && (linkedIds.length || parsePromptCastNames(effectivePrompt).length)) {
    // 没有可解析角色时保持原字段，避免把既有合同擦成空
    return null
  }
  const characterIds = new Set(characters.map(character => character.id))
  const promptCastNames = parsePromptCastNames(effectivePrompt)
  const promptCastIds = resolveCharacterIdsByName(promptCastNames, characters)
  // 旧 V3 行可能只有原始名合同、没有 junction；仅在完全无绑定时按合同 JSON 精确回填
  const repairedIds = linkedIds.length
    ? []
    : [
      ...resolveCharacterIdsByName(jsonStringValues(storyboard.castOnScreen), characters),
      ...resolveCharacterIdsByName(jsonStringValues(storyboard.castOffScreen), characters),
      ...jsonNumberValues(storyboard.castOnScreen),
      ...jsonNumberValues(storyboard.castOffScreen),
    ]
  const boundIds = [...new Set([...linkedIds, ...promptCastIds, ...repairedIds])]
    .filter(id => characterIds.has(id))
  const parsed = parseContractFromPrompt(effectivePrompt, characters, boundIds)
  // 视频提示词没有「出场人物：」信息头时，解析不到人名不代表镜头里没人：
  // V3 的镜头合同来自计划投影，提示词只写画面段落。此时若按解析结果落库，
  // castOnScreen 会被擦成 []、castOffScreen 变成全员，首帧与验收都会误判“空镜/多人”。
  const declaresCast = promptCastNames.length > 0
  const projectedOnScreen = [...new Set([
    ...jsonNumberValues(storyboard.castOnScreen),
    ...resolveCharacterIdsByName(jsonStringValues(storyboard.castOnScreen), characters),
  ])].filter(id => characterIds.has(id))
  const projectedOffScreen = [...new Set([
    ...jsonNumberValues(storyboard.castOffScreen),
    ...resolveCharacterIdsByName(jsonStringValues(storyboard.castOffScreen), characters),
  ])].filter(id => characterIds.has(id))
  if (!declaresCast && projectedOnScreen.length) {
    parsed.castOnScreen = projectedOnScreen
    parsed.castOffScreen = projectedOffScreen.filter(id => !projectedOnScreen.includes(id))
  }
  // 摄影岗交付的提示词常常是散文式（没有【画面调度】【负面约束】这些固定合同标记），
  // 这种提示词解析不出合同。若照写会把落镜时的计划投影合同（动作端点、负面约束、
  // 合同版本）擦成空，首帧随即报 OPENING_INPUT_MISSING 再也出不来图。
  // V3 行的合同以计划投影为准：解析不到完整固定合同时保持原字段不动。
  if ((storyboard.planKind === 'v3' || Number(storyboard.planId) > 0) && !parsed.contractVersion) {
    return parsed
  }
  // 屏幕左右与前景肩点名的人，必须能在画内/画外归属里找到。否则首帧构图岗会判
  // “画内/画外归属冲突”并拒绝出图（例如“桥尾的黑衣人站在画面右”但他不入画）。
  // 这里只往画外补，绝不把人塞进画内，避免凭空造出不该出现的人物。
  const onScreenIds = new Set(parsed.castOnScreen)
  const namedButUnassigned = [
    ...parsed.screenLeft,
    ...parsed.screenRight,
    ...splitShoulderNames(parsed.foregroundShoulder),
  ]
  const namedIds = resolveCharacterIdsByName(namedButUnassigned, characters)
    .filter(id => characterIds.has(id) && !onScreenIds.has(id))
  if (namedIds.length) {
    parsed.castOffScreen = [...new Set([...parsed.castOffScreen, ...namedIds])]
      .filter(id => !onScreenIds.has(id))
  }
  // 散文式提示词经常不写“画面左/右”，解析结果为空。V3 的左右位是落镜时由计划
  // 投影的确定性事实，空解析不能把已有轴线擦成 []，否则首帧会自由换边。
  const projectedLeft = jsonStringValues(storyboard.screenLeft)
  const projectedRight = jsonStringValues(storyboard.screenRight)
  if (!parsed.screenLeft.length && projectedLeft.length) parsed.screenLeft = projectedLeft
  if (!parsed.screenRight.length && projectedRight.length) parsed.screenRight = projectedRight
  if (!parsed.axisSide && storyboard.axisSide) parsed.axisSide = storyboard.axisSide
  if (!parsed.foregroundShoulder && storyboard.foregroundShoulder) parsed.foregroundShoulder = storyboard.foregroundShoulder
  // 负面约束是“基线 + 本镜补充”，不是二选一：摄影提示词只写项目级约束时，
  // 不能把基线里的左右位与面部可读要求覆盖掉。
  const baselineConstraints = String(storyboard.negativeConstraints || '')
    .split(/[；;]/)
    .map(item => item.trim())
    .filter(Boolean)
  const parsedConstraints = String(parsed.negativeConstraints || '')
    .split(/[；;]/)
    .map(item => item.trim())
    .filter(Boolean)
  if (baselineConstraints.length) {
    parsed.negativeConstraints = [...new Set([...baselineConstraints, ...parsedConstraints])].join('；')
  }
  // 旧行连投影都没有时，按画内人物顺序补一条确定轴线；只补两人及以上同框，
  // 单人镜不需要“屏幕右”。
  if (!parsed.screenLeft.length && !parsed.screenRight.length) {
    const onScreenNames = parsed.castOnScreen
      .map(id => characters.find(character => character.id === id)?.name)
      .filter((name): name is string => Boolean(name))
    const fallback = onScreenNames.length >= 2
      ? onScreenNames
      : jsonStringValues(storyboard.castOnScreen).filter(name => !/^\d+$/.test(name))
    if (fallback.length >= 2) {
      parsed.screenLeft = [fallback[0]]
      parsed.screenRight = [fallback[1]]
      parsed.axisSide ||= 'A'
    }
  }
  const geography = storyboard.sceneId
    ? db.select({ id: schema.sceneGeographies.id })
      .from(schema.sceneGeographies)
      .where(eq(schema.sceneGeographies.sceneId, storyboard.sceneId))
      .orderBy(desc(schema.sceneGeographies.version), desc(schema.sceneGeographies.id))
      .limit(1)
      .get()
    : undefined
  const missingLinks = boundIds.filter(id => !linkedIds.includes(id))
  db.transaction((tx) => {
    if (missingLinks.length) {
      tx.insert(schema.storyboardCharacters)
        .values(missingLinks.map(characterId => ({ storyboardId, characterId })))
        .run()
    }
    tx.update(schema.storyboards).set({
      castOnScreen: jsonArray(parsed.castOnScreen),
      castOffScreen: jsonArray(parsed.castOffScreen),
      screenLeft: jsonArray(parsed.screenLeft),
      screenRight: jsonArray(parsed.screenRight),
      foregroundShoulder: parsed.foregroundShoulder,
      axisSide: parsed.axisSide,
      backgroundLandmarks: jsonArray(parsed.backgroundLandmarks),
      negativeConstraints: parsed.negativeConstraints,
      actionStart: parsed.actionStart,
      actionEnd: parsed.actionEnd,
      segmentPlan: jsonArray(parsed.segments),
      sceneGeographyId: geography?.id ?? null,
      contractVersion: parsed.contractVersion,
      updatedAt: storyboard.updatedAt,
    }).where(eq(schema.storyboards.id, storyboardId)).run()
  })
  return parsed
}

/** 重新解析并写回分镜合同字段；失败不抛给保存链路 */
export async function syncStoryboardContract(storyboardId: number): Promise<void> {
  syncStoryboardContractSync(storyboardId)
}

/** 回填一集所有存活分镜的合同字段；幂等，用于升级旧数据 */
export async function syncEpisodeContracts(episodeId: number): Promise<number> {
  const rows = await db.select({ id: schema.storyboards.id })
    .from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
  let changed = 0
  for (const row of rows) {
    try {
      await syncStoryboardContract(row.id)
      changed += 1
    } catch {
      // 单行失败不影响其他分镜
    }
  }
  return changed
}

function parseJsonArray(value: string | null | undefined): string[] | number[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export async function getStoryboardContract(storyboardId: number) {
  const [storyboard] = await db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.id, storyboardId), isNull(schema.storyboards.deletedAt)))
  if (!storyboard) return null
  const characterIds = [
    ...parseJsonArray(storyboard.castOnScreen),
    ...parseJsonArray(storyboard.castOffScreen),
  ].filter((id): id is number => typeof id === 'number')
  const characters = characterIds.length
    ? await db.select({ id: schema.characters.id, name: schema.characters.name })
      .from(schema.characters)
      .where(inArray(schema.characters.id, characterIds))
    : []
  const names = new Map(characters.map(character => [character.id, character.name]))
  return {
    storyboard_id: storyboard.id,
    storyboard_number: storyboard.storyboardNumber,
    contract_version: storyboard.contractVersion || 0,
    cast_on_screen: (parseJsonArray(storyboard.castOnScreen) as number[]).map(id => ({ id, name: names.get(id) || '' })),
    cast_off_screen: (parseJsonArray(storyboard.castOffScreen) as number[]).map(id => ({ id, name: names.get(id) || '' })),
    screen_left: parseJsonArray(storyboard.screenLeft),
    screen_right: parseJsonArray(storyboard.screenRight),
    foreground_shoulder: storyboard.foregroundShoulder || null,
    background_landmarks: parseJsonArray(storyboard.backgroundLandmarks),
    negative_constraints: storyboard.negativeConstraints || null,
    segment_plan: storyboard.segmentPlan ? JSON.parse(storyboard.segmentPlan) : [],
    coverage_type: storyboard.coverageType || null,
    axis_side: storyboard.axisSide || null,
    blocking_start: storyboard.blockingStart || null,
    blocking_end: storyboard.blockingEnd || null,
    action_start: storyboard.actionStart || null,
    action_end: storyboard.actionEnd || null,
    gaze_target: storyboard.gazeTarget || null,
    camera_side: storyboard.cameraSide || null,
    scene_geography_id: storyboard.sceneGeographyId || null,
    plan_unit_id: storyboard.planUnitId || null,
  }
}
