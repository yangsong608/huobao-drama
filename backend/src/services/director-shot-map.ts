/** D1 关键导演镜头 -> P1 ShotPlan 的确定性映射与一致性门禁。 */
import type { DirectorPlanView } from './director-plan.js'
import type { BeatSheet, ShotPlan, ShotPlanShot } from './beat-shot-plan.js'
import { parseDirectorShotHints } from './director-shot-hints.js'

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

export interface DirectorMappingResult {
  mappings: DirectorShotMapping[]
  issues: DirectorMappingIssue[]
  gate: { passed: boolean; errorCount: number; warningCount: number }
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

function sceneOrdinal(value: string): string {
  const match = /^S(\d+)/i.exec(value)
  return match ? `S${match[1].padStart(2, '0')}` : ''
}

/**
 * D0/D1 的 sceneKey 可能是 S1_street_tanghulu，而 V3 BeatSheet 常用 S01。
 * 先按原键、再按序号、最后按地点匹配，避免真实 D1 因命名差异整场失配。
 */
export function resolveDirectorSceneKey(
  sceneKey: unknown,
  location: unknown,
  scenes: ShotPlan['scenes'],
): string {
  const raw = text(sceneKey)
  const exact = scenes.find(scene => scene.label === raw)
  if (exact) return exact.label
  const ordinal = sceneOrdinal(raw)
  if (ordinal) {
    const byOrdinal = scenes.find(scene => sceneOrdinal(scene.label) === ordinal)
    if (byOrdinal) return byOrdinal.label
  }
  const place = text(location)
  if (place) {
    const byLocation = scenes.find(scene => text(scene.location) === place)
    if (byLocation) return byLocation.label
  }
  return raw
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
    if (cast[0] !== left || cast[1] !== right) continue
    for (const shot of sceneShots) {
      if (shot.function === 'insert') continue
      if (shot.axisCrossingReason || shot.directorShotIds?.length) continue
      if ((shot.screenLeft && shot.screenLeft !== left)
        || (shot.screenRight && shot.screenRight !== right)
        || (shot.axisSide && shot.axisSide !== axis)) continue
      shot.screenLeft ||= left
      shot.screenRight ||= right
      shot.axisSide ||= axis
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

function keyShotEvidenceText(keyShot: AnyRecord, keyBeat?: AnyRecord): string {
  return [
    text(keyShot.purpose),
    text(keyShot.blocking),
    ...array(keyShot.sourceRefs).map((ref: any) => text(record(ref)?.text || ref)),
    text(keyBeat?.description),
    text(keyBeat?.text),
    ...array(keyBeat?.sourceRefs).map((ref: any) => text(record(ref)?.text || ref)),
  ].filter(Boolean).join('；')
}

function resolveD1BeatIds(
  keyShot: AnyRecord,
  sceneKey: string,
  sceneV3BeatIds: Set<string>,
  sheet: BeatSheet | null,
  plan: AnyRecord,
): string[] {
  const rawIds = array(keyShot.beatIds).map(text).filter(Boolean)
  if (!rawIds.length) return []
  if (!sheet) return rawIds.filter(id => sceneV3BeatIds.has(id))
  const sceneBeats = sheet.beats.filter(beat => sceneV3BeatIds.has(beat.beatId))
  const keyBeats = array(plan.keyBeats)
  const keyBeatById = new Map<string, AnyRecord>()
  for (const raw of keyBeats) {
    const beat = record(raw)
    const id = text(beat?.beatId || beat?.id)
    if (beat && id) keyBeatById.set(id, beat)
  }
  const resolved: string[] = []
  for (const rawId of rawIds) {
    if (sceneV3BeatIds.has(rawId)) {
      resolved.push(rawId)
      continue
    }
    const evidence = keyShotEvidenceText(keyShot, keyBeatById.get(rawId))
    if (!evidence) continue
    const scored = sceneBeats.map(beat => ({
      beat,
      score: textSimilarity(evidence, `${beat.text} ${beat.dialogueText}`),
    })).sort((left, right) => right.score - left.score)
    const best = scored[0]
    if (best && best.score >= 0.18) {
      resolved.push(best.beat.beatId)
    }
  }
  return unique(resolved)
}

function keyBeatForId(plan: AnyRecord, keyShot: AnyRecord): AnyRecord | undefined {
  const ids = array(keyShot.beatIds).map(text).filter(Boolean)
  return array(plan.keyBeats)
    .map(raw => record(raw))
    .find(beat => beat && ids.includes(text(beat.beatId || beat.id))) || undefined
}

function applyHint(
  shot: ShotPlanShot,
  keyShot: AnyRecord,
  cast: string[],
  mapping: DirectorShotMapping,
  step?: ReturnType<typeof parseDirectorShotHints>['steps'][number],
): void {
  shot.directorShotIds = unique([...(shot.directorShotIds || []), mapping.directorShotId])
  const purpose = text(keyShot.purpose)
  if (purpose) shot.coverageReason = [shot.coverageReason, purpose].filter(Boolean).join('；')
  const performanceCast = array(keyShot.performanceCast).map(text).filter(Boolean)
  if (performanceCast.length) shot.performanceCast = unique([...(shot.performanceCast || []), ...performanceCast])
  const vfxCueIds = array(keyShot.vfxCueIds).map(text).filter(Boolean)
  if (vfxCueIds.length) shot.vfxCueIds = unique([...(shot.vfxCueIds || []), ...vfxCueIds])
  const hints = parseDirectorShotHints(keyShot, cast)
  if (step) {
    if (step.shotSize) shot.camera.shotSize = step.shotSize
    if (step.angle) shot.camera.angle = step.angle
    if (step.movement) shot.camera.movement = step.movement
    shot.coverageReason = [shot.coverageReason, `coverage ${step.index + 1}: ${step.text}`].filter(Boolean).join('；')
  } else {
    if (hints.shotSize) shot.camera.shotSize = hints.shotSize
    if (hints.angle) shot.camera.angle = hints.angle
    if (hints.movement) shot.camera.movement = hints.movement
  }
  if (hints.screenLeft && hints.screenRight && shot.function !== 'insert') {
    shot.screenLeft = hints.screenLeft
    shot.screenRight = hints.screenRight
    shot.axisSide = hints.axisSide || 'A'
  }
  if (hints.foregroundShoulder) shot.foregroundShoulder = hints.foregroundShoulder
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

export function buildDirectorShotMappings(
  shotPlan: ShotPlan,
  directorPlan: DirectorPlanView,
  sheet?: BeatSheet | null,
): DirectorMappingResult {
  const issues: DirectorMappingIssue[] = []
  const add = (ruleId: string, severity: 'error' | 'warning', shotIds: string[], message: string, evidence: string, action: string) => {
    issues.push({ ruleId, severity, shotIds, message, evidence, action })
  }
  const plan = record(directorPlan.document?.plan) || {}
  const keyShots = array(plan.keyShots)
  const directorScenes = array(plan.scenes)
  const mappings: DirectorShotMapping[] = []
  const assignments = new Map<string, Array<{ ref: string; facts: Record<string, string> }>>()
  const pending: Array<() => void> = []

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
    const resolved = resolveDirectorSceneKey(rawKey, item?.location, shotPlan.scenes)
    sceneKeyMap.set(rawKey, resolved)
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
    const beatIds = new Set(resolveD1BeatIds(keyShot, sceneKey, sceneBeatIds, sheet || null, plan))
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
    const scored = sceneShots.map(shot => {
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
      return {
        shot,
        beatScore,
        textScore,
        score: beatScore * 4 + textScore * 10 + functionScore * 2 + firstCoverageScore * 3,
      }
    }).sort((left, right) => right.score - left.score || right.beatScore - left.beatScore)
    const best = scored[0]
    if (!best) continue
    const fallback = best.beatScore === 0
    const coverageSteps = hints.steps
    const startIndex = sceneShots.findIndex(shot => shot.shotId === best.shot.shotId)
    const sequenceStart = coverageSteps.length > 1
      ? Math.max(0, Math.min(startIndex, sceneShots.length - coverageSteps.length))
      : startIndex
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
      previousAssignments.push({ ref, facts })
      assignments.set(target.shotId, previousAssignments)
      pending.push(() => {
        applyHint(target, keyShot, sceneCast, mapping, step)
        if (step) {
          target.coverageStepBeatIds = unique([...(target.coverageStepBeatIds || []), ...step.beatIds])
          target.coverageStepSourceRefs = [...(target.coverageStepSourceRefs || []), ...step.sourceRefs]
          if (step.pairId) target.coverageStepPairId = step.pairId
          if (step.cutReason) target.coverageStepCutReason = step.cutReason
          if (step.screenLeft && step.screenRight && target.function !== 'insert') {
            target.screenLeft = step.screenLeft
            target.screenRight = step.screenRight
            target.axisSide = step.axisSide || 'A'
          }
          if (step.axisCrossingReason) target.axisCrossingReason = step.axisCrossingReason
        }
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
      add('D1-MAP-05', 'warning', [best.shot.shotId], `D1 关键镜头 ${directorShotId} 没有 Beat 交集，使用同场镜头 ${best.shot.shotId}`, directorShotId, '核对关键镜头是否落在正确 Beat')
    }
  }

  const gate = countGate(issues)
  if (gate.passed) {
    applySceneDirectorSides(shotPlan, directorScenes, keyShots, sceneKeyMap)
    pending.forEach(apply => apply())
  }
  return { mappings, issues, gate }
}
