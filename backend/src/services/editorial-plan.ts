/**
 * P2：Editorial Plan（剪辑与节奏）。
 *
 * 只消费 P1 的 Beat Sheet / Shot Plan，处理镜头顺序、入出点、停留、转场、
 * 时间线预览和节奏门禁；不新建 Shot，不读取模型时长上限，不生成媒体。
 */
import type {
  BeatSheet,
  BeatSheetBeat,
  ShotFunction,
  ShotPlan,
  ShotPlanShot,
} from './beat-shot-plan.js'

export type EditorialTransition =
  | 'cut'
  | 'match_cut'
  | 'action_cut'
  | 'dissolve'
  | 'fade_in'
  | 'fade_out'
  | 'seamless'

export type EditorialIssueSeverity = 'error' | 'warning'

export interface EditorialPolicy {
  /** 可避免的 6 秒及以下普通镜占比上限；独立建立/插入不计；0–1。 */
  sixSecondMaxShare: number
  /** 只有 1 个 Beat 的镜头占比上限；0–1。 */
  singleBeatMaxShare: number
  /** 只有 1 句台词的镜头占比上限；0–1。 */
  singleLineMaxShare: number
  /** 普通叙事/对话/动作镜的平均时长下限，秒；独立建立/插入不计。 */
  minAverageDuration: number
  /** 连续短镜上限；超过后报告。 */
  maxConsecutiveSixSecondShots: number
  /** 合并候选的 P1 内容时长上限，秒；不是模型上限。 */
  maxMergeDurationSeconds: number
  /** 合并候选的 P1 Beat 数上限。 */
  maxMergeBeats: number
}

export const DEFAULT_EDITORIAL_POLICY: EditorialPolicy = {
  sixSecondMaxShare: 0.3,
  singleBeatMaxShare: 0.2,
  singleLineMaxShare: 0.2,
  minAverageDuration: 8,
  maxConsecutiveSixSecondShots: 3,
  maxMergeDurationSeconds: 15,
  maxMergeBeats: 6,
}

export interface EditorialShot {
  order: number
  shotId: string
  sceneId: number | null
  sceneLabel: string
  sceneLocation: string | null
  function: ShotFunction
  beatIds: string[]
  beatCount: number
  dialogueLineCount: number
  speaker: string | null
  listener: string | null
  subject: string | null
  speakers: string[]
  castOnScreen: string[]
  blockingStart: string | null
  blockingEnd: string | null
  sourceDurationIntent: number
  functionalMinimum: number
  tailHoldSeconds: number
  startSeconds: number
  endSeconds: number
  durationSeconds: number
  transitionIn: EditorialTransition
  transitionReason: string
  directorShotIds: string[]
  directorCoverageReason: string | null
  isShort: boolean
  isSingleBeat: boolean
  isSingleLine: boolean
  shortReason: string | null
  mergeCandidateWith: string | null
  flags: string[]
}

export interface EditorialScene {
  sceneId: number | null
  label: string
  location: string | null
  startSeconds: number
  endSeconds: number
  durationSeconds: number
  shotIds: string[]
}

export interface EditorialMetrics {
  shotCount: number
  totalDuration: number
  averageDuration: number
  medianDuration: number
  shortestShotId: string | null
  shortestDuration: number
  longestShotId: string | null
  longestDuration: number
  sixSecondCount: number
  sixSecondShare: number
  /** 独立建立/插入的短镜，不算节奏违规。 */
  sixSecondIndependentCount: number
  /** 普通叙事/对话/动作的短镜，节奏门禁只看这部分。 */
  sixSecondAvoidableCount: number
  sixSecondAvoidableShare: number
  ordinaryShotCount: number
  ordinaryAverageDuration: number
  underTwoSecondCount: number
  singleBeatCount: number
  singleBeatShare: number
  /** 建立/插入等独立覆盖，不属于可避免的单 Beat 碎片。 */
  singleBeatIndependentCount: number
  /** 去掉独立建立/插入后，仍可合并的单 Beat 镜头。 */
  singleBeatAvoidableCount: number
  singleBeatAvoidableShare: number
  singleLineCount: number
  singleLineShare: number
  /** 单句短镜（≤6 秒）才计入节奏门禁；单句长镜只报告。 */
  singleLineShortCount: number
  singleLineShortShare: number
  singleSpeakerCount: number
  sixSecondRunMax: number
  functionCounts: Record<string, number>
  transitionCounts: Record<string, number>
}

export interface EditorialIssue {
  ruleId: string
  severity: EditorialIssueSeverity
  shotIds: string[]
  message: string
  evidence: string
  action: string
}

export type EditorialMergeKind =
  | 'same_coverage'
  | 'absorb_reaction'
  | 'replace_with_two_shot'
  | 'absorb_into_master'

export interface EditorialMergeCandidate {
  leftShotId: string
  rightShotId: string
  kind: EditorialMergeKind
  reason: string
  combinedSourceDuration: number
  combinedBeats: number
  requiresShotPlanRevision: boolean
}

export interface EditorialPlan {
  shots: EditorialShot[]
  scenes: EditorialScene[]
  metrics: EditorialMetrics
  policy: EditorialPolicy
  issues: EditorialIssue[]
  mergeCandidates: EditorialMergeCandidate[]
  gate: {
    passed: boolean
    errorCount: number
    warningCount: number
  }
  sourceShotCount: number
  totalDuration: number
}

