/**
 * P1：场景/Beat 分析与 Shot Plan 镜头设计。
 *
 * 这一层只回答“这段戏发生了什么”和“用什么覆盖讲清楚”：
 * - Beat 不拥有景别、机位、切点和模型时长；
 * - Shot 是摄影覆盖单位，对话默认双方入画，反向优先过肩；
 * - durationIntent 是内容估算，不是模型切片，也不是最终剪辑决定。
 */
import { estimateActionTiming } from './action-timing.js'
import { estimateLineSeconds } from './voice-timing-fit.js'
import { hasSpatialSeparation, cameraForSeparatedDialogue, SPATIAL_SEPARATION_FLAG } from './dialogue-spacing.js'
import { needsEmotionTurnSplit, needsVfxBoundarySplit, needsMultiCastSplit } from './shot-split-triggers.js'
import { ruleForScene, type SceneCoverageRules } from './scene-coverage-rules.js'
import {
  parseStoryboardBeats,
  type PlannerEntity,
  type RawBeat,
  type SceneBlock,
} from './storyboard-planner.js'
import type { CanonicalSceneGroup } from './scene-canonical.js'
import { deriveSegmentShots } from './segment-shot-plan.js'
import { noCastSubject, resolveSegmentShotCast } from './director-segment-plan.js'
import type { PlanSceneContract } from './storyboard-plan-contract.js'

export type BeatKind = 'dialogue' | 'action'

export type BeatChange =
  | 'scene_anchor'
  | 'action'
  | 'dialogue'
  | 'inner_os'
  | 'narration'
  | 'relationship'
  | 'information'
  | 'emotion'
  | 'prop'
  | 'simultaneous'
  | 'static'

export interface BeatSheetBeat {
  beatId: string
  kind: BeatKind
  speaker: string
  text: string
  dialogueText: string
  os: boolean
  osCue: string
  subjects: string[]
  /** 本 Beat 实际涉及、且在场景中出现的人物；用于画内时间线，避免把未来出场者塞进开场 Master。 */
  participants: string[]
  target: string | null
  prop: string | null
  emotion: string | null
  cameraHint: string | null
  vocalAction: string | null
  events: number
  estimatedSeconds: number
  changes: BeatChange[]
  sourceStart: number
  sourceEnd: number
}

export interface BeatSheetScene {
  sceneId: number | null
  label: string
  location: string | null
  time: string | null
  cast: string[]
  screenLeft: string | null
  screenRight: string | null
  axisSide: string | null
  landmarkSide: string | null
  spaceSource: 'contract' | 'inferred'
  beats: BeatSheetBeat[]
}

export interface BeatSheet {
  scenes: BeatSheetScene[]
  beats: BeatSheetBeat[]
  sourceChars: number
}

export type ShotFunction =
  | 'establishing'
  | 'master'
  | 'two_shot'
  | 'ots'
  | 'reverse'
  | 'reaction'
  | 'insert'
  | 'narration'

export interface ShotPlanCamera {
  shotSize: 'wide' | 'medium' | 'medium_close' | 'close_up'
  angle: 'eye_level' | 'high_angle' | 'low_angle' | 'over_shoulder'
  movement: 'static' | 'follow' | 'push_in' | 'pull_back'
}

export interface ShotPlanShot {
  shotId: string
  sceneId: number | null
  sceneLabel: string
  beatIds: string[]
  function: ShotFunction
  speakers: string[]
  speaker: string | null
  listener: string | null
  speakerOffscreen: string | null
  subject: string | null
  castOnScreen: string[]
  castOffScreen: string[]
  screenLeft: string | null
  screenRight: string | null
  axisSide: string | null
  foregroundShoulder: string | null
  camera: ShotPlanCamera
  /**
   * D1 段级方案建立的站位与纵深（谁在哪一侧、哪个纵深层）。
   * 分镜计划直接继承并落库，视频提示按它写远近；不由提示层推断。
   */
  stagingPositions?: Array<{ name: string; side: string; depth: string }>
  blockingStart: string | null
  blockingEnd: string | null
  gazeTarget: string | null
  props: string[]
  durationIntent: number
  durationBasis: 'content_estimate'
  reason: string
  sourceExcerpt: string
  flags: string[]
  /** D1 关键导演镜头映射；Q4 计划接线后写入 */
  directorShotIds?: string[]
  coverageReason?: string
  coverageStepBeatIds?: string[]
  coverageStepSourceRefs?: Array<Record<string, unknown> | string>
  coverageStepPairId?: string
  coverageStepCutReason?: string
  axisCrossingReason?: string
  performanceCast?: string[]
  vfxCueIds?: string[]
  /** 本镜由 D1 显式切点/插入强制开始；短镜门禁据此要求明确的切点理由。 */
  requiredCutStart?: boolean
  requiredCutReason?: string | null
  /** 本镜因 D1 显式切点而被迫收短；切点本身由下一镜携带理由。 */
  requiredCutEnd?: boolean
}

export interface ShotPlanScene {
  sceneId: number | null
  label: string
  location: string | null
  time: string | null
  cast: string[]
  spaceSource: 'contract' | 'inferred'
  shots: ShotPlanShot[]
}

export interface ShotPlan {
  scenes: ShotPlanScene[]
  shots: ShotPlanShot[]
  totalDurationIntent: number
  averageDuration: number
  unclaimedBeatIds: string[]
  flags: string[]
}

export type ShotPlanIssueTier = 'structural_invariant' | 'reviewed_invariant' | 'craft_default'

export interface ShotPlanIssue {
  ruleId: string
  tier: ShotPlanIssueTier
  severity: 'error' | 'warning'
  shotIds: string[]
  message: string
  evidence: string
  action: string
}

export interface ShotPlanValidation {
  issues: ShotPlanIssue[]
  gate: {
    passed: boolean
    errorCount: number
    warningCount: number
  }
}

export interface ShotPlanValidationOptions {
  /** 与计划内容上限一致；默认 15 秒。 */
  maxShotSeconds?: number
  /** 已确认保留的多人场单人镜理由；键为 Shot ID。 */
  cleanSingleReasons?: Record<string, string>
  /** 从 D1 coverageMode 派生的场次覆盖规则，用于兜底校验生成期是否遵守。 */
  sceneCoverageRules?: SceneCoverageRules
}

export interface BeatShotPlanInput {
  script: string
  sceneGroups?: CanonicalSceneGroup[]
  characters?: PlannerEntity[]
  props?: PlannerEntity[]
  sceneContracts?: Map<number, PlanSceneContract>
}

export interface ShotPlanOptions {
  breakBeforeBeatIds?: string[]
  insertBeatIds?: string[]
  /** D1 显式切点理由（beatId → 理由）；用于短切点镜的契约校验。 */
  breakBeforeReasons?: Record<string, string>
  /** 每个同场连续内容段的分组目标秒数；内容驱动，不是模型上限，也不是镜头下限。 */
  shotTargetSeconds?: number
  /** 单个普通镜的内容上限（默认 15 秒）；项目策略，不是模型能力。 */
  maxShotSeconds?: number
  /** 每个场景最多几个关键细节插入镜。 */
  maxInsertsPerScene?: number
  /** 从 D1 coverageMode 派生的场次覆盖规则：生成期即按禁令选镜型，不让违规镜进入成片。 */
  sceneCoverageRules?: SceneCoverageRules
}

const KEY_DETAIL_RE = /(针管|注射器|针头|麻醉针|火球|脱手而出|砸向|腰间|10块|钱|钞票|零钱|找零|门票|电影票|票)/
/**
 * 交手动作：这些 Beat 默认一镜一个动作节拍。
 * 不是所有 action 都要快切——“走进房间”“坐下”仍按内容合并；只有明确的
 * 兵器/拳脚/闪避/受力动作才按快节奏拆。
 */
const COMBAT_RE = /(刺|劈|砍|斩|横扫|横架|格挡|架住|相抵|撞|踢|踹|拳|掌|肘|膝|抓|摔|闪身|侧身|避|让过|抢进|扑|跃|翻|旋身|出鞘|拔剑|拔刀|挥刀|挥剑|对撞|震退|击飞|突进|抢攻|连击|过招|交手)/
const GAZE_RE = /(目光|视线|眼神|眼睛)[^，。；]{0,10}(?:移|扫|看|盯|望|瞥|落)/
const FLAG_LABELS: Record<string, string> = {
  very_short_intent: '意图过短，需并镜',
  exceeds_likely_model_cap: '超过常见模型上限，后续切片',
  ots_missing_listener: '过肩缺听者',
  reaction_missing_listener: '反应镜缺对象',
  clean_single_needs_reason: '单人对白镜需理由',
  listener_inferred: '听者为推断，需人工确认',
  space_inferred: '空间为推断',
  detail_opening: '细节开场',
  os_on_speaker: 'OS 说话人入画',
}
const HANDLING_RE = /(掏|拿|递|抓|按|扎|砸|脱手|塞|接|捏|指)/

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function unique(values: string[]): string[] {
  return [...new Set(values.map(value => text(value)).filter(Boolean))]
}

function isNarration(beat: RawBeat | BeatSheetBeat): boolean {
  return beat.kind === 'dialogue' && beat.speaker === '旁白'
}

