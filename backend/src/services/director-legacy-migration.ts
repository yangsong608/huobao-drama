/**
 * 旧剧集迁移：用已有格式化剧本和旧分镜重建 D0/D1 草案。
 *
 * 这条路径只解决“存量剧集没有导演预演”的入口问题：
 * - 读取现有剧本 BeatSheet 和旧分镜覆盖，生成可预览、可人工修复的草案；
 * - 不删除/不改写旧分镜，不自动批准，不绕过 D0 -> D1 门禁；
 * - 新剧集仍走 director_planner 的 AI 生成路径。
 */
import { and, asc, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { buildBeatSheet, type BeatSheet, type BeatSheetBeat, type BeatSheetScene } from './beat-shot-plan.js'
import { getCanonicalSceneGroups } from './scene-canonical.js'
import { hasSlowMotionWord } from './camera-motion-lexicon.js'
import { getSceneContractMap } from './scene-contract.js'
import { captureDirectorPlanContext, type DirectorPlanContextVersions } from './director-plan-context.js'
import {
  createDirectorPlan,
  getApprovedDirectorPlan,
  getLatestDirectorPlan,
  type DirectorPlanStage,
  type DirectorPlanView,
} from './director-plan.js'
import { directorShotSizeOf, directorAngleOf, directorMovementOf } from './director-coverage-contract.js'

type AnyRecord = Record<string, any>
type StoryboardRow = typeof schema.storyboards.$inferSelect

export interface LegacyDirectorPlanSummary {
  id: number
  version: number
  status: string
  stale: boolean
}

export interface LegacyDirectorStatus {
  episode_id: number
  drama_id: number
  legacy: boolean
  script_chars: number
  raw_chars: number
  storyboard_count: number
  first_storyboard_number: number | null
  last_storyboard_number: number | null
  latest_d0: LegacyDirectorPlanSummary | null
  latest_d1: LegacyDirectorPlanSummary | null
  approved_d0: LegacyDirectorPlanSummary | null
  approved_d1: LegacyDirectorPlanSummary | null
  can_seed_d0: boolean
  can_seed_d1: boolean
}

export interface LegacyDirectorDraftResult {
  plan: DirectorPlanView
  stage: DirectorPlanStage
  source_kind: 'formatted_script'
  storyboard_count: number
  mapped_storyboards: number
}

export interface LegacyDirectorDraftOptions {
  context?: DirectorPlanContextVersions
  createdBy?: string
  lang?: string
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function chars(value: string): number {
  return value.replace(/\s+/g, '').length
}

function sourceRef(beat: BeatSheetBeat | undefined, fallback = ''): AnyRecord {
  const body = text(beat?.text) || fallback
  return {
    ...(body ? { text: body.slice(0, 240) } : {}),
    ...(Number.isFinite(Number(beat?.sourceStart)) ? { start: Number(beat?.sourceStart) } : {}),
    ...(Number.isFinite(Number(beat?.sourceEnd)) ? { end: Number(beat?.sourceEnd) } : {}),
  }
}

function summaryOf(plan: DirectorPlanView | null): LegacyDirectorPlanSummary | null {
  return plan ? {
    id: plan.id,
    version: plan.version,
    status: plan.status,
    stale: plan.stale,
  } : null
}

function storyboardsOf(episodeId: number): StoryboardRow[] {
  return db.select().from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.episodeId, episodeId),
      isNull(schema.storyboards.deletedAt),
    ))
    .orderBy(asc(schema.storyboards.storyboardNumber), asc(schema.storyboards.id))
    .all()
}

function episodeOf(episodeId: number) {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  return episode
}