export interface EditorialOptions {
  policy?: Partial<EditorialPolicy>
  /** 可选镜头顺序；必须包含全部 P1 Shot，不能新增/漏掉。 */
  shotOrder?: string[]
  /** 已确认保留的短镜理由；键为 shotId。 */
  shortShotReasons?: Record<string, string>
  /** 人工转场覆盖；键为 shotId。 */
  transitionOverrides?: Record<string, EditorialTransition>
  /**
   * 单镜时长硬上限（秒）。剪辑层是**最终时长**的唯一口径：意图 + 尾帧保持后可能超过上限，
   * 必须在写进剪辑层时收口，否则 D1 按节拍秒数校验 ≤15 的镜，落库后变成 15.6 秒，
   * 出片时再被模型上限拦一次（ep14 S01-14 实测）。
   */
  maxShotSeconds?: number
}

const FUNCTION_RULES: Record<ShotFunction, { minimum: number; hold: number }> = {
  establishing: { minimum: 3, hold: 1 },
  master: { minimum: 2, hold: 0.3 },
  two_shot: { minimum: 2, hold: 0.3 },
  ots: { minimum: 2, hold: 0.3 },
  reverse: { minimum: 2, hold: 0.3 },
  reaction: { minimum: 2, hold: 0.8 },
  insert: { minimum: 2, hold: 0.5 },
  narration: { minimum: 3, hold: 0.5 },
}

const TRANSITIONS = new Set<EditorialTransition>([
  'cut',
  'match_cut',
  'action_cut',
  'dissolve',
  'fade_in',
  'fade_out',
  'seamless',
])

const ACTION_RE = /(走|跑|冲|转身|回头|抬手|伸手|递|接|抓|拉|推|掏|拿|放|按|砸|扎|倒|站|坐|蹲|扑|踢|跳|挥|甩|挡|拽|拖|扶|抱|塞|掀|揭|擦|摸|指)/

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function share(count: number, total: number): number {
  return total > 0 ? Math.round(count / total * 1000) / 1000 : 0
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, Number(seconds) || 0)
  const minutes = Math.floor(safe / 60)
  const rest = (safe - minutes * 60).toFixed(1).padStart(4, '0')
  return `${minutes}:${rest}`
}

function clampShare(value: unknown, fallback: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(1, Math.max(0, parsed))
}

function normalizePolicy(input?: Partial<EditorialPolicy>): EditorialPolicy {
  return {
    sixSecondMaxShare: clampShare(input?.sixSecondMaxShare, DEFAULT_EDITORIAL_POLICY.sixSecondMaxShare),
    singleBeatMaxShare: clampShare(input?.singleBeatMaxShare, DEFAULT_EDITORIAL_POLICY.singleBeatMaxShare),
    singleLineMaxShare: clampShare(input?.singleLineMaxShare, DEFAULT_EDITORIAL_POLICY.singleLineMaxShare),
    minAverageDuration: Number.isFinite(Number(input?.minAverageDuration))
      ? Math.max(0, Number(input?.minAverageDuration))
      : DEFAULT_EDITORIAL_POLICY.minAverageDuration,
    maxConsecutiveSixSecondShots: Number.isFinite(Number(input?.maxConsecutiveSixSecondShots))
      ? Math.max(1, Math.floor(Number(input?.maxConsecutiveSixSecondShots)))
      : DEFAULT_EDITORIAL_POLICY.maxConsecutiveSixSecondShots,
    maxMergeDurationSeconds: Number.isFinite(Number(input?.maxMergeDurationSeconds))
      ? Math.max(2, Number(input?.maxMergeDurationSeconds))
      : DEFAULT_EDITORIAL_POLICY.maxMergeDurationSeconds,
    maxMergeBeats: Number.isFinite(Number(input?.maxMergeBeats))
      ? Math.max(1, Math.floor(Number(input?.maxMergeBeats)))
      : DEFAULT_EDITORIAL_POLICY.maxMergeBeats,
  }
}

function beatMapOf(sheet: BeatSheet): Map<string, BeatSheetBeat> {
  return new Map(sheet.beats.map(beat => [beat.beatId, beat]))
}

function issue(
  ruleId: string,
  severity: EditorialIssueSeverity,
  shotIds: string[],
  message: string,
  evidence: string,
  action: string,
): EditorialIssue {
  return { ruleId, severity, shotIds, message, evidence, action }
}

function orderShots(
  plan: ShotPlan,
  options: EditorialOptions,
  issues: EditorialIssue[],
): ShotPlanShot[] {
  if (!options.shotOrder?.length) return [...plan.shots]
  const expected = new Set(plan.shots.map(shot => shot.shotId))
  const provided = options.shotOrder
  const unknown = provided.filter(id => !expected.has(id))
  const missing = [...expected].filter(id => !provided.includes(id))
  const duplicated = provided.filter((id, index) => provided.indexOf(id) !== index)
  if (unknown.length || missing.length || duplicated.length) {
    issues.push(issue(
      'P2-ORDER-01',
      'error',
      [...new Set([...unknown, ...missing])],
      '镜头顺序必须且只能包含全部 P1 Shot',
      `未知 ${unknown.length}，缺失 ${missing.length}，重复 ${duplicated.length}`,
      '删除未知/重复 id，补齐全部 P1 Shot；P2 不新建或删除 Shot',
    ))
    return [...plan.shots]
  }
  const byId = new Map(plan.shots.map(shot => [shot.shotId, shot]))
  return provided.map(id => byId.get(id)!)
}

