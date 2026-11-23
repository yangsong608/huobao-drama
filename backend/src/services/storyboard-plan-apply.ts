/** V3 落镜：把已确认的五层计划写入 storyboards，保留计划版本、profile 与切片。 */
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { getPlanDocument } from './storyboard-plan-document.js'
import { serializeStoryboardTags } from './storyboard-tags.js'
import type { ShotPlanShot } from './beat-shot-plan.js'
import type { EditorialShot } from './editorial-plan.js'

export interface ApplyPlanResult {
  planId: number
  planVersion: number
  created: number
  deleted: number
  storyboardIds: number[]
}

export interface ApplyPlanOptions {
  replace?: boolean
  /** 单段落镜：只写入这些场景，旧行由 finalizeScopedSegmentSplit 事务替换。 */
  scopeSceneIds?: number[]
  /** 单段落镜时先写入 staging 高编号，合并阶段再重排。 */
  numberBase?: number
}

function sceneKeyOf(shot: EditorialShot): string {
  return `${shot.sceneId ?? ''}|${shot.sceneLabel}`
}

function descriptionOf(shot: ShotPlanShot, beatsById: Map<string, any>): string {
  const parts: string[] = []
  for (const beatId of shot.beatIds) {
    const beat = beatsById.get(beatId)
    if (!beat) continue
    if (beat.kind === 'dialogue') {
      const speaker = beat.speaker || ''
      if (beat.os) parts.push(`${speaker}（内心OS，嘴唇闭合）：「${beat.dialogueText || beat.text}」`)
      else if (speaker === '旁白') parts.push(`旁白（画外音）：「${beat.dialogueText || beat.text}」`)
      else if (speaker === '画外音') parts.push(`画外音：「${beat.dialogueText || beat.text}」`)
      else parts.push(`${speaker}：「${beat.dialogueText || beat.text}」`)
    } else {
      const action = String(beat.text || '').replace(/^[△▲]\s*/, '').trim()
      if (action) parts.push(action)
    }
  }
  if (shot.directorShotIds?.length) {
    const design = [
      `景别=${shot.camera.shotSize}`,
      `角度=${shot.camera.angle}`,
      `运镜=${shot.camera.movement}`,
      shot.coverageReason ? `覆盖依据=${shot.coverageReason}` : '',
    ].filter(Boolean).join('；')
    parts.push(`【D1-CAMERA-V1】${design}`)
  }
  return parts.join(' ')
}

function titleOf(shot: ShotPlanShot): string {
  const speaker = shot.speaker || shot.subject || ''
  const first = shot.sourceExcerpt.split('/')[0]?.trim() || ''
  const text = first.slice(0, 18)
  return `${speaker ? `${speaker}：` : ''}${text}`.slice(0, 40) || shot.function
}

function lineTypeOf(speaker: string, os: boolean): string {
  if (os) return 'inner'
  if (speaker === '旁白') return 'narration'
  return 'dialogue'
}

