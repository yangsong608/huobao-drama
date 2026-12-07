/**
 * 声音计划领域命令。
 *
 * 计划阶段只接受稳定计划镜身份。真实 storyboardId 是落镜后的派生关联，
 * 不是保存声音计划的前置条件；声音对象也永远不写 videoPrompt。
 */
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { getPlanDocument } from './storyboard-plan-document.js'
import { buildShotSoundDelta, type ShotSoundCue } from './storyboard-sound.js'
import {
  ensureSceneSoundLayers,
  normalizeSceneSoundUnits,
  type SoundDesignCue,
  type SoundDesignShot,
} from './storyboard-sound-design.js'
import { contractHash } from './production-contracts.js'
import {
  deriveCrowdEvidence,
  filterUnsupportedCrowd,
  healSoundPlanForRead,
  sanitizeSoundPlanSummary,
  summaryDeclaresNoCrowd,
  type CrowdEvidenceShot,
} from './sound-plan-crowd.js'

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * 系统自修（方案阶段 6）：summary 声明删除/不设 crowd，cues 却仍保留同类条目，
 * 是系统自己制造的自相矛盾。收口到落库函数内部，让 AI 岗位工具路径与自动化路径共享，
 * 不依赖调用方自觉。幂等：没有冲突时原样返回。
 */
export function reconcileSoundPlanSummaryCues<T extends {
  summary?: string
  cues: Array<{ kind: string; unitKey?: string; description?: string }>
}>(draft: T): T {
  const summary = String(draft.summary || '')
  if (!summaryDeclaresNoCrowd(summary)) return draft
  const kept = draft.cues.filter(cue => cue.kind !== 'crowd')
  if (!kept.length || kept.length === draft.cues.length) return draft
  return {
    ...draft,
    summary: `${summary}（系统自修：已按声明移除 ${draft.cues.length - kept.length} 条冲突的 crowd 线索）`.slice(0, 2000),
    cues: kept,
  } as T
}

const cueSchema = z.object({
  unitKey: z.string().trim().min(1).max(120),
  unitLabel: z.string().trim().max(120).optional(),
  kind: z.enum(['bgm', 'ambience', 'crowd', 'sfx', 'silence']),
  fromPlanShotId: z.string().trim().min(1),
  toPlanShotId: z.string().trim().min(1),
  description: z.string().trim().min(1).max(4000),
  intensity: z.string().trim().max(200).optional(),
  entry: z.string().trim().max(500).optional(),
  exit: z.string().trim().max(500).optional(),
  delivery: z.enum(['native', 'post']).optional(),
}).strict()

const inputSchema = z.object({
  planId: z.number().int().positive(),
  planVersion: z.number().int().positive().optional(),
  summary: z.string().trim().max(2000).optional(),
  delivery: z.enum(['native', 'post']),
  cues: z.array(cueSchema),
}).strict()

export type SoundPlanContractInput = z.infer<typeof inputSchema>
export type SoundPlanContractCue = z.infer<typeof cueSchema>

interface NormalizedCue extends SoundPlanContractCue {
  fromShotId: number | null
  toShotId: number | null
  fromShotNumber: number
  toShotNumber: number
  startMs: number
  endMs: number
}

function mappingLookup(planId: number, planVersion: number, conn: Executor = db) {
  return new Map(
    conn.select().from(schema.planStoryboardMappings).where(and(
      eq(schema.planStoryboardMappings.planId, planId),
      eq(schema.planStoryboardMappings.planVersion, planVersion),
      eq(schema.planStoryboardMappings.status, 'active'),
    )).all().map(row => [row.planShotId, row.storyboardId]),
  )
}

function compareValues(left: string, right: string, values: Map<string, number>) {
  return (values.get(left) || 0) - (values.get(right) || 0)
}

type BoundDesignCue = SoundDesignCue & {
  from_plan_shot_id: string
  to_plan_shot_id: string
}