function defaultTransition(previous: EditorialShot | null, shot: ShotPlanShot): { transition: EditorialTransition; reason: string } {
  if (!previous) return { transition: 'cut', reason: '开场硬切进入第一镜' }
  if (previous.sceneId !== shot.sceneId || previous.sceneLabel !== shot.sceneLabel) {
    return { transition: 'cut', reason: '场景切换：硬切' }
  }
  const nextDirectorIds = shot.directorShotIds || []
  const previousDirectorIds = previous.directorShotIds || []
  if (nextDirectorIds.length && previousDirectorIds.length
    && nextDirectorIds.join('|') !== previousDirectorIds.join('|')) {
    return {
      transition: 'cut',
      reason: `D1 关键镜头切换：${previousDirectorIds.join('、')} → ${nextDirectorIds.join('、')}`,
    }
  }
  if (shot.function === 'insert') return { transition: 'cut', reason: '关键细节插入：硬切' }
  if (previous.function === 'insert') return { transition: 'cut', reason: '从细节回到场景：硬切' }
  if (ACTION_RE.test(previous.blockingEnd || '') && ACTION_RE.test(shot.blockingStart || '')) {
    return { transition: 'action_cut', reason: '前后镜都包含可衔接动作' }
  }
  return { transition: 'cut', reason: '同场连续：硬切' }
}

function transitionOverride(
  shotId: string,
  options: EditorialOptions,
  issues: EditorialIssue[],
): EditorialTransition | null {
  const override = options.transitionOverrides?.[shotId]
  if (!override) return null
  if (!TRANSITIONS.has(override)) {
    issues.push(issue(
      'P2-TRANS-01',
      'error',
      [shotId],
      '转场类型不受支持',
      String(override),
      '改用 cut / match_cut / action_cut / dissolve / fade_in / fade_out / seamless',
    ))
    return null
  }
  return override
}

function shouldMerge(left: EditorialShot, right: EditorialShot, policy: EditorialPolicy): EditorialMergeKind | null {
  if (left.sceneId !== right.sceneId || left.sceneLabel !== right.sceneLabel) return null
  if (left.function === 'insert' || right.function === 'insert') return null
  if (left.function === 'establishing' || right.function === 'establishing') return null
  if (left.function === 'narration' || right.function === 'narration') return null
  if (left.castOnScreen.length === 0 || right.castOnScreen.length === 0) return null
  if (left.sourceDurationIntent + right.sourceDurationIntent > policy.maxMergeDurationSeconds) return null
  if (left.beatCount + right.beatCount > policy.maxMergeBeats) return null

  if (left.function === right.function) {
    if (left.function === 'reaction' && left.subject !== right.subject) return null
    return 'same_coverage'
  }
  if (left.function === 'reaction' && ['master', 'two_shot', 'ots'].includes(right.function)) {
    return 'absorb_reaction'
  }
  if (right.function === 'reaction' && ['master', 'two_shot', 'ots'].includes(left.function)) {
    return 'absorb_reaction'
  }
  if (left.function === 'master' && right.function === 'ots') {
    return 'absorb_into_master'
  }
  if (left.function === 'ots' && right.function === 'master') {
    return 'absorb_into_master'
  }
  if (['master', 'two_shot'].includes(left.function) && right.function === 'two_shot') {
    return 'replace_with_two_shot'
  }
  if (left.function === 'two_shot' && ['master', 'ots'].includes(right.function)) {
    return 'replace_with_two_shot'
  }
  return null
}

function mergeCandidate(
  left: EditorialShot,
  right: EditorialShot,
  kind: EditorialMergeKind,
): EditorialMergeCandidate {
  const reasons: Record<EditorialMergeKind, string> = {
    same_coverage: '同场同覆盖的相邻内容可合并为一个镜头',
    absorb_reaction: '反应/情绪没有形成独立信息时可并回相邻 Master/双人镜',
    replace_with_two_shot: '相邻覆盖可用一个双人镜承载，避免一句一反打',
    absorb_into_master: '过肩可并回 Master，保留双方入画与空间关系',
  }
  return {
    leftShotId: left.shotId,
    rightShotId: right.shotId,
    kind,
    reason: reasons[kind],
    combinedSourceDuration: round1(left.sourceDurationIntent + right.sourceDurationIntent),
    combinedBeats: left.beatCount + right.beatCount,
    requiresShotPlanRevision: true,
  }
}

function buildScenes(shots: EditorialShot[]): EditorialScene[] {
  const scenes: EditorialScene[] = []
  for (const shot of shots) {
    const previous = scenes[scenes.length - 1]
    if (previous && previous.sceneId === shot.sceneId && previous.label === shot.sceneLabel) {
      previous.endSeconds = shot.endSeconds
      previous.durationSeconds = round1(previous.endSeconds - previous.startSeconds)
      previous.shotIds.push(shot.shotId)
      continue
    }
    scenes.push({
      sceneId: shot.sceneId,
      label: shot.sceneLabel,
      location: shot.sceneLocation,
      startSeconds: shot.startSeconds,
      endSeconds: shot.endSeconds,
      durationSeconds: shot.durationSeconds,
      shotIds: [shot.shotId],
    })
  }
  return scenes
}

function isIndependentCoverage(shot: EditorialShot): boolean {
  return ['insert', 'establishing'].includes(shot.function) || shot.flags.includes('scene_opening') || Boolean(shot.shortReason)
}

