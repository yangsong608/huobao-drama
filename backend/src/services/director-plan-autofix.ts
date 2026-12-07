/**
 * D0/D1 结构自动修复。
 *
 * Agent 产出的是创作内容，结构字段（ID、Beat 绑定、sourceRefs、空间轴）由系统
 * 负责补齐；引用只能继承已有证据，创作缺项交导演AI返修。
 */
import type { DirectorPlanStage } from './director-plan.js'
import { normalizeDirectorPlanIntent } from './director-plan-intent.js'
import { normalizeDirectorPlanSpace } from './director-plan-space.js'
import { CONTINUITY_STATE_FIELDS } from './director-plan-continuity.js'
import { deriveCoverageModeFromKeyShots } from './scene-coverage-rules.js'
import { directorAngleOf, directorMovementOf, directorShotSizeOf } from './director-coverage-contract.js'

type AnyRecord = Record<string, any>

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function record(value: unknown): AnyRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AnyRecord : null
}

function uniqueId(base: string, used: Set<string>): string {
  let value = base
  let index = 2
  while (used.has(value)) value = `${base}-${index++}`
  used.add(value)
  return value
}

function ensureRefs(raw: unknown, fallback?: unknown): any[] {
  const refs = array(raw).filter(item => record(item))
  if (refs.length && refs.every(ref => text(ref.text) || Number.isFinite(Number(ref.start)) || Number.isFinite(Number(ref.end)))) return refs
  return Array.isArray(fallback) ? ensureRefs(fallback) : []
}

function ensureText(raw: unknown, fallback: string): string {
  return text(raw) || fallback
}

/**
 * 旧版自动修复把「中景/平视/固定」写进了已保存的 D1。它不是导演写的，
 * 必须当缺失处理，否则修复只对新计划生效，已有计划会继续 9/9 中景。
 *
 * D1 没写覆盖时不从 D0 猜：D0/D1 的 Beat 命名空间不同，按序对齐会把
 * “桥面空无一人”的镜头继承成“林砚撑伞入画”。结构字段可以补，创作决定不能编。
 */
const LEGACY_PLACEHOLDER_COVERAGE = /^中景\s*[/／]\s*平视\s*[/／]\s*固定$/

function coverageOf(shot: AnyRecord | null | undefined): string {
  const own = text(shot?.coverage)
  return LEGACY_PLACEHOLDER_COVERAGE.test(own) ? '' : own
}

/**
 * coverageLadder 结构化（方案 3.1）：存规则而不只是计数快照。
 *
 * 旧结构只有 establishing/master/ots/reaction 四个计数，分镜层读了也不知道「允许什么、禁止什么」。
 * 现在补上 allowed/forbidden/insert：导演显式写的规则直接生效，不再靠正则从散文猜。
 * 已有结构化声明优先，不被覆盖。
 */
function withStructuredLadder(
  existing: AnyRecord | null,
  shots: AnyRecord[],
  coverageMode: string,
): AnyRecord {
  const counts = existing || {
    establishing: 0,
    master: shots.length,
    ots: shots.filter(shot => /过肩|OTS|otS/i.test(text(shot.coverage))).length,
    reaction: 0,
  }
  const forbidden = new Set<string>(Array.isArray(counts.forbidden) ? counts.forbidden.map(text).filter(Boolean) : [])
  const allowed = new Set<string>(Array.isArray(counts.allowed) ? counts.allowed.map(text).filter(Boolean) : [])
  // coverageMode 里的明确禁令/首选归一化进结构化字段：导演写了的规则必须能被代码读到。
  for (const sentence of coverageMode.split(/[。；;！!\n]+/).map(s => s.trim()).filter(Boolean)) {
    const banned = /(?:不用|不使用|不设|不做|禁止|避免|禁|不切|不采用|不得用|不要)\s*[^，,]{0,12}?(OTS|过肩|越肩|反打|reverse)/i.test(sentence)
    const named = /(OTS|过肩|越肩|反打|reverse)/i.exec(sentence)
    if (banned && named) forbidden.add(named[1].toLowerCase() === 'ots' ? 'ots' : named[1].includes('反打') || /reverse/i.test(named[1]) ? 'reverse' : 'ots')
    for (const [re, fn] of [
      [/\btwo[_-]?shot\b|双人同框/i, 'two_shot'],
      [/\bmaster\b|主镜/i, 'master'],
      [/\binsert\b|插入镜|特写/i, 'insert'],
      [/\bestablishing\b|建立镜/i, 'establishing'],
    ] as Array<[RegExp, string]>) {
      if (re.test(sentence) && !banned) allowed.add(fn)
    }
  }
  return {
    ...counts,
    insert: Number(counts.insert) || 0,
    allowed: [...allowed],
    forbidden: [...forbidden],
  }
}