function isOs(beat: RawBeat | BeatSheetBeat): boolean {
  return beat.kind === 'dialogue' && Boolean(beat.os)
}

function beatSubjects(beat: RawBeat): string[] {
  if (beat.kind === 'action') {
    if (beat.groupSubjects?.length) return unique(beat.groupSubjects)
    return unique([beat.semantics.subject])
  }
  return unique([beat.speaker])
}

function canonicalCharacterName(name: string, known: string[]): string {
  const value = text(name)
  if (!value || known.includes(value)) return value
  const match = known.find(candidate => candidate.endsWith(value) || value.endsWith(candidate))
  return match || value
}

function mentionsCharacter(textValue: string, name: string): boolean {
  if (!textValue || !name) return false
  if (textValue.includes(name)) return true
  // “糖葫芦摊老板”在正文里常简写为“老板”，“火焰表演者”常简写为“表演者”。
  for (let length = Math.min(4, name.length - 1); length >= 2; length -= 1) {
    if (textValue.includes(name.slice(-length))) return true
  }
  return false
}

function beatParticipants(beat: RawBeat, known: string[]): string[] {
  const values: string[] = []
  if (beat.kind === 'dialogue') {
    if (beat.speaker && beat.speaker !== '旁白') values.push(canonicalCharacterName(beat.speaker, known))
  } else {
    if (beat.groupSubjects?.length) values.push(...beat.groupSubjects.map(name => canonicalCharacterName(name, known)))
    else if (beat.semantics.subject) values.push(canonicalCharacterName(beat.semantics.subject, known))
  }
  const target = canonicalCharacterName(beat.semantics.target, known)
  if (target && known.includes(target)) values.push(target)
  for (const name of known) {
    if (name !== '旁白' && mentionsCharacter(beat.text, name)) values.push(name)
  }
  return unique(values)
}

function beatChanges(beat: RawBeat, index: number): BeatChange[] {
  const changes = new Set<BeatChange>()
  if (index === 0) changes.add('scene_anchor')
  if (beat.kind === 'dialogue') {
    changes.add('dialogue')
    changes.add('information')
    if (beat.os) changes.add('inner_os')
    if (isNarration(beat)) changes.add('narration')
  } else {
    changes.add('action')
    if (estimateActionTiming(beat.text).events === 0) changes.add('static')
  }
  if (beat.semantics.target) changes.add('relationship')
  if (beat.semantics.prop) changes.add('prop')
  if (beat.semantics.emotion) changes.add('emotion')
  if (beat.simultaneous) changes.add('simultaneous')
  return [...changes]
}

function beatSeconds(beat: RawBeat): number {
  if (beat.kind === 'dialogue') return estimateLineSeconds(beat.dialogueText || beat.text, null)
  const timing = estimateActionTiming(beat.text)
  return timing.seconds > 0 ? Math.max(2, timing.seconds) : 2
}

function sceneCast(beats: RawBeat[], characters: PlannerEntity[] | undefined): string[] {
  const known = unique((characters || []).map(character => character.name))
  return unique(beats.flatMap(beat => beatParticipants(beat, known)))
}

function sceneSpace(
  scene: SceneBlock,
  cast: string[],
  contracts: Map<number, PlanSceneContract> | undefined,
): Pick<BeatSheetScene, 'screenLeft' | 'screenRight' | 'axisSide' | 'landmarkSide' | 'spaceSource'> {
  const contract = scene.sceneId != null ? contracts?.get(scene.sceneId) : undefined
  if (contract) {
    return {
      screenLeft: contract.screenLeft,
      screenRight: contract.screenRight,
      axisSide: contract.axisSide,
      landmarkSide: contract.landmarkSide,
      spaceSource: 'contract',
    }
  }
  return {
    screenLeft: cast[0] || null,
    screenRight: cast[1] || null,
    axisSide: cast.length >= 2 ? 'A' : null,
    landmarkSide: null,
    spaceSource: 'inferred',
  }
}

export function buildBeatSheet(input: BeatShotPlanInput): BeatSheet {
  const propAliases = new Map<string, string>()
  for (const prop of input.props || []) {
    const base = prop.name.replace(/[（(].*?[）)]/g, '').trim()
    if (base.length < 2 || base === prop.name) continue
    if ((input.props || []).filter(item => item.name.replace(/[（(].*?[）)]/g, '').trim() === base).length === 1
      && !(input.props || []).some(item => item.name === base)) propAliases.set(base, prop.name)
  }
  const parsed = parseStoryboardBeats({
    script: input.script,
    shotStart: 1,
    sceneGroups: input.sceneGroups,
    characters: input.characters,
    props: [...(input.props || []), ...[...propAliases.keys()].map(name => ({ name }))],
    sceneContracts: input.sceneContracts,
    // 单个节拍不得超过单镜时长上限（15 秒）。过去给 20 秒，于是出现 16.75 秒的单条节拍，
    // 它自己就超过模型上限，落镜后只能报 warning「单一不可分割 Beat 超过内容上限」而无法切片。
    maxDuration: 15,
  })
  const scenes: BeatSheetScene[] = []
  const beats: BeatSheetBeat[] = []
  for (const [sceneIndex, entry] of parsed.entries()) {
    const cast = sceneCast(entry.beats, input.characters)
    const space = sceneSpace(entry.scene, cast, input.sceneContracts)
    const known = unique((input.characters || []).map(character => character.name))
    const sceneBeats = entry.beats.map((beat, index) => {
      const subjects = beatSubjects(beat).map(name => canonicalCharacterName(name, known))
      const item: BeatSheetBeat = {
        beatId: `beat-${entry.scene.label}-${sceneIndex + 1}-${index + 1}`,
        kind: beat.kind,
        speaker: canonicalCharacterName(beat.speaker || '', known),
        text: beat.text,
        dialogueText: beat.dialogueText || '',
        os: Boolean(beat.os),
        osCue: beat.osCue || '',
        subjects,
        participants: beatParticipants(beat, known),
        target: canonicalCharacterName(beat.semantics.target || '', known) || null,
        prop: propAliases.get(beat.semantics.prop) || beat.semantics.prop || null,
        emotion: beat.semantics.emotion || null,
        cameraHint: beat.semantics.camera || null,
        vocalAction: beat.semantics.vocalAction || null,
        events: beat.kind === 'action' ? estimateActionTiming(beat.text).events : 0,
        estimatedSeconds: beatSeconds(beat),
        changes: beatChanges(beat, index),
        sourceStart: beat.start,
        sourceEnd: beat.end,
      }
      beats.push(item)
      return item
    })
    scenes.push({
      sceneId: entry.scene.sceneId,
      label: entry.scene.label,
      location: entry.scene.location || null,
      time: entry.scene.time || null,
      cast,
      ...space,
      beats: sceneBeats,
    })
  }
  return {
    scenes,
    beats,
    sourceChars: input.script.replace(/\s+/g, '').length,
  }
}

function detailTargetOf(beat: BeatSheetBeat): string | null {
  if (!beat.subjects.length && !beat.participants.length && /观众|人群|众人|全场/.test(beat.text)) {
    return '观众反应'
  }
  if (beat.kind !== 'action' || !KEY_DETAIL_RE.test(beat.text)) return null
  // “目光从针管移到腰间”是视线反应，不是第二次道具插入；连续插入会把关键动作用碎。
  if (GAZE_RE.test(beat.text) && !HANDLING_RE.test(beat.text)) return null
  if (/针管|注射器|针头|麻醉针/.test(beat.text)) {
    return /脖子|脖颈/.test(beat.text) ? '脖子上的针管' : '针管'
  }
  if (/腰间/.test(beat.text) && /鼓起|露出/.test(beat.text)) return '腰间'
  if (/[0-9０-９]+块?钱|钱|钞票|零钱|找零/.test(beat.text)) return '钱/找零'
  if (/门票|电影票/.test(beat.text)) return '门票'
  if (/火球|脱手而出|砸向/.test(beat.text)) return '火焰/火球'
  if (/针/.test(beat.text)) return '针管'
  return null
}

function cameraFor(fn: ShotFunction): ShotPlanCamera {
  switch (fn) {
    case 'establishing':
      return { shotSize: 'wide', angle: 'eye_level', movement: 'static' }
    case 'insert':
      return { shotSize: 'close_up', angle: 'high_angle', movement: 'static' }
    case 'reaction':
      return { shotSize: 'close_up', angle: 'eye_level', movement: 'static' }
    case 'ots':
      return { shotSize: 'medium_close', angle: 'over_shoulder', movement: 'static' }
    case 'narration':
      return { shotSize: 'wide', angle: 'eye_level', movement: 'static' }
    case 'two_shot':
      return { shotSize: 'medium', angle: 'eye_level', movement: 'static' }
    default:
      return { shotSize: 'medium', angle: 'eye_level', movement: 'static' }
  }
}