function buildMetrics(shots: EditorialShot[]): EditorialMetrics {
  const totalDuration = round1(shots.reduce((sum, shot) => sum + shot.durationSeconds, 0))
  const count = shots.length
  const sixSecondCount = shots.filter(shot => shot.durationSeconds <= 6).length
  const sixSecondIndependentCount = shots.filter(shot =>
    shot.durationSeconds <= 6 && isIndependentCoverage(shot)).length
  const sixSecondAvoidableCount = sixSecondCount - sixSecondIndependentCount
  const ordinaryShots = shots.filter(shot => !isIndependentCoverage(shot))
  const ordinaryDuration = ordinaryShots.reduce((sum, shot) => sum + shot.durationSeconds, 0)
  const singleBeatCount = shots.filter(shot => shot.isSingleBeat).length
  const singleBeatIndependentCount = shots.filter(shot => shot.isSingleBeat && isIndependentCoverage(shot)).length
  const singleBeatAvoidableCount = singleBeatCount - singleBeatIndependentCount
  const singleLineCount = shots.filter(shot => shot.isSingleLine).length
  const singleLineShortCount = shots.filter(shot => shot.isSingleLine && shot.isShort && !isIndependentCoverage(shot)).length
  const sorted = [...shots].sort((left, right) => left.durationSeconds - right.durationSeconds)
  const median = count % 2
    ? sorted[Math.floor(count / 2)]?.durationSeconds ?? 0
    : ((sorted[count / 2 - 1]?.durationSeconds ?? 0) + (sorted[count / 2]?.durationSeconds ?? 0)) / 2
  let run = 0
  let runMax = 0
  for (const shot of shots) {
    run = shot.durationSeconds <= 6 && !shot.shortReason ? run + 1 : 0
    runMax = Math.max(runMax, run)
  }
  const functionCounts: Record<string, number> = {}
  const transitionCounts: Record<string, number> = {}
  for (const shot of shots) {
    functionCounts[shot.function] = (functionCounts[shot.function] || 0) + 1
    transitionCounts[shot.transitionIn] = (transitionCounts[shot.transitionIn] || 0) + 1
  }
  return {
    shotCount: count,
    totalDuration,
    averageDuration: count ? round1(totalDuration / count) : 0,
    medianDuration: round1(median),
    shortestShotId: sorted[0]?.shotId ?? null,
    shortestDuration: sorted[0]?.durationSeconds ?? 0,
    longestShotId: sorted[sorted.length - 1]?.shotId ?? null,
    longestDuration: sorted[sorted.length - 1]?.durationSeconds ?? 0,
    sixSecondCount,
    sixSecondShare: share(sixSecondCount, count),
    sixSecondIndependentCount,
    sixSecondAvoidableCount,
    sixSecondAvoidableShare: share(sixSecondAvoidableCount, count),
    ordinaryShotCount: ordinaryShots.length,
    ordinaryAverageDuration: ordinaryShots.length ? round1(ordinaryDuration / ordinaryShots.length) : 0,
    underTwoSecondCount: shots.filter(shot => shot.durationSeconds < 2).length,
    singleBeatCount,
    singleBeatShare: share(singleBeatCount, count),
    singleBeatIndependentCount,
    singleBeatAvoidableCount,
    singleBeatAvoidableShare: share(singleBeatAvoidableCount, count),
    singleLineCount,
    singleLineShare: share(singleLineCount, count),
    singleLineShortCount,
    singleLineShortShare: share(singleLineShortCount, count),
    singleSpeakerCount: shots.filter(shot => shot.speakers.length === 1 && shot.castOnScreen.length === 1).length,
    sixSecondRunMax: runMax,
    functionCounts,
    transitionCounts,
  }
}

/**
 * 从 P1 Shot Plan 生成 P2 剪辑计划。
 * 不新建 Shot，不删除 Shot；合并只以候选形式报告，回到 P1 修改。
 */