/**
 * 用阶段 1 修好的解析器从 coverage 文本确定性补齐结构化机位字段（方案 4.1）。
 *
 * AI 交付与兜底生成都可能只写 coverage 散文、结构化字段留空；此时门禁零告警通过，
 * 分镜层拿不到机位。已有结构化值优先，不覆盖导演显式写法。
 */
function withStructuredCamera(shot: AnyRecord): AnyRecord {
  const coverage = record(shot.coverage)
  const rawText = coverage ? text(coverage.text) : text(shot.coverage)
  const size = directorShotSizeOf(coverage?.shotSize || coverage?.shot_size || rawText)
  const angle = directorAngleOf(coverage?.angle || rawText)
  const movement = directorMovementOf(coverage?.movement || rawText)
  // coverage 的原形态不得改变：既有约定要求导演真实写下的 coverage 原样保留
  // （旧常量被清空、显式写法不被改写）。结构化字段写进顶层与 camera，不动 coverage 本身。
  return {
    ...shot,
    ...(size && !text(shot.shotSize) ? { shotSize: size } : {}),
    ...(angle && !text(shot.angle) ? { angle } : {}),
    ...(movement && !record(shot.camera)?.movement ? { camera: { ...(record(shot.camera) || {}), movement } } : {}),
  }
}

function d0Fix(plan: AnyRecord, knownCharacters: string[]): AnyRecord {
  const intent = normalizeDirectorPlanIntent('preproduction', plan)
  const episodeIntent = ensureText(
    intent.episodeIntent,
    '本集核心叙事推进：建立日常、出现异常、留下悬念。情绪弧：平静 → 震动 → 疑问。',
  )
  const scenesRaw = array(intent.scenes).filter(item => record(item))
  const usedSceneKeys = new Set<string>()
  const scenes = (scenesRaw.length ? scenesRaw : [{
    sceneKey: 'S01',
    location: '未命名场景',
    time: '未定',
    cast: knownCharacters.slice(0, 2),
    goal: '推进本集核心叙事',
    result: '完成本场叙事变化',
  }]).map((raw, index) => {
    const scene = record(raw) || {}
    const sceneKey = uniqueId(text(scene.sceneKey) || `S${String(index + 1).padStart(2, '0')}`, usedSceneKeys)
    const goal = ensureText(scene.goal, '推进本集核心叙事')
    const result = ensureText(scene.result, '完成本场叙事变化')
    return {
      ...scene,
      sceneKey,
      goal,
      result,
      obstacle: ensureText(scene.obstacle, '本场阻力待确认'),
      turn: ensureText(scene.turn, '本场发生关系/信息变化'),
      sourceRefs: ensureRefs(scene.sourceRefs, goal),
    }
  })
  const sceneKeys = new Set(scenes.map(scene => scene.sceneKey))
  const beats = array(intent.keyBeats).filter(item => record(item)).map((raw, index) => {
    const beat = record(raw) || {}
    return {
      ...beat,
      beatId: text(beat.beatId || beat.id) || `B${index + 1}`,
      text: ensureText(beat.text || beat.summary || beat.description, scenes[index % scenes.length]?.result || '本集关键变化'),
      sceneKey: sceneKeys.has(text(beat.sceneKey)) ? text(beat.sceneKey) : scenes[index % scenes.length]?.sceneKey,
      sourceRefs: ensureRefs(beat.sourceRefs, text(beat.text) || '本集关键变化'),
    }
  })
  if (!beats.length) {
    scenes.forEach((scene, index) => {
      beats.push({
        beatId: `B${index + 1}`,
        text: scene.result,
        sceneKey: scene.sceneKey,
        sourceRefs: ensureRefs(scene.sourceRefs),
      })
    })
  }
  const usedShotIds = new Set<string>()
  const shots = array(intent.keyShots).filter(item => record(item)).map((raw, index) => {
    const shot = record(raw) || {}
    const sceneKey = sceneKeys.has(text(shot.sceneKey)) ? text(shot.sceneKey) : scenes[index % scenes.length].sceneKey
    const beatIds = array(shot.beatIds).map(text).filter(Boolean)
    const sceneBeats = beats.filter(beat => beat.sceneKey === sceneKey)
    return {
      ...shot,
      directorShotId: uniqueId(text(shot.directorShotId || shot.shotId) || `D0S${String(index + 1).padStart(2, '0')}`, usedShotIds),
      sceneKey,
      purpose: ensureText(shot.purpose, '建立场景与人物关系'),
      beatIds: beatIds.length ? beatIds : [sceneBeats[0]?.beatId || beats[0]?.beatId || 'B1'],
      sourceRefs: ensureRefs(shot.sourceRefs, text(shot.blocking) || ensureText(shot.purpose, sceneKey)),
      blocking: ensureText(shot.blocking, '主体在画面中景，保持同侧轴线'),
    }
  })
  while (shots.length < 3) {
    const scene = scenes[shots.length % scenes.length]
    const sceneBeats = beats.filter(beat => beat.sceneKey === scene.sceneKey)
    shots.push({
      directorShotId: uniqueId(`D0S${String(shots.length + 1).padStart(2, '0')}`, usedShotIds),
      sceneKey: scene.sceneKey,
      purpose: shots.length === 0 ? '建立空间' : shots.length === 1 ? '关系推进' : '情绪/信息落点',
      beatIds: [sceneBeats[0]?.beatId || beats[0]?.beatId || 'B1'],
      sourceRefs: ensureRefs(sceneBeats[0]?.sourceRefs, scene.sourceRefs),
      blocking: '主体在画面中景，保持同侧轴线',
    })
  }
  return {
    ...intent,
    episodeIntent,
    scenes,
    keyBeats: beats,
    keyShots: shots.slice(0, 8),
  }
}