function makeShot(
  scene: BeatSheetScene,
  fn: ShotFunction,
  beat: BeatSheetBeat,
  options: {
    speaker?: string | null
    listener?: string | null
    subject?: string | null
    speakerOffscreen?: string | null
    presentCast?: string[]
    onScreen?: string[]
    cameraOverride?: ShotPlanCamera
    reason: string
  },
): ShotPlanShot {
  const speaker = options.speaker ?? null
  const listener = options.listener ?? null
  const isInsert = fn === 'insert'
  const isReaction = fn === 'reaction'
  const isNarration = fn === 'narration'
  const presentCast = options.presentCast ?? scene.cast
  const castOnScreen = options.onScreen ?? (isInsert
    ? []
    : isReaction
      ? unique([listener || ''])
      : isNarration || fn === 'master' || fn === 'two_shot' || fn === 'establishing'
        ? [...presentCast]
        : speaker && listener
          ? unique([speaker, listener])
          : [...presentCast])
  const camera = options.cameraOverride ?? cameraFor(fn)
  return {
    shotId: '',
    sceneId: scene.sceneId,
    sceneLabel: scene.label,
    beatIds: [],
    function: fn,
    speakers: speaker && !beat.os ? [speaker] : [],
    speaker,
    listener,
    speakerOffscreen: options.speakerOffscreen ?? null,
    subject: options.subject ?? (isReaction ? listener : speaker),
    castOnScreen,
    castOffScreen: presentCast.filter(name => !castOnScreen.includes(name)),
    screenLeft: isInsert ? null : scene.screenLeft,
    screenRight: isInsert ? null : scene.screenRight,
    axisSide: isInsert ? null : scene.axisSide,
    foregroundShoulder: fn === 'ots' || fn === 'reverse' ? listener : null,
    camera,
    blockingStart: null,
    blockingEnd: null,
    gazeTarget: listener || beat.target || null,
    props: beat.prop ? [beat.prop] : [],
    durationIntent: 0,
    durationBasis: 'content_estimate',
    reason: options.reason,
    sourceExcerpt: '',
    flags: [],
  }
}

function appendBeat(shot: ShotPlanShot, beat: BeatSheetBeat, presentCast: string[]): void {
  shot.beatIds.push(beat.beatId)
  shot.durationIntent += beat.estimatedSeconds
  if (beat.kind === 'dialogue') {
    if (beat.os) {
      // OS 说话人不在画内时才标画外；在画内时保持嘴唇闭合。
      if (!shot.castOnScreen.includes(beat.speaker)) shot.speakerOffscreen = shot.speakerOffscreen || beat.speaker
    } else if (isNarration(beat)) {
      shot.speakerOffscreen = '旁白'
    } else {
      if (!shot.speaker) shot.speaker = beat.speaker
      if (!shot.speakers.includes(beat.speaker)) shot.speakers.push(beat.speaker)
    }
    if (shot.function === 'ots' && shot.listener && !shot.castOnScreen.includes(shot.listener)) {
      shot.castOnScreen.push(shot.listener)
    }
  } else {
    if (!shot.subject && beat.subjects[0]) shot.subject = beat.subjects[0]
    if (beat.prop && !shot.props.includes(beat.prop)) shot.props.push(beat.prop)
  }
  if (shot.function === 'master' || shot.function === 'two_shot' || shot.function === 'establishing' || shot.function === 'narration') {
    shot.castOnScreen = unique([...shot.castOnScreen, ...beat.participants])
  }
  shot.castOffScreen = presentCast.filter(name => !shot.castOnScreen.includes(name))
  // 对白镜的动作终点不能写成「某某 开口」这种占位式描述，否则尾帧/动作匹配没有可执行画面。
  // 但也不能引用台词原文：合同段写台词会被 H3 当成第二个 <d>，同一句念两遍，
  // 而且截断成「…说好…」后读起来是残句（ep15 镜4 实测）。
  // 用「说完 + 可见状态」描述收束：可核验，且不携带任何台词内容。
  const blockingText = beat.kind === 'action'
    ? beat.text
    : beat.os
      ? (shot.subject === beat.speaker ? `${beat.speaker} 嘴唇闭合` : `${shot.castOnScreen[0] || '听者'} 反应`)
      : isNarration(beat)
        ? '旁白画外音，画面保持场景'
        : `${beat.speaker}把这句话说完，嘴唇合上${beat.target ? `，视线仍落在${beat.target}身上` : '，神情保持'}`
  if (!shot.blockingStart) shot.blockingStart = blockingText
  shot.blockingEnd = blockingText
  if (shot.gazeTarget == null && beat.target) shot.gazeTarget = beat.target
  shot.sourceExcerpt = shot.sourceExcerpt ? `${shot.sourceExcerpt} / ${beat.text}` : beat.text
}

function closeShot(shots: ShotPlanShot[], shot: ShotPlanShot | null): void {
  if (!shot) return
  shot.durationIntent = Math.round(Math.max(0.5, shot.durationIntent) * 10) / 10
  if (shot.durationIntent < 2) shot.flags.push('very_short_intent')
  if (shot.durationIntent > 15) shot.flags.push('exceeds_likely_model_cap')
  if (shot.function === 'ots' && shot.castOnScreen.length < 2) shot.flags.push('ots_missing_listener')
  if (shot.function === 'reaction' && shot.castOnScreen.length < 1) shot.flags.push('reaction_missing_listener')
  if (shot.speakers.length > 0 && shot.castOnScreen.length === 1 && shot.function !== 'master') {
    shot.flags.push('clean_single_needs_reason')
  }
  shots.push(shot)
}

function finalizeScene(scene: BeatSheetScene, shots: ShotPlanShot[]): ShotPlanScene {
  return {
    sceneId: scene.sceneId,
    label: scene.label,
    location: scene.location,
    time: scene.time,
    cast: scene.cast,
    spaceSource: scene.spaceSource,
    shots,
  }
}


function groupSeconds(beats: BeatSheetBeat[]): number {
  return beats.reduce((sum, beat) => sum + beat.estimatedSeconds, 0)
}

/** 带上下限的平衡分组：优先靠近目标时长，同时保证组时长不超过上限；单 Beat 超限时允许独立成组并交给门禁标记。 */
function partitionSegment(
  segment: BeatSheetBeat[],
  targetSeconds: number,
  maxSeconds: number,
  minSeconds: number,
): BeatSheetBeat[][] | null {
  const count = segment.length
  if (!count) return []
  const cost = new Array(count + 1).fill(Number.POSITIVE_INFINITY)
  const groups = new Array(count + 1).fill(Number.POSITIVE_INFINITY)
  const previous = new Array(count + 1).fill(-1)
  cost[0] = 0
  groups[0] = 0
  for (let end = 1; end <= count; end += 1) {
    let seconds = 0
    for (let start = end - 1; start >= 0; start -= 1) {
      seconds += segment[start].estimatedSeconds
      const singleBeat = end - start === 1
      if (seconds > maxSeconds && !singleBeat) break
      if (seconds <= minSeconds) continue
      if (!Number.isFinite(cost[start])) continue
      const candidateCost = cost[start] + (seconds - targetSeconds) ** 2
      const candidateGroups = groups[start] + 1
      if (candidateCost + 1e-9 < cost[end]
        || (Math.abs(candidateCost - cost[end]) <= 1e-9 && candidateGroups < groups[end])) {
        cost[end] = candidateCost
        groups[end] = candidateGroups
        previous[end] = start
      }
    }
  }
  if (!Number.isFinite(cost[count])) return null
  const result: BeatSheetBeat[][] = []
  let end = count
  while (end > 0) {
    const start = previous[end]
    if (start < 0) return null
    result.unshift(segment.slice(start, end))
    end = start
  }
  return result
}

/** 尾部短段优先并入前组；D1 显式切点/插入开头的组不得被吞并。 */
function mergeShortTail(groups: BeatSheetBeat[][], maxSeconds: number, protectedStarts: Set<string>): BeatSheetBeat[][] {
  const result = groups.map(group => [...group])
  while (result.length >= 2) {
    const last = result[result.length - 1]
    const previous = result[result.length - 2]
    if (last[0] && protectedStarts.has(last[0].beatId)) break
    const lastSeconds = groupSeconds(last)
    if (lastSeconds > 6 || groupSeconds(previous) + lastSeconds > maxSeconds) break
    result.splice(result.length - 2, 2, [...previous, ...last])
  }
  return result
}