function rebindPlanShotIds(cues: BoundDesignCue[], planShots: Array<{ shotId: string }>) {
  for (const cue of cues) {
    const fromPlanShotId = planShots[cue.from_shot_number - 1]?.shotId
    const toPlanShotId = planShots[cue.to_shot_number - 1]?.shotId
    if (!fromPlanShotId || !toPlanShotId) throw new Error('声音线索没有匹配到稳定计划镜')
    cue.from_plan_shot_id = fromPlanShotId
    cue.to_plan_shot_id = toPlanShotId
  }
}

/** 跨场景拆分后同类独占层可能相邻覆盖，合并重叠区间而不是把有效线索判为冲突。 */
export function collapseExclusiveCueOverlaps(cues: BoundDesignCue[]): void {
  const exclusive = new Set(['bgm', 'ambience', 'silence'])
  const merged: BoundDesignCue[] = []
  for (const raw of [...cues].sort((a, b) => a.from_shot_number - b.from_shot_number || a.to_shot_number - b.to_shot_number)) {
    const cue = { ...raw }
    const target = exclusive.has(cue.kind)
      ? merged.find(item => item.kind === cue.kind
        && item.from_shot_number <= cue.to_shot_number
        && cue.from_shot_number <= item.to_shot_number)
      : undefined
    if (!target) {
      merged.push(cue)
      continue
    }
    const descriptions = [...new Set([target.description, cue.description].map(item => String(item || '').trim()).filter(Boolean))]
    target.from_shot_number = Math.min(target.from_shot_number, cue.from_shot_number)
    target.to_shot_number = Math.max(target.to_shot_number, cue.to_shot_number)
    target.description = descriptions.join('；').slice(0, 4000)
    target.unit_key = target.unit_key || cue.unit_key
  }
  cues.splice(0, cues.length, ...merged)
}