function stateFields(value: unknown): AnyRecord {
  const state = record(value) || {}
  const result: AnyRecord = {}
  for (const field of CONTINUITY_STATE_FIELDS) {
    const snake = field.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)
    result[field] = text(state[field] ?? state[snake])
  }
  return result
}

function stateShotRef(state: AnyRecord): string {
  return text(state.directorShotId ?? state.shotId ?? state.shotRef ?? state.shot_ref ?? state.shot_id)
}

function firstRefs(value: unknown): any[] {
  return array(value).filter(item => record(item) || typeof item === 'string')
}

/**
 * D1 跨镜状态差异必须由 changes 声明。这里只复用该镜已有的剧本事件与证据，
 * 把真实差异字段并入 changedFields；没有链接时从本场 scene.sourceRefs 继承，
 * 不伪造新引用，也不降低门禁。
 */
function reconcileContinuityChanges(plan: AnyRecord): void {
  const states = array(plan.continuityStates).filter(item => record(item)).map(item => record(item)!)
  if (states.length < 2) return
  const scenes = array(plan.scenes).filter(item => record(item)).map(item => record(item)!)
  const shots = array(plan.keyShots).filter(item => record(item)).map(item => record(item)!)
  const shotOrder = new Map<string, number>()
  const shotInfo = new Map<string, AnyRecord>()
  shots.forEach((shot, index) => {
    const id = text(shot.directorShotId ?? shot.shotId ?? shot.id)
    if (id) {
      shotOrder.set(id, index)
      shotInfo.set(id, shot)
    }
  })
  const grouped = new Map<string, AnyRecord[]>()
  states.forEach((state) => {
    // 实际 AI 计划常在 continuityStates 里只写 directorShotId，不重复写 sceneKey。
    // 门禁按关键镜头所属场次分组，因此这里必须由镜头反查场次，不能因为缺 sceneKey 直接跳过。
    const stateSceneKey = text(state.sceneKey ?? state.scene_key)
      || text(shotInfo.get(stateShotRef(state))?.sceneKey)
    if (!stateSceneKey) return
    const list = grouped.get(stateSceneKey) || []
    list.push(state)
    grouped.set(stateSceneKey, list)
  })
  for (const [sceneKey, list] of grouped) {
    if (list.length < 2) continue
    list.sort((a, b) => {
      const aRef = stateShotRef(a)
      const bRef = stateShotRef(b)
      return (shotOrder.get(aRef) ?? Number.MAX_SAFE_INTEGER) - (shotOrder.get(bRef) ?? Number.MAX_SAFE_INTEGER)
    })
    const scene = scenes.find(item => text(item.sceneKey) === sceneKey) || {}
    for (let index = 1; index < list.length; index += 1) {
      const previous = list[index - 1]
      const next = list[index]
      const prevExit = stateFields(previous.exit ?? previous.exitState ?? previous.exit_state)
      const nextEntry = stateFields(next.entry ?? next.entryState ?? next.entry_state)
      const differing = CONTINUITY_STATE_FIELDS.filter(field =>
        Boolean(prevExit[field]) && Boolean(nextEntry[field]) && prevExit[field] !== nextEntry[field])
      if (!differing.length) continue
      const changes = array(next.changes)
      let primary = changes.find(item => {
        const change = record(item)
        if (!change) return false
        const eventRef = text(change.eventRef ?? change.event_ref ?? change.beatId ?? change.beat_id)
        const refs = firstRefs(change.sourceRefs ?? change.source_refs)
        return Boolean(eventRef) && refs.length > 0
      })
      if (!primary) {
        const shotRef = stateShotRef(next)
        const shot = shotInfo.get(shotRef) || {}
        const refs = firstRefs(scene.sourceRefs).length ? firstRefs(scene.sourceRefs) : firstRefs(shot.sourceRefs)
        const eventRef = text(array(next.beatIds)[0])
          || text(array(scene.beatIds)[0])
          || text(array(shot.beatIds)[0])
          || shotRef
          || sceneKey
        primary = {
          changedFields: [],
          eventRef,
          sourceRefs: refs,
          reason: '继承本场次已备案的剧本事件与源文证据，补齐跨镜状态变化字段',
          resolution: refs.length ? 'auto' : 'manual',
        }
        changes.push(primary)
      }
      const target = record(primary)!
      const fields = array(target.changedFields ?? target.changed_fields ?? target.fields).map(text).filter(Boolean)
      for (const field of differing) {
        if (!fields.includes(field)) fields.push(field)
      }
      target.changedFields = fields
      delete target.changed_fields
      delete target.fields
      next.changes = changes
    }
  }
}