function partitionSceneBeats(
  beats: BeatSheetBeat[],
  targetSeconds: number,
  maxSeconds: number,
  maxInserts: number,
  breakBefore = new Set<string>(),
  insertBeats = new Set<string>(),
): Array<{ beats: BeatSheetBeat[]; insertTarget: string | null; cutStartBeatId: string | null; cutEnd: boolean; cutReason?: string }> {
  const groups: Array<{ beats: BeatSheetBeat[]; insertTarget: string | null; cutStartBeatId: string | null; cutEnd: boolean; cutReason?: string }> = []
  let segment: BeatSheetBeat[] = []
  let segmentCutStart: string | null = null
  let segmentCutEnd = false
  let insertCount = 0
  // 交手 Beat 单独成镜，也不能被“尾部短段并入前组”吞回长镜。
  const protectedStarts = new Set(breakBefore)

  const flush = () => {
    if (!segment.length) return
    const strict = partitionSegment(segment, targetSeconds, maxSeconds, 6)
    const relaxed = strict || partitionSegment(segment, targetSeconds, maxSeconds, 0)
    const merged = mergeShortTail(relaxed || [segment], maxSeconds, protectedStarts)
    const precedingInsert = groups[groups.length - 1]?.insertTarget
    merged.forEach((group, index) => {
      groups.push({
        beats: group,
        insertTarget: null,
        cutStartBeatId: index === 0 ? segmentCutStart || (precedingInsert ? group[0].beatId : null) : null,
        cutEnd: segmentCutEnd && index === merged.length - 1,
        cutReason: index === 0 && precedingInsert
          ? `从${precedingInsert}细节插入切回叙事动作：${group[0].text}`
          : undefined,
      })
    })
    segment = []
    segmentCutStart = null
    segmentCutEnd = false
  }

  for (const beat of beats) {
    if (breakBefore.has(beat.beatId)) {
      if (segment.length) segmentCutEnd = true
      flush()
      segmentCutStart = beat.beatId
    }
    // 场景第一条群像/观众描写是建立镜内容，不能抽成中段插入，否则会把
    // 场景开场拆成一个短插入和一个“中段短建立镜”。
    const isOpeningCrowd = !groups.length && !segment.length && /观众|人群|众人|全场/.test(beat.text)
    const combat = beat.kind === 'action' && !isOpeningCrowd && COMBAT_RE.test(beat.text)
    if (combat) {
      const cutStart: string | null = segmentCutStart
      flush()
      groups.push({ beats: [beat], insertTarget: null, cutStartBeatId: cutStart || beat.beatId, cutEnd: false, cutReason: '动作快切：一个交手节拍一镜' })
      protectedStarts.add(beat.beatId)
      segmentCutStart = null
      continue
    }
    const detail = insertBeats.has(beat.beatId) ? beat.prop || beat.subjects[0] || '关键动作细节' : beat.kind === 'action' && !isOpeningCrowd ? detailTargetOf(beat) : null
    if (detail && insertCount < maxInserts) {
      flush()
      groups.push({ beats: [beat], insertTarget: detail, cutStartBeatId: beat.beatId, cutEnd: false })
      segmentCutStart = null
      insertCount += 1
    } else {
      // 情绪明显转折 / 特效开始或结束：必须拆镜（降低 AI 穿帮）。
      // 与上一条节拍比较，只有真正发生转折才切，避免把一个情绪弧切成碎片。
      const previousBeat = segment[segment.length - 1]
      if (previousBeat && (needsEmotionTurnSplit(previousBeat.text, beat.text)
        || needsVfxBoundarySplit(previousBeat.text, beat.text))) {
        const cutStart: string | null = segmentCutStart
        flush()
        segmentCutStart = cutStart || beat.beatId
      }
      // 三人以上同时互动：必须拆镜（AI 难以一次稳定生成三人同框的复杂互动）。
      const segmentCast = unique([...segment.flatMap(item => item.subjects || []), ...(beat.subjects || [])])
      if (segment.length && needsMultiCastSplit(segmentCast)) {
        const cutStart: string | null = segmentCutStart
        flush()
        segmentCutStart = cutStart || beat.beatId
      }
      segment.push(beat)
    }
  }
  flush()
  return groups
}

function groupFunction(
  beats: BeatSheetBeat[],
  presentCast: string[],
  previousFunction: ShotFunction | null,
  insertTarget: string | null,
): ShotFunction {
  if (insertTarget) return 'insert'
  if (!presentCast.length) {
    return beats.every(beat => isNarration(beat)) ? 'narration' : 'establishing'
  }
  if (!previousFunction || previousFunction === 'insert' || previousFunction === 'establishing') return 'master'
  const openSpeakers = unique(beats
    .filter(beat => beat.kind === 'dialogue' && !beat.os && !isNarration(beat))
    .map(beat => beat.speaker))
  if (presentCast.length === 2 && openSpeakers.length > 0) return 'ots'
  if (presentCast.length > 2) return 'master'
  if (presentCast.length === 1 && openSpeakers.length === 0
    && beats.some(beat => beat.kind === 'action' && (beat.emotion || (GAZE_RE.test(beat.text) && beat.target)))) {
    return 'reaction'
  }
  return 'master'
}

function reactionSubjectOf(beats: BeatSheetBeat[], fallback: string | null): string | null {
  const beat = beats.find(item => item.kind === 'action' && (item.emotion || (GAZE_RE.test(item.text) && item.target)))
    || beats.find(item => item.kind === 'action')
  return beat?.subjects[0] || fallback
}

/** 对话覆盖必须有听者：双人场默认取对手；多人场优先台词指向/同组第二说话人，其次取同场其他说话人。 */
function inferDialogueListener(
  scene: BeatSheetScene,
  beats: BeatSheetBeat[],
  fn: ShotFunction,
  speaker: string | null,
  presentCast: string[],
  previousSpeaker: string | null,
): { listener: string | null; inferred: boolean } {
  const none = { listener: null, inferred: false }
  if (!speaker) return none
  if (!['master', 'two_shot', 'ots', 'reverse'].includes(fn)) return none
  const others = scene.cast.filter(name => name && name !== speaker)
  if (!others.length) return none
  const targets = unique(beats
    .filter(beat => beat.kind === 'dialogue')
    .map(beat => beat.target || '')
    .filter(name => others.includes(name)))
  // 上一组说话人是当前说话人的对话对象，优先于同组其他说话人。
  const counterpart = previousSpeaker && others.includes(previousSpeaker) ? previousSpeaker : null
  if (fn === 'ots' || fn === 'two_shot' || fn === 'reverse') {
    if (counterpart && presentCast.includes(counterpart)) return { listener: counterpart, inferred: false }
    const present = presentCast.find(name => name !== speaker)
    if (present) return { listener: present, inferred: false }
    if (targets[0]) return { listener: targets[0], inferred: false }
    if (others.length === 1) return { listener: others[0], inferred: false }
  }
  if (targets[0]) return { listener: targets[0], inferred: false }
  if (counterpart) return { listener: counterpart, inferred: false }
  const otherSpeakers = unique(beats
    .filter(beat => beat.kind === 'dialogue' && !beat.os && !isNarration(beat))
    .map(beat => beat.speaker)
    .filter(name => name && name !== speaker))
  if (otherSpeakers[0]) return { listener: otherSpeakers[0], inferred: false }
  if (scene.cast.length === 2) return { listener: others[0], inferred: false }
  const sceneSpeakers = unique(scene.beats
    .filter(beat => beat.kind === 'dialogue' && !beat.os && !isNarration(beat))
    .map(beat => beat.speaker)
    .filter(name => others.includes(name)))
  if (sceneSpeakers[0]) return { listener: sceneSpeakers[0], inferred: true }
  return none
}

/**
 * 按 D1 段级拍摄方案构建 Shot Plan（docs/说明.md 3.2）。
 *
 * 与 buildShotPlan 的区别：分组、切点、机位、站位、调度全部来自 D1，
 * 本函数只把这些确定性事实投影成 ShotPlanShot 并补齐 beat 事实（时长/对白/说话人），
 * **不跑任何启发式切分**（不做 DP 平衡、交手单独成镜、情绪转折拆镜、每场抽 insert）。
 *
 * 只在 D1 提供了通过校验的 segmentPlans 时使用；否则 buildPlanDocument 回退到 buildShotPlan。
 */