export function saveSoundPlanFromDocument(raw: unknown) {
  // 自修收口：所有写入路径（AI 岗位工具 / 自动化返修）都在这里按 summary 声明清除冲突 crowd。
  const rawObject = raw && typeof raw === 'object' ? raw as Record<string, any> : null
  const reconciledRaw = rawObject && Array.isArray(rawObject.cues)
    ? reconcileSoundPlanSummaryCues(rawObject as { summary?: string; cues: Array<{ kind: string; unitKey?: string; description?: string }> })
    : raw
  const input = inputSchema.parse(reconciledRaw)
  const view = getPlanDocument(input.planId)
  if (!view) throw new Error('声音计划必须引用存在的 V3 分镜计划')
  if (input.planVersion != null && input.planVersion !== view.version) throw new Error('分镜计划版本已变化')
  if (view.document.source.invalidatedReason) throw new Error(view.document.source.invalidatedReason)
  if (view.stale) throw new Error('分镜计划依据的剧本或 D1 已变化，不能保存声音计划')
  if (!['draft', 'confirmed'].includes(view.status)) throw new Error('当前分镜计划状态不能保存声音计划')

  const planShots = view.document.layers.shotPlan.shots
  if (!planShots.length) throw new Error('分镜计划没有可设计声音的计划镜')
  const shotIds = new Set(planShots.map(shot => shot.shotId))
  const shotOrder = new Map(planShots.map((shot, index) => [shot.shotId, index]))
  const shotByLabel = new Map(planShots.map((shot, index) => [String(shot.sceneLabel || '').trim(), shot]))
  const sceneByShot = new Map(planShots.map(shot => [shot.shotId, shot]))
  const mapping = mappingLookup(view.id, view.version)

  const previewNumbers = new Map<string, number>()
  const plannedTimes = new Map<string, { startMs: number; endMs: number }>()
  let cursor = 0
  planShots.forEach((shot, index) => {
    const durationMs = Math.max(500, Math.round(Number(shot.durationIntent || 5) * 1000))
    previewNumbers.set(shot.shotId, index + 1)
    plannedTimes.set(shot.shotId, { startMs: cursor, endMs: cursor + durationMs })
    cursor += durationMs
  })

  const normalized: NormalizedCue[] = input.cues.map((cue, index) => {
    const label = `第 ${index + 1} 条声音线索`
    if (!shotIds.has(cue.fromPlanShotId) || !shotIds.has(cue.toPlanShotId)) {
      throw new Error(`${label}引用了不存在的计划镜；只能使用当前分镜计划的 planShotId`)
    }
    if (compareValues(cue.fromPlanShotId, cue.toPlanShotId, shotOrder) > 0) {
      throw new Error(`${label}起止计划镜顺序颠倒`)
    }
    if (cue.delivery && cue.delivery !== input.delivery) {
      throw new Error(`${label}的 delivery 与整集声音模式不一致`)
    }
    const fromNumber = previewNumbers.get(cue.fromPlanShotId)!
    const toNumber = previewNumbers.get(cue.toPlanShotId)!
    return {
      ...cue,
      fromShotId: mapping.get(cue.fromPlanShotId) ?? null,
      toShotId: mapping.get(cue.toPlanShotId) ?? null,
      fromShotNumber: fromNumber,
      toShotNumber: toNumber,
      startMs: plannedTimes.get(cue.fromPlanShotId)!.startMs,
      endMs: plannedTimes.get(cue.toPlanShotId)!.endMs,
    }
  })

  const designShots: SoundDesignShot[] = planShots.map((shot, index) => ({
    storyboardNumber: index + 1,
    sceneId: shot.sceneId,
    location: shot.sceneLabel || null,
    time: null,
    atmosphere: null,
    description: shot.sourceExcerpt || shot.reason || null,
  }))
  const designCues: Array<SoundDesignCue & {
    from_plan_shot_id: string
    to_plan_shot_id: string
  }> = normalized.map(cue => ({
    unit_key: cue.unitKey,
    unit_label: cue.unitLabel,
    kind: cue.kind,
    delivery: cue.delivery || input.delivery,
    from_shot_number: cue.fromShotNumber,
    to_shot_number: cue.toShotNumber,
    description: cue.description,
    intensity: cue.intensity,
    entry: cue.entry,
    exit: cue.exit,
    from_plan_shot_id: cue.fromPlanShotId,
    to_plan_shot_id: cue.toPlanShotId,
  }))

  // 群众在场依据：只有剧本原文或分镜计划的在场主体写明群众/人群在场，crowd 才成立。
  // 无依据的 crowd 由系统移除并留痕，不要求用户确认或修改业务事实。
  const episodeRow = db.select({ script: schema.episodes.scriptContent, content: schema.episodes.content })
    .from(schema.episodes)
    .where(eq(schema.episodes.id, view.episode_id))
    .get()
  const crowdEvidence = deriveCrowdEvidence({
    script: episodeRow?.script || episodeRow?.content || '',
    shots: planShots as unknown as CrowdEvidenceShot[],
  })
  const declaresNoCrowd = summaryDeclaresNoCrowd(input.summary || '')
  const crowdFiltered = filterUnsupportedCrowd(designCues, {
    evidence: crowdEvidence,
    declaresNoCrowd,
  })
  const selfHealNotes: string[] = []
  if (crowdFiltered.removed.length) {
    designCues.splice(0, designCues.length, ...crowdFiltered.kept)
    selfHealNotes.push(`已按群众在场依据移除 ${crowdFiltered.removed.length} 条无依据的 crowd 线索`)
  }
  // summary 只能声明声音线索范围内的交付；对白由配音环节交付，不得声称已交付逐字对白。
  const sanitizedSummary = sanitizeSoundPlanSummary(input.summary || '')
  if (sanitizedSummary.changed) selfHealNotes.push(...sanitizedSummary.notes)
  let effectiveSummary = sanitizedSummary.summary
  if (selfHealNotes.length && !effectiveSummary.includes('系统自修')) {
    effectiveSummary = `${effectiveSummary.replace(/[；;。]+$/, '')}；（系统自修：${selfHealNotes.join('；')}）`.slice(0, 2000)
  }
  const generated = ensureSceneSoundLayers(designShots, designCues, input.delivery)
  normalizeSceneSoundUnits(designShots, designCues)
  for (const cue of generated) {
    const fromPlanShotId = planShots[cue.from_shot_number - 1]?.shotId
    const toPlanShotId = planShots[cue.to_shot_number - 1]?.shotId
    if (!fromPlanShotId || !toPlanShotId) throw new Error('环境声兜底没有匹配到稳定计划镜')
    designCues.push({
      ...cue,
      from_plan_shot_id: fromPlanShotId,
      to_plan_shot_id: toPlanShotId,
    })
  }
  normalizeSceneSoundUnits(designShots, designCues)
  // 跨场景线索可能被拆成多段，稳定计划镜身份必须按拆分后的区间重新绑定。
  rebindPlanShotIds(designCues, planShots)
  collapseExclusiveCueOverlaps(designCues)
  rebindPlanShotIds(designCues, planShots)

  const exclusive = designCues.filter(cue => !['sfx', 'crowd'].includes(cue.kind))
  for (let left = 0; left < exclusive.length; left += 1) {
    for (let right = left + 1; right < exclusive.length; right += 1) {
      const a = exclusive[left]
      const b = exclusive[right]
      if (a.kind === b.kind
        && a.from_shot_number <= b.to_shot_number
        && b.from_shot_number <= a.to_shot_number) {
        throw new Error(`${a.kind} 线索在计划镜 ${Math.max(a.from_shot_number, b.from_shot_number)}-${Math.min(a.to_shot_number, b.to_shot_number)} 重叠`)
      }
    }
  }
  for (let previewNumber = 1; previewNumber <= planShots.length; previewNumber += 1) {
    const covering = designCues.filter(cue =>
      cue.from_shot_number <= previewNumber && cue.to_shot_number >= previewNumber)
    if (!covering.some(cue => cue.kind === 'ambience' || cue.kind === 'silence')) {
      throw new Error(`计划镜 ${planShots[previewNumber - 1].shotId} 没有环境声或静默层`)
    }
    const units = new Set(covering.map(cue => cue.unit_key))
    if (units.size > 1) {
      throw new Error(`计划镜 ${planShots[previewNumber - 1].shotId} 同时属于多个声音单元：${[...units].join('、')}`)
    }
  }
  for (const cue of designCues) {
    if (cue.kind !== 'ambience') continue
    const sceneIds = new Set<string>()
    for (let previewNumber = cue.from_shot_number; previewNumber <= cue.to_shot_number; previewNumber += 1) {
      const planShotId = planShots[previewNumber - 1]?.shotId
      const scene = planShotId ? shotByLabel.get(String(sceneByShot.get(planShotId)?.sceneLabel || '').trim()) : null
      if (scene) sceneIds.add(`${scene.sceneId ?? ''}|${scene.sceneLabel}`)
    }
    if (sceneIds.size > 1) throw new Error(`声音单元「${cue.unit_key}」的环境声跨场景；必须按地点和时间分段`)
  }

  const planJson = JSON.stringify({
    contractVersion: 1,
    planId: view.id,
    planVersion: view.version,
    summary: effectiveSummary,
    delivery: input.delivery,
    cues: designCues.map(cue => ({
      unit_key: cue.unit_key,
      unit_label: cue.unit_label,
      kind: cue.kind,
      from_plan_shot_id: cue.from_plan_shot_id,
      to_plan_shot_id: cue.to_plan_shot_id,
      description: cue.description,
      intensity: cue.intensity,
      entry: cue.entry,
      exit: cue.exit,
      delivery: cue.delivery,
    })),
  })

  return db.transaction(tx => {
    const versions = tx.select({ version: schema.soundPlans.version })
      .from(schema.soundPlans)
      .where(eq(schema.soundPlans.episodeId, view.episode_id))
      .all()
    const version = versions.reduce((max, row) => Math.max(max, row.version || 0), 0) + 1
    const at = now()
    const row = tx.insert(schema.soundPlans).values({
      episodeId: view.episode_id,
      dramaId: view.drama_id,
      version,
      status: 'done',
      planJson,
      fingerprint: contractHash(planJson),
      validationJson: JSON.stringify({
        errors: [],
        warnings: [],
        planId: view.id,
        planVersion: view.version,
        planShots: planShots.map(shot => shot.shotId),
        units: [...new Set(designCues.map(cue => cue.unit_key))],
      }),
      model: null,
      configId: null,
      createdAt: at,
      updatedAt: at,
    }).returning().get()

    designCues.forEach((cue, index) => {
      const timing = plannedTimes.get(cue.from_plan_shot_id)!
      const endTiming = plannedTimes.get(cue.to_plan_shot_id)!
      tx.insert(schema.soundCues).values({
        planId: row.id,
        unitKey: cue.unit_key,
        unitLabel: cue.unit_label || null,
        kind: cue.kind,
        planShotId: cue.from_plan_shot_id,
        toPlanShotId: cue.to_plan_shot_id,
        fromShotId: mapping.get(cue.from_plan_shot_id) ?? null,
        toShotId: mapping.get(cue.to_plan_shot_id) ?? null,
        fromShotNumber: cue.from_shot_number,
        toShotNumber: cue.to_shot_number,
        startMs: timing.startMs,
        endMs: endTiming.endMs,
        description: cue.description,
        intensity: cue.intensity || null,
        entry: cue.entry || null,
        exit: cue.exit || null,
        delivery: cue.delivery,
        sortOrder: index,
        generationStatus: 'idle',
        createdAt: at,
        updatedAt: at,
      }).run()
    })

    if (mapping.size) {
      for (let previewNumber = 1; previewNumber <= planShots.length; previewNumber += 1) {
        const planShotId = planShots[previewNumber - 1].shotId
        const storyboardId = mapping.get(planShotId)
        if (!storyboardId) continue
        const covering = designCues.filter(cue =>
          cue.from_shot_number <= previewNumber && cue.to_shot_number >= previewNumber)
        const unitKey = covering[0]?.unit_key || `shot-${previewNumber}`
        const section = buildShotSoundDelta({
          shotNumber: previewNumber,
          delivery: input.delivery,
          cues: covering.map(cue => ({
            kind: cue.kind,
            from_shot_number: cue.from_shot_number,
            to_shot_number: cue.to_shot_number,
            description: cue.description,
            intensity: cue.intensity,
            entry: cue.entry,
            exit: cue.exit,
          })) as ShotSoundCue[],
        })
        tx.update(schema.storyboards).set({
          soundUnitKey: unitKey,
          soundCue: JSON.stringify({
            plan_id: row.id,
            plan_shot_id: planShotId,
            unit_key: unitKey,
            cue_ids: covering.map(cue => `${cue.kind}:${cue.from_plan_shot_id}-${cue.to_plan_shot_id}`),
            delta_text: [section.bgm, section.ambience, section.crowd, section.sfx, section.silence].filter(Boolean).join('；'),
          }),
          bgmPrompt: covering.find(cue => cue.kind === 'bgm' && cue.from_shot_number === previewNumber)?.description || null,
          soundEffect: (covering.find(cue => cue.kind === 'silence' && cue.from_shot_number === previewNumber)
            || covering.find(cue => cue.kind === 'ambience' && cue.from_shot_number === previewNumber))?.description || null,
          updatedAt: at,
        }).where(eq(schema.storyboards.id, storyboardId)).run()
      }
    }

    return {
      planId: row.id,
      version: row.version,
      storyboardPlanId: view.id,
      storyboardPlanVersion: view.version,
      cueCount: designCues.length,
      unitCount: new Set(designCues.map(cue => cue.unit_key)).size,
      linkedShots: mapping.size,
    }
  }, { behavior: 'immediate' })
}