export function buildEditorialPlan(
  sheet: BeatSheet,
  plan: ShotPlan,
  options: EditorialOptions = {},
): EditorialPlan {
  const policy = normalizePolicy(options.policy)
  const issues: EditorialIssue[] = []
  const beatsById = beatMapOf(sheet)
  const planned = orderShots(plan, options, issues)

  const sceneOrderIssue = (() => {
    if (!options.shotOrder?.length) return false
    const seen = new Set<string>()
    let previousScene = ''
    let nonContiguous = false
    for (const shot of planned) {
      const key = `${shot.sceneId ?? ''}|${shot.sceneLabel}`
      if (previousScene && previousScene !== key) {
        if (seen.has(key)) nonContiguous = true
        seen.add(previousScene)
      }
      previousScene = key
      seen.add(key)
    }
    return nonContiguous
  })()
  if (sceneOrderIssue) {
    issues.push(issue(
      'P2-ORDER-02',
      'warning',
      [],
      '人工镜头顺序把同一场景拆成了不连续段',
      '同一场景的镜头被重新穿插',
      '确认是否是有意的交叉剪辑；否则恢复同场景连续',
    ))
  }

  const editorialShots: EditorialShot[] = []
  const mergeCandidates: EditorialMergeCandidate[] = []
  let cursor = 0

  planned.forEach((source, index) => {
    const rules = FUNCTION_RULES[source.function]
    const contentSeconds = Math.max(source.durationIntent, rules.minimum)
    // 上限在这里收口：先砍尾帧保持，再不行才压到上限。
    // 不在这里收口的话，D1 按节拍秒数校验通过的镜，会在剪辑层被 +hold 顶过上限。
    const maxSeconds = Number(options.maxShotSeconds || 15)
    const duration = round1(Math.min(maxSeconds, contentSeconds + rules.hold))
    const previous = editorialShots[index - 1] || null
    const override = transitionOverride(source.shotId, options, issues)
    const automatic = defaultTransition(previous, source)
    const beatIds = [...source.beatIds]
    const missingBeats = beatIds.filter(id => !beatsById.has(id))
    if (missingBeats.length) {
      issues.push(issue(
        'P2-DATA-01',
        'error',
        [source.shotId],
        '镜头引用了 P1 中不存在的 Beat',
        missingBeats.join('、'),
        '回到 P1 修复 beatIds；P2 不猜测丢失内容',
      ))
    }
    const dialogueLineCount = beatIds
      .map(id => beatsById.get(id))
      .filter((beat): beat is BeatSheetBeat => beat?.kind === 'dialogue').length
    const shortReason = String(options.shortShotReasons?.[source.shotId]
      || (source.requiredCutStart ? source.requiredCutReason : '')
      || (source.requiredCutEnd ? '在已批准的下一机位切点前结束当前覆盖' : '')).trim() || null
    const editorial: EditorialShot = {
      order: index + 1,
      shotId: source.shotId,
      sceneId: source.sceneId,
      sceneLabel: source.sceneLabel,
      sceneLocation: null,
      function: source.function,
      beatIds,
      beatCount: beatIds.length,
      dialogueLineCount,
      speaker: source.speaker,
      listener: source.listener,
      subject: source.subject,
      speakers: [...source.speakers],
      castOnScreen: [...source.castOnScreen],
      blockingStart: source.blockingStart,
      blockingEnd: source.blockingEnd,
      sourceDurationIntent: source.durationIntent,
      functionalMinimum: rules.minimum,
      tailHoldSeconds: rules.hold,
      startSeconds: round1(cursor),
      endSeconds: round1(cursor + duration),
      durationSeconds: duration,
      transitionIn: override || automatic.transition,
      transitionReason: override ? '人工指定转场' : automatic.reason,
      directorShotIds: [...(source.directorShotIds || [])],
      directorCoverageReason: source.coverageReason || null,
      isShort: duration <= 6,
      isSingleBeat: beatIds.length === 1,
      isSingleLine: dialogueLineCount === 1,
      shortReason,
      mergeCandidateWith: null,
      flags: [...source.flags],
    }
    if (editorial.isShort) editorial.flags.push('short')
    if (editorial.isSingleBeat) editorial.flags.push('single_beat')
    if (editorial.isSingleLine) editorial.flags.push('single_line')
    if (shortReason) editorial.flags.push('short_reason')
    if (override) editorial.flags.push('transition_override')
    if (editorial.directorShotIds.length) editorial.flags.push('director_mapped')
    editorialShots.push(editorial)
    cursor += duration
  })

  for (let index = 0; index < editorialShots.length - 1; index += 1) {
    const left = editorialShots[index]
    const right = editorialShots[index + 1]
    const kind = shouldMerge(left, right, policy)
    if (!kind) continue
    const candidate = mergeCandidate(left, right, kind)
    mergeCandidates.push(candidate)
    left.mergeCandidateWith = left.mergeCandidateWith || right.shotId
    right.mergeCandidateWith = right.mergeCandidateWith || left.shotId
    if (!left.flags.includes('merge_candidate')) left.flags.push('merge_candidate')
    if (!right.flags.includes('merge_candidate')) right.flags.push('merge_candidate')
  }

  const metrics = buildMetrics(editorialShots)
  const sceneMap = new Map(sheet.scenes.map(scene => [`${scene.sceneId ?? ''}|${scene.label}`, scene.location]))
  for (const shot of editorialShots) {
    shot.sceneLocation = sceneMap.get(`${shot.sceneId ?? ''}|${shot.sceneLabel}`) || null
  }
  const scenes = buildScenes(editorialShots)

  if (metrics.sixSecondAvoidableShare > policy.sixSecondMaxShare) {
    issues.push(issue(
      'P2-RHYTHM-01',
      'error',
      editorialShots.filter(shot => shot.isShort && !isIndependentCoverage(shot)).map(shot => shot.shotId),
      '可避免的 6 秒及以下普通镜占比超过审核阈值',
      `${metrics.sixSecondAvoidableCount}/${metrics.shotCount} = ${Math.round(metrics.sixSecondAvoidableShare * 100)}%（全部短镜 ${metrics.sixSecondCount}，独立建立/插入 ${metrics.sixSecondIndependentCount}），上限 ${Math.round(policy.sixSecondMaxShare * 100)}%`,
      '回到 P1 合并可共镜内容；独立建立/插入不计入此门禁',
    ))
  }
  if (metrics.singleBeatAvoidableShare > policy.singleBeatMaxShare) {
    issues.push(issue(
      'P2-RHYTHM-02',
      'error',
      editorialShots.filter(shot => shot.isSingleBeat && !isIndependentCoverage(shot)).map(shot => shot.shotId),
      '可避免的单 Beat 镜头占比超过审核阈值',
      `${metrics.singleBeatAvoidableCount}/${metrics.shotCount} = ${Math.round(metrics.singleBeatAvoidableShare * 100)}%（全部单 Beat ${metrics.singleBeatCount}，独立建立/插入 ${metrics.singleBeatIndependentCount}），上限 ${Math.round(policy.singleBeatMaxShare * 100)}%`,
      '检查这些 Beat 是否必须独立成镜；可共镜内容回到 P1 合并；建立/插入属于独立覆盖，不计入此门禁',
    ))
  }
  if (metrics.singleLineShortShare > policy.singleLineMaxShare) {
    issues.push(issue(
      'P2-RHYTHM-03',
      'error',
      editorialShots.filter(shot => shot.isSingleLine && shot.isShort).map(shot => shot.shotId),
      '单句短镜占比超过审核阈值',
      `${metrics.singleLineShortCount}/${metrics.shotCount} = ${Math.round(metrics.singleLineShortShare * 100)}%，上限 ${Math.round(policy.singleLineMaxShare * 100)}%；单句长镜 ${metrics.singleLineCount} 个只报告`,
      '不要按句切短镜；短问答优先留在双人/过肩镜，确需切开的记录理由',
    ))
  }
  if (metrics.ordinaryShotCount > 0 && metrics.ordinaryAverageDuration + 0.05 < policy.minAverageDuration) {
    issues.push(issue(
      'P2-RHYTHM-04',
      'error',
      [],
      '普通叙事/对话/动作镜的平均时长低于审核阈值',
      `${metrics.ordinaryAverageDuration}s < ${policy.minAverageDuration}s（${metrics.ordinaryShotCount} 个普通镜；独立建立/插入不计）`,
      '先处理可合并的普通短镜；不要用空停留凑平均时长',
    ))
  }
  if (metrics.sixSecondRunMax > policy.maxConsecutiveSixSecondShots) {
    issues.push(issue(
      'P2-RHYTHM-05',
      'error',
      [],
      '连续短镜超过上限',
      `连续 ${metrics.sixSecondRunMax} 个 6 秒及以下镜头，上限 ${policy.maxConsecutiveSixSecondShots}`,
      '至少插入一个有效长镜/场景建立，或合并相邻短镜',
    ))
  }

  const shotById = new Map(editorialShots.map(shot => [shot.shotId, shot]))
  for (const candidate of mergeCandidates) {
    const left = shotById.get(candidate.leftShotId)
    const right = shotById.get(candidate.rightShotId)
    const shortSides = [left, right].filter((shot): shot is EditorialShot => Boolean(shot?.isShort && !shot.shortReason))
    if (!shortSides.length) continue
    issues.push(issue(
      'P2-RHYTHM-06',
      'warning',
      [candidate.leftShotId, candidate.rightShotId],
      '短镜存在可合并候选但未合并',
      `${shortSides.map(shot => `${shot.shotId} ${shot.durationSeconds}s`).join('、')}；候选 ${candidate.kind}`,
      '回到 P1 合并，或在 shortShotReasons 中记录保留这面短镜的明确理由',
    ))
  }

  const errorCount = issues.filter(item => item.severity === 'error').length
  const warningCount = issues.filter(item => item.severity === 'warning').length
  return {
    shots: editorialShots,
    scenes,
    metrics,
    policy,
    issues,
    mergeCandidates,
    gate: {
      passed: errorCount === 0,
      errorCount,
      warningCount,
    },
    sourceShotCount: plan.shots.length,
    totalDuration: metrics.totalDuration,
  }
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`
}

export function renderEditorialPlanMarkdown(plan: EditorialPlan, title = 'P2 剪辑计划审核'): string {
  const lines: string[] = []
  lines.push(`# ${title}`, '')
  lines.push('## 一、门禁与指标', '')
  lines.push(`- 门禁：${plan.gate.passed ? '通过' : '未通过'}（错误 ${plan.gate.errorCount}，警告 ${plan.gate.warningCount}）`)
  lines.push(`- 镜头数：${plan.metrics.shotCount}（P1 源镜头 ${plan.sourceShotCount}；P2 未新建/删除）`)
  lines.push(`- 剪辑总时长：${plan.metrics.totalDuration} 秒`)
  lines.push(`- 平均/中位：${plan.metrics.averageDuration}s / ${plan.metrics.medianDuration}s`)
  lines.push(`- 最短/最长：${plan.metrics.shortestShotId || '无'} ${plan.metrics.shortestDuration}s / ${plan.metrics.longestShotId || '无'} ${plan.metrics.longestDuration}s`)
  lines.push('- 剪辑时长规则：取 P1 内容意图与功能最短时长的较大值，再加反应/细节/建立停留；不代表模型时长。')
  lines.push(`- 6 秒及以下：${plan.metrics.sixSecondCount}（${formatPercent(plan.metrics.sixSecondShare)}），上限 ${formatPercent(plan.policy.sixSecondMaxShare)}`)
  lines.push(`- 单 Beat 镜：${plan.metrics.singleBeatCount}（${formatPercent(plan.metrics.singleBeatShare)}）；独立建立/插入 ${plan.metrics.singleBeatIndependentCount}，可避免 ${plan.metrics.singleBeatAvoidableCount}（${formatPercent(plan.metrics.singleBeatAvoidableShare)}），上限 ${formatPercent(plan.policy.singleBeatMaxShare)}`)
  lines.push(`- 单句短镜：${plan.metrics.singleLineShortCount}（${formatPercent(plan.metrics.singleLineShortShare)}），上限 ${formatPercent(plan.policy.singleLineMaxShare)}；单句长镜 ${plan.metrics.singleLineCount} 个只报告`)
  lines.push(`- 连续短镜最大值：${plan.metrics.sixSecondRunMax}，上限 ${plan.policy.maxConsecutiveSixSecondShots}`)
  lines.push(`- 覆盖构成：${Object.entries(plan.metrics.functionCounts).map(([key, count]) => `${key} ${count}`).join(' / ')}`)
  lines.push(`- 转场构成：${Object.entries(plan.metrics.transitionCounts).map(([key, count]) => `${key} ${count}`).join(' / ')}`)
  lines.push('')
  lines.push('## 二、时间线', '')
  lines.push('| # | 入点 → 出点 | 剪辑时长 | P1 意图 | Shot | 功能 | 转场 | Beat | 台词 | 标记 |')
  lines.push('|---:|---:|---:|---:|---|---|---|---:|---:|---|')
  for (const shot of plan.shots) {
    const flags = shot.flags.filter(flag => ['short', 'single_beat', 'single_line', 'short_reason', 'merge_candidate'].includes(flag))
    lines.push(`| ${shot.order} | ${formatTime(shot.startSeconds)} → ${formatTime(shot.endSeconds)} | ${shot.durationSeconds}s | ${shot.sourceDurationIntent}s | ${shot.shotId} | ${shot.function} | ${shot.transitionIn} | ${shot.beatCount} | ${shot.dialogueLineCount} | ${flags.join(' / ') || '-'} |`)
  }
  lines.push('')
  lines.push('## 三、节奏门禁问题', '')
  if (!plan.issues.length) {
    lines.push('- 无')
  } else {
    for (const item of plan.issues) {
      lines.push(`- [${item.severity}] ${item.ruleId}｜${item.message}`)
      lines.push(`  - 镜头：${item.shotIds.join('、') || '全计划'}`)
      lines.push(`  - 证据：${item.evidence}`)
      lines.push(`  - 处理：${item.action}`)
    }
  }
  lines.push('')
  lines.push('## 四、合并候选（需回 P1 修改，不在 P2 自动合并）', '')
  if (!plan.mergeCandidates.length) {
    lines.push('- 无')
  } else {
    for (const candidate of plan.mergeCandidates) {
      lines.push(`- ${candidate.leftShotId} + ${candidate.rightShotId}｜${candidate.kind}｜P1 内容 ${candidate.combinedSourceDuration}s / ${candidate.combinedBeats} Beat｜${candidate.reason}`)
    }
  }
  lines.push('')
  lines.push('## 五、短镜保留理由', '')
  const preserved = plan.shots.filter(shot => shot.shortReason)
  if (!preserved.length) {
    lines.push('- 无')
  } else {
    for (const shot of preserved) {
      lines.push(`- ${shot.shotId}（${shot.durationSeconds}s）：${shot.shortReason}`)
    }
  }
  lines.push('')
  lines.push('## 六、边界', '')
  lines.push(`- 审核策略：6 秒≤${formatPercent(plan.policy.sixSecondMaxShare)}、单 Beat≤${formatPercent(plan.policy.singleBeatMaxShare)}、单句短镜≤${formatPercent(plan.policy.singleLineMaxShare)}、平均≥${plan.policy.minAverageDuration}s、连续短镜≤${plan.policy.maxConsecutiveSixSecondShots}。`)
  lines.push('- 本稿是 P2 剪辑计划：不新建 Shot、不切片、不生成图片/视频/音频，不读取模型时长上限。')
  lines.push('- 合并候选必须回到 P1 处理；P2 不静默改写镜头覆盖。')
  lines.push('- 未通过节奏门禁时只报告，不进入生成。')
  lines.push('')
  return lines.join('\n')
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const FUNCTION_COLORS: Record<string, string> = {
  establishing: '#8b9bb4',
  master: '#3f7f6f',
  two_shot: '#5b8fb9',
  ots: '#6f6bb0',
  reverse: '#8a6bb0',
  reaction: '#c07a3e',
  insert: '#b05a5a',
  narration: '#7a7a7a',
}

export function renderEditorialPlanHtml(plan: EditorialPlan, title = 'P2 剪辑时间线预览'): string {
  const total = Math.max(1, plan.metrics.totalDuration)
  const rows = plan.shots.map(shot => {
    const left = shot.startSeconds / total * 100
    const width = Math.max(0.7, shot.durationSeconds / total * 100)
    const color = FUNCTION_COLORS[shot.function] || '#6b7280'
    const flags = shot.flags.filter(flag => ['short', 'single_beat', 'single_line', 'short_reason', 'merge_candidate'].includes(flag))
    return `<div class="row" data-shot="${escapeHtml(shot.shotId)}">
      <div class="label"><strong>${shot.order}. ${escapeHtml(shot.shotId)}</strong><span>${escapeHtml(shot.function)} · ${shot.durationSeconds}s</span></div>
      <div class="track"><div class="bar" style="left:${left.toFixed(3)}%;width:${width.toFixed(3)}%;--bar:${color}" title="${escapeHtml(`${shot.shotId} ${formatTime(shot.startSeconds)}–${formatTime(shot.endSeconds)} ${shot.function}`)}"></div></div>
      <div class="time">${formatTime(shot.startSeconds)}–${formatTime(shot.endSeconds)}</div>
      <div class="detail">${escapeHtml(shot.speakers.join('、') || shot.speaker || '无开口')} · ${escapeHtml(shot.transitionIn)}${flags.length ? ` · ${escapeHtml(flags.join('/'))}` : ''}</div>
    </div>`
  }).join('\n')
  const issueRows = plan.issues.map(item => `<li class="${item.severity}"><code>${escapeHtml(item.ruleId)}</code> ${escapeHtml(item.message)}<div>${escapeHtml(item.evidence)}</div><div class="action">处理：${escapeHtml(item.action)}</div></li>`).join('\n')
  const mergeRows = plan.mergeCandidates.map(candidate => `<li><code>${escapeHtml(candidate.leftShotId)} + ${escapeHtml(candidate.rightShotId)}</code> ${escapeHtml(candidate.reason)} <span>（P1 ${candidate.combinedSourceDuration}s / ${candidate.combinedBeats} Beat）</span></li>`).join('\n')
  const scenes = plan.scenes.map(scene => `<span class="scene-chip">${escapeHtml(scene.label)} ${formatTime(scene.startSeconds)}–${formatTime(scene.endSeconds)}</span>`).join('')
  const ticks = Array.from({ length: 5 }, (_, index) => {
    const seconds = plan.metrics.totalDuration * index / 4
    return `<span>${formatTime(seconds)}</span>`
  }).join('')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; --ink:#1f2933; --muted:#667085; --line:#d8dee8; --bg:#f6f7f9; --panel:#fff; --accent:#3f7f6f; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC",sans-serif; }
  header { padding:28px 32px 16px; background:linear-gradient(135deg,#eef5f1,#f8f4ea); border-bottom:1px solid var(--line); }
  h1 { margin:0 0 6px; font-size:24px; letter-spacing:.02em; }
  .sub { color:var(--muted); }
  main { padding:22px 32px 48px; max-width:1500px; margin:0 auto; }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(140px,1fr)); gap:10px; margin:18px 0 22px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:12px 14px; }
  .card strong { display:block; font-size:20px; margin-top:2px; }
  .card span { color:var(--muted); font-size:12px; }
  .gate.fail { border-left:4px solid #b42318; }
  .gate.pass { border-left:4px solid var(--accent); }
  h2 { margin:26px 0 10px; font-size:18px; }
  .scenes { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px; }
  .scene-chip { background:#e9edf5; color:#344054; border-radius:999px; padding:5px 10px; font-size:12px; }
  .timeline { background:var(--panel); border:1px solid var(--line); border-radius:12px; overflow:hidden; }
  .ruler { display:grid; grid-template-columns:180px 1fr 108px 170px; gap:12px; padding:10px 14px; border-bottom:1px solid var(--line); color:var(--muted); font-size:12px; }
  .ticks { display:flex; justify-content:space-between; font-variant-numeric:tabular-nums; }
  .row { display:grid; grid-template-columns:180px 1fr 108px 170px; gap:12px; align-items:center; padding:9px 14px; border-bottom:1px solid #eef1f5; }
  .row:nth-child(odd) { background:#fbfcfe; }
  .label strong { display:block; font-size:13px; }
  .label span { display:block; color:var(--muted); font-size:11px; }
  .track { position:relative; height:16px; background:#f0f3f8; border-radius:999px; overflow:hidden; }
  .bar { position:absolute; top:2px; bottom:2px; border-radius:999px; background:var(--bar); opacity:.86; min-width:5px; }
  .time { color:var(--muted); font-variant-numeric:tabular-nums; font-size:12px; }
  .detail { color:var(--muted); font-size:11px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .issues, .merge { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:12px 18px; }
  .issues li { margin:10px 0; }
  .issues li.error code { color:#b42318; }
  .issues li.warning code { color:#b54708; }
  .issues .action { color:var(--muted); margin-top:2px; }
  .merge li { margin:8px 0; }
  .merge span { color:var(--muted); }
  footer { color:var(--muted); font-size:12px; margin-top:22px; }
  @media (max-width: 900px) { .ruler, .row { grid-template-columns:120px 1fr 88px; } .detail { display:none; } }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(title)}</h1>
  <div class="sub">无声时间线预览 · 不是 animatic 视频 · P2 不新建 Shot、不切片、不生成</div>
</header>
<main>
  <div class="cards">
    <div class="card gate ${plan.gate.passed ? 'pass' : 'fail'}"><span>节奏门禁</span><strong>${plan.gate.passed ? '通过' : '未通过'}</strong></div>
    <div class="card"><span>镜头 / 时长</span><strong>${plan.metrics.shotCount} / ${plan.metrics.totalDuration}s</strong></div>
    <div class="card"><span>平均 / 中位</span><strong>${plan.metrics.averageDuration}s / ${plan.metrics.medianDuration}s</strong></div>
    <div class="card"><span>6 秒及以下</span><strong>${formatPercent(plan.metrics.sixSecondShare)}</strong></div>
    <div class="card"><span>可避免单 Beat / 单句短镜</span><strong>${formatPercent(plan.metrics.singleBeatAvoidableShare)} / ${formatPercent(plan.metrics.singleLineShortShare)}</strong></div>
  </div>
  <div class="scenes">${scenes}</div>
  <div class="timeline">
    <div class="ruler"><div>Shot</div><div class="ticks">${ticks}</div><div>入出点</div><div>开口 / 转场 / 标记</div></div>
    ${rows}
  </div>
  <h2>节奏门禁问题</h2>
  <ul class="issues">${issueRows || '<li>无</li>'}</ul>
  <h2>合并候选（回 P1 修改）</h2>
  <ul class="merge">${mergeRows || '<li>无</li>'}</ul>
  <footer>策略：6 秒≤${formatPercent(plan.policy.sixSecondMaxShare)} · 单 Beat≤${formatPercent(plan.policy.singleBeatMaxShare)} · 单句短镜≤${formatPercent(plan.policy.singleLineMaxShare)} · 平均≥${plan.policy.minAverageDuration}s · 连续短镜≤${plan.policy.maxConsecutiveSixSecondShots}</footer>
</main>
</body>
</html>`
}