export function buildShotPlanFromSegmentPlans(
  sheet: BeatSheet,
  plans: Array<{
    segmentLabel: string
    space?: { screenLeft?: string; screenRight?: string; axisSide?: string; positions?: Array<{ name: string; side: string; depth: string; note?: string }> }
    shots: Array<{
      shotId: string
      beatIds: string[]
      /** 导演声明的画内人物；null/缺省 = D1 没写，走确定性兜底 */
      castOnScreen?: string[] | null
      /** 导演声明的画面内道具资产；null/缺省 = D1 没写，只用节拍 prop 兜底 */
      propsOnScreen?: string[] | null
      /** 导演声明的镜型；空串/缺省 = D1 没写，按机位兜底并留痕 */
      shotFunction?: string
      /** 导演声明的切换点类型；空串/缺省 = D1 没写 */
      cutType?: string
      purpose: string
      blocking: string
      cutReason: string
      camera: { shotSize: string; angle: string; movement: string }
    }>
  }>,
  options: ShotPlanOptions = {},
): ShotPlan {
  const limitSeconds = Math.max(2, Number(options.maxShotSeconds) || 15)
  // 先按段级方案切（含超时长只切时长的处理），再投影成 ShotPlanShot：
  // 这样「D1 镜数」与「超上限追加切点」只有一处实现，不会两条路径算出不同结果。
  const derived = deriveSegmentShots(sheet, plans as any, limitSeconds)
  const scenes: ShotPlanScene[] = []
  const allShots: ShotPlanShot[] = []
  const claimed = new Set<string>()
  const shotFunctionBackfilled = new Set<string>()

  for (const scene of sheet.scenes) {
    const plan = plans.find(item => item.segmentLabel === scene.label)
    const shots: ShotPlanShot[] = []
    if (!plan) {
      // 该段没有 D1 段级方案：保留空场景，由调用方决定回退（不能自行启发式补镜）。
      scenes.push(finalizeScene(scene, shots))
      continue
    }
    // D1 段级方案定义的站位优先；缺省时继承剧本场景契约的左右/轴线。
    const screenLeft = plan.space?.screenLeft || scene.screenLeft || null
    const screenRight = plan.space?.screenRight || scene.screenRight || null
    const axisSide = plan.space?.axisSide || scene.axisSide || null

    const sceneShots = derived.filter(item => item.segmentLabel === scene.label)
    for (const [shotIndex, segmentShot] of sceneShots.entries()) {
      const beatList = segmentShot.beatIds
        .map(id => scene.beats.find(beat => beat.beatId === id))
        .filter(Boolean) as BeatSheetBeat[]
      if (!beatList.length) continue
      const present = new Set(beatList.flatMap(beat => beat.participants))
      const presentCast = scene.cast.filter(name => present.has(name))
      const dialogueBeats = beatList.filter(beat => beat.kind === 'dialogue' && !beat.os && !isNarration(beat))
      const speaker = dialogueBeats[0]?.speaker || null
      const subject = beatList.find(beat => beat.subjects.length)?.subjects[0] || null
      const camera = cameraFromSegment(segmentShot.camera)
      // 画内人物是 D1 的合同字段（castOnScreen）：导演声明过就原样继承，分镜层不再从调度文本猜。
      // 声明为空数组 = 导演写明这一镜画面里没有人（环境/道具/细节镜），必须如实落成
      // establishing（全景交代地理）/ insert（细节）——由机位反推出来的 master 会在落镜合同里
      // 被判「没有在场人物」，把导演的合法空镜拦在门外。
      // 只有 D1 没写这个字段（历史方案或 AI 漏写）时，才按同一确定性规则兜底并留痕。
      const declaredCast = Array.isArray(segmentShot.castOnScreen) ? segmentShot.castOnScreen : null
      const onScreen = declaredCast
        ? unique(declaredCast)
        : resolveSegmentShotCast({
          blocking: segmentShot.blocking,
          cast: scene.cast,
          beats: beatList,
          positions: plan.space?.positions,
        })
      const noCastByDesign = !onScreen.length
      // 镜型优先用 D1 的声明：镜型是创作决定，从景别反推会把特写一律判成 reaction、
      // 让 insert（手部/道具/细节特写）永远产不出来（ep14 全集 29 镜 insert 数为 0）。
      // 只有 D1 没写时才按机位兜底，并打 flag 留痕。
      const declaredFunction = segmentShot.shotFunction || ''
      const fn: ShotFunction = declaredFunction
        ? declaredFunction as ShotFunction
        : (noCastByDesign
          ? (camera.shotSize === 'wide' ? 'establishing' : 'insert')
          : functionFromCamera(camera))
      if (!declaredFunction) shotFunctionBackfilled.add(segmentShot.shotId)
      const shot = makeShot(scene, fn, beatList[0], {
        speaker,
        subject: noCastByDesign ? noCastSubject(segmentShot.blocking) : subject,
        presentCast,
        onScreen,
        cameraOverride: camera,
        reason: segmentShot.purpose || 'D1 段级方案',
      })
      if (!declaredCast) shot.flags.push('cast_backfilled')
      if (noCastByDesign) shot.flags.push('no_cast_by_design')
      if (!declaredFunction) shot.flags.push('function_backfilled')
      shot.screenLeft = screenLeft
      shot.screenRight = screenRight
      shot.axisSide = axisSide
      // 站位与纵深原样继承 D1：分镜层不重新推断谁远谁近。
      shot.stagingPositions = Array.isArray(plan.space?.positions)
        ? plan.space!.positions!.map(position => ({ name: position.name, side: position.side, depth: position.depth }))
        : undefined
      shot.blockingStart = segmentShot.blocking || null
      shot.blockingEnd = segmentShot.blocking || null
      shot.directorShotIds = [segmentShot.segmentShotId]
      shot.coverageReason = segmentShot.cutReason || (shotIndex === 0 ? '段首镜' : '')
      shot.coverageStepCutReason = segmentShot.cutReason || undefined
      // 本镜来自 D1 段级方案：切点、机位、调度都由导演与摄影定稿，
      // 分镜层的启发式门禁（G3/G4/G5/G6/G9）不得再用旧规则推翻它。
      shot.flags.push('from_segment_plan')
      if (shotIndex === 0) shot.flags.push('scene_opening')
      // 超上限不再由分镜层按时间硬切：只留痕，由 P1-G8 阻断并指回 D1 拆该段。
      if (segmentShot.oversize) shot.flags.push('oversize_from_segment')
      if (shotIndex > 0 && segmentShot.cutReason) {
        shot.requiredCutStart = true
        shot.requiredCutReason = segmentShot.cutReason
      }
      for (const beat of beatList) {
        appendBeat(shot, beat, presentCast)
        claimed.add(beat.beatId)
      }
      // 道具与画内人物同一套口径：D1 声明过就以声明为准，节拍 prop 只作补充。
      // 旧实现只认 beat.prop，而节拍的 prop 是可空字段——实测 ep14 的 14 个节拍 prop 全为 null，
      // 于是 29 个镜的 props 全空，连资产库里已有的道具都没绑上参考图。
      const declaredProps = Array.isArray(segmentShot.propsOnScreen) ? segmentShot.propsOnScreen : null
      if (declaredProps) shot.props = unique([...declaredProps, ...shot.props])
      else shot.flags.push('props_not_declared')
      // 导演写明「画面里没有人」时，补节拍事实不得把人物塞回画内：
      // appendBeat 会给 establishing/master 类镜型并入节拍参与者，那等于推翻 D1 的声明。
      if (noCastByDesign) {
        shot.castOnScreen = []
        shot.castOffScreen = unique(presentCast)
      }
      closeShot(shots, shot)
    }
    // D1 给了轴线与左右，就不是「推断空间」：不再让 G7 提示需人工确认。
    const finalScene = finalizeScene(scene, shots)
    if (plan.space?.axisSide || plan.space?.screenLeft || plan.space?.screenRight) finalScene.spaceSource = 'contract'
    scenes.push(finalScene)
    allShots.push(...shots)
  }

  for (const scene of scenes) {
    scene.shots.forEach((shot, index) => {
      shot.shotId = `${scene.label}-${String(index + 1).padStart(2, '0')}`
    })
  }
  const totalDurationIntent = allShots.reduce((sum, shot) => sum + shot.durationIntent, 0)
  const unclaimedBeatIds = sheet.beats.filter(beat => !claimed.has(beat.beatId)).map(beat => beat.beatId)
  const flags: string[] = []
  if (unclaimedBeatIds.length) flags.push(`有 ${unclaimedBeatIds.length} 个 Beat 未被 D1 段级方案覆盖`)
  const missingSegments = sheet.scenes.filter(scene => !plans.some(plan => plan.segmentLabel === scene.label))
  if (missingSegments.length) flags.push(`${missingSegments.map(scene => scene.label).join('、')} 还没有 D1 段级方案`)
  if (shotFunctionBackfilled.size) {
    flags.push(`${shotFunctionBackfilled.size} 个镜的镜型是按机位兜底的（D1 没写 shotFunction）`)
  }
  const oversizeShots = allShots.filter(shot => shot.flags.includes('oversize_from_segment'))
  if (oversizeShots.length) {
    flags.push(`${oversizeShots.map(shot => shot.shotId).join('、')} 超过单镜时长上限，需回 D1 拆成有画面变化的多个镜`)
  }
  return {
    scenes,
    shots: allShots,
    totalDurationIntent: Math.round(totalDurationIntent * 10) / 10,
    averageDuration: allShots.length ? Math.round((totalDurationIntent / allShots.length) * 10) / 10 : 0,
    unclaimedBeatIds,
    flags,
  }
}

/** D1 机位三要素转 ShotPlanCamera；非法值回退到 master 默认，不猜。 */
function cameraFromSegment(raw: { shotSize: string; angle: string; movement: string }): ShotPlanCamera {
  const size = (['wide', 'medium', 'medium_close', 'close_up'] as const).find(value => value === raw.shotSize) || 'medium'
  const angle = (['eye_level', 'high_angle', 'low_angle', 'over_shoulder'] as const).find(value => value === raw.angle) || 'eye_level'
  const movement = (['static', 'follow', 'push_in', 'pull_back'] as const).find(value => value === raw.movement) || 'static'
  return { shotSize: size, angle, movement }
}

/** 由机位推断镜头功能，仅用于填 ShotPlan.function 字段，不参与切分与调度。 */
function functionFromCamera(camera: ShotPlanCamera): ShotFunction {
  if (camera.angle === 'over_shoulder') return 'ots'
  if (camera.shotSize === 'wide') return 'master'
  if (camera.shotSize === 'close_up') return 'reaction'
  return 'master'
}

/**
 * P1 拆分逻辑：先按同场连续内容分段，再按内容时长做平衡分组；
 * 每个分组选择一个覆盖（Master/OTS/反应），关键细节单独插入，最后才编号。
 * 不按说话人变化、OS 句数或单个动作逐条切镜。
 */