export function latestSoundPlanForStoryboardPlan(planId: number, planVersion: number, conn: Executor = db) {
  const rows = conn.select().from(schema.soundPlans)
    .where(eq(schema.soundPlans.episodeId, (() => {
      const view = getPlanDocument(planId)
      if (!view) throw new Error('分镜计划不存在')
      return view.episode_id
    })()))
    .orderBy(desc(schema.soundPlans.id))
    .all()
  return rows.find(row => {
    try {
      const value = JSON.parse(row.planJson || '{}')
      return Number(value.planId) === planId && Number(value.planVersion) === planVersion
    } catch {
      return false
    }
  }) || null
}

/**
 * 读取期自愈：把历史计划里无依据的 crowd 与「声音计划已交付逐字对白」的越权声明
 * 在展示/AI 输入侧净化，不改用户库、不改指纹，避免已批准的计划对被推翻。
 * 只用于展示与审核输入；血缘与哈希校验仍读原始行。
 */
export function healedSoundPlanRow<T extends { planJson: string | null }>(row: T): T & { healNotes: string[] } {
  let parsed: Record<string, any> = {}
  try {
    const value = JSON.parse(row.planJson || '{}')
    if (value && typeof value === 'object' && !Array.isArray(value)) parsed = value
  } catch {
    return { ...row, healNotes: [] }
  }
  const healed = healSoundPlanForRead({
    planId: Number(parsed.planId) || null,
    summary: String(parsed.summary || ''),
    cues: Array.isArray(parsed.cues) ? parsed.cues : [],
  })
  if (!healed.removedCrowd && healed.summary === String(parsed.summary || '')) {
    return { ...row, healNotes: healed.notes }
  }
  return {
    ...row,
    planJson: JSON.stringify({ ...parsed, summary: healed.summary, cues: healed.cues }),
    healNotes: healed.notes,
  }
}

