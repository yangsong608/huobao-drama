/** D1 关键导演镜头 -> P1 ShotPlan 的确定性映射与一致性门禁。 */
import type { DirectorPlanView } from './director-plan.js'
import type { BeatSheet, ShotPlan, ShotPlanShot } from './beat-shot-plan.js'
import { parseDirectorShotHints } from './director-shot-hints.js'
import { sanitizeSeparatedCameraHints, SPATIAL_SEPARATION_FLAG } from './dialogue-spacing.js'
import { normalizeDirectorActionChains } from './director-plan-action-chains.js'
import { parseSceneKey, resolveSceneLabel } from './scene-key.js'

export interface DirectorShotMapping {
  directorShotId: string
  shotId: string
  sceneKey: string
  purpose: string
  reason: string
  fallback: boolean
  coverageSchemaVersion?: 1
  coverageStepIndex?: number
  coverageStepText?: string
  coverageStepBeatIds?: string[]
  coverageStepSourceRefs?: Array<Record<string, unknown> | string>
  coverageStepPairId?: string | null
  coverageStepCutReason?: string | null
  screenLeft?: string | null
  screenRight?: string | null
  axisSide?: string | null
  axisCrossingReason?: string | null
}

export interface DirectorMappingIssue {
  ruleId: string
  severity: 'error' | 'warning'
  shotIds: string[]
  message: string
  evidence: string
  action: string
}

/**
 * D1 关键镜头的 Beat 引用解析结果（方案 4.2）。
 * 旧格式引用（B8/B9）解析成本集 V3 Beat ID 后必须写回 D1，否则每次重算映射都会再报一次。
 */
export interface DirectorBeatRewrite {
  directorShotId: string
  sceneKey: string
  /** D1 当前写的引用 */
  from: string[]
  /** 系统解析出的本集 V3 Beat ID */
  to: string[]
}

export interface DirectorMappingResult {
  mappings: DirectorShotMapping[]
  issues: DirectorMappingIssue[]
  gate: { passed: boolean; errorCount: number; warningCount: number }
  /** D1 旧格式 Beat 引用的解析结果，供调用方写回 D1（方案 4.2）。 */
  beatRewrites: DirectorBeatRewrite[]
}

/**
 * 段级拍摄方案的映射：每个段级镜头必须能在 P1 找到落地镜（按 beatIds 归属），
 * 且 P1 的机位必须与 D1 一致——机位不一致就是「分镜层用默认查表覆盖了导演定稿」，
 * 按设计属于未解决错误，必须阻断而不是在下游提示。
 */
function buildSegmentDirectorMappings(
  shotPlan: ShotPlan,
  directorPlan: DirectorPlanView,
  segmentPlans: any[],
): DirectorMappingResult {
  const issues: DirectorMappingIssue[] = []
  const mappings: DirectorShotMapping[] = []
  const add = (ruleId: string, severity: 'error' | 'warning', shotIds: string[], message: string, evidence: string, action: string) => {
    issues.push({ ruleId, severity, shotIds, message, evidence, action })
  }
  const shotsByBeat = new Map<string, ShotPlanShot[]>()
  for (const shot of shotPlan.shots) {
    for (const beatId of shot.beatIds) {
      const list = shotsByBeat.get(beatId) || []
      list.push(shot)
      shotsByBeat.set(beatId, list)
    }
  }
  const coveredSegments = new Set<string>()
  for (const rawSegment of segmentPlans) {
    const segment = record(rawSegment)
    if (!segment) continue
    const segmentLabel = text(segment.segmentLabel)
    const sceneKey = text(segment.sceneKey)
    coveredSegments.add(segmentLabel)
    const shots = array(segment.shots)
    for (const rawShot of shots) {
      const shot = record(rawShot)
      if (!shot) continue
      const segmentShotId = text(shot.shotId)
      const beatIds = array(shot.beatIds).map(text).filter(Boolean)
      if (!segmentShotId || !beatIds.length) {
        add('D1-MAP-03', 'error', [], `段级镜头缺少 shotId 或 beatIds`, segmentLabel, '补 shotId 与 beatIds')
        continue
      }
      const landed = new Set<ShotPlanShot>()
      for (const beatId of beatIds) for (const shot of shotsByBeat.get(beatId) || []) landed.add(shot)
      if (!landed.size) {
        add('D1-MAP-04', 'error', [], `段级镜头 ${segmentShotId} 的节拍没有落到任何 P1 镜头`,
          beatIds.slice(0, 4).join('、'), '回到 D1/P1 补齐该镜覆盖')
        continue
      }
      const camera = record(shot.camera) || {}
      for (const p1Shot of landed) {
        mappings.push({
          directorShotId: segmentShotId,
          shotId: p1Shot.shotId,
          sceneKey: sceneKey || segmentLabel,
          purpose: text(shot.purpose) || segmentShotId,
          reason: text(shot.cutReason) || '段级方案逐镜继承',
          fallback: false,
          screenLeft: p1Shot.screenLeft,
          screenRight: p1Shot.screenRight,
          axisSide: p1Shot.axisSide,
        })
        // 机位必须原样继承：D1 写了 wide/pull_back，P1 落成 medium/static 就是覆盖定稿。
        const expected = {
          shotSize: text(camera.shotSize),
          angle: text(camera.angle),
          movement: text(camera.movement),
        }
        const actual = {
          shotSize: text(p1Shot.camera?.shotSize),
          angle: text(p1Shot.camera?.angle),
          movement: text(p1Shot.camera?.movement),
        }
        if (expected.shotSize && (expected.shotSize !== actual.shotSize
          || expected.angle !== actual.angle || expected.movement !== actual.movement)) {
          add('D1-MAP-CAMERA', 'error', [p1Shot.shotId],
            `P1 机位与 D1 段级方案不一致：D1=${expected.shotSize}/${expected.angle}/${expected.movement}，P1=${actual.shotSize}/${actual.angle}/${actual.movement}`,
            `${segmentShotId} → ${p1Shot.shotId}`,
            '分镜计划必须原样继承 D1 机位，不得用默认查表覆盖')
        }
      }
    }
  }
  // 段级方案没覆盖到的剧本段：说明 D1 还没做完，下游不得假装完整。
  const missing = shotPlan.scenes.filter(scene => !coveredSegments.has(scene.label)).map(scene => scene.label)
  if (missing.length) {
    add('D1-MAP-SEGMENT', 'error', [], `有 ${missing.length} 个段没有段级拍摄方案`, missing.join('、'),
      '为这些段补 segmentPlans 后再进入分镜计划')
  }
  const errorCount = issues.filter(issue => issue.severity === 'error').length
  const warningCount = issues.filter(issue => issue.severity === 'warning').length
  return {
    mappings,
    issues,
    gate: { passed: errorCount === 0, errorCount, warningCount },
    beatRewrites: [],
  }
}

type AnyRecord = Record<string, any>

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function record(value: unknown): AnyRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AnyRecord : null
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function countGate(issues: DirectorMappingIssue[]) {
  const errorCount = issues.filter(issue => issue.severity === 'error').length
  const warningCount = issues.filter(issue => issue.severity === 'warning').length
  return { passed: errorCount === 0, errorCount, warningCount }
}

/**
 * D0/D1 的 sceneKey 可能是 S1_street_tanghulu，而 V3 BeatSheet 常用 S01。
 * 解析顺序与歧义规则集中在 scene-key.ts；解析失败时保留原键，让下游门禁报错。
 */
export function resolveDirectorSceneKey(
  sceneKey: unknown,
  location: unknown,
  scenes: ShotPlan['scenes'],
  expectedEpisode?: number | null,
): string {
  const raw = text(sceneKey)
  const resolution = resolveSceneLabel(raw, location, scenes, expectedEpisode)
  return resolution.label ?? raw
}

function applySceneDirectorSides(
  shotPlan: ShotPlan,
  directorScenes: any[],
  keyShots: any[],
  sceneKeyMap: Map<string, string>,
): void {
  for (const rawScene of directorScenes) {
    const scene = record(rawScene)
    if (!scene) continue
    const rawKey = text(scene.sceneKey)
    const resolvedKey = sceneKeyMap.get(rawKey) || rawKey
    const sceneShots = shotPlan.shots.filter(shot => shot.sceneLabel === resolvedKey)
    if (!sceneShots.length) continue
    const cast = array(scene.cast).map(text).filter(Boolean)
    const hints = keyShots
      .filter(keyShot => text(record(keyShot)?.sceneKey) === rawKey)
      .map(keyShot => parseDirectorShotHints(keyShot, cast))
      .filter(hint => hint.screenLeft && hint.screenRight)
    if (!hints.length) continue
    const pairs = unique(hints.map(hint => `${hint.screenLeft}|${hint.screenRight}|${hint.axisSide || 'A'}`))
    // 同场关键镜头给出互相矛盾的左右轴时，交给门禁报警，不能静默选一个。
    if (pairs.length !== 1) continue
    const [left, right, axis] = pairs[0].split('|')
    // 场级缺省只适用于主人物对；局部构图与显式矛盾保留给后续门禁。
    if (!cast.includes(left) || !cast.includes(right)) continue
    for (const shot of sceneShots) {
      if (shot.function === 'insert') continue
      if (shot.axisCrossingReason || shot.directorShotIds?.length) continue
      const sourceScene = shotPlan.scenes.find(item => item.label === resolvedKey)
      const inferredDefault = sourceScene?.spaceSource === 'inferred'
        && shot.screenLeft === sourceScene.cast[0] && shot.screenRight === sourceScene.cast[1] && shot.axisSide === 'A'
      if (!inferredDefault && ((shot.screenLeft && shot.screenLeft !== left)
        || (shot.screenRight && shot.screenRight !== right)
        || (shot.axisSide && shot.axisSide !== axis))) continue
      shot.screenLeft = left
      shot.screenRight = right
      shot.axisSide = axis
    }
  }
}

function normalizeText(value: unknown): string {
  return text(value).replace(/[\s，。！？；：、“”‘’（）《》【】…—,.!?;:"'()\[\]]/g, '').toLowerCase()
}

function ngramSet(value: string, size = 3): Set<string> {
  const set = new Set<string>()
  for (let index = 0; index + size <= value.length; index += 1) set.add(value.slice(index, index + size))
  return set
}

function textSimilarity(left: string, right: string): number {
  const a = ngramSet(normalizeText(left))
  const b = ngramSet(normalizeText(right))
  if (!a.size || !b.size) return 0
  let overlap = 0
  for (const gram of a) if (b.has(gram)) overlap += 1
  return overlap / Math.max(1, Math.min(a.size, b.size))
}

const CLAUSE_SPLIT = /[\s，。！？；：、“”‘’（）《》【】…—,.!?;:"'()\[\]\n]+/

/** 旧 D1 引用常以整段原文保存；拆成子句后才能让仍逐字保留的部分单独作证。 */
function evidenceClauses(values: string[], minLength = 6): string[] {
  const clauses = new Set<string>()
  for (const value of values) {
    for (const raw of value.split(CLAUSE_SPLIT)) {
      const clause = normalizeText(raw)
      if (clause.length >= minLength) clauses.add(clause)
    }
  }
  return [...clauses]
}

function isExplicitInsert(shot: AnyRecord): boolean {
  const functionText = [shot.function, shot.shotType, shot.type, shot.coverageType].map(text).join(' ')
  if (/(^|[_\s-])(insert|cutaway)([_\s-]|$)/i.test(functionText) || /插入/.test(functionText)) return true
  const coverage = shot.coverage
  const requiredCoverageText = (value: string) => value.split(/[；;。\n]/)
    .filter(clause => !/(?:可用|可以|可选|建议|必要时|酌情)|\b(?:optional|may|could)\b/i.test(clause))
    .join('；')
  if (typeof coverage === 'string') return /插入|\binsert\b/i.test(requiredCoverageText(coverage))
  const steps = array(record(coverage)?.steps)
  return steps.some(raw => {
    const step = record(raw)
    return step && /插入|\binsert\b/i.test(requiredCoverageText(text(step.text)))
      && /特写|close.?up/i.test(text(step.shotSize || step.text))
  })
}

/**
 * 显式切点：多步 coverage、步骤/镜头自带切点理由或正反打配对，
 * 以及带切分箭头的 coverage 字符串。普通单机位描述仍交给 P1 按时长合并。
 */
function explicitCutReasonOf(shot: AnyRecord): string {
  const direct = text(shot.cutReason || shot.cameraCutReason || shot.reasonForCut)
  if (direct) return direct
  const coverage = record(shot.coverage)
  const steps = array(coverage?.steps)
  const stepReason = steps.map(raw => text(record(raw)?.cutReason)).find(Boolean)
  return stepReason || ''
}

function requiresOwnCut(shot: AnyRecord): boolean {
  if (isExplicitInsert(shot)) return true
  if (explicitCutReasonOf(shot)) return true
  const coverage = record(shot.coverage)
  const steps = array(coverage?.steps)
  if (steps.length > 1) return true
  if (steps.some(raw => text(record(raw)?.pairId))) return true
  if (typeof shot.coverage === 'string' && /(?:→|->|⇒|=>)/.test(shot.coverage)) return true
  return Boolean(text(shot.cutReason || shot.cameraCutReason || shot.reasonForCut))
}

function anchorBeatForShot(
  scene: BeatSheet['scenes'][number],
  shot: AnyRecord,
): string | undefined {
  const beats = scene.beats
  if (!beats.length) return undefined
  const beatIds = new Set(beats.map(beat => beat.beatId))
  const declared = array(shot.beatIds).map(text).find(id => beatIds.has(id))
  if (declared) return declared
  const refs = array(shot.sourceRefs).map(ref => text(record(ref)?.text || ref)).filter(Boolean)
  if (!refs.length) return undefined
  for (const ref of refs) {
    const normalized = normalizeText(ref)
    const matches = beats.filter(beat => beat.kind === 'dialogue' && beat.speaker
      && normalizeText(beat.dialogueText).length >= 2
      && normalized.includes(normalizeText(beat.speaker))
      && normalized.includes(normalizeText(beat.dialogueText)))
    if (matches.length === 1) return matches[0].beatId
  }
  for (const ref of refs) {
    const normalized = normalizeText(ref)
    const exact = beats.filter(beat => normalizeText(beat.text) === normalized || normalizeText(beat.dialogueText) === normalized)
    if (exact.length === 1) return exact[0].beatId
  }
  const scored = beats
    .map(beat => ({ beat, score: Math.max(...refs.map(ref => textSimilarity(ref, `${beat.text} ${beat.dialogueText || ''}`))) }))
    .sort((left, right) => right.score - left.score)
  const [best, second] = scored
  if (!best || best.score < 0.35) return undefined
  // 相似度接近时不猜；宁可让 P1 保持原分组，交给映射门禁人工核对。
  if (second && best.score - second.score < 0.08) return undefined
  return best.beat.beatId
}

export interface DirectorCutPlan {
  /** 普通/显式切点：必须在 P1 前断开。 */
  breakBeforeBeatIds: string[]
  /** 显式插入镜：独立成镜。 */
  insertBeatIds: string[]
  /** 切点理由（beatId → 文本）；短镜门禁据此区分“有意的显式切点”。 */
  reasons: Record<string, string>
}

/** Collect explicit D1 cut directives before P1's duration grouping can merge them. */
export function directorCutPlan(sheet: BeatSheet, director: DirectorPlanView): DirectorCutPlan {
  const plan = record(director.document?.plan) || {}
  const previousCameraByScene = new Map<string, ReturnType<typeof parseDirectorShotHints>>()
  const candidates: Array<{ beatId: string; sceneLabel: string; index: number; insert: boolean; required: boolean; reason: string }> = []
  for (const raw of array(plan.keyShots)) {
    const shot = record(raw)
    if (!shot) continue
    const scene = resolveSceneLabel(
      shot.sceneKey,
      shot.location,
      sheet.scenes,
      director.episode_number ?? null,
    )
    if (!scene.label) continue
    const target = sheet.scenes.find(item => item.label === scene.label)
    if (!target) continue
    const resolved = resolveD1BeatIds(shot, target.label, new Set(target.beats.map(beat => beat.beatId)), sheet, plan)
    const anchor = !resolved.ambiguous.length && resolved.ids.length
      ? target.beats.find(beat => resolved.ids.includes(beat.beatId))?.beatId
      : anchorBeatForShot(target, shot)
    const index = anchor ? target.beats.findIndex(beat => beat.beatId === anchor) : -1
    if (index < 0) continue
    const insert = isExplicitInsert(shot)
    const camera = parseDirectorShotHints(shot, target.cast)
    const previousCamera = previousCameraByScene.get(target.label)
    const changesCamera = Boolean(previousCamera && (['shotSize', 'angle', 'movement'] as const)
      .some(field => camera[field] && previousCamera[field] && camera[field] !== previousCamera[field]))
    previousCameraByScene.set(target.label, camera)
    // 导演给这个关键镜头写了长度，它就是独立镜头：不能用“内容估算≤6秒”把它并进上一镜，
    // 否则 9 个关键镜头会被 P1 合并成 6 个，后续时长与覆盖全部对不上。
    const declaredBoundary = declaredShotSeconds(shot) > 0 && index > 0
    const required = insert || requiresOwnCut(shot) || changesCamera || declaredBoundary
    candidates.push({
      beatId: anchor!,
      sceneLabel: target.label,
      index,
      insert,
      required,
      reason: explicitCutReasonOf(shot) || text(shot.purpose) || text(shot.directorShotId || shot.shotId),
    })
  }
  const breaks = new Set<string>()
  const inserts = new Set<string>()
  const reasons: Record<string, string> = {}
  for (const scene of sheet.scenes) {
    const sceneCandidates = candidates
      .filter(candidate => candidate.sceneLabel === scene.label)
      .sort((left, right) => left.index - right.index)
    let lastBreak = 0
    for (const candidate of sceneCandidates) {
      const segmentSeconds = scene.beats
        .slice(lastBreak, candidate.index)
        .reduce((sum, beat) => sum + beat.estimatedSeconds, 0)
      // 显式 D1 切点/插入必须保留；普通锚点仍遵守 >6 秒的合并规则。
      if (!candidate.required && segmentSeconds <= 6) continue
      if (candidate.insert) inserts.add(candidate.beatId)
      else breaks.add(candidate.beatId)
      if (!reasons[candidate.beatId]) reasons[candidate.beatId] = candidate.reason
      lastBreak = candidate.index
    }
  }
  return {
    breakBeforeBeatIds: [...breaks],
    insertBeatIds: [...inserts],
    reasons,
  }
}

export function directorBeatBoundaries(sheet: BeatSheet, director: DirectorPlanView, insertsOnly = false): string[] {
  const cuts = directorCutPlan(sheet, director)
  return insertsOnly ? cuts.insertBeatIds : cuts.breakBeforeBeatIds
}

/**
 * 动作/VFX 设计常常比 P1 的一句一镜更细：
 * 同一 D1 Beat 上写着“刀剑相抵（中景）+ 火星特写（insert）+ 震退（中全景）+ 反应（中景）”，
 * 而 P1 只按剧本句子切出两镜，映射时多个 D1 关键镜会竞争同一 P1 镜并触发 D1-MAP-13。
 *
 * 这里只在“被动作链覆盖”的单 Beat 关键镜上做最小展开：把缺口对应的 P1 镜按时长拆成若干连续镜，
 * 各自继承对应 D1 关键镜的景别/角度/运镜与 insert 语义。没有动作链的集不受影响。
 */
export function expandActionCoverageShots(shotPlan: ShotPlan, sheet: BeatSheet, director: DirectorPlanView): number {
  const plan = record(director.document?.plan) || {}
  const chains = normalizeDirectorActionChains(plan.actionChains)
  if (!chains.length) return 0
  const covered = new Set(chains.flatMap(chain => chain.coverage.map(item => item.shotRef)).filter(Boolean))
  if (!covered.size) return 0
  const coverageTypeById = new Map<string, string>()
  for (const chain of chains) {
    for (const item of chain.coverage) {
      if (item.shotRef && item.type && !coverageTypeById.has(item.shotRef)) coverageTypeById.set(item.shotRef, item.type)
    }
  }

  const keyShotsForBeat = new Map<string, Array<{ id: string; shot: AnyRecord; coverageType: string }>>()
  for (const raw of array(plan.keyShots)) {
    const shot = record(raw)
    if (!shot) continue
    const id = text(shot.directorShotId || shot.shotId)
    if (!id || !covered.has(id)) continue
    const scene = resolveSceneLabel(shot.sceneKey, shot.location, sheet.scenes, director.episode_number ?? null)
    const target = scene.label ? sheet.scenes.find(item => item.label === scene.label) : undefined
    if (!target) continue
    // D1 的 B04 与 P1 的 beat-S01-1-8 不是同一命名空间，必须先解析成 P1 Beat 身份。
    const resolved = resolveD1BeatIds(shot, target.label, new Set(target.beats.map(beat => beat.beatId)), sheet, plan)
    // 跨 Beat 的镜头不拆，避免影响其它 Beat 的覆盖与时长。
    if (resolved.ids.length !== 1) continue
    const list = keyShotsForBeat.get(resolved.ids[0]) || []
    list.push({ id, shot, coverageType: coverageTypeById.get(id) || '' })
    keyShotsForBeat.set(resolved.ids[0], list)
  }
  if (!keyShotsForBeat.size) return 0

  let expanded = 0
  for (const scene of shotPlan.scenes) {
    let changed = false
    for (const [beatId, entries] of keyShotsForBeat) {
      const owning = scene.shots.filter(shot => shot.beatIds.includes(beatId))
      if (!owning.length || entries.length <= owning.length) continue
      const target = [...owning].sort((left, right) => right.durationIntent - left.durationIntent)[0]
      if (target.beatIds.length !== 1) continue
      const parts = entries.length - owning.length + 1
      const total = Number(target.durationIntent) || 1
      if (total < parts) continue
      const index = scene.shots.findIndex(shot => shot.shotId === target.shotId)
      if (index < 0) continue
      const cameraByShot = new Map<string, ReturnType<typeof parseDirectorShotHints>>()
      for (const entry of entries) cameraByShot.set(entry.id, parseDirectorShotHints(entry.shot, scene.cast))
      // 拆分后每个关键镜是独立主体：特写反应镜不能继续继承主动作的 castOnScreen，
      // 否则“黑衣人被震退”的镜头会被写成沈砚的特写。
      const focusByShot = new Map<string, string | null>()
      for (const entry of entries) {
        const hints = cameraByShot.get(entry.id)
        const purpose = text(entry.shot.purpose ?? entry.shot.coverage)
        const declaredCast = array(entry.shot.performanceCast ?? entry.shot.cast ?? entry.shot.participants)
          .map(text)
          .filter(name => scene.cast.includes(name))
        const namedInPurpose = scene.cast.filter(name => purpose.includes(name))
        const focus = declaredCast.length === 1
          ? declaredCast[0]
          : namedInPurpose.length === 1
            ? namedInPurpose[0]
            : null
        focusByShot.set(entry.id, hints?.shotSize === 'close_up' ? focus : null)
      }
      const clones: ShotPlanShot[] = []
      let assigned = 0
      for (let part = 0; part < parts; part += 1) {
        const entry = entries[Math.min(part + (entries.length - parts), entries.length - 1)]
        const hints = cameraByShot.get(entry.id) || ({} as ReturnType<typeof parseDirectorShotHints>)
        const clone: ShotPlanShot = structuredClone(target)
        clone.shotId = `${target.shotId}~${part + 1}`
        clone.camera = {
          shotSize: (hints.shotSize as ShotPlanShot['camera']['shotSize']) || target.camera.shotSize,
          angle: (hints.angle as ShotPlanShot['camera']['angle']) || target.camera.angle,
          movement: (hints.movement as ShotPlanShot['camera']['movement']) || target.camera.movement,
        }
        const insert = isExplicitInsert(entry.shot) || entry.coverageType === 'insert'
        if (insert) {
          clone.function = 'insert'
          clone.subject = text(entry.shot.purpose).slice(0, 40) || target.subject
          clone.blockingStart = text(entry.shot.purpose) || target.blockingStart
          clone.blockingEnd = text(entry.shot.purpose) || target.blockingEnd
        } else {
          const focus = focusByShot.get(entry.id)
          if (focus) {
            clone.subject = focus
            clone.castOnScreen = [focus]
            clone.castOffScreen = scene.cast.filter(name => name !== focus)
            if (entry.coverageType === 'reaction' && hints.shotSize === 'close_up') clone.function = 'reaction'
          }
        }
        clone.directorShotIds = [entry.id]
        clone.flags = [...target.flags.filter(flag => flag !== 'scene_opening'), 'action_coverage_split']
        clone.reason = `${target.reason}｜按 D1 ${entry.id} 拆分`
        if (part > 0) {
          clone.requiredCutStart = true
          clone.requiredCutReason = `D1 动作/特效关键镜 ${entry.id} 的独立切点`
        }
        if (part < parts - 1) clone.requiredCutEnd = true
        if (part === parts - 1) clone.durationIntent = Math.round((total - assigned) * 10) / 10
        else {
          clone.durationIntent = Math.round((total / parts) * 10) / 10
          assigned = Math.round((assigned + clone.durationIntent) * 10) / 10
        }
        clones.push(clone)
      }
      scene.shots.splice(index, 1, ...clones)
      expanded += clones.length - 1
      changed = true
    }
    if (changed) {
      scene.shots.forEach((shot, index) => { shot.shotId = `${scene.label}-${String(index + 1).padStart(2, '0')}` })
    }
  }
  if (!expanded) return 0
  shotPlan.shots = shotPlan.scenes.flatMap(scene => scene.shots)
  shotPlan.totalDurationIntent = Math.round(shotPlan.shots.reduce((sum, shot) => sum + (Number(shot.durationIntent) || 0), 0) * 10) / 10
  shotPlan.averageDuration = shotPlan.shots.length
    ? Math.round((shotPlan.totalDurationIntent / shotPlan.shots.length) * 10) / 10
    : 0
  return expanded
}

function keyShotEvidenceText(keyShot: AnyRecord, keyBeat?: AnyRecord): string {
  // keyBeat.text 曾被历史修复写成“场次结果”而与本 Beat 无关，
  // 不能混入相似度证据；description 与逐字 sourceRefs 才是可信内容。
  return [
    text(keyShot.purpose),
    text(keyShot.blocking),
    ...array(keyShot.sourceRefs).map((ref: any) => text(record(ref)?.text || ref)),
    text(keyBeat?.description),
    ...array(keyBeat?.sourceRefs).map((ref: any) => text(record(ref)?.text || ref)),
  ].filter(Boolean).join('；')
}

interface BeatResolution {
  /** 显式命中当前 V3 Beat 的 ID；这些身份优先于任何名称/相似度。 */
  explicit: string[]
  /** 参与映射的全部 Beat（显式 + 唯一可证的旧文本解析）。 */
  ids: string[]
  ambiguous: Array<{ ref: string; candidates: string[] }>
  unresolved: string[]
  /** 看起来是 V3 Beat ID 但不在本场 P1 中：必须报错，不能退回文本相似度。 */
  missingExplicit: string[]
}

function resolveD1BeatIds(
  keyShot: AnyRecord,
  sceneKey: string,
  sceneV3BeatIds: Set<string>,
  sheet: BeatSheet | null,
  plan: AnyRecord,
): BeatResolution {
  const rawIds = array(keyShot.beatIds).map(text).filter(Boolean)
  if (!rawIds.length) return { explicit: [], ids: [], ambiguous: [], unresolved: [], missingExplicit: [] }
  const explicit = unique(rawIds.filter(id => sceneV3BeatIds.has(id)))
  const missingExplicit = unique(rawIds.filter(id => /^beat-/i.test(id) && !sceneV3BeatIds.has(id)))
  if (explicit.length) {
    // 显式身份已给出：不再用无关文本去补齐或替换。
    return { explicit, ids: explicit, ambiguous: [], unresolved: [], missingExplicit }
  }
  if (missingExplicit.length) {
    // 显式写了 V3 Beat ID 却不存在：明确失败，禁止借文本相似度改绑。
    return { explicit: [], ids: [], ambiguous: [], unresolved: [], missingExplicit }
  }
  if (!sheet) return { explicit: [], ids: [], ambiguous: [], unresolved: rawIds, missingExplicit: [] }
  const sceneBeats = sheet.beats.filter(beat => sceneV3BeatIds.has(beat.beatId))
  const keyBeats = array(plan.keyBeats)
  const keyBeatById = new Map<string, AnyRecord>()
  for (const raw of keyBeats) {
    const beat = record(raw)
    const id = text(beat?.beatId || beat?.id)
    if (beat && id) keyBeatById.set(id, beat)
  }
  const ids: string[] = []
  const ambiguous: Array<{ ref: string; candidates: string[] }> = []
  const unresolved: string[] = []
  for (const rawId of rawIds) {
    const inherited = keyBeatById.get(rawId)
    // D1 的 keyBeat 与 keyShot 都可能是逐字来源；两者都要参与证明。
    const sourceRefs = [
      ...array(inherited?.sourceRefs),
      ...array(keyShot.sourceRefs),
    ]
    const proven = new Set<string>()
    const ambiguousCandidates = new Set<string>()
    for (const ref of sourceRefs) {
      const normalized = normalizeText(text(record(ref)?.text || ref))
      const dialogueHits = sceneBeats.filter(beat => {
        const dialogue = normalizeText(beat.dialogueText)
        const speaker = normalizeText(beat.speaker)
        return beat.kind === 'dialogue' && dialogue.length >= 2 && speaker
          && normalized.includes(speaker) && normalized.includes(dialogue)
      })
      for (const hit of dialogueHits) {
        const duplicates = sceneBeats.filter(beat => beat.kind === 'dialogue'
          && beat.speaker === hit.speaker && normalizeText(beat.dialogueText) === normalizeText(hit.dialogueText))
        if (duplicates.length === 1) proven.add(hit.beatId)
        else for (const duplicate of duplicates) ambiguousCandidates.add(duplicate.beatId)
      }
    }
    for (const clause of evidenceClauses(sourceRefs.map((ref: any) => text(record(ref)?.text || ref)))) {
      const hits = sceneBeats.filter(beat => {
        const content = normalizeText(beat.dialogueText || beat.text)
        return content.length >= 8 && (content.includes(clause) || clause.includes(content))
      })
      if (!hits.length) continue
      const byContent = new Map<string, string[]>()
      for (const beat of hits) {
        const content = normalizeText(beat.dialogueText || beat.text)
        byContent.set(content, [...(byContent.get(content) || []), beat.beatId])
      }
      // 同一逐字子句命中多段不同内容、或同一内容有多个 Beat，
      // 都是“重复/非唯一证据”，不能据此单独定 Beat。
      if (byContent.size > 1 || [...byContent.values()].some(list => list.length > 1)) {
        for (const beat of hits) ambiguousCandidates.add(beat.beatId)
        continue
      }
      proven.add([...byContent.values()][0][0])
    }
    if (!proven.size && !ambiguousCandidates.size) {
      const fragments = new Set(sourceRefs.flatMap((ref: any) =>
        [...ngramSet(normalizeText(text(record(ref)?.text || ref)), 8)]))
      for (const fragment of fragments) {
        const hits = sceneBeats.filter(beat => normalizeText(beat.text).includes(fragment))
        if (hits.length === 1) proven.add(hits[0].beatId)
      }
    }
    if (ambiguousCandidates.size) {
      ambiguous.push({ ref: rawId, candidates: [...ambiguousCandidates] })
      continue
    }
    if (proven.size) {
      // 多个不同逐字子句证明不同 Beat 是合法多 Beat（一个关键镜头可跨多拍）。
      ids.push(...proven)
      continue
    }
    const evidence = keyShotEvidenceText(keyShot, keyBeatById.get(rawId))
    if (!evidence) { unresolved.push(rawId); continue }
    const scored = sceneBeats.map(beat => ({
      beat,
      score: textSimilarity(evidence, `${beat.text} ${beat.dialogueText}`),
    })).sort((left, right) => right.score - left.score)
    const best = scored[0]
    const second = scored[1]
    if (!best || best.score < 0.18) { unresolved.push(rawId); continue }
    // 近似候选或同分时不猜；回 D1 补 V3 Beat ID 或唯一来源。
    const tied = scored.filter(item => Math.abs(item.score - best.score) <= 1e-9)
    if (tied.length > 1 || (second && best.score - second.score < 0.08)) {
      ambiguous.push({
        ref: rawId,
        candidates: (tied.length > 1 ? tied : [best, second]).filter(Boolean).map(item => item!.beat.beatId),
      })
      continue
    }
    ids.push(best.beat.beatId)
  }
  return { explicit: [], ids: unique(ids), ambiguous, unresolved, missingExplicit: [] }
}

function keyBeatForId(plan: AnyRecord, keyShot: AnyRecord): AnyRecord | undefined {
  const ids = array(keyShot.beatIds).map(text).filter(Boolean)
  return array(plan.keyBeats)
    .map(raw => record(raw))
    .find(beat => beat && ids.includes(text(beat.beatId || beat.id))) || undefined
}

const DECLARED_SECONDS_KEYS = ['durationSec', 'durationSeconds', 'duration_seconds', 'duration_sec', 'durationIntent', 'duration'] as const

/**
 * D1 关键镜头声明的镜头长度（秒）。
 *
 * 导演方案里的 duration 是**节奏决定**：一个 9 秒的关键镜头被 P1 按台词字数
 * 压成 4 秒，等于把导演的停顿、反应和动作过程剪掉。P1 只在导演没有声明时
 * 才用内容估算兜底。
 */
export function declaredShotSeconds(keyShot: unknown): number {
  const shot = keyShot && typeof keyShot === 'object' ? keyShot as Record<string, unknown> : {}
  for (const key of DECLARED_SECONDS_KEYS) {
    const value = Number(shot[key])
    if (Number.isFinite(value) && value > 0) return value
  }
  return 0
}

/** pending 里改过 durationIntent 之后，计划总时长/均值和标志位必须同步重算。 */
export function recalculatePlanDurations(plan: ShotPlan): void {
  let total = 0
  for (const shot of plan.shots) {
    const duration = Math.round(Math.max(0.5, Number(shot.durationIntent) || 0) * 10) / 10
    shot.durationIntent = duration
    total += duration
    const flags = shot.flags.filter(flag => flag !== 'very_short_intent' && flag !== 'exceeds_likely_model_cap')
    if (duration < 2) flags.push('very_short_intent')
    if (duration > 15) flags.push('exceeds_likely_model_cap')
    shot.flags = flags
  }
  plan.totalDurationIntent = Math.round(total * 10) / 10
  plan.averageDuration = plan.shots.length ? Math.round((total / plan.shots.length) * 10) / 10 : 0
}

function applyHint(
  shot: ShotPlanShot,
  keyShot: AnyRecord,
  cast: string[],
  mapping: DirectorShotMapping,
  step?: ReturnType<typeof parseDirectorShotHints>['steps'][number],
): void {  shot.directorShotIds = unique([...(shot.directorShotIds || []), mapping.directorShotId])
  const purpose = text(keyShot.purpose)
  if (purpose) shot.coverageReason = [shot.coverageReason, purpose].filter(Boolean).join('；')
  const performanceCast = array(keyShot.performanceCast).map(text).filter(Boolean)
  if (performanceCast.length) shot.performanceCast = unique([...(shot.performanceCast || []), ...performanceCast])
  const vfxCueIds = array(keyShot.vfxCueIds).map(text).filter(Boolean)
  if (vfxCueIds.length) shot.vfxCueIds = unique([...(shot.vfxCueIds || []), ...vfxCueIds])
  const hints = parseDirectorShotHints(keyShot, cast)
  // 隔空镜的机位由原文距离事实锁定为后拉全景：D1 即使把 coverage 写成过肩/推近，
  // 也不允许把机位改回去（否则远处的人又被当成近景前景肩，与原文冲突）。
  const locked = shot.flags.includes(SPATIAL_SEPARATION_FLAG)
  if (step) {
    const camera = sanitizeSeparatedCameraHints(locked, step)
    if (camera.shotSize) shot.camera.shotSize = camera.shotSize
    if (camera.angle) shot.camera.angle = camera.angle
    if (camera.movement) shot.camera.movement = camera.movement
    shot.coverageReason = [shot.coverageReason, `coverage ${step.index + 1}: ${step.text}`].filter(Boolean).join('；')
  } else {
    const camera = sanitizeSeparatedCameraHints(locked, hints)
    if (camera.shotSize) shot.camera.shotSize = camera.shotSize
    if (camera.angle) shot.camera.angle = camera.angle
    if (camera.movement) shot.camera.movement = camera.movement
  }
  if (hints.screenLeft && hints.screenRight
    && cast.includes(hints.screenLeft) && cast.includes(hints.screenRight)
    && shot.function !== 'insert') {
    shot.screenLeft = hints.screenLeft
    shot.screenRight = hints.screenRight
    shot.axisSide = hints.axisSide || 'A'
    // 左右位是“两人同框时谁站哪边”的轴线约定，不是“这一镜两人都在场”。
    // 把轴线两侧直接塞进 castOnScreen，会让单人镜/空镜凭空空降一个人（首帧多一人）。
  }
  // 隔空镜不允许设前景肩（远处的人不能当近景肩），也不允许把任一方踢成画外把距离藏掉。
  if (!locked && hints.foregroundShoulder) shot.foregroundShoulder = hints.foregroundShoulder
  // D1 明确把某人写在画外时，画内合同必须减人；否则首帧会按 castOnScreen 多生成一个人。
  if (!locked && hints.castOffScreen.length) {
    shot.castOnScreen = shot.castOnScreen.filter(name => !hints.castOffScreen.includes(name))
    shot.castOffScreen = unique([...shot.castOffScreen, ...hints.castOffScreen])
  }
}

/** 只比较设计明确指定的事实，P1 推断/缺省不算另一份设计的约束。 */
function assignmentFacts(keyShot: AnyRecord, cast: string[], step?: ReturnType<typeof parseDirectorShotHints>['steps'][number]): Record<string, string> {
  const hints = parseDirectorShotHints(keyShot, cast)
  const camera = step || hints
  const hasStepSides = Boolean(step?.screenLeft && step?.screenRight)
  const left = hasStepSides ? step?.screenLeft : hints.screenLeft
  const right = hasStepSides ? step?.screenRight : hints.screenRight
  const values: Record<string, string | null | undefined> = {
    shotSize: camera.shotSize, angle: camera.angle, movement: camera.movement,
    screenLeft: left, screenRight: right,
    axisSide: left && right ? (hasStepSides ? step?.axisSide : hints.axisSide) || 'A' : null,
    foregroundShoulder: hints.foregroundShoulder,
    axisCrossingReason: step?.axisCrossingReason,
    pairId: step?.pairId, cutReason: step?.cutReason,
  }
  const beatIds = step?.beatIds.length ? step.beatIds : array(keyShot.beatIds).map(text).filter(Boolean)
  if (beatIds.length) values.beatIds = JSON.stringify(unique(beatIds).sort())
  for (const field of ['performanceCast', 'vfxCueIds']) {
    const ids = unique(array(keyShot[field]).map(text)).sort()
    if (ids.length) values[field] = JSON.stringify(ids)
  }
  return Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1])))
}

interface ShotAssignment {
  ref: string
  facts: Record<string, string>
  beatIds?: string[]
}

/**
 * 多步 coverage 不能只看“离最佳镜最近”就机械向后铺满：
 * 优先选择与已证 Beat/步骤 Beat 对齐、且不抢占其它 D1 设计（Beat 身份互斥）的窗口。
 * 若所有窗口都会重叠，仍返回证据首镜让 D1-MAP-13 继续报告真实冲突。
 */
function chooseCoverageStart(
  sceneShots: ShotPlanShot[],
  preferred: number,
  steps: ReturnType<typeof parseDirectorShotHints>['steps'],
  beatIds: Set<string>,
  assignments: Map<string, ShotAssignment[]>,
  directorShotId: string,
): number {
  const length = steps.length
  if (length <= 1) return Math.max(0, Math.min(preferred, Math.max(0, sceneShots.length - 1)))
  const maxStart = sceneShots.length - length
  if (maxStart < 0) return 0
  const preferredStart = Math.max(0, Math.min(preferred, maxStart))
  let bestStart = preferredStart
  let bestScore = Number.NEGATIVE_INFINITY
  for (let start = 0; start <= maxStart; start += 1) {
    const window = sceneShots.slice(start, start + length)
    let score = -Math.abs(start - preferredStart) * 0.01
    let identityConflicts = 0
    for (const shot of window) {
      const shotBeats = new Set(shot.beatIds)
      if ([...shotBeats].some(id => beatIds.has(id))) score += 3
      for (const previous of assignments.get(shot.shotId) || []) {
        if (previous.ref.startsWith(`${directorShotId}/`)) continue
        const previousBeats = previous.beatIds || []
        if (!previousBeats.length || !beatIds.size) continue
        if (!previousBeats.some(id => beatIds.has(id))) identityConflicts += 1
      }
    }
    steps.forEach((step, index) => {
      if (!step.beatIds.length) return
      const targetBeats = new Set(window[index]?.beatIds || [])
      score += step.beatIds.some(id => targetBeats.has(id)) ? 6 : -4
    })
    score -= identityConflicts * 20
    if (score > bestScore + 1e-9) {
      bestScore = score
      bestStart = start
    }
  }
  return bestStart
}