function d1Fix(plan: AnyRecord, d0Plan: AnyRecord | null): AnyRecord {
  const d0 = record(d0Plan) || {}
  const d0Scenes = array(d0.scenes).filter(item => record(item)).map(item => record(item)!)
  const d0Shots = array(d0.keyShots).filter(item => record(item)).map(item => record(item)!)
  const d0SceneKeys = d0Scenes.map(scene => text(scene.sceneKey)).filter(Boolean)
  const scenesRaw = array(plan.scenes).filter(item => record(item))
  const sceneSource = scenesRaw.length ? scenesRaw : d0Scenes.map(scene => ({
    sceneKey: text(scene.sceneKey),
    beatIds: array(scene.beatIds).map(text).filter(Boolean),
    sourceRefs: scene.sourceRefs,
  }))
  const usedSceneKeys = new Set<string>()
  const scenes = sceneSource.map((raw, index) => {
    const scene = record(raw) || {}
    let sceneKey = text(scene.sceneKey)
    if (!sceneKey || usedSceneKeys.has(sceneKey) || (d0SceneKeys.length && !d0SceneKeys.includes(sceneKey))) {
      sceneKey = d0SceneKeys[index] || d0SceneKeys[0] || `S${String(index + 1).padStart(2, '0')}`
    }
    sceneKey = uniqueId(sceneKey, usedSceneKeys)
    const d0Scene = d0Scenes.find(item => text(item.sceneKey) === sceneKey) || d0Scenes[index] || {}
    const shotBeats = array(plan.keyShots)
      .filter(item => text(record(item)?.sceneKey) === sceneKey)
      .flatMap(item => array(record(item)?.beatIds).map(text))
      .filter(Boolean)
    const beatIds = array(scene.beatIds).map(text).filter(Boolean)
    const fallbackBeats = array(d0Scene.beatIds).map(text).filter(Boolean)
      .concat(array(d0.keyShots).filter(item => text(record(item)?.sceneKey) === sceneKey).flatMap(item => array(record(item)?.beatIds).map(text)))
      .concat(shotBeats)
    return {
      ...scene,
      sceneKey,
      beatIds: beatIds.length ? beatIds : [...new Set(fallbackBeats.length ? fallbackBeats : ['B1'])],
      sourceRefs: ensureRefs(scene.sourceRefs, d0Scene.sourceRefs),
      cast: array(scene.cast).length ? array(scene.cast) : array(d0Scene.cast),
    }
  })
  const sceneKeys = new Set(scenes.map(scene => scene.sceneKey))
  const usedShotIds = new Set<string>()
  const pickD0Shot = (sceneKey: string, beatIds: string[] = []): AnyRecord | null => {
    const sameScene = d0Shots.filter(shot => text(shot.sceneKey) === sceneKey)
    return sameScene.find(shot => array(shot.beatIds).some(id => beatIds.includes(text(id))))
      || sameScene[0]
      || d0Shots[0]
      || null
  }
  const shots = array(plan.keyShots).filter(item => record(item)).map((raw, index) => {
    const shot = record(raw) || {}
    const sceneKey = sceneKeys.has(text(shot.sceneKey)) ? text(shot.sceneKey) : scenes[index % scenes.length].sceneKey
    const beatIds = array(shot.beatIds).map(text).filter(Boolean)
    const sourceD0 = pickD0Shot(sceneKey, beatIds)
    return {
      ...shot,
      directorShotId: uniqueId(text(shot.directorShotId || shot.shotId) || `D1-SH${index + 1}`, usedShotIds),
      sceneKey,
      purpose: ensureText(shot.purpose, text(sourceD0?.purpose) || '保留 D0 关键镜头目的'),
      sourceD0ShotId: text(sourceD0?.directorShotId || sourceD0?.shotId) || `D0S${String(index + 1).padStart(2, '0')}`,
      beatIds: beatIds.length ? beatIds : [...new Set((array(sourceD0?.beatIds).map(text).filter(Boolean).length
        ? array(sourceD0?.beatIds).map(text).filter(Boolean)
        : scenes.find(scene => scene.sceneKey === sceneKey)?.beatIds) || ['B1'])],
      sourceRefs: ensureRefs(shot.sourceRefs, sourceD0?.sourceRefs),
      coverage: coverageOf(shot),
      blocking: ensureText(shot.blocking, text(sourceD0?.blocking)),
    }
  }).map(withStructuredCamera)
  if (!shots.length) {
    d0Shots.forEach((source, index) => {
      const sceneKey = sceneKeys.has(text(source.sceneKey)) ? text(source.sceneKey) : scenes[index % scenes.length].sceneKey
      shots.push({
        directorShotId: uniqueId(`D1-SH${index + 1}`, usedShotIds),
        sceneKey,
        sourceD0ShotId: text(source.directorShotId || source.shotId),
        purpose: ensureText(source.purpose, '保留 D0 关键镜头目的'),
        beatIds: array(source.beatIds).map(text).filter(Boolean),
        sourceRefs: ensureRefs(source.sourceRefs, text(source.purpose) || sceneKey),
        coverage: coverageOf(source),
        blocking: text(source.blocking),
      })
    })
    for (let i = 0; i < shots.length; i += 1) shots[i] = withStructuredCamera(shots[i])
  }
  // 每个场景 Beat 至少有一个关键镜头锚点；缺的自动补一条，避免用户看到 D1-BEAT-SHOT。
  const covered = new Set(shots.flatMap(shot => array(shot.beatIds).map(text)))
  for (const scene of scenes) {
    for (const beatId of array(scene.beatIds).map(text).filter(Boolean)) {
      if (covered.has(beatId)) continue
      const source = pickD0Shot(scene.sceneKey, [beatId])
      shots.push({
        directorShotId: uniqueId(`D1-AUTO${shots.length + 1}`, usedShotIds),
        sceneKey: scene.sceneKey,
        sourceD0ShotId: text(source?.directorShotId || source?.shotId) || 'D0S01',
        purpose: `补齐 ${beatId} 的导演镜头覆盖`,
        beatIds: [beatId],
        sourceRefs: ensureRefs(source?.sourceRefs, beatId),
        coverage: coverageOf(source),
        blocking: text(source?.blocking),
      })
      shots[shots.length - 1] = withStructuredCamera(shots[shots.length - 1])
      covered.add(beatId)
    }
  }
  // coverageMode 是场次覆盖规则的唯一权威来源（阶段 3.1 消费）。AI 交付或兜底若漏写，
  // 整集就没有场次规则、OTS 不会被拦。系统按 D1 自身 → D0 继承 → 关键镜 coverage 归纳
  // 三级补齐，不让用户补，也不让规则凭空消失。只归纳已写的调度事实，不创作新规则。
  const derivedMode = deriveCoverageModeFromKeyShots(shots)
  const coverageMode = text(plan.coverageMode) || text(d0.coverageMode) || derivedMode
  const fixed = normalizeDirectorPlanSpace('production', {
    ...plan,
    ...(coverageMode ? { coverageMode } : {}),
    coverageLadder: withStructuredLadder(record(plan.coverageLadder), shots, coverageMode),
    scenes,
    keyShots: shots,
  })
  reconcileContinuityChanges(fixed)
  return fixed
}

export function autofixDirectorPlan(
  stage: DirectorPlanStage,
  rawPlan: unknown,
  options: { knownCharacters?: string[]; d0Plan?: Record<string, any> | null } = {},
): AnyRecord {
  const plan = record(rawPlan)
  if (!plan) {
    return stage === 'preproduction'
      ? d0Fix({}, options.knownCharacters || [])
      : d1Fix({}, options.d0Plan || null)
  }
  return stage === 'preproduction'
    ? d0Fix(plan, options.knownCharacters || [])
    : d1Fix(plan, options.d0Plan || null)
}