export function applyPlanDocument(planId: number, options: ApplyPlanOptions = {}): ApplyPlanResult {
  const view = getPlanDocument(planId)
  if (!view) throw new Error('五层计划不存在')
  if (view.status !== 'confirmed') throw new Error('只有已确认的五层计划才能落镜')
  if (view.stale) throw new Error('计划基于旧剧本，请重新生成后再落镜')
  const document = view.document
  if (!document.gates.combined.passed) throw new Error('计划门禁未通过，不能落镜')
  if (!document.layers.editorialPlan) throw new Error('计划缺少剪辑层，不能落镜')
  if (!document.source.episodeId) throw new Error('计划缺少剧集来源')
  const episodeId = document.source.episodeId
  const dramaId = document.source.dramaId || 0
  const sheet = document.layers.beatSheet
  const scopeSceneIds = new Set((options.scopeSceneIds || []).map(Number).filter(Number.isFinite))
  const scoped = scopeSceneIds.size > 0
  const allShots = document.layers.shotPlan.shots
  const shots = scoped
    ? allShots.filter(shot => shot.sceneId != null && scopeSceneIds.has(shot.sceneId))
    : allShots
  if (!shots.length) throw new Error('单段落镜没有匹配到目标场景镜头')
  const editorialById = new Map(document.layers.editorialPlan.shots.map(shot => [shot.shotId, shot]))
  const beatsById = new Map(sheet.beats.map(beat => [beat.beatId, beat]))
  const timeByScene = new Map(sheet.scenes.map(scene => [`${scene.sceneId ?? ''}|${scene.label}`, scene.time]))
  const characters = db.select({ id: schema.characters.id, name: schema.characters.name })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, dramaId), isNull(schema.characters.deletedAt)))
    .all()
  const characterIdByName = new Map(characters.map(item => [item.name, item.id]))
  const props = db.select({ id: schema.props.id, name: schema.props.name })
    .from(schema.props)
    .where(and(eq(schema.props.dramaId, dramaId), isNull(schema.props.deletedAt)))
    .all()
  const propIdByName = new Map(props.map(item => [item.name, item.id]))
  const replace = options.replace !== false
  const ts = now()
  const slicesByShot = new Map<string, typeof document.layers.slices>()
  for (const slice of document.layers.slices) {
    const list = slicesByShot.get(slice.shotId) || []
    list.push(slice)
    slicesByShot.set(slice.shotId, list)
  }
  const directorShotIdsByShot = new Map<string, string[]>()
  for (const mapping of document.layers.directorMappings || []) {
    const list = directorShotIdsByShot.get(mapping.shotId) || []
    list.push(mapping.directorShotId)
    directorShotIdsByShot.set(mapping.shotId, list)
  }

  return db.transaction((tx) => {
    const existing = tx.select({ id: schema.storyboards.id, number: schema.storyboards.storyboardNumber })
      .from(schema.storyboards)
      .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
      .all()
    let nextNumber = 1
    if (scoped) {
      nextNumber = Number(options.numberBase) || (
        existing.reduce((max, row) => Math.max(max, row.number || 0), 0) + 1000
      )
    } else if (replace && existing.length) {
      const ids = existing.map(row => row.id)
      tx.update(schema.storyboards).set({ deletedAt: ts, updatedAt: ts })
        .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt))).run()
      tx.update(schema.storyboardLines).set({ deletedAt: ts, updatedAt: ts })
        .where(inArray(schema.storyboardLines.storyboardId, ids)).run()
      tx.delete(schema.storyboardCharacters).where(inArray(schema.storyboardCharacters.storyboardId, ids)).run()
      tx.delete(schema.storyboardProps).where(inArray(schema.storyboardProps.storyboardId, ids)).run()
    } else if (existing.length) {
      nextNumber = existing.reduce((max, row) => Math.max(max, row.number || 0), 0) + 1
    }

    const storyboardIds: number[] = []
    shots.forEach((shot, index) => {
      const editorial = editorialById.get(shot.shotId)
      const duration = Math.max(1, Math.round(editorial?.durationSeconds || shot.durationIntent))
      const slices = slicesByShot.get(shot.shotId) || []
      const tags = serializeStoryboardTags([
        'v3',
        `plan:${view.id}`,
        `plan-v${view.version}`,
        `fn:${shot.function}`,
        ...(slices.some(slice => slice.trimSeconds > 0) ? ['has-trim'] : []),
      ])
      const inserted = tx.insert(schema.storyboards).values({
        episodeId,
        sceneId: shot.sceneId,
        storyboardNumber: nextNumber + index,
        title: titleOf(shot),
        location: shot.sceneLabel,
        time: timeByScene.get(`${shot.sceneId ?? ''}|${shot.sceneLabel}`) || null,
        shotType: shot.function,
        angle: shot.camera.angle,
        movement: shot.camera.movement,
        description: descriptionOf(shot, beatsById),
        transition: editorial?.transitionIn || 'cut',
        continuity: shot.blockingEnd,
        duration,
        status: scoped ? 'staging' : 'pending',
        tags,
        coverageType: shot.function,
        axisSide: shot.axisSide,
        screenLeft: shot.screenLeft,
        screenRight: shot.screenRight,
        foregroundShoulder: shot.foregroundShoulder,
        castOnScreen: JSON.stringify(shot.castOnScreen),
        castOffScreen: JSON.stringify(shot.castOffScreen),
        blockingStart: shot.blockingStart,
        blockingEnd: shot.blockingEnd,
        actionStart: shot.blockingStart,
        actionEnd: shot.blockingEnd,
        gazeTarget: shot.gazeTarget,
        planUnitId: shot.shotId,
        planId: view.id,
        planKind: 'v3',
        planVersion: view.version,
        generationProfileJson: document.layers.generationProfile ? JSON.stringify(document.layers.generationProfile) : null,
        generationSlicesJson: slices.length ? JSON.stringify(slices) : null,
        directorShotIdsJson: (directorShotIdsByShot.get(shot.shotId) || []).length
          ? JSON.stringify([...new Set(directorShotIdsByShot.get(shot.shotId))])
          : null,
        createdAt: ts,
        updatedAt: ts,
      }).returning({ id: schema.storyboards.id }).get()
      storyboardIds.push(inserted.id)
      const characterIds = [...new Set([
        ...shot.castOnScreen,
        ...shot.speakers,
        ...(shot.listener ? [shot.listener] : []),
      ].map(name => characterIdByName.get(name)).filter((id): id is number => typeof id === 'number'))]
      const propIds = [...new Set(shot.props.map(name => propIdByName.get(name)).filter((id): id is number => typeof id === 'number'))]
      if (characterIds.length) {
        tx.insert(schema.storyboardCharacters).values(characterIds.map(characterId => ({ storyboardId: inserted.id, characterId }))).run()
      }
      if (propIds.length) {
        tx.insert(schema.storyboardProps).values(propIds.map(propId => ({ storyboardId: inserted.id, propId }))).run()
      }
      const lines: Array<typeof schema.storyboardLines.$inferInsert> = []
      shot.beatIds.forEach(beatId => {
        const beat = beatsById.get(beatId)
        if (!beat || beat.kind !== 'dialogue') return
        const speakerName = beat.speaker || ''
        lines.push({
          storyboardId: inserted.id,
          episodeId,
          dramaId,
          lineNo: lines.length + 1,
          speakerType: lineTypeOf(speakerName, beat.os),
          characterId: characterIdByName.get(speakerName) || null,
          speakerName,
          text: beat.dialogueText || beat.text,
          speakText: beat.dialogueText || beat.text,
          subtitleText: beat.dialogueText || beat.text,
          status: 'pending',
          source: 'v3',
          sortOrder: lines.length,
          createdAt: ts,
          updatedAt: ts,
        })
      })
      if (lines.length) tx.insert(schema.storyboardLines).values(lines).run()
    })
    return {
      planId: view.id,
      planVersion: view.version,
      created: storyboardIds.length,
      deleted: scoped ? 0 : replace ? existing.length : 0,
      storyboardIds,
    }
  })
}