export function buildDirectorShotMappings(
  shotPlan: ShotPlan,
  directorPlan: DirectorPlanView,
  sheet?: BeatSheet | null,
): DirectorMappingResult {
  const segmentPlan = record(directorPlan.document?.plan)?.segmentPlans
  // D1 带段级拍摄方案时，映射按「段级镜头 → P1 镜头」建立，
  // 不再要求 keyShots（旧口径会让 D1 镜头数被 D0 关键镜头数锁死）。
  if (Array.isArray(segmentPlan) && segmentPlan.length) {
    return buildSegmentDirectorMappings(shotPlan, directorPlan, segmentPlan)
  }
  const issues: DirectorMappingIssue[] = []
  const add = (ruleId: string, severity: 'error' | 'warning', shotIds: string[], message: string, evidence: string, action: string) => {
    issues.push({ ruleId, severity, shotIds, message, evidence, action })
  }
  const plan = record(directorPlan.document?.plan) || {}
  const keyShots = array(plan.keyShots)
  const directorScenes = array(plan.scenes)
  const mappings: DirectorShotMapping[] = []
  const assignments = new Map<string, ShotAssignment[]>()
  /**
   * 门禁失败时仍需让无冲突镜头拿到导演机位（修复方案阶段 0.1）。
   * 每个延迟应用携带它归属的 D1 关键镜头与目标 P1 镜头：issues 的 shotIds
   * 有的写 D1 ID（D1-MAP-17/18/19），有的写 P1 shotId（D1-MAP-13/05），
   * 两者都要能命中，才能只跳过真正出错的镜头。
   */
  const pending: Array<{ directorShotId: string; shotId: string; apply: () => void }> = []
  // D1 旧格式 Beat 引用的解析结果：供调用方写回 D1，避免每次重算都再报 D1-MAP-17（方案 4.2）。
  const beatRewrites: DirectorBeatRewrite[] = []

  if (!keyShots.length) {
    add('D1-MAP-01', 'error', [], 'D1 没有关键导演镜头，不能接 P1', 'keyShots', '回到 D1 补关键镜头并重新批准')
  }
  const shotsByScene = new Map<string, ShotPlanShot[]>()
  for (const shot of shotPlan.shots) {
    const list = shotsByScene.get(shot.sceneLabel) || []
    list.push(shot)
    shotsByScene.set(shot.sceneLabel, list)
  }
  const sceneKeyMap = new Map<string, string>()
  for (const scene of directorScenes) {
    const item = record(scene)
    const rawKey = text(item?.sceneKey)
    if (!rawKey) continue
    const resolution = resolveSceneLabel(rawKey, item?.location, shotPlan.scenes, directorPlan.episode_number ?? null)
    const resolved = resolution.label ?? rawKey
    sceneKeyMap.set(rawKey, resolved)
    if (resolution.reason === 'ambiguous') {
      add(
        'D1-MAP-15',
        'error',
        [],
        `D1 场次 ${rawKey} 同时匹配多个 P1 场次`,
        resolution.candidates.join(', '),
        '给 D1/P1 场次键补上明确的 EP 集号或调整场次编号，禁止静默取第一个',
      )
    } else if (resolution.reason === 'episode_mismatch') {
      add(
        'D1-MAP-16',
        'error',
        [],
        `D1 场次 ${rawKey} 属于第 ${parseSceneKey(rawKey).episode ?? '?'} 集，不在当前计划第 ${directorPlan.episode_number ?? '?'} 集`,
        resolution.candidates.join(', ') || rawKey,
        '修正 D1 场次键，禁止把其他集的同序号场次落到本集',
      )
    }
    if (!(shotsByScene.get(resolved) || []).length) {
      add('D1-MAP-02', 'error', [], `D1 场次 ${rawKey} 没有 P1 镜头`, rawKey, '回到 D1/P1 补齐场次')
    }
  }

  for (const rawShot of keyShots) {
    const keyShot = record(rawShot)
    if (!keyShot) continue
    const directorShotId = text(keyShot.directorShotId || keyShot.shotId)
    const rawSceneKey = text(keyShot.sceneKey)
    const sceneKey = sceneKeyMap.get(rawSceneKey) || rawSceneKey
    const purpose = text(keyShot.purpose) || directorShotId
    if (!directorShotId) {
      add('D1-MAP-03', 'error', [], 'D1 关键镜头缺少 directorShotId', '-', '补稳定 ID')
      continue
    }
    const sceneShots = shotsByScene.get(sceneKey) || []
    if (!sceneShots.length) {
      add('D1-MAP-04', 'error', [], `D1 关键镜头 ${directorShotId} 的场次 ${rawSceneKey || '未定'} 没有 P1 镜头`, directorShotId, '补 P1 场次或修 D1')
      continue
    }
    const sceneBeatIds = new Set(sceneShots.flatMap(shot => shot.beatIds))
    const beatResolution = resolveD1BeatIds(keyShot, sceneKey, sceneBeatIds, sheet || null, plan)
    const rawBeatRefs = array(keyShot.beatIds).map(text).filter(Boolean)
    if (rawBeatRefs.length && beatResolution.ids.length
      && rawBeatRefs.some((id, index) => id !== beatResolution.ids[index])) {
      beatRewrites.push({
        directorShotId,
        sceneKey,
        from: rawBeatRefs,
        to: [...beatResolution.ids],
      })
    }
    for (const item of beatResolution.ambiguous) {
      // 旧格式 Beat 引用（B8/B9）来自 D0→D1 迁移，是系统自己造的历史数据问题，
      // 不能让用户去改 approved D1。降级为 warning 并留痕；映射 fallback 会按
      // 文本/锚点确定性落镜（D1-MAP-05），不静默丢弃。显式 V3 Beat ID 的歧义仍是 error。
      const legacyRef = /^B\d+$/i.test(item.ref)
      add(
        'D1-MAP-17',
        legacyRef ? 'warning' : 'error',
        [directorShotId],
        `D1 关键镜头 ${directorShotId} 的${legacyRef ? '旧格式 ' : ''}Beat 引用 ${item.ref} 无法唯一对应 P1 Beat${legacyRef ? '（系统迁移遗留，已按确定性回退落镜）' : ''}`,
        item.candidates.join(', ') || item.ref,
        legacyRef
          ? '系统已按逐字证据/文本相似度回退落镜并记录；新生成的 D1 会直接使用本集 V3 Beat ID'
          : '在 D1 中直接写本集 V3 Beat ID，或补唯一逐字 sourceRefs；禁止按相似度取第一个',
      )
    }
    if (beatResolution.unresolved.length) {
      add(
        'D1-MAP-18',
        'error',
        [directorShotId],
        `D1 关键镜头 ${directorShotId} 的 Beat 引用没有任何可用证据`,
        beatResolution.unresolved.join(', '),
        '补 V3 Beat ID 或逐字 sourceRefs；不得静默落镜',
      )
    }
    for (const missingId of beatResolution.missingExplicit) {
      add(
        'D1-MAP-19',
        'error',
        [directorShotId],
        `D1 关键镜头 ${directorShotId} 的显式 Beat 身份 ${missingId} 不存在于本场 P1`,
        missingId,
        '回到 P1 覆盖该 Beat，或修正 D1 的 V3 Beat ID；不得退回文本相似度改绑',
      )
    }
    if (beatResolution.missingExplicit.length && !beatResolution.explicit.length) continue
    const beatIds = new Set(beatResolution.ids)
    const explicitBeatIds = new Set(beatResolution.explicit)
    const keyBeatRefs = array(keyShot.beatIds)
      .map((id: unknown) => keyBeatForId(plan, { beatIds: [id] }))
      .flatMap((beat: AnyRecord | undefined) => array(beat?.sourceRefs))
    const declaredBeatIds = new Set(array(plan.keyBeats)
      .map((rawBeat: unknown) => record(rawBeat))
      .map((beat: AnyRecord | null) => text(beat?.beatId || beat?.id))
      .filter(Boolean))
    const declaredSourceRefs = [...array(keyShot.sourceRefs), ...keyBeatRefs]
    const sourceRefKey = (ref: unknown): string => {
      const item = record(ref)
      return text(item?.id || item?.sourceId || item?.text || ref)
    }
    const declaredSourceRefKeys = new Set(declaredSourceRefs.map(sourceRefKey).filter(Boolean))
    const evidence = keyShotEvidenceText(keyShot, keyBeatForId(plan, keyShot))
    const directorScene = record(directorScenes.find(scene => text(record(scene)?.sceneKey) === rawSceneKey))
    const sceneCast = array(directorScene?.cast).map(text).filter(Boolean)
    const hints = parseDirectorShotHints(keyShot, sceneCast)
    const anchor = sheet ? directorBeatBoundaries(sheet, { ...directorPlan, document: { ...directorPlan.document, plan: { ...plan, keyShots: [keyShot] } } } as DirectorPlanView)[0] : undefined
    const explicitTargets = explicitBeatIds.size
      ? sceneShots.filter(shot => shot.beatIds.some(id => explicitBeatIds.has(id)))
      : null
    if (explicitTargets && !explicitTargets.length) {
      add(
        'D1-MAP-19',
        'error',
        [directorShotId],
        `D1 关键镜头 ${directorShotId} 的显式 Beat 身份没有对应 P1 镜头`,
        [...explicitBeatIds].join(', '),
        '回到 P1 覆盖该 Beat，或修正 D1 的 V3 Beat ID；不得改用无关文本相似镜头',
      )
      continue
    }
    const scored = (explicitTargets || sceneShots).map(shot => {
      const beatScore = [...shot.beatIds].filter(id => beatIds.has(id)).length
      const textScore = textSimilarity(evidence, `${shot.sourceExcerpt} ${shot.reason} ${shot.subject || ''}`)
      const firstStep = hints.steps[0]
      const firstInScene = sceneShots[0]?.shotId === shot.shotId
      const functionScore = (firstStep?.shotSize === 'wide' && firstInScene)
        || (hints.angle === 'over_shoulder' && shot.function === 'ots')
        || (firstStep?.shotSize === 'close_up' && shot.function === 'insert')
        ? 1
        : 0
      const firstCoverageScore = firstStep?.shotSize === 'wide' && firstInScene ? 1 : 0
      // 动作/特效展开时已经给每个 P1 镜头写入了它对应的 D1 关键镜，
      // 这是确定性绑定，必须压过文本相似度，避免两个关键镜抢同一镜。
      const preassignedScore = (shot.directorShotIds || []).includes(directorShotId) ? 100 : 0
      return {
        shot,
        beatScore,
        textScore,
        score: preassignedScore + beatScore * 4 + textScore * 10 + functionScore * 2 + firstCoverageScore * 3 + (anchor && shot.beatIds.includes(anchor) ? 30 : !anchor && !beatIds.size && firstStep?.shotSize === 'wide' && firstInScene ? 30 : 0),
      }
    }).sort((left, right) => right.score - left.score || right.beatScore - left.beatScore)
    const best = scored[0]
    if (!best) continue
    const fallback = best.beatScore === 0
    const anchored = Boolean(anchor && best.shot.beatIds.includes(anchor))
    const textual = best.textScore >= 0.35
    const evidenceful = !fallback || anchored || textual
    const coverageSteps = hints.steps
    const startIndex = sceneShots.findIndex(shot => shot.shotId === best.shot.shotId)
    const sequenceStart = chooseCoverageStart(sceneShots, startIndex, coverageSteps, beatIds, assignments, directorShotId)
    const targets = coverageSteps.length > 1
      ? sceneShots.slice(sequenceStart, sequenceStart + coverageSteps.length)
      : [best.shot]
    if (coverageSteps.length > 1 && targets.length !== coverageSteps.length) {
      add(
        'D1-MAP-07',
        'error',
        [best.shot.shotId],
        `D1 关键镜头 ${directorShotId} 有 ${coverageSteps.length} 个 coverage 步骤，但本场只有 ${targets.length} 个可用的连续 P1 镜头`,
        coverageSteps.map(step => step.text).join(' → '),
        '补足该 Beat 的 P1 镜头，或将 coverage 拆成多个有独立 Beat 引用的 D1 关键镜头',
      )
      continue
    }
    const steps = coverageSteps.length > 1
      ? coverageSteps
      : [coverageSteps[0] || null]
    for (const step of coverageSteps) {
      const unknownBeatIds = step.beatIds.filter(id => !sceneBeatIds.has(id) && !declaredBeatIds.has(id))
      if (unknownBeatIds.length) {
        add('D1-MAP-08', 'error', [], `D1 关键镜头 ${directorShotId} 第 ${step.index + 1} 步引用了场次外 Beat`, unknownBeatIds.join(', '), '修正逐步 beatIds，确保引用当前场次的 D1/P1 Beat')
      }
      if (step.sourceRefs.some(ref => typeof ref === 'object' && !text(ref.id || ref.sourceId || ref.text))) {
        add('D1-MAP-09', 'error', [], `D1 关键镜头 ${directorShotId} 第 ${step.index + 1} 步包含无法识别的 sourceRef`, step.text, '为每条来源引用提供 id、sourceId 或 text')
      }
      const unlinkedSourceRefs = step.sourceRefs.map(sourceRefKey).filter(ref => ref && !declaredSourceRefKeys.has(ref))
      if (unlinkedSourceRefs.length) {
        add('D1-MAP-10', 'error', [], `D1 关键镜头 ${directorShotId} 第 ${step.index + 1} 步引用了未声明的来源`, unlinkedSourceRefs.join(', '), '将逐步 sourceRefs 与该关键镜头或其 Beat 的 sourceRefs 对齐')
      }
    }
    for (let index = 0; index < targets.length; index += 1) {
      const target = targets[index]
      const step = steps[index] || undefined
      if (step?.beatIds.length && target.beatIds.length) {
        const targetBeats = new Set(target.beatIds)
        if (!step.beatIds.some(id => targetBeats.has(id))) {
          add(
            'D1-MAP-14',
            'error',
            [target.shotId],
            `D1 关键镜头 ${directorShotId} 第 ${(step.index ?? index) + 1} 步的 Beat 与目标 P1 镜头不匹配`,
            `${directorShotId}/step-${step.index + 1}: ${step.beatIds.join(',')} ↔ ${target.shotId}: ${target.beatIds.join(',')}`,
            '将该步骤重新分配到包含对应 Beat 的连续 P1 镜头，或回 P1 补镜后重新规划；不要把不同 Beat 的镜头机械串联',
          )
        }
      }
      const mapping: DirectorShotMapping = {
        directorShotId,
        shotId: target.shotId,
        sceneKey,
        purpose,
        reason: coverageSteps.length > 1
          ? `coverage ${index + 1}/${coverageSteps.length}: ${step?.text || ''}`
          : fallback
            ? `同场无 Beat 交集，按文本/覆盖相似度落到 ${target.shotId}`
            : `同场且 ${best.beatScore} 个 Beat 交集`,
        fallback,
        ...(step ? {
          coverageSchemaVersion: step.schemaVersion,
          coverageStepIndex: step.index,
          coverageStepText: step.text,
          coverageStepBeatIds: step.beatIds,
          coverageStepSourceRefs: step.sourceRefs,
          coverageStepPairId: step.pairId,
          coverageStepCutReason: step.cutReason,
          screenLeft: step.screenLeft,
          screenRight: step.screenRight,
          axisSide: step.axisSide,
          axisCrossingReason: step.axisCrossingReason,
        } : {}),
      }
      mappings.push(mapping)
      const ref = `${directorShotId}/step-${(step?.index ?? 0) + 1}`
      const facts = assignmentFacts(keyShot, sceneCast, step)
      const previousAssignments = assignments.get(target.shotId) || []
      for (const previous of previousAssignments) {
        const conflicts = Object.keys(facts).filter(field => previous.facts[field] && previous.facts[field] !== facts[field])
        if (conflicts.length) {
          add('D1-MAP-13', 'error', [target.shotId], '多个 D1 设计竞争同一 P1 镜头且事实冲突',
            `${previous.ref} ↔ ${ref} → ${target.shotId}；${conflicts.map(field => `${field}: ${previous.facts[field]} ≠ ${facts[field]}`).join('；')}`,
            '回到 D1/P1 为冲突设计分配独立镜头，或明确统一机位/动作事实后重新批准')
        }
      }
      previousAssignments.push({ ref, facts, beatIds: [...beatIds] })
      assignments.set(target.shotId, previousAssignments)
      // D1-MAP-21：在 apply 之前核对 D1 意图与目标 P1 镜的结构性矛盾。
      // 必须在 pending.apply() 之前判定——applyHint 会把 D1 景别写回 target.camera，
      // 事后检查就看不到矛盾了（子任务取证确认的陷阱）。
      // 只拦结构性矛盾：D1 要求 wide 双人同框，目标却是过肩镜或画内只有一人。
      const d1Text = step?.text || text(keyShot.coverage) || ''
      // 只有「明确要求双人同框」才构成与单人/过肩镜的结构性矛盾；
      // 单纯 wide 可以是单人全景，不能据此判错（D1-03 就属于这类合法覆盖）。
      const d1TwoShot = /\btwo[_-]?shot\b|双人同框|双方同框|两人同框|不切单人/i.test(d1Text)
        || facts.shotSize === 'two_shot'
      const targetOts = target.function === 'ots' || target.function === 'reverse'
        || target.camera.angle === 'over_shoulder'
      const targetSolo = (target.castOnScreen || []).length <= 1
      if (d1TwoShot && (targetOts || targetSolo)) {
        add('D1-MAP-21', 'error', [target.shotId],
          `D1 明确要求双人同框，但目标镜是${targetOts ? '过肩/单人近景' : '单人'}（画内 ${(target.castOnScreen || []).join('、') || '无'}）`,
          `${ref} → ${target.shotId}；D1：${d1Text}；P1：${target.function}/${target.camera.shotSize}`,
          '回到 D1/P1 把该双人同框调度落到画内两人的关系镜，不要映射到单人/过肩镜')
      }
      const declaredSeconds = declaredShotSeconds(keyShot)
      const durationShare = declaredSeconds > 0 ? declaredSeconds / Math.max(1, targets.length) : 0
      pending.push({
        directorShotId,
        shotId: target.shotId,
        apply: () => {
          if (durationShare > 0) {
            // 一个关键镜头展开成 N 个 P1 镜时按步均分，总量仍等于导演声明值。
            target.durationIntent = Math.round(Math.min(60, Math.max(1, durationShare)) * 10) / 10
          }
          applyHint(target, keyShot, sceneCast, mapping, step)
          if (step) {
            target.coverageStepBeatIds = unique([...(target.coverageStepBeatIds || []), ...step.beatIds])
            target.coverageStepSourceRefs = [...(target.coverageStepSourceRefs || []), ...step.sourceRefs]
            if (step.pairId) target.coverageStepPairId = step.pairId
            if (step.cutReason) target.coverageStepCutReason = step.cutReason
            if (step.screenLeft && step.screenRight
              && sceneCast.includes(step.screenLeft) && sceneCast.includes(step.screenRight)
              && target.function !== 'insert') {
              target.screenLeft = step.screenLeft
              target.screenRight = step.screenRight
              target.axisSide = step.axisSide || 'A'
            }
            if (step.axisCrossingReason) target.axisCrossingReason = step.axisCrossingReason
          }
        },
      })
      if (step && !step.shotSize && !step.angle && !step.movement) {
        add(
          'D1-MAP-06',
          'warning',
          [target.shotId],
          `D1 关键镜头 ${directorShotId} 的第 ${index + 1} 步没有可识别的景别、角度或运镜`,
          step.text,
          '补充规范化机位字段；原始步骤已保留供人工核对',
        )
      }
      if (step && index > 0) {
        const previous = coverageSteps[index - 1]
        const changesComposition = Boolean(
          (step.shotSize && previous.shotSize && step.shotSize !== previous.shotSize)
          || (step.angle && previous.angle && step.angle !== previous.angle),
        )
        if (changesComposition && !step.cutReason) {
          add('D1-MAP-11', 'warning', [target.shotId], `D1 关键镜头 ${directorShotId} 第 ${index + 1} 步改变景别/角度但未说明切换理由`, step.text, '补充 cutReason，说明信息、情绪或动作变化为何需要此切点')
        }
      }
      if (step?.angle === 'over_shoulder' && !step.pairId) {
        add('D1-MAP-12', 'warning', [target.shotId], `D1 关键镜头 ${directorShotId} 的过肩/反打步骤没有配对 ID`, step.text, '给正反打或过肩组设置一致的 pairId；有意单独使用时保留人工复核')
      }
    }
    if (fallback) {
      add(
        'D1-MAP-05',
        evidenceful ? 'warning' : 'error',
        [best.shot.shotId],
        evidenceful
          ? `D1 关键镜头 ${directorShotId} 没有 Beat 交集，但按${anchored ? '来源锚点' : '文本'}落到同场镜头 ${best.shot.shotId}`
          : `D1 关键镜头 ${directorShotId} 没有任何可核对的 Beat、锚点或文本证据，不能落到同场镜头 ${best.shot.shotId}`,
        evidenceful ? directorShotId : `${directorShotId} → ${best.shot.shotId}`,
        evidenceful ? '核对关键镜头是否落在正确 Beat' : '回到 D1 补齐可解析的 beatIds/sourceRefs，或修正 P1 场次映射',
      )
    }
  }

  // D1-MAP-20：零 D1 映射的镜头不能静默。列出镜号，让「67/75 镜无导演约束」变成可见信息。
  // 用 warning 而非 error：场次规则（阶段 3.1）已覆盖全片，零关键镜映射是正常稀疏覆盖，
  // 但必须留痕，避免再次出现「导演写对了却没人管」的静默失效。
  const mappedIds = new Set(mappings.map(mapping => mapping.shotId))
  const unmapped = shotPlan.shots.filter(shot => !mappedIds.has(shot.shotId))
  if (unmapped.length) {
    add('D1-MAP-20', 'warning', unmapped.map(shot => shot.shotId),
      `${unmapped.length} 个 P1 镜头没有 D1 关键镜映射，由场次覆盖规则与 P1 默认调度生成`,
      unmapped.slice(0, 20).map(shot => `${shot.shotId}(${shot.sceneLabel}/${shot.function})`).join('、')
        + (unmapped.length > 20 ? ` …另 ${unmapped.length - 20} 镜` : ''),
      '这些镜头的景别/站位来自 P1 与场次规则；如需逐镜导演约束，在 D1 增加关键镜覆盖')
  }

  const gate = countGate(issues)
  // 门禁结论保持原样（error 数不变），但应用改为按镜头粒度：
  // 过去 gate 一失败就整批不应用，导致个别镜头的问题让全片丢掉导演机位。
  // 现在只跳过被 error 明确命中的 D1 设计 / P1 镜头，其余照常应用。
  const blockedIds = new Set(issues
    .filter(issue => issue.severity === 'error')
    .flatMap(issue => issue.shotIds || []))
  applySceneDirectorSides(shotPlan, directorScenes, keyShots, sceneKeyMap)
  for (const item of pending) {
    if (blockedIds.has(item.directorShotId) || blockedIds.has(item.shotId)) continue
    item.apply()
  }
  recalculatePlanDurations(shotPlan)
  return { mappings, issues, gate, beatRewrites }
}