export function getLegacyDirectorStatus(episodeId: number): LegacyDirectorStatus {
  const episode = episodeOf(episodeId)
  const script = String(episode.scriptContent || '').trim()
  const raw = String(episode.content || '').trim()
  const boards = storyboardsOf(episode.id)
  const latestD0 = getLatestDirectorPlan(episode.id, 'preproduction')
  const latestD1 = getLatestDirectorPlan(episode.id, 'production')
  const approvedD0 = getApprovedDirectorPlan(episode.id, 'preproduction')
  const approvedD1 = getApprovedDirectorPlan(episode.id, 'production')
  return {
    episode_id: episode.id,
    drama_id: episode.dramaId,
    legacy: !approvedD0 && (Boolean(script) || boards.length > 0),
    script_chars: chars(script),
    raw_chars: chars(raw),
    storyboard_count: boards.length,
    first_storyboard_number: boards[0]?.storyboardNumber ?? null,
    last_storyboard_number: boards.length ? boards[boards.length - 1].storyboardNumber : null,
    latest_d0: summaryOf(latestD0),
    latest_d1: summaryOf(latestD1),
    approved_d0: summaryOf(approvedD0),
    approved_d1: summaryOf(approvedD1),
    can_seed_d0: Boolean(script),
    can_seed_d1: Boolean(approvedD0 && script),
  }
}

function sceneKeysOf(scenes: BeatSheetScene[]): string[] {
  const used = new Set<string>()
  return scenes.map((scene, index) => {
    const base = text(scene.label) || `S${String(index + 1).padStart(2, '0')}`
    let key = base
    let suffix = 2
    while (used.has(key)) key = `${base}-${suffix++}`
    used.add(key)
    return key
  })
}

function sceneKeyForBoard(board: StoryboardRow, scenes: BeatSheetScene[], keys: string[], orderIndex: number): number {
  // 旧分镜的 location 常保留场次标签（S02），比共享的 canonical scene_id 更精确。
  const sceneLabel = text(board.location)
  if (sceneLabel) {
    const byLabel = scenes.findIndex((scene, index) => sceneLabel === keys[index] || sceneLabel === text(scene.label))
    if (byLabel >= 0) return byLabel
  }
  const sceneId = board.sceneId == null ? null : Number(board.sceneId)
  if (sceneId != null) {
    const byId = scenes.findIndex(scene => Number(scene.sceneId) === sceneId)
    if (byId >= 0) return byId
  }
  const location = text(board.location)
  const time = text(board.time)
  const byPlace = scenes.findIndex(scene => (
    (!location || text(scene.location) === location)
    && (!time || !text(scene.time) || text(scene.time) === time)
  ))
  if (byPlace >= 0) return byPlace
  // 旧分镜没有场景外键时，按镜头顺序在剧集场次上均匀落位。
  if (!scenes.length) return 0
  return Math.min(scenes.length - 1, Math.floor(orderIndex * scenes.length / Math.max(1, keys.length)))
}

function shotSizeOf(board: StoryboardRow): 'wide' | 'medium' | 'medium_close' | 'close_up' {
  const raw = `${board.shotType || ''} ${board.coverageType || ''} ${board.description || ''}`.toLowerCase()
  if (/特写|close.?up/.test(raw)) return 'close_up'
  if (/近景|medium.?close/.test(raw)) return 'medium_close'
  if (/中景|medium/.test(raw)) return 'medium'
  if (/远景|全景|wide|establishing/.test(raw)) return 'wide'
  return 'medium'
}

function angleOf(board: StoryboardRow): 'eye_level' | 'high_angle' | 'over_shoulder' {
  const raw = `${board.angle || ''} ${board.coverageType || ''} ${board.description || ''}`.toLowerCase()
  if (/过肩|over.?shoulder|ots/.test(raw)) return 'over_shoulder'
  if (/俯|high.?angle/.test(raw)) return 'high_angle'
  return 'eye_level'
}

function movementOf(board: StoryboardRow): 'static' | 'follow' | 'push_in' | 'pull_back' {
  const raw = `${board.movement || ''} ${board.description || ''}`.toLowerCase()
  // 缓速机械运镜是明令禁止的：旧数据里若写着「缓慢拉远」，不能洗白成 pull_back，
  // 否则违规从字段表面消失。退回固定镜头，由审核规则按原文报错提示修正。
  if (hasSlowMotionWord(raw)) return 'static'
  if (/推|push/.test(raw)) return 'push_in'
  if (/后拉|拉远|拉成全景|逐渐拉|pull.?back|dolly.?out|zoom.?out/.test(raw)) return 'pull_back'
  if (/跟|follow|移动/.test(raw)) return 'follow'
  return 'static'
}

