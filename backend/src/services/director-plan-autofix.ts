/**
 * D0/D1 结构自动修复。
 *
 * Agent 产出的是创作内容，结构字段（ID、Beat 绑定、sourceRefs、空间轴）由系统
 * 负责补齐；用户只保留“预览/批准”，不处理 schema。
 */
import type { DirectorPlanStage } from './director-plan.js'
import { normalizeDirectorPlanIntent } from './director-plan-intent.js'
import { normalizeDirectorPlanSpace } from './director-plan-space.js'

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

function ensureRefs(raw: unknown, fallback: string): any[] {
  const refs = array(raw).filter(item => record(item))
  if (refs.length && refs.every(ref => text(ref.text) || Number.isFinite(Number(ref.start)) || Number.isFinite(Number(ref.end)))) return refs
  return [{ text: fallback || '本集源材料' }]
}

function ensureText(raw: unknown, fallback: string): string {
  return text(raw) || fallback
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
      text: ensureText(beat.text || beat.summary, scenes[index % scenes.length]?.result || '本集关键变化'),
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
        sourceRefs: ensureRefs(null, scene.result),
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
      sourceRefs: ensureRefs(null, scene.result),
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
      sourceRefs: ensureRefs(scene.sourceRefs, text(d0Scene.result) || sceneKey),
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
      sourceRefs: ensureRefs(shot.sourceRefs, text(sourceD0?.purpose) || sceneKey),
      coverage: text(shot.coverage) || '中景/平视/固定',
      blocking: ensureText(shot.blocking, '主体在画面中，保持同侧轴线'),
    }
  })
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
        coverage: '中景/平视/固定',
        blocking: ensureText(source.blocking, '主体在画面中，保持同侧轴线'),
      })
    })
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
        coverage: '中景/平视/固定',
        blocking: '主体在画面中，保持同侧轴线',
      })
      covered.add(beatId)
    }
  }
  return normalizeDirectorPlanSpace('production', {
    ...plan,
    coverageLadder: record(plan.coverageLadder) || {
      establishing: 0,
      master: shots.length,
      ots: shots.filter(shot => /过肩|OTS|otS/i.test(text(shot.coverage))).length,
      reaction: 0,
    },
    scenes,
    keyShots: shots,
  })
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