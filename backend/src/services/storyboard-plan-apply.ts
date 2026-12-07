/** V3 落镜：把已确认的五层计划写入 storyboards，保留计划版本、profile 与切片。 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { getPlanDocument, planInputFingerprint } from './storyboard-plan-document.js'
import { serializeStoryboardTags } from './storyboard-tags.js'
import { normalizeSegmentKey } from './script-segments.js'
import type { ShotPlanShot } from './beat-shot-plan.js'
import type { EditorialShot } from './editorial-plan.js'
import { syncStoryboardContractSync } from './storyboard-contract.js'
import { assertStoryboardReplacementAllowed } from './storyboard-manual-protection.js'
import { resolvePlanAsset } from './plan-asset-resolution.js'
import { assertApprovedPlanPair } from './production-contracts.js'
import { linkSoundPlanCuesToStoryboardsInTransaction } from './sound-plan-contract.js'
import { deriveSceneGeography } from './scene-geography-derivation.js'
import { validateShotContracts } from './shot-contract-validation.js'
import { logTaskWarn } from '../utils/task-logger.js'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** 落镜期记下的资产缺口：计划写了名字，但项目资产里找不到，因此没绑上参考图。 */
export interface ApplyPlanWarning {
  ruleId: string
  severity: 'warning'
  message: string
  evidence: string
  action: string
}

/**
 * 这些名字是叙事角色而不是资产：解析不到是正常的，不该报「资产缺口」。
 * 旁白/画外音本来就不进参考图；群众与路人在分镜里是泛指，没有对应资产行。
 */
const NON_ASSET_NAMES = new Set(['旁白', '画外音', '未知', '众人', '人群', '群众', '路人', '宾客'])

/**
 * 落镜合同的负面约束基线：与首帧/视频提示渲染时追加的硬约束保持一致。
 * 摄影后续若提交完整提示词，syncStoryboardContract 会用提示词里的负面段覆盖它。
 *
 * 后两条是声音交付合同，不是创作意见：视频生成阶段禁止自配音乐，
 * 也不许让没台词的角色动嘴。缺这两条时实测会出旋律 BGM、听者跟着说话人张嘴。
 */
export const STORYBOARD_BASELINE_NEGATIVE_CONSTRAINTS = [
  '不得出现计划外人物、道具或场景元素',
  '不得出现文字、字幕、水印、拼贴、分屏或联系表',
  '不得改变屏幕左右、轴线、前景肩与场景地理',
  '不得超前演示后续 Beat 的动作，不得添加计划外对白',
  '不得生成背景音乐、歌曲、旋律或配乐，只保留环境声与动作拟音',
  '无台词的角色嘴齿闭合、不出声、不做说话口型；说话人只在念台词的时段嘴齿张合，其余时段嘴齿闭合',
  '主体面部不得被兵器、头发、前景肩、烟尘或特效遮挡，眼睛与口鼻必须可读',
  '特效不得覆盖主体轮廓；大型法术必须保留人物剪影与动作方向',
].join('；')

export interface ApplyPlanResult {
  planId: number
  planVersion: number
  created: number
  deleted: number
  storyboardIds: number[]
  /** 资产缺口等不阻断落镜的留痕；空数组表示计划里的每个资产名都解析到了真实资产。 */
  warnings: ApplyPlanWarning[]
}

export interface ApplyPlanOptions {
  replace?: boolean
  /** 单段落镜：按集内剧本段身份（如 S01）选择镜头；两段共用同一物理场景时不会互相覆盖。 */
  segmentKey?: string
  /** @deprecated 物理 sceneId 不能代表段身份；仅为旧调用兼容，新调用请用 segmentKey。 */
  scopeSceneIds?: number[]
  /** 单段落镜时先写入 staging 高编号，合并阶段再重排。 */
  numberBase?: number
  stagingJobId?: number
}

function segmentKeyOfShot(shot: ShotPlanShot): string {
  return normalizeSegmentKey(shot.sceneLabel) || String(shot.sceneLabel || '').trim()
}

function sceneKeyOf(shot: EditorialShot): string {
  return `${shot.sceneId ?? ''}|${shot.sceneLabel}`
}