function linkSoundPlanCuesInTransaction(
  tx: Tx,
  view: NonNullable<ReturnType<typeof getPlanDocument>>,
  soundPlan: typeof schema.soundPlans.$inferSelect | null,
) {
  const planId = view.id
  const planVersion = view.version
  if (!soundPlan) return null
  const mappings = mappingLookup(planId, planVersion, tx)
  if (!mappings.size) return null
  const planShots = view.document.layers.shotPlan.shots
  const shotOrder = new Map(planShots.map((shot, index) => [shot.shotId, index + 1]))
  const cues = tx.select().from(schema.soundCues)
    .where(eq(schema.soundCues.planId, soundPlan.id))
    .orderBy(schema.soundCues.sortOrder)
    .all()
  const delivery = (() => {
    try {
      return JSON.parse(soundPlan.planJson || '{}').delivery === 'post' ? 'post' as const : 'native' as const
    } catch {
      return 'native' as const
    }
  })()
  // 派生到分镜的声音增量同样按群众在场依据过滤，避免无依据的 crowd 写进分镜声音分区。
  const episodeRow = tx.select({ script: schema.episodes.scriptContent, content: schema.episodes.content })
    .from(schema.episodes)
    .where(eq(schema.episodes.id, view.episode_id))
    .get()
  const summaryText = (() => {
    try { return String(JSON.parse(soundPlan.planJson || '{}').summary || '') } catch { return '' }
  })()
  const crowdFiltered = filterUnsupportedCrowd(cues, {
    evidence: deriveCrowdEvidence({
      script: episodeRow?.script || episodeRow?.content || '',
      shots: planShots as unknown as CrowdEvidenceShot[],
    }),
    declaresNoCrowd: summaryDeclaresNoCrowd(summaryText),
  })
  const effectiveCues = crowdFiltered.kept
  const ts = now()
  for (const cue of cues) {
    if (!cue.planShotId || !cue.toPlanShotId) continue
    const fromShotId = mappings.get(cue.planShotId) ?? null
    const toShotId = mappings.get(cue.toPlanShotId) ?? null
    tx.update(schema.soundCues).set({
      fromShotId,
      toShotId,
      fromShotNumber: shotOrder.get(cue.planShotId) ?? cue.fromShotNumber,
      toShotNumber: shotOrder.get(cue.toPlanShotId) ?? cue.toShotNumber,
      updatedAt: ts,
    }).where(eq(schema.soundCues.id, cue.id)).run()
  }
  for (const [planShotId, storyboardId] of mappings) {
    const previewNumber = shotOrder.get(planShotId)
    if (!previewNumber) continue
    const covering = effectiveCues.filter(cue => {
      const from = shotOrder.get(cue.planShotId || '') || 0
      const to = shotOrder.get(cue.toPlanShotId || '') || 0
      return from <= previewNumber && to >= previewNumber
    })
    const section = buildShotSoundDelta({
      shotNumber: previewNumber,
      delivery,
      cues: covering.map(cue => ({
        kind: cue.kind,
        from_shot_number: shotOrder.get(cue.planShotId || '') || previewNumber,
        to_shot_number: shotOrder.get(cue.toPlanShotId || '') || previewNumber,
        description: cue.description,
        intensity: cue.intensity || undefined,
        entry: cue.entry || undefined,
        exit: cue.exit || undefined,
      })) as ShotSoundCue[],
    })
    tx.update(schema.storyboards).set({
      soundUnitKey: covering[0]?.unitKey || null,
      soundCue: JSON.stringify({
        plan_id: soundPlan.id,
        plan_shot_id: planShotId,
        cue_ids: covering.map(cue => `${cue.kind}:${cue.planShotId}-${cue.toPlanShotId}`),
        delta_text: [section.bgm, section.ambience, section.crowd, section.sfx, section.silence].filter(Boolean).join('；'),
      }),
      bgmPrompt: covering.find(cue => cue.kind === 'bgm' && cue.planShotId === planShotId)?.description || null,
      soundEffect: (covering.find(cue => cue.kind === 'silence' && cue.planShotId === planShotId)
        || covering.find(cue => cue.kind === 'ambience' && cue.planShotId === planShotId))?.description || null,
      updatedAt: ts,
    }).where(eq(schema.storyboards.id, storyboardId)).run()
  }
  return {
    soundPlanId: soundPlan.id,
    linkedCues: cues.filter(cue => cue.planShotId && cue.toPlanShotId).length,
    mappedShots: mappings.size,
  }
}

export function linkSoundPlanCuesToStoryboardsInTransaction(tx: Tx, planId: number, planVersion: number) {
  const view = getPlanDocument(planId)
  if (!view || view.version !== planVersion) throw new Error('落镜关联引用的分镜计划不存在或版本已变化')
  return linkSoundPlanCuesInTransaction(
    tx,
    view,
    latestSoundPlanForStoryboardPlan(planId, planVersion, tx),
  )
}

/** 落镜后只补真实分镜关联和声音字段；短视频提示仍只由摄影修订负责。 */
export function linkSoundPlanCuesToStoryboards(planId: number, planVersion: number) {
  const view = getPlanDocument(planId)
  if (!view || view.version !== planVersion) throw new Error('落镜关联引用的分镜计划不存在或版本已变化')
  return db.transaction(tx => linkSoundPlanCuesInTransaction(
    tx,
    view,
    latestSoundPlanForStoryboardPlan(planId, planVersion, tx),
  ), { behavior: 'immediate' })
}