function beatForBoard(board: StoryboardRow, scene: BeatSheetScene, orderIndex: number): BeatSheetBeat | undefined {
  if (!scene.beats.length) return undefined
  const index = Math.min(scene.beats.length - 1, Math.floor(orderIndex * scene.beats.length / Math.max(1, 8)))
  return scene.beats[index]
}

function boardPurpose(board: StoryboardRow): string {
  return text(board.title) || text(board.description).slice(0, 80) || text(board.shotType) || '旧分镜覆盖'
}

function coverageOf(board: StoryboardRow): AnyRecord {
  const coverage: AnyRecord = {
    shotSize: shotSizeOf(board),
    angle: angleOf(board),
    movement: movementOf(board),
  }
  if (text(board.cameraSide)) coverage.cameraSide = text(board.cameraSide)
  if (text(board.axisSide)) coverage.axisSide = text(board.axisSide)
  if (text(board.foregroundShoulder)) coverage.foregroundShoulder = text(board.foregroundShoulder)
  return coverage
}

function jsonList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(text).filter(Boolean)
  const raw = text(value)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.map(text).filter(Boolean)
  } catch {
    // 旧字段也可能是普通文本，继续按分隔符解析。
  }
  return raw.split(/[，,、/]/).map(text).filter(Boolean)
}

function canonicalNames(value: unknown, knownCharacters: string[]): string[] {
  const names: string[] = []
  for (const raw of jsonList(value)) {
    const cleaned = raw.replace(/^@/, '').trim()
    if (!cleaned) continue
    const exact = knownCharacters.find(name => name === cleaned)
    if (exact) { names.push(exact); continue }
    const contained = knownCharacters.find(name => cleaned.includes(name))
    if (contained) { names.push(contained); continue }
    const suffix = knownCharacters.find(name => name.length >= 3 && cleaned.includes(name.slice(-2)))
    if (suffix) names.push(suffix)
  }
  return unique(names)
}

function addSyntheticKeyShots(
  shots: AnyRecord[],
  scene: BeatSheetScene,
  sceneKey: string,
  sceneIndex: number,
  beat: BeatSheetBeat | undefined,
  fallbackText: string,
): void {
  const variants = [
    { shotSize: 'wide', angle: 'eye_level', movement: 'static', purpose: '旧集迁移：建立空间与人物关系' },
    { shotSize: 'medium', angle: 'eye_level', movement: 'static', purpose: '旧集迁移：承载对话与动作' },
    { shotSize: 'close_up', angle: 'eye_level', movement: 'static', purpose: '旧集迁移：保留人物反应' },
  ]
  for (const [index, variant] of variants.entries()) {
    const id = `D0-${String(sceneIndex + 1).padStart(2, '0')}-SH${shots.length + 1}`
    if (shots.some(shot => shot.directorShotId === id)) continue
    shots.push({
      directorShotId: id,
      sceneKey,
      beatIds: beat ? [beat.beatId] : [],
      purpose: variant.purpose,
      coverage: { shotSize: variant.shotSize, angle: variant.angle, movement: variant.movement },
      sourceRefs: [sourceRef(beat, fallbackText)],
      legacyStoryboardIds: [],
    })
  }
}