export function buildShotPlan(sheet: BeatSheet, options: ShotPlanOptions = {}): ShotPlan {
  const maxShotSeconds = Math.max(2, Number(options.maxShotSeconds) || 15)
  const shotTarget = Math.min(maxShotSeconds, Math.max(2, Number(options.shotTargetSeconds) || 15))
  const maxInserts = options.maxInsertsPerScene ?? 3
  const scenes: ShotPlanScene[] = []
  const allShots: ShotPlanShot[] = []
  const planFlags: string[] = []
  const claimed = new Set<string>()

  for (const scene of sheet.scenes) {
    const shots: ShotPlanShot[] = []
    const present = new Set<string>()
    const groups = partitionSceneBeats(scene.beats, shotTarget, maxShotSeconds, maxInserts, new Set(options.breakBeforeBeatIds), new Set(options.insertBeatIds))
    if (scene.spaceSource === 'inferred') planFlags.push(`${scene.label} 空间为推断，需人工确认`)

    let previousFunction: ShotFunction | null = null
    let previousSpeaker: string | null = null
    groups.forEach((group, index) => {
      for (const beat of group.beats) {
        for (const name of beat.participants) present.add(name)
      }
      const presentCast = scene.cast.filter(name => present.has(name))
      const participants = unique(group.beats.flatMap(beat => beat.participants))
      const rawFunction = groupFunction(group.beats, presentCast, previousFunction, group.insertTarget)
      // 原文写明双方相距较远时，过肩镜头会把远处的人当成近景前景肩，
      // 摄影岗据此写成"两人贴在一起"，违背原文。改成双方同框、由近及远的后拉全景：
      // 两人各自留在原位，距离本身就是画面要交代的事实，不用过肩也不做画外单人。
      const separated = hasSpatialSeparation(group.beats.map(beat => beat.text))
        && ['ots', 'reverse', 'two_shot'].includes(rawFunction)
      // 场次级覆盖规则由 D1 已批准的 coverageMode 确定性派生：原文写明「不用 OTS」
      // 的场次不得产出过肩/反打镜。降级为双人同框 master，与隔空镜同一处理口径。
      // 这是把导演意图编译进 P1，不是新增创作选择；没写禁令的场次不受影响。
      const sceneRule = options.sceneCoverageRules
        ? ruleForScene(options.sceneCoverageRules, scene.label)
        : null
      const bannedByRule = Boolean(sceneRule && sceneRule.forbidden.includes(rawFunction))
      const functionValue: ShotFunction = (separated || bannedByRule)
        && ['ots', 'reverse', 'two_shot'].includes(rawFunction)
        ? 'master'
        : rawFunction
      const openSpeakers = unique(group.beats
        .filter(beat => beat.kind === 'dialogue' && !beat.os && !isNarration(beat))
        .map(beat => beat.speaker))
      const speaker = openSpeakers[0] || null
      const listenerInference = inferDialogueListener(scene, group.beats, functionValue, speaker, presentCast, previousSpeaker)
      const listener = listenerInference.listener
      const subject = functionValue === 'reaction'
        ? reactionSubjectOf(group.beats, presentCast[0] || null)
        : null
      const onScreen = functionValue === 'insert'
        ? unique(group.beats.filter(beat => beat.kind === 'action').flatMap(beat => beat.subjects)
          .filter(name => participants.includes(name)))
        : functionValue === 'ots'
          ? unique([speaker || '', listener || ''])
          : functionValue === 'reaction'
            ? unique([subject || ''])
            : functionValue === 'establishing' || functionValue === 'narration'
              ? []
              : separated
                ? unique([...presentCast, ...(speaker ? [speaker] : []), ...(listener ? [listener] : [])])
                : unique([...presentCast, ...(listener ? [listener] : [])])
      const shot = makeShot(scene, functionValue, group.beats[0], {
        speaker,
        listener,
        subject,
        speakerOffscreen: functionValue === 'narration' ? '旁白' : null,
        presentCast,
        onScreen,
        // 隔空对话用后拉全景把双方与距离一起收进画面，机位从近处主体起幅逐渐拉远。
        // 被场次规则禁掉 OTS 的镜也要双人同框 wide：原文没写距离时用静态全景，不能用 medium 把两人拍近。
        cameraOverride: separated
          ? (cameraForSeparatedDialogue(group.beats.map(beat => beat.text)) ?? undefined)
          : bannedByRule
            ? { shotSize: 'wide', angle: 'eye_level', movement: 'static' }
            : undefined,
        reason: group.insertTarget
          ? `关键细节插入：${group.insertTarget}，让动作/道具成为可见信息`
          : `同场内容分组：${group.beats.length} 个 Beat，采用 ${functionValue}`,
      })
      // 标记隔空镜：机位由原文距离事实锁定为后拉全景，D1 的 coverage hints 不得改回过肩/推近。
      if (separated) shot.flags.push(SPATIAL_SEPARATION_FLAG)
      // 场次规则降级的镜留痕：说明它原本是过肩、被 D1 明写的禁令改为双人同框。
      if (bannedByRule && !separated) {
        shot.flags.push('scene_coverage_forced')
        shot.coverageReason = `场次规则（${sceneRule?.evidence || 'D1 覆盖模式'}）禁用 ${rawFunction}，改为双人同框 master`
      }
      if (group.cutStartBeatId) {
        shot.requiredCutStart = true
        shot.requiredCutReason = options.breakBeforeReasons?.[group.cutStartBeatId] || group.cutReason || null
      }
      if (group.cutReason?.includes('动作快切')) {
        shot.flags.push('fast_action_cut')
        // 动作 Beat 的可见事件可能被估成 0.5-1s；给一个可拍的下限，避免 0.5 秒废镜。
        shot.durationIntent = Math.max(2, shot.durationIntent)
      }
      if (group.cutEnd) shot.requiredCutEnd = true
      shot.subject = functionValue === 'insert'
        ? group.insertTarget
        : functionValue === 'reaction'
          ? subject
          : shot.subject
      if (functionValue === 'insert' && index === 0) shot.flags.push('detail_opening')
      if (index === 0) shot.flags.push('scene_opening')
      if (listenerInference.inferred && listener) shot.flags.push('listener_inferred')
      if (group.beats.some(beat => beat.os && presentCast.includes(beat.speaker))) {
        shot.flags.push('os_on_speaker')
      }
      for (const beat of group.beats) {
        appendBeat(shot, beat, presentCast)
        claimed.add(beat.beatId)
      }
      if (shot.speakers.length > 0 && shot.castOnScreen.length === 1
        && scene.cast.some(name => !shot.castOnScreen.includes(name))
        && !shot.flags.includes('clean_single_needs_reason')) {
        shot.flags.push('clean_single_needs_reason')
      }
      closeShot(shots, shot)
      previousFunction = functionValue
      if (openSpeakers.length) previousSpeaker = openSpeakers[openSpeakers.length - 1]
    })

    if (scene.spaceSource === 'inferred') {
      for (const shot of shots) {
        if (shot.function === 'ots' || shot.function === 'reverse' || shot.function === 'two_shot') {
          shot.flags.push('space_inferred')
        }
      }
      if (scene.cast.length > 2) planFlags.push(`${scene.label} 有 ${scene.cast.length} 个画内人物，屏幕左右与前后层次需人工确认`)
    }
    scenes.push(finalizeScene(scene, shots))
    allShots.push(...shots)
  }

  for (const scene of scenes) {
    scene.shots.forEach((shot, index) => {
      shot.shotId = `${scene.label}-${String(index + 1).padStart(2, '0')}`
    })
  }
  const totalDurationIntent = allShots.reduce((sum, shot) => sum + shot.durationIntent, 0)
  const unclaimedBeatIds = sheet.beats.filter(beat => !claimed.has(beat.beatId)).map(beat => beat.beatId)
  if (unclaimedBeatIds.length) planFlags.push(`有 ${unclaimedBeatIds.length} 个 Beat 未被镜头覆盖`)
  for (const shot of allShots) {
    if (shot.flags.includes('clean_single_needs_reason')) planFlags.push(`${shot.shotId} 是单人对白镜，需要明确理由`)
    if (shot.flags.includes('exceeds_likely_model_cap')) planFlags.push(`${shot.shotId} 的意图时长超过常见模型上限，后续需切片`)
  }
  return {
    scenes,
    shots: allShots,
    totalDurationIntent: Math.round(totalDurationIntent * 10) / 10,
    averageDuration: allShots.length ? Math.round((totalDurationIntent / allShots.length) * 10) / 10 : 0,
    unclaimedBeatIds,
    flags: [...new Set(planFlags)],
  }
}