function descriptionOf(
  shot: ShotPlanShot,
  beatsById: Map<string, any>,
  specialists: Array<{ role: 'action' | 'effects'; content: string }> = [],
): string {
  const parts: string[] = []
  for (const beatId of shot.beatIds) {
    const beat = beatsById.get(beatId)
    if (!beat) continue
    if (beat.kind === 'dialogue') {
      const speaker = beat.speaker || ''
      if (beat.os) parts.push(`${speaker}（内心OS，嘴齿闭合）：「${beat.dialogueText || beat.text}」`)
      else if (speaker === '旁白') parts.push(`旁白（画外音）：「${beat.dialogueText || beat.text}」`)
      else if (speaker === '画外音') parts.push(`画外音：「${beat.dialogueText || beat.text}」`)
      else parts.push(`${speaker}：「${beat.dialogueText || beat.text}」`)
    } else {
      const action = String(beat.text || '').replace(/^[△▲]\s*/, '').trim()
      if (action) parts.push(action)
    }
  }
  // 景别/角度/运镜是 P1 的事实，必须无条件落库；过去门控在 directorShotIds 上，
  // 零 D1 映射的镜头整批丢失机位（ep10 实测 0/75 落库）。coverageReason 才是 D1 产物，
  // 保留门控。shot_size 另有独立列，这里同时保留【D1-CAMERA-V1】文本供旧链路读取。
  const cameraDesign = [
    `景别=${shot.camera.shotSize}`,
    `角度=${shot.camera.angle}`,
    `运镜=${shot.camera.movement}`,
    shot.directorShotIds?.length && shot.coverageReason ? `覆盖依据=${shot.coverageReason}` : '',
  ].filter(Boolean).join('；')
  parts.push(`【D1-CAMERA-V1】${cameraDesign}`)
  for (const item of specialists) {
    parts.push(`【${item.role === 'action' ? '武指' : '特效'}定稿】${item.content}`)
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

export function applyPlanDocumentInTransaction(
  tx: Tx,
  planId: number,
  options: ApplyPlanOptions = {},
): ApplyPlanResult {
  const view = getPlanDocument(planId)
  if (!view) throw new Error('五层计划不存在')
  if (view.document.source.invalidatedReason) throw new Error(view.document.source.invalidatedReason)
  if (view.status !== 'confirmed') throw new Error('只有已确认的五层计划才能落镜')
  if (!view.document.gates.combined.passed) throw new Error('计划仍有未解决错误，不能落镜')
  const document = view.document
  // 放行后的历史计划可能没有剪辑层：落镜允许回退到 shotPlan 的 durationIntent 与 cut，
  // 把「缺剪辑层」当成硬错误会让用户已经走到的落镜步骤无出口。

  if (!document.source.episodeId) throw new Error('计划缺少剧集来源')
  const episodeId = document.source.episodeId
  const dramaId = document.source.dramaId || 0
  const sheet = document.layers.beatSheet
  const scopeSegmentKey = options.segmentKey ? normalizeSegmentKey(options.segmentKey) : ''
  const scopeSceneIds = new Set((options.scopeSceneIds || []).map(Number).filter(Number.isFinite))
  const allShots = document.layers.shotPlan.shots
  const shots = scopeSegmentKey
    ? allShots.filter(shot => segmentKeyOfShot(shot) === scopeSegmentKey)
    : scopeSceneIds.size > 0
      ? allShots.filter(shot => shot.sceneId != null && scopeSceneIds.has(shot.sceneId))
      : allShots
  const scoped = Boolean(scopeSegmentKey) || scopeSceneIds.size > 0
  if (!shots.length) throw new Error('单段落镜没有匹配到目标场景镜头')
  const editorialById = new Map((document.layers.editorialPlan?.shots || []).map(shot => [shot.shotId, shot]))
  const beatsById = new Map(sheet.beats.map(beat => [beat.beatId, beat]))
  const timeByScene = new Map(sheet.scenes.map(scene => [`${scene.sceneId ?? ''}|${scene.label}`, scene.time]))
  // 场景地理卡：从已确认计划的场景位置 + 该场所有镜的调度文本确定性派生。
  // 这是「位置」的结构化事实，落库供审计与跨镜一致性校验；生成期不依赖 AI 散文。
  const geographyBySceneId = new Map<number, ReturnType<typeof deriveSceneGeography>>()
  for (const scene of sheet.scenes) {
    if (scene.sceneId == null) continue
    const blocks = allShots
      .filter(shot => shot.sceneId === scene.sceneId)
      .flatMap(shot => [shot.blockingStart, shot.blockingEnd])
    geographyBySceneId.set(scene.sceneId, deriveSceneGeography({
      location: scene.location,
      screenLeft: scene.screenLeft,
      screenRight: scene.screenRight,
      axisSide: scene.axisSide,
    }, blocks))
  }
  const characters = db.select({
    id: schema.characters.id, name: schema.characters.name, canonicalName: schema.characters.canonicalName,
    identityKey: schema.characters.identityKey, imageUrl: schema.characters.imageUrl,
    finalPrompt: schema.characters.finalPrompt, referenceImages: schema.characters.referenceImages,
  })
    .from(schema.characters)
    .where(and(eq(schema.characters.dramaId, dramaId), isNull(schema.characters.deletedAt)))
    .all()
  // 资产缺口只留痕、不阻断：资产可能后补，落镜不该因为「名字暂时解析不到」把整集卡死。
  // 但静默丢弃正是 ep14 的病根——计划写了「糖葫芦车」，落镜悄悄不绑，提示词照样 @ 它。
  const assetGaps: Array<{ shotId: string; kind: 'characters' | 'props'; name: string }> = []
  const noteGap = (kind: 'characters' | 'props', raw: string, planUnitId?: string) => {
    const name = String(raw || '').trim().replace(/^@+/, '')
    if (!name || NON_ASSET_NAMES.has(name)) return
    assetGaps.push({ shotId: String(planUnitId || ''), kind, name })
  }
  const resolveCharacterId = (raw: string, planUnitId?: string) => {
    const resolution = resolvePlanAsset(episodeId, 'characters', raw, characters, planUnitId)
    if (!resolution.assetId) noteGap('characters', raw, planUnitId)
    return resolution.assetId
  }
  const props = db.select({
    id: schema.props.id, name: schema.props.name, canonicalName: schema.props.canonicalName,
    identityKey: schema.props.identityKey, imageUrl: schema.props.imageUrl,
    finalPrompt: schema.props.finalPrompt, referenceImages: schema.props.referenceImages,
  })
    .from(schema.props)
    .where(and(eq(schema.props.dramaId, dramaId), isNull(schema.props.deletedAt)))
    .all()
  const resolvePropId = (name: string, planUnitId: string) => {
    const resolution = resolvePlanAsset(episodeId, 'props', name, props, planUnitId)
    if (!resolution.assetId) noteGap('props', name, planUnitId)
    return resolution.assetId
  }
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

  const result = ((tx: Tx) => {
    const existing = tx.select({ id: schema.storyboards.id, number: schema.storyboards.storyboardNumber })
      .from(schema.storyboards)
      .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
      .all()
    if (replace && !scoped && existing.length) {
      assertStoryboardReplacementAllowed(tx, episodeId, existing.map(row => row.id))
    }
    if (view.stale) throw new Error('计划基于旧剧本，请重新生成后再落镜')
    if (document.source.inputFingerprint && planInputFingerprint(episodeId) !== document.source.inputFingerprint) throw new Error('落镜输入已变化，请重新预览；原分镜保留')
    assertApprovedPlanPair(view.id, view.version)
    // 合同字段校验收口在落库函数内部（方案 6 第 4 项）：不依赖调用方自觉，
    // 任何落镜路径都过同一套校验。空字段说明上游丢了事实，不能静默落库。
    const contractCheck = validateShotContracts(shots.map(shot => ({
      shotId: shot.shotId,
      function: shot.function,
      subject: shot.subject,
      shotSize: shot.camera?.shotSize,
      angle: shot.camera?.angle,
      movement: shot.camera?.movement,
      screenLeft: shot.screenLeft,
      screenRight: shot.screenRight,
      axisSide: shot.axisSide,
      castOnScreen: shot.castOnScreen,
      durationIntent: shot.durationIntent,
      blockingStart: shot.blockingStart,
      blockingEnd: shot.blockingEnd,
    })))
    if (contractCheck.errors.length) {
      throw new Error(`分镜合同不完整，无法落镜：${contractCheck.errors.slice(0, 5).map(issue => issue.message).join('；')}`)
    }
    let nextNumber = 1
    if (scoped) {
      nextNumber = Number(options.numberBase) || (
        existing.reduce((max, row) => Math.max(max, row.number || 0), 0) + 1000
      )
    } else if (replace && existing.length) {
      const ids = existing.map(row => row.id)
      tx.update(schema.planStoryboardMappings).set({ status: 'superseded', supersededAt: ts })
        .where(and(
          eq(schema.planStoryboardMappings.planId, view.id),
          eq(schema.planStoryboardMappings.planVersion, view.version),
          eq(schema.planStoryboardMappings.status, 'active'),
          inArray(schema.planStoryboardMappings.planShotId, shots.map(shot => shot.shotId)),
        )).run()
      tx.update(schema.storyboards).set({ deletedAt: ts, updatedAt: ts })
        .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt))).run()
      tx.update(schema.storyboardLines).set({ deletedAt: ts, updatedAt: ts })
        .where(inArray(schema.storyboardLines.storyboardId, ids)).run()
      tx.delete(schema.storyboardCharacters).where(inArray(schema.storyboardCharacters.storyboardId, ids)).run()
      tx.delete(schema.storyboardProps).where(inArray(schema.storyboardProps.storyboardId, ids)).run()
    } else if (existing.length) {
      nextNumber = existing.reduce((max, row) => Math.max(max, row.number || 0), 0) + 1
    }

    // 同步 upsert 地理卡（与 scene-planning.ts 的 async 版同表同版本语义）。
    // 落镜是同步事务，不能引入 async；因此这里用同一份派生数据直接落库。
    const geographyIdByScene = new Map<number, number>()
    for (const [sceneId, geo] of geographyBySceneId) {
      const [sceneRow] = tx.select().from(schema.scenes).where(eq(schema.scenes.id, sceneId)).all()
      if (!sceneRow || sceneRow.deletedAt) continue
      const [existing] = tx.select().from(schema.sceneGeographies)
        .where(eq(schema.sceneGeographies.sceneId, sceneId))
        .orderBy(desc(schema.sceneGeographies.version), desc(schema.sceneGeographies.id))
        .limit(1).all()
      const payload = {
        layoutJson: geo.layout,
        landmarksJson: JSON.stringify(geo.landmarks),
        cameraSidesJson: JSON.stringify(geo.cameraSides),
        axisLine: geo.axisLine,
        updatedAt: ts,
      }
      if (existing) {
        tx.update(schema.sceneGeographies).set({ ...payload, version: existing.version + 1 })
          .where(eq(schema.sceneGeographies.id, existing.id)).run()
        geographyIdByScene.set(sceneId, existing.id)
      } else {
        const inserted = tx.insert(schema.sceneGeographies).values({
          dramaId: sceneRow.dramaId,
          sceneId,
          version: 1,
          ...payload,
          canonicalSceneId: sceneRow.id,
          createdAt: ts,
        }).returning().get()
        geographyIdByScene.set(sceneId, inserted.id)
      }
    }

    const storyboardIds: number[] = []
    shots.forEach((shot, index) => {
      const editorial = editorialById.get(shot.shotId)
      const duration = Math.max(1, Math.round((editorial?.durationSeconds || shot.durationIntent) * 10) / 10)
      const slices = slicesByShot.get(shot.shotId) || []
      const tags = serializeStoryboardTags([
        'v3',
        `plan:${view.id}`,
        `plan-v${view.version}`,
        `fn:${shot.function}`,
        ...(slices.some(slice => slice.trimSeconds > 0) ? ['has-trim'] : []),
      ])
      // V3 落镜即合同：镜头合同必须由计划确定性生成，不能等摄影提示词反向解析。
      // 画面/调度/动作端点/在场人物都已由计划确定，负面约束取统一生产基线。
      const onScreenIds = [...new Set(shot.castOnScreen
        .map(name => resolveCharacterId(name, shot.shotId))
        .filter((id): id is number => typeof id === 'number'))]
      const offScreenIds = [...new Set(shot.castOffScreen
        .map(name => resolveCharacterId(name, shot.shotId))
        .filter((id): id is number => typeof id === 'number'))]
        .filter(id => !onScreenIds.includes(id))
      // 屏幕左右位/前景肩只是轴线约定，不代表这个人在画面里；但既然点名了他，
      // 就必须在画内/画外归属里落地，否则首帧构图岗会判“画内/画外归属冲突”并拒绝出图。
      // 只补画外，绝不影响画内人数。
      const sideNamedOffScreenIds = [shot.screenLeft, shot.screenRight, shot.foregroundShoulder]
        .flatMap(value => (typeof value === 'string' ? value.split(/[、,，/]/) : []))
        .map(name => resolveCharacterId(name, shot.shotId))
        .filter((id): id is number => typeof id === 'number' && !onScreenIds.includes(id))
      const finalOffScreenIds = [...new Set([...offScreenIds, ...sideNamedOffScreenIds])]
        .filter(id => !onScreenIds.includes(id))
      // 两人及以上同框必须有确定左右位：计划层缺失时用场景契约兜底，场景也缺失
      // 时按画内人物顺序建立轴线。留空会让首帧/视频模型自由换边，出现“上一镜
      // 在左、下一镜跑到右”的随机翻转。
      const onScreenNames = [...new Set(shot.castOnScreen.map(name => String(name || '').trim()).filter(Boolean))]
      const sceneSpace = sheet.scenes.find(scene => scene.label === shot.sceneLabel)
      const sceneSidesUsable = Boolean(sceneSpace?.screenLeft && sceneSpace?.screenRight
        && onScreenNames.includes(sceneSpace.screenLeft)
        && onScreenNames.includes(sceneSpace.screenRight))
      const resolvedLeft = shot.screenLeft
        || (sceneSidesUsable ? sceneSpace!.screenLeft : onScreenNames.length >= 2 ? onScreenNames[0] : null)
      const resolvedRight = shot.screenRight
        || (sceneSidesUsable ? sceneSpace!.screenRight : onScreenNames.length >= 2 ? onScreenNames[1] : null)
      const resolvedAxis = shot.axisSide
        || (resolvedLeft && resolvedRight ? sceneSpace?.axisSide || 'A' : null)
      const inserted = tx.insert(schema.storyboards).values({
        episodeId,
        sceneId: shot.sceneId,
        storyboardNumber: nextNumber + index,
        title: titleOf(shot),
        location: shot.sceneLabel,
        time: timeByScene.get(`${shot.sceneId ?? ''}|${shot.sceneLabel}`) || null,
        shotType: shot.function,
        // V3 的 shot_type 存镜头功能，景别独立存列；两者不能混用。
        shotSize: shot.camera.shotSize,
        angle: shot.camera.angle,
        movement: shot.camera.movement,
        description: descriptionOf(shot, beatsById, document.layers.specialistDescriptions?.[shot.shotId] || []),
        videoPrompt: '',
        transition: editorial?.transitionIn || 'cut',
        continuity: shot.blockingEnd,
        duration,
        status: scoped ? 'staging' : 'pending',
        stagingJobId: scoped ? options.stagingJobId ?? null : null,
        tags,
        coverageType: shot.function,
        axisSide: resolvedAxis,
        // 空镜没有画内人物，不能把场景级左右位当成画内调度。
        screenLeft: resolvedLeft && onScreenIds.length ? JSON.stringify([resolvedLeft]) : null,
        screenRight: resolvedRight && onScreenIds.length ? JSON.stringify([resolvedRight]) : null,
        foregroundShoulder: shot.foregroundShoulder,
        castOnScreen: JSON.stringify(onScreenIds),
        castOffScreen: JSON.stringify(finalOffScreenIds),
        blockingStart: shot.blockingStart,
        blockingEnd: shot.blockingEnd,
        actionStart: shot.blockingStart,
        actionEnd: shot.blockingEnd,
        // D1 段级方案的站位与纵深：提示层据此写远近，不再由模型猜。
        stagingJson: shot.stagingPositions?.length ? JSON.stringify(shot.stagingPositions) : null,
        gazeTarget: shot.gazeTarget,
        negativeConstraints: STORYBOARD_BASELINE_NEGATIVE_CONSTRAINTS,
        // 场景地理卡外键：位置事实已由系统派生落库，供审计与跨镜一致性校验。
        sceneGeographyId: shot.sceneId != null ? geographyIdByScene.get(shot.sceneId) ?? null : null,
        contractVersion: 1,
        planUnitId: shot.shotId,
        planId: view.id,
        planKind: 'v3',
        planVersion: view.version,
        segmentKey: segmentKeyOfShot(shot),
        generationProfileJson: document.layers.generationProfile ? JSON.stringify(document.layers.generationProfile) : null,
        generationSlicesJson: slices.length ? JSON.stringify(slices) : null,
        directorShotIdsJson: (directorShotIdsByShot.get(shot.shotId) || []).length
          ? JSON.stringify([...new Set(directorShotIdsByShot.get(shot.shotId))])
          : null,
        createdAt: ts,
        updatedAt: ts,
      }).returning({ id: schema.storyboards.id }).get()
      storyboardIds.push(inserted.id)
      const existingMapping = tx.select().from(schema.planStoryboardMappings).where(and(
        eq(schema.planStoryboardMappings.planId, view.id),
        eq(schema.planStoryboardMappings.planVersion, view.version),
        eq(schema.planStoryboardMappings.planShotId, shot.shotId),
        eq(schema.planStoryboardMappings.status, 'active'),
      )).get()
      if (existingMapping) {
        throw new Error(`计划镜 ${shot.shotId} 已落镜为第 ${existingMapping.storyboardId} 镜，不能重复映射`)
      }
      tx.insert(schema.planStoryboardMappings).values({
        planId: view.id,
        planVersion: view.version,
        planShotId: shot.shotId,
        storyboardId: inserted.id,
        status: 'active',
        createdAt: ts,
      }).run()
      const characterIds = [...new Set([
        ...shot.castOnScreen,
        ...shot.castOffScreen,
        ...shot.speakers,
        ...(shot.listener ? [shot.listener] : []),
        ...(shot.speakerOffscreen ? [shot.speakerOffscreen] : []),
      ].map(name => resolveCharacterId(name, shot.shotId)).filter((id): id is number => typeof id === 'number'))]
      const propIds = [...new Set(shot.props.map(name => resolvePropId(name, shot.shotId)).filter((id): id is number => typeof id === 'number'))]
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
          characterId: resolveCharacterId(speakerName, shot.shotId) || null,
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
  })(tx)
  const mapped = new Set(tx.select({ planShotId: schema.planStoryboardMappings.planShotId })
    .from(schema.planStoryboardMappings)
    .where(and(
      eq(schema.planStoryboardMappings.planId, view.id),
      eq(schema.planStoryboardMappings.planVersion, view.version),
      eq(schema.planStoryboardMappings.status, 'active'),
    )).all().map(row => row.planShotId))
  const missing = shots.map(shot => shot.shotId).filter(shotId => !mapped.has(shotId))
  if (missing.length) throw new Error(`计划落镜映射不完整：${missing.join('、')}`)
  const warnings = [...new Map(assetGaps.map(gap => [`${gap.kind}|${gap.name}`, gap])).values()]
    .map(gap => ({
      ruleId: 'PLAN-ASSET-MISSING',
      severity: 'warning' as const,
      message: `计划镜 ${gap.shotId || '（未标镜号）'} 的${gap.kind === 'characters' ? '角色' : '道具'}「${gap.name}」在项目资产里找不到，未绑定参考图`,
      evidence: `${gap.shotId}|${gap.kind}|${gap.name}`,
      action: gap.kind === 'props'
        ? '在资产里补建该道具后重新落镜；若它是场景固定物（摊位/载具/地标），让 D1 段级方案改标 kind=landmark，不要写进 propsOnScreen'
        : '在资产里补建该角色后重新落镜；或让 D1 段级方案改用资产清单里的名字',
    }))
  if (warnings.length) {
    logTaskWarn('PlanApply', 'asset-missing', {
      planId: view.id,
      planVersion: view.version,
      episodeId,
      warnings: warnings.map(item => item.message),
    })
  }
  linkSoundPlanCuesToStoryboardsInTransaction(tx, result.planId, result.planVersion)
  return { ...result, warnings }
}

export function applyPlanDocument(planId: number, options: ApplyPlanOptions = {}): ApplyPlanResult {
  const result = db.transaction(
    tx => applyPlanDocumentInTransaction(tx, planId, options),
    { behavior: 'immediate' },
  )
  // Contract parsing is a deterministic projection of the committed plan. It
  // is repeated by generation preparation and never substitutes the plan gate.
  for (const storyboardId of result.storyboardIds) syncStoryboardContractSync(storyboardId)
  return result
}