/** 按剧本 BeatSheet 建立 D0 结构；没有旧分镜时只产出场次/Beat 与合成关键镜（供 AI 未交付时兜底）。 */
export function buildD0Plan(
  episode: { id: number; title: string },
  beatSheet: BeatSheet,
  boards: StoryboardRow[],
  script: string,
  knownCharacters: string[] = [],
): { plan: AnyRecord; mappedStoryboards: number } {
  const scenes = beatSheet.scenes.length ? beatSheet.scenes : [{
    sceneId: null,
    label: 'S01',
    location: null,
    time: null,
    cast: [],
    screenLeft: null,
    screenRight: null,
    axisSide: null,
    landmarkSide: null,
    spaceSource: 'inferred' as const,
    beats: [{
      beatId: 'beat-S01-1-1',
      kind: 'action' as const,
      speaker: '',
      text: script.slice(0, 240),
      dialogueText: '',
      os: false,
      osCue: '',
      subjects: [],
      participants: [],
      target: null,
      prop: null,
      emotion: null,
      cameraHint: null,
      vocalAction: null,
      events: 0,
      estimatedSeconds: 2,
      changes: ['action' as const],
      sourceStart: 0,
      sourceEnd: Math.min(script.length, 240),
    }],
  }]
  const keys = sceneKeysOf(scenes)
  const byScene = scenes.map(() => [] as Array<{ board: StoryboardRow; orderIndex: number }>)
  for (const [orderIndex, board] of boards.entries()) {
    byScene[sceneKeyForBoard(board, scenes, keys, orderIndex)].push({ board, orderIndex })
  }
  // 先保证每个场次至少一个关键镜头，再按场次轮转补足到 8 个，
  // 避免旧分镜顺序靠前的场次独占全部名额。
  const selectedBoards: Array<{ board: StoryboardRow; sceneIndex: number; orderIndex: number }> = []
  for (let round = 0; selectedBoards.length < 8; round += 1) {
    let added = false
    for (let sceneIndex = 0; sceneIndex < scenes.length && selectedBoards.length < 8; sceneIndex += 1) {
      const candidate = byScene[sceneIndex][round]
      if (!candidate) continue
      selectedBoards.push({ ...candidate, sceneIndex })
      added = true
    }
    if (!added) break
  }

  const planScenes = scenes.map((scene, sceneIndex) => {
    const sceneKey = keys[sceneIndex]
    const firstBeat = scene.beats[0]
    const lastBeat = scene.beats[scene.beats.length - 1]
    return {
      sceneKey,
      location: text(scene.location),
      time: text(scene.time),
      cast: unique(scene.cast.map(text).filter(name => !knownCharacters.length || knownCharacters.includes(name))),
      goal: text(firstBeat?.text).slice(0, 160) || `旧集迁移：${sceneKey} 保持原剧本目标`,
      obstacle: '按原剧本冲突推进，旧分镜不改写',
      turn: '按原剧本 Beat 推进',
      result: text(lastBeat?.text).slice(0, 160) || `旧集迁移：${sceneKey} 保持原剧本结果`,
      beatIds: scene.beats.map(beat => beat.beatId),
      sourceRefs: [sourceRef(firstBeat, script.slice(0, 160)), sourceRef(lastBeat)].filter(ref => ref.text || ref.start != null),
    }
  })

  const keyBeats: AnyRecord[] = []
  const seenBeats = new Set<string>()
  for (const scene of scenes) {
    for (const beat of scene.beats) {
      if (seenBeats.has(beat.beatId) || keyBeats.length >= 24) continue
      seenBeats.add(beat.beatId)
      keyBeats.push({
        beatId: beat.beatId,
        text: beat.text,
        sourceRefs: [sourceRef(beat)],
      })
    }
  }

  const keyShots: AnyRecord[] = selectedBoards.map(({ board, sceneIndex, orderIndex }, index) => {
    const scene = scenes[sceneIndex]
    const sceneKey = keys[sceneIndex]
    const beat = beatForBoard(board, scene, orderIndex)
    const blocking: AnyRecord = {}
    if (text(board.blockingStart)) blocking.start = text(board.blockingStart)
    if (text(board.blockingEnd)) blocking.end = text(board.blockingEnd)
    const screenLeft = canonicalNames(board.screenLeft, knownCharacters)
    const screenRight = canonicalNames(board.screenRight, knownCharacters)
    return {
      directorShotId: `D0-${String(sceneIndex + 1).padStart(2, '0')}-SH${index + 1}`,
      sceneKey,
      beatIds: beat ? [beat.beatId] : [],
      purpose: boardPurpose(board),
      coverage: coverageOf(board),
      ...(Object.keys(blocking).length ? { blocking } : {}),
      ...(screenLeft.length ? { screenLeft } : {}),
      ...(screenRight.length ? { screenRight } : {}),
      ...(screenLeft.length || screenRight.length ? { performanceCast: unique([...screenLeft, ...screenRight]) } : {}),
      sourceRefs: [sourceRef(beat, text(board.description) || script.slice(0, 160))],
      legacyStoryboardIds: [board.id],
      legacyStoryboardNumbers: [board.storyboardNumber],
    }
  })
  if (keyShots.length < 3) {
    const sceneIndex = selectedBoards[0]?.sceneIndex ?? 0
    const scene = scenes[sceneIndex]
    const beat = scene.beats[0]
    addSyntheticKeyShots(keyShots, scene, keys[sceneIndex], sceneIndex, beat, script.slice(0, 160))
  }

  return {
    plan: {
      episodeIntent: `旧剧集迁移：基于 ${episode.title} 的现有剧本和 ${boards.length} 个旧分镜重建导演预演；只影响后续重拆分。`,
      episodeStructure: '按现有剧本场次和旧分镜覆盖建立 D0；旧分镜保持原样，D0 批准后才允许后续流程。',
      scenes: planScenes,
      keyBeats,
      keyShots: keyShots.slice(0, 8),
      legacyMigration: {
        source: 'existing_script_storyboards',
        storyboardCount: boards.length,
        mappedStoryboardCount: Math.min(selectedBoards.length, 8),
      },
    },
    mappedStoryboards: Math.min(selectedBoards.length, 8),
  }
}