/** P1 硬门禁：结构不变量永远阻断；reviewed 级默认阻断，可由剧集提供理由放行。 */
export function validateShotPlan(
  sheet: BeatSheet,
  plan: ShotPlan,
  options: ShotPlanValidationOptions = {},
): ShotPlanValidation {
  const maxShotSeconds = Math.max(2, Number(options.maxShotSeconds) || 15)
  const issues: ShotPlanIssue[] = []
  const add = (
    ruleId: string,
    tier: ShotPlanIssueTier,
    severity: 'error' | 'warning',
    shotIds: string[],
    message: string,
    evidence: string,
    action: string,
  ) => issues.push({ ruleId, tier, severity, shotIds, message, evidence, action })

  const beatById = new Map(sheet.beats.map(beat => [beat.beatId, beat]))
  const beatScene = new Map<string, string>()
  const sceneCast = new Map<string, string[]>()
  const sceneShots = new Map<string, ShotPlanShot[]>()
  const sceneKeyOf = (sceneId: number | null, label: string) => `${sceneId ?? ''}|${label}`
  for (const scene of sheet.scenes) {
    const key = sceneKeyOf(scene.sceneId, scene.label)
    sceneCast.set(key, scene.cast)
    for (const beat of scene.beats) beatScene.set(beat.beatId, key)
  }
  for (const shot of plan.shots) {
    const key = sceneKeyOf(shot.sceneId, shot.sceneLabel)
    const list = sceneShots.get(key) || []
    list.push(shot)
    sceneShots.set(key, list)
  }

  const claims = new Map<string, string[]>()
  for (const shot of plan.shots) {
    for (const beatId of shot.beatIds) {
      const list = claims.get(beatId) || []
      list.push(shot.shotId)
      claims.set(beatId, list)
    }
  }
  for (const [beatId, shotIds] of claims) {
    if (shotIds.length > 1) {
      // 动作/特效的 D1 关键镜可以在同一 Beat 上要求多个机位（如“硬架中景 + 火星特写”）；
      // 这种拆分由 director-shot-map 写入 action_coverage_split 且每镜绑定唯一 D1 关键镜。
      // 普通叙事仍保持一 Beat 一镜，防止重复覆盖。
      const splitShots = shotIds
        .map(shotId => plan.shots.find(shot => shot.shotId === shotId))
        .filter((shot): shot is ShotPlanShot => Boolean(shot))
      const distinctDirectorShots = new Set(splitShots.flatMap(shot => shot.directorShotIds || []))
      const actionSplit = splitShots.length === shotIds.length
        && splitShots.every(shot => shot.flags.includes('action_coverage_split'))
        && distinctDirectorShots.size === splitShots.length
      if (!actionSplit) {
        add('P1-G1', 'structural_invariant', 'error', shotIds,
          '同一 Beat 被多个镜头覆盖', beatId,
          '回到 P1 分组，确保每个 Beat 只属于一个镜头')
      }
    }
  }
  const unclaimed = sheet.beats.filter(beat => !claims.has(beat.beatId))
  if (unclaimed.length) {
    add('P1-G1', 'structural_invariant', 'error', [],
      `有 ${unclaimed.length} 个 Beat 未被镜头覆盖`,
      unclaimed.map(beat => beat.beatId).join('、'),
      '回到 P1 分组，补齐遗漏内容或记录省略理由')
  }

  for (const shot of plan.shots) {
    const sceneKey = sceneKeyOf(shot.sceneId, shot.sceneLabel)
    for (const beatId of shot.beatIds) {
      const beatKey = beatScene.get(beatId)
      if (!beatKey) {
        add('P1-G2', 'structural_invariant', 'error', [shot.shotId],
          '镜头引用了不存在的 Beat', beatId,
          '回到 P1 修复 beatIds；不得猜测丢失内容')
      } else if (beatKey !== sceneKey) {
        add('P1-G2', 'structural_invariant', 'error', [shot.shotId],
          '同一镜头跨了多个场景', beatId,
          '回到 P1 按场景边界重新分组')
      }
    }
  }

  const sceneSides = new Map<string, Pick<ShotPlanShot, 'screenLeft' | 'screenRight' | 'axisSide'>>()
  for (const shot of plan.shots) {
    const sceneKey = sceneKeyOf(shot.sceneId, shot.sceneLabel)
    const cast = sceneCast.get(sceneKey) || []
    const ordinary = shot.function !== 'insert' && shot.function !== 'establishing'
      && !shot.flags.includes('scene_opening')
    const duration = shot.durationIntent
    const dialogueCount = shot.beatIds
      .map(beatId => beatById.get(beatId))
      .filter(beat => beat?.kind === 'dialogue').length
    // 纯动作镜默认快切，不再用“必须超过 6 秒”把交手压成长镜；
    // 对白镜仍受 6 秒规则约束，避免把台词剪碎。
    const pureAction = shot.beatIds.length > 0
      && shot.beatIds.every(beatId => beatById.get(beatId)?.kind === 'action')

    const mandatoryShort = Boolean(shot.requiredCutStart && String(shot.requiredCutReason || '').trim())
    const permittedShort = Boolean(shot.requiredCutEnd || mandatoryShort)
    // 来自 D1 段级方案的镜：切点、机位、调度已由导演与摄影定稿。
    // G3/G4/G5/G6/G9 是分镜层自己的启发式（短镜合并、逐句切镜、双人入画），
    // 用它们判 D1 的镜头等于用旧规则推翻上游定稿，这里一律跳过。
    // G1（节拍覆盖）、G2（跨场）、G7（轴线）、G8（时长上限）仍然适用。
    const fromSegmentPlan = shot.flags.includes('from_segment_plan')
    if (shot.requiredCutStart && duration <= 6 && !mandatoryShort
      && shot.function !== 'insert' && shot.function !== 'establishing') {
      add('P1-G10', 'structural_invariant', 'error', [shot.shotId],
        'D1 显式切点形成短镜但没有切点理由', `${shot.shotId} = ${duration}s`,
        '回到 D1 为该切点补 cutReason（信息/情绪/动作变化），或让 P1 合并该段')
    }

    if (!fromSegmentPlan && ordinary && duration <= 6 && !permittedShort && !pureAction) {
      add('P1-G3', 'structural_invariant', 'error', [shot.shotId],
        '普通叙事/对话镜必须超过 6 秒；6 秒及以下只允许独立建立/插入或明确的动作快切', `${shot.shotId} = ${duration}s`,
        '回到 P1 合并相邻内容；动作镜若要短切，确认每个短镜只承担一个动作 Beat')
    }
    if (!fromSegmentPlan && duration <= 6) {
      if (shot.function === 'insert' && !shot.subject) {
        add('P1-G4', 'structural_invariant', 'error', [shot.shotId],
          '短插入镜缺少独立细节主体', `${shot.shotId} = ${duration}s`,
          '给插入镜指定可见的道具/身体细节，或并入相邻镜头')
      }
      if (shot.function === 'establishing' && !permittedShort) {
        const first = sceneShots.get(sceneKey)?.[0]
        if (first && first.shotId !== shot.shotId) {
          add('P1-G4', 'structural_invariant', 'error', [shot.shotId],
            '场景中段的短建立镜不是独立开场', `${shot.shotId} = ${duration}s`,
            '建立镜只用于场景开场；中段空间变化请用 Master 或记录转场理由')
        }
      }
    }
    if (!fromSegmentPlan && ordinary && dialogueCount === 1 && duration <= 6 && !permittedShort) {
      add('P1-G5', 'structural_invariant', 'error', [shot.shotId],
        '单句短镜属于逐句切镜', `${shot.shotId} = ${duration}s，1 句台词`,
        '回到 P1 与相邻对话共镜；长单句镜不受此规则限制')
    }

    if (!fromSegmentPlan && shot.speaker && cast.length >= 2) {
      const dualCoverage = shot.function === 'ots' || shot.function === 'two_shot' || shot.function === 'reverse'
      if (dualCoverage) {
        if (!shot.listener || shot.castOnScreen.length < 2) {
          add('P1-G6', 'reviewed_invariant', 'error', [shot.shotId],
            '双人对话覆盖缺少听者', `${shot.shotId} on=[${shot.castOnScreen.join('、')}] listener=${shot.listener || '无'}`,
            '补听者并保持双方入画；或改为 Master 并说明理由')
        }
      } else if (shot.function === 'master' && shot.castOnScreen.length < 2) {
        const reason = String(options.cleanSingleReasons?.[shot.shotId] || '').trim()
        if (!reason) {
          add('P1-G6', 'reviewed_invariant', 'error', [shot.shotId],
            '多人场单人对话镜头缺少理由', `${shot.shotId} on=[${shot.castOnScreen.join('、')}]`,
            '补听者并双方入画；若为隔离/窥视/对峙/主观强调，提供 cleanSingleReasons 理由')
        }
      }
    }

    if (shot.function !== 'insert') {
      const sides = {
        screenLeft: shot.screenLeft,
        screenRight: shot.screenRight,
        axisSide: shot.axisSide,
      }
      if (sides.screenLeft || sides.screenRight || sides.axisSide) {
        const canonical = sceneSides.get(sceneKey)
        if (!canonical) sceneSides.set(sceneKey, sides)
        else if (canonical.screenLeft !== sides.screenLeft
          || canonical.screenRight !== sides.screenRight
          || canonical.axisSide !== sides.axisSide) {
          add('P1-G7', 'reviewed_invariant', 'error', [shot.shotId],
            '同一场景屏幕左右/轴线发生无依据翻转', shot.shotId,
            '回到场景契约统一屏幕方向；若是有意的越轴，记录理由并改合同')
        }
      }
    }

    if (duration > maxShotSeconds) {
      if (shot.beatIds.length > 1 || shot.flags.includes('oversize_from_segment')) {
        add('P1-G8', 'structural_invariant', 'error', [shot.shotId],
          '普通镜超过内容上限，说明分组失败', `${shot.shotId} = ${duration}s > ${maxShotSeconds}s`,
          shot.flags.includes('oversize_from_segment')
            ? '回 D1 把这一镜拆成有画面变化的多个镜（换主体/插入细节/空间变化）；分镜层不再按时间硬切'
            : '回到 P1 增加分组数或重新平衡；不得把多个 Beat 塞进同一镜')
      } else {
        add('P1-G8', 'structural_invariant', 'warning', [shot.shotId],
          '单一不可分割 Beat 超过内容上限，需切片', `${shot.shotId} = ${duration}s > ${maxShotSeconds}s`,
          '保留镜头设计并标记 P3 切片候选；生成前必须有合法切片')
      }
    }
  }

  // 空间来源以计划里的场次为准：D1 段级方案给了轴线/左右，就不再是推断空间。
  const plannedSpaceSource = new Map(plan.scenes.map(scene => [scene.label, scene.spaceSource]))
  for (const scene of sheet.scenes) {
    const spaceSource = plannedSpaceSource.get(scene.label) ?? scene.spaceSource
    if (spaceSource !== 'inferred') continue
    const flagged = plan.flags.some(flag => flag.includes(scene.label) && flag.includes('空间为推断'))
    if (!flagged) {
      add('P1-G7', 'reviewed_invariant', 'warning', [],
        '推断空间未标记', scene.label,
        '在计划提示中标记“空间为推断，需人工确认”')
    }
  }

  for (const [sceneKey, shots] of sceneShots) {
    const last = shots[shots.length - 1]
    if (!last || last.function === 'insert' || last.function === 'establishing') continue
    // D1 段级方案定稿的镜不再按「尾部短镜并入」重切：那等于推翻导演的收尾镜头。
    if (last.flags.includes('from_segment_plan')) continue
    if (last.requiredCutStart || last.requiredCutEnd) continue
    if (last.durationIntent > 6) continue
    const previous = shots[shots.length - 2]
    const mergeable = Boolean(previous && previous.function !== 'insert'
      && previous.durationIntent + last.durationIntent <= maxShotSeconds)
    add('P1-G9', 'structural_invariant', 'error', [last.shotId],
      mergeable ? '尾部普通短镜可并入前组但未并入' : '尾部普通短镜无法并入且无理由',
      `${sceneKey}：${last.shotId} = ${last.durationIntent}s`,
      mergeable ? '回到 P1 分组规则，将尾段并入前组' : '若为有意的独立收尾，记录理由并考虑改为独立建立/插入')
  }

  // P1-COVERAGE-01：D1 明写的场次禁令必须在 P1 镜型上落地。生成期已按规则选镜型，
  // 这里兜底捕获「绕过 buildShotPlan 直接提供 baseShotPlan / 后续改写又把 OTS 加回来」的情况。
  if (options.sceneCoverageRules) {
    for (const shot of plan.shots) {
      const rule = ruleForScene(options.sceneCoverageRules, shot.sceneLabel)
      if (!rule || !rule.forbidden.includes(shot.function)) continue
      add('P1-COVERAGE-01', 'reviewed_invariant', 'error', [shot.shotId],
        `${shot.sceneLabel} 场禁用 ${shot.function} 镜型（D1 覆盖模式已写明）`,
        `${shot.shotId} = ${shot.function}；依据：${rule.evidence}`,
        '回到 P1 生成期按场次规则降级为双人同框/全景，不让禁用镜型进入计划')
    }
  }

  const errorCount = issues.filter(issue => issue.severity === 'error').length
  const warningCount = issues.filter(issue => issue.severity === 'warning').length
  return { issues, gate: { passed: errorCount === 0, errorCount, warningCount } }
}