/** 把已批准的 D0 结构化为 D1 关键镜头（保留场次、Beat 与 D0 镜头来源映射）。 */
export function buildD1Plan(d0: DirectorPlanView): AnyRecord {
  const plan = (d0.document?.plan || {}) as AnyRecord
  const d0Shots = array(plan.keyShots)
  const d0Scenes = array(plan.scenes)
  const keyShots: AnyRecord[] = d0Shots.map((rawShot, index) => {
    const shot = (rawShot && typeof rawShot === 'object' ? rawShot : {}) as AnyRecord
    const sourceD0ShotId = text(shot.directorShotId || shot.shotId) || `D0-01-SH${index + 1}`
    // D0 只写 coverage 文本（明令禁止写景别/机位结构化字段）。
    // 兜底生成 D1 时必须用已修好的前缀解析器把文本确定性编译成结构化字段，
    // 否则 D1 空壳、下游景别全丢。已有结构化值优先，不被文本覆盖。
    const coverageObj = shot.coverage && typeof shot.coverage === 'object'
      ? shot.coverage as AnyRecord
      : null
    const coverageText = coverageObj ? coverageObj.text || coverageObj.coverageText : shot.coverage
    const parsedSize = directorShotSizeOf(coverageObj?.shotSize || coverageObj?.shot_size || coverageText)
    const parsedAngle = directorAngleOf(coverageObj?.angle || coverageText)
    const parsedMovement = directorMovementOf(coverageObj?.movement || coverageText)
    const structure: AnyRecord = {
      shotSize: coverageObj?.shotSize || coverageObj?.shot_size || parsedSize || null,
      angle: coverageObj?.angle || parsedAngle || null,
      movement: coverageObj?.movement || parsedMovement || null,
    }
    const mapped: AnyRecord = {
      ...shot,
      directorShotId: `D1-${String(index + 1).padStart(2, '0')}-SH${index + 1}`,
      sourceD0ShotId,
      coverage: coverageText ? {
        ...(coverageObj || {}),
        ...structure,
        text: coverageText,
      } : (shot.coverage || null),
      // 兼容直接读顶层字段的下游。
      ...(structure.shotSize ? { shotSize: structure.shotSize } : {}),
      ...(structure.angle ? { angle: structure.angle } : {}),
      camera: structure.shotSize || structure.angle || structure.movement
        ? { ...structure }
        : (shot.camera || null),
    }
    return mapped
  })
  const sceneCounts = new Map<string, number>()
  for (const rawShot of keyShots) {
    const coverage = (rawShot.coverage || {}) as AnyRecord
    const size = text(coverage.shotSize || coverage.shot_size) || 'medium'
    sceneCounts.set(size, (sceneCounts.get(size) || 0) + 1)
  }
  return {
    ...plan,
    derivations: array(plan.derivations).map((raw) => {
      if (!raw || typeof raw !== 'object') return raw
      const item = raw as AnyRecord
      const target = item.target as AnyRecord | undefined
      if (!target?.directorShotId) return item
      const mapped = keyShots.find(shot => shot.sourceD0ShotId === target.directorShotId)
      return mapped ? { ...item, target: { ...target, directorShotId: mapped.directorShotId } } : item
    }),
    coverageLadder: {
      establishing: sceneCounts.get('wide') || 0,
      master: sceneCounts.get('medium') || 0,
      ots: sceneCounts.get('medium_close') || 0,
      reaction: sceneCounts.get('close_up') || 0,
      note: '旧集迁移：按旧分镜覆盖统计；未重写旧分镜。',
    },
    scenes: d0Scenes.map((rawScene) => {
      const scene = (rawScene && typeof rawScene === 'object' ? rawScene : {}) as AnyRecord
      const sceneKey = text(scene.sceneKey)
      const fromShots = keyShots
        .filter(shot => text(shot.sceneKey) === sceneKey)
        .flatMap(shot => array(shot.beatIds).map(text).filter(Boolean))
      const fromD0Scene = array(scene.beatIds).map(text).filter(Boolean)
      const fromD0Beats = array(plan.keyBeats)
        .map(item => item as AnyRecord)
        .filter(item => !text(item?.sceneKey) || text(item?.sceneKey) === sceneKey)
        .map(item => text(item?.beatId || item?.id))
        .filter(Boolean)
      return {
        ...scene,
        beatIds: unique([...fromShots, ...fromD0Scene, ...fromD0Beats]),
      }
    }),
    keyShots,
    legacyMigration: {
      ...(plan.legacyMigration || {}),
      source: 'existing_script_storyboards',
      fromD0: { id: d0.id, version: d0.version, plan_hash: d0.plan_hash },
    },
  }
}

export async function createLegacyDirectorDraft(
  episodeId: number,
  stage: DirectorPlanStage,
  options: LegacyDirectorDraftOptions = {},
): Promise<LegacyDirectorDraftResult> {
  if (stage !== 'preproduction' && stage !== 'production') throw new Error('导演计划阶段无效')
  const episode = episodeOf(episodeId)
  const script = String(episode.scriptContent || '').trim()
  if (!script) throw new Error('该集还没有格式化剧本，无法从旧剧集迁移导演预演')
  const boards = storyboardsOf(episode.id)
  const context = options.context || await captureDirectorPlanContext(episode.dramaId, options.lang || 'zh')

  let plan: AnyRecord
  let mappedStoryboards = 0
  let sourcePlanId: number | undefined
  if (stage === 'preproduction') {
    const characters = db.select({ id: schema.characters.id, name: schema.characters.name })
      .from(schema.characters)
      .where(and(eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt)))
      .all()
    const props = db.select({ id: schema.props.id, name: schema.props.name })
      .from(schema.props)
      .where(and(eq(schema.props.dramaId, episode.dramaId), isNull(schema.props.deletedAt)))
      .all()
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
    const built = buildD0Plan(episode, beatSheet, boards, script, characters.map(item => item.name))
    plan = built.plan
    mappedStoryboards = built.mappedStoryboards
  } else {
    const d0 = getApprovedDirectorPlan(episode.id, 'preproduction')
    if (!d0) throw new Error('导演拍摄方案迁移前必须先批准导演剧本方案；导演剧本方案只生成草案，不会自动批准')
    plan = buildD1Plan(d0)
    sourcePlanId = d0.id
    mappedStoryboards = array(plan.keyShots)
      .reduce((count, shot) => count + array((shot as AnyRecord)?.legacyStoryboardIds).length, 0)
  }

  const view = await createDirectorPlan({
    episodeId: episode.id,
    stage,
    plan,
    sourceKind: 'formatted_script',
    sourcePlanId,
    createdBy: options.createdBy || 'legacy-migration',
    context,
  })
  return {
    plan: view,
    stage,
    source_kind: 'formatted_script',
    storyboard_count: boards.length,
    mapped_storyboards: mappedStoryboards,
  }
}