export function renderBeatShotPlanMarkdown(sheet: BeatSheet, plan: ShotPlan, title = 'P1 分镜计划审核'): string {
  const lines: string[] = []
  const beatById = new Map(sheet.beats.map(beat => [beat.beatId, beat]))
  const total = plan.shots.length || 1
  const short6 = plan.shots.filter(shot => shot.durationIntent <= 6).length
  const under2 = plan.shots.filter(shot => shot.durationIntent < 2).length
  const over15 = plan.shots.filter(shot => shot.durationIntent > 15).length
  const singleBeat = plan.shots.filter(shot => shot.beatIds.length === 1).length
  const singleLine = plan.shots.filter(shot => shot.beatIds.map(id => beatById.get(id)).filter(beat => beat?.kind === 'dialogue').length === 1).length
  const singleSpeaker = plan.shots.filter(shot => shot.speakers.length === 1 && shot.castOnScreen.length === 1).length
  const functionCounts = [...new Set(plan.shots.map(shot => shot.function))]
    .map(fn => `${fn} ${plan.shots.filter(shot => shot.function === fn).length}`)
    .join(' / ')
  lines.push(`# ${title}`, '')
  lines.push('## 一、指标', '')
  lines.push(`- 场景数：${sheet.scenes.length}`)
  lines.push(`- Beat 数：${sheet.beats.length}`)
  lines.push(`- 镜头数：${plan.shots.length}`)
  lines.push(`- 时长意图合计：${plan.totalDurationIntent} 秒`)
  lines.push(`- 平均镜头意图：${plan.averageDuration} 秒`)
  lines.push(`- 6 秒及以下：${short6}（${Math.round(short6 / total * 100)}%）`)
  lines.push(`- 2 秒以下：${under2}（${Math.round(under2 / total * 100)}%）`)
  lines.push(`- 超过 15 秒（后续切片候选）：${over15}`)
  lines.push(`- 单 Beat 镜：${singleBeat}（${Math.round(singleBeat / total * 100)}%）`)
  lines.push(`- 单句镜：${singleLine}（${Math.round(singleLine / total * 100)}%）`)
  lines.push(`- 单人对白镜：${singleSpeaker}`)
  lines.push(`- 覆盖构成：${functionCounts}`)
  lines.push(`- 未被覆盖 Beat：${plan.unclaimedBeatIds.length}`)
  lines.push(`- 计划提示：${plan.flags.length ? plan.flags.join('；') : '无'}`)
  lines.push('')
  lines.push('## 二、Beat Sheet', '')
  for (const scene of sheet.scenes) {
    lines.push(`### ${scene.label} · ${scene.location || ''} · ${scene.time || ''}`, '')
    lines.push(`- 人物：${scene.cast.join('、') || '无'}`)
    lines.push(`- 空间：${scene.screenLeft || '待定'}（左） / ${scene.screenRight || '待定'}（右） / 轴线 ${scene.axisSide || '未定'}（${scene.spaceSource === 'contract' ? '场景契约' : '推断，需确认'}）`)
    lines.push(`- Beat：${scene.beats.length}`)
    for (const beat of scene.beats) {
      lines.push(`- ${beat.beatId}｜${beat.kind === 'dialogue' ? `${beat.speaker}${beat.os ? '（OS）' : ''}：${beat.dialogueText || beat.text}` : beat.text}｜${beat.estimatedSeconds.toFixed(1)}s｜${beat.changes.join('/')}`)
    }
    lines.push('')
  }
  lines.push('## 三、Shot Plan', '')
  for (const scene of plan.scenes) {
    lines.push(`### ${scene.label} · ${scene.location || ''}`, '')
    for (const shot of scene.shots) {
      lines.push(`#### ${shot.shotId}｜${shot.function}｜${shot.durationIntent}s`, '')
      lines.push(`- 开口：${shot.speakers.join('、') || '无'}；听者：${shot.listener || '无'}；画外：${shot.speakerOffscreen || '无'}`)
      const osBeats = shot.beatIds.map(id => beatById.get(id)).filter(beat => beat?.os)
      if (osBeats.length) {
        lines.push(`- OS：${osBeats.map(beat => `${beat!.speaker}：${beat!.dialogueText || beat!.text}`).join('；')}（${shot.flags.includes('os_on_speaker') ? '说话人入画，嘴唇闭合' : '说话人画外'}）`)
      }
      lines.push(`- 画内：${shot.castOnScreen.join('、') || '无'}；画外人物：${shot.castOffScreen.join('、') || '无'}`)
      lines.push(`- 空间：${shot.screenLeft || '待定'}（左） / ${shot.screenRight || '待定'}（右） / 轴线 ${shot.axisSide || '未定'}；过肩：${shot.foregroundShoulder || '无'}`)
      lines.push(`- 机位：${shot.camera.shotSize} / ${shot.camera.angle} / ${shot.camera.movement}`)
      lines.push(`- 动作：${shot.blockingStart || '未写'} → ${shot.blockingEnd || '未写'}`)
      lines.push(`- 理由：${shot.reason}`)
      lines.push(`- 节拍：${shot.beatIds.join('、')}`)
      if (shot.flags.length) lines.push(`- 提示：${shot.flags.map(flag => FLAG_LABELS[flag] || flag).join('；')}`)
      lines.push('')
    }
  }
  lines.push('## 四、审核重点', '')
  lines.push('- 单人对白镜：如果出现，必须有隔离、窥视、对峙或主观强调的理由；否则应改双人/过肩。')
  lines.push('- 空间推断：没有场景契约的镜头必须先确认屏幕左右与轴线，再进入生成。')
  lines.push('- 时长意图：小于 2 秒需要并镜；超过常见模型上限的记录为后续切片候选，不改变镜头设计。')
  lines.push('- Beat 覆盖：未被覆盖的 Beat 必须补回，不能静默丢弃。')
  lines.push('- 细节开场：detail_opening 表示用信息细节直接开场；需确认是否牺牲了必要的空间建立。')
  lines.push('')
  lines.push('## 五、边界', '')
  lines.push('- 本稿是 P1 计划：只做 Beat Sheet 与 Shot Plan，不接模型、不生成媒体。')
  lines.push('- 尚未进入 Editorial Plan、Generation Profile、Slicer 和最终门禁。')
  lines.push('')
  return lines.join('\n')
}
