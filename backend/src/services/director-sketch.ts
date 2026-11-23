/** D0/D1 关键导演草图：提示词、图片任务关联、审批；不是成片首帧。 */
import { and, desc, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { getActiveConfig, getConfigById } from './ai.js'
import { imageModelSupportsReferenceImages, imageReferenceLimit } from './model-capabilities.js'
import { getDirectorPlan, type DirectorPlanView } from './director-plan.js'
import { generateImage } from './generation.js'

export interface DirectorSketchView {
  id: number
  plan_id: number
  plan_version: number
  episode_id: number
  drama_id: number
  stage: string
  director_shot_id: string
  prompt: string
  negative_prompt: string | null
  reference_images: string[]
  size: string | null
  status: string
  task_id: number | null
  asset_url: string | null
  local_path: string | null
  error: string | null
  created_by: string | null
  approved_by: string | null
  approved_at: string | null
  approval_note: string | null
  created_at: string
  updated_at: string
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

function sketchView(row: typeof schema.directorSketches.$inferSelect): DirectorSketchView {
  let referenceImages: string[] = []
  try {
    referenceImages = JSON.parse(row.referenceImagesJson || '[]')
  } catch {
    referenceImages = []
  }
  return {
    id: row.id,
    plan_id: row.planId,
    plan_version: row.planVersion,
    episode_id: row.episodeId,
    drama_id: row.dramaId,
    stage: row.stage,
    director_shot_id: row.directorShotId,
    prompt: row.prompt,
    negative_prompt: row.negativePrompt,
    reference_images: referenceImages,
    size: row.size,
    status: row.status,
    task_id: row.taskId,
    asset_url: row.assetUrl,
    local_path: row.localPath,
    error: row.errorMsg,
    created_by: row.createdBy,
    approved_by: row.approvedBy,
    approved_at: row.approvedAt,
    approval_note: row.approvalNote,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

export function buildDirectorSketchPrompt(
  plan: DirectorPlanView,
  keyShot: AnyRecord,
  aspectRatio = '16:9',
): { prompt: string; negativePrompt: string } {
  const stageLabel = plan.stage === 'preproduction' ? 'D0 剧本预演' : 'D1 镜头预演'
  const coverage = record(keyShot.coverage) || record(keyShot.camera) || {}
  const blocking = record(keyShot.blocking) || {}
  const performance = record(keyShot.performance) || {}
  const soundVfx = record(keyShot.soundVfx) || {}
  const sourceRefs = array(keyShot.sourceRefs).map(ref => text(record(ref)?.text)).filter(Boolean)
  const coverageText = [
    text(coverage.shotSize || coverage.shot_size) && `景别 ${text(coverage.shotSize || coverage.shot_size)}`,
    text(coverage.angle) && `角度 ${text(coverage.angle)}`,
    text(coverage.cameraSide) && `机位侧 ${text(coverage.cameraSide)}`,
    text(coverage.axisSide) && `轴线 ${text(coverage.axisSide)}`,
    text(coverage.foregroundShoulder) && `前景肩 ${text(coverage.foregroundShoulder)}`,
  ].filter(Boolean).join('；')
  const blockingText = Object.entries(blocking)
    .map(([key, value]) => text(value) ? `${key}=${text(value)}` : '')
    .filter(Boolean)
    .join('；')
  const performanceText = Object.entries(performance)
    .map(([key, value]) => text(value) ? `${key}=${text(value)}` : '')
    .filter(Boolean)
    .join('；')
  const vfxText = Object.entries(soundVfx)
    .map(([key, value]) => text(value) ? `${key}=${text(value)}` : '')
    .filter(Boolean)
    .join('；')
  const prompt = [
    `导演关键镜头草图，${stageLabel}，${aspectRatio}，线稿/灰阶故事板风格，清晰的构图和人物站位，可用作拍摄沟通，不要最终质感。`,
    `场景：${text(keyShot.sceneKey) || '未指定'}；目的：${text(keyShot.purpose) || '未写'}；关键 Beat：${array(keyShot.beatIds).map(text).filter(Boolean).join('、') || '未写'}。`,
    coverageText ? `覆盖：${coverageText}。` : '',
    blockingText ? `站位/调度：${blockingText}。` : '',
    performanceText ? `表演/反应：${performanceText}。` : '',
    vfxText ? `氛围/群演/VFX：${vfxText}。` : '',
    sourceRefs.length ? `剧本依据：${sourceRefs.join(' / ').slice(0, 400)}。` : '',
    `草图为近似预演，不写文字、字幕、水印、镜号，不替代角色/场景资产。`,
  ].filter(Boolean).join('\n')
  return {
    prompt,
    negativePrompt: '文字, 字幕, 水印, 镜号, 最终渲染, 照片级, 多余人物, 身份漂移, 场景翻面, 低清晰度',
  }
}

export function resolveDirectorSketchReferenceImages(
  plan: DirectorPlanView,
  keyShot: AnyRecord,
  provider: string | null | undefined,
  model: string | null | undefined,
): string[] {
  if (!imageModelSupportsReferenceImages(provider, model)) return []
  const limit = imageReferenceLimit(provider, model) || 4
  const keySceneKey = text(keyShot.sceneKey)
  const scene = array(record(plan.document.plan)?.scenes)
    .map(record)
    .find(item => text(item?.sceneKey) === keySceneKey)
  const location = text(scene?.location)
  const time = text(scene?.time)
  const refs: string[] = []
  if (location) {
    const sceneRow = db.select().from(schema.scenes)
      .where(and(
        eq(schema.scenes.dramaId, plan.drama_id),
        isNull(schema.scenes.deletedAt),
      ))
      .all()
      .find(item => item.location === location && (!time || !item.time || item.time === time))
    const sceneRef = sceneRow?.imageUrl || ''
    if (sceneRef) refs.push(sceneRef)
  }
  const names = unique([
    ...array(scene?.cast).map(text),
    ...array(keyShot.performanceCast).map(text),
  ])
  for (const name of names) {
    const character = db.select().from(schema.characters)
      .where(and(
        eq(schema.characters.dramaId, plan.drama_id),
        eq(schema.characters.name, name),
        isNull(schema.characters.deletedAt),
      ))
      .get()
    if (character?.imageUrl) refs.push(character.imageUrl)
    if (refs.length >= limit) break
  }
  return unique(refs).slice(0, limit)
}

function defaultSize(aspectRatio: string): string {
  if (aspectRatio === '9:16') return '1024x1792'
  if (aspectRatio === '1:1') return '1024x1024'
  if (aspectRatio === '4:3') return '1280x1024'
  return '1792x1024'
}

export function listDirectorSketches(planId: number): DirectorSketchView[] {
  const rows = db.select().from(schema.directorSketches)
    .where(eq(schema.directorSketches.planId, planId))
    .orderBy(desc(schema.directorSketches.id))
    .all()
  // 同一关键镜头只暴露最新一张；历史记录保留在库中但不混进当前视图。
  const seen = new Set<string>()
  return rows
    .filter(row => {
      if (seen.has(row.directorShotId)) return false
      seen.add(row.directorShotId)
      return true
    })
    .map(sketchView)
}

export function getDirectorSketch(id: number): DirectorSketchView | null {
  const row = db.select().from(schema.directorSketches).where(eq(schema.directorSketches.id, id)).get()
  return row ? sketchView(row) : null
}

export interface CreateDirectorSketchesInput {
  directorShotIds?: string[]
  configId?: number
  model?: string
  size?: string
  referenceImages?: string[]
  createdBy?: string
}

export interface CreateDirectorSketchesResult {
  sketches: DirectorSketchView[]
  errors: Array<{ directorShotId: string; error: string }>
}

export async function createDirectorSketches(
  planId: number,
  input: CreateDirectorSketchesInput,
  deps: { enqueueImage?: typeof generateImage } = {},
): Promise<CreateDirectorSketchesResult> {
  const plan = getDirectorPlan(planId)
  if (!plan) throw new Error('导演计划不存在')
  if (plan.stale) throw new Error('导演计划基于旧源材料/旧剧本，不能生成草图')
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, plan.episode_id)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const drama = db.select().from(schema.dramas).where(eq(schema.dramas.id, plan.drama_id)).get()
  const keyShots = array(record(plan.document.plan)?.keyShots)
  const byId = new Map(keyShots.map(shot => [text(record(shot)?.directorShotId || record(shot)?.shotId), shot]))
  const selectedIds = input.directorShotIds?.length
    ? [...new Set(input.directorShotIds.map(text).filter(Boolean))]
    : [...byId.keys()]
  if (!selectedIds.length) throw new Error('D0/D1 没有可生成的关键导演镜头')
  if (selectedIds.length > 8) throw new Error('每批最多生成 8 张关键导演草图')
  const missing = selectedIds.filter(id => !byId.has(id))
  if (missing.length) throw new Error(`关键导演镜头不存在：${missing.join('、')}`)
  const size = input.size || defaultSize(String(drama?.aspectRatio || '16:9'))
  const inputReferences = (input.referenceImages || []).filter(Boolean)
  const imageConfig = input.configId
    ? (await getConfigById(input.configId)) ?? await getActiveConfig('image')
    : await getActiveConfig('image')
  const enqueue = deps.enqueueImage || generateImage
  const sketches: DirectorSketchView[] = []
  const errors: Array<{ directorShotId: string; error: string }> = []
  const ts = now()

  for (const directorShotId of selectedIds) {
    const keyShot = byId.get(directorShotId)
    if (!keyShot) continue
    const { prompt, negativePrompt } = buildDirectorSketchPrompt(plan, keyShot, String(drama?.aspectRatio || '16:9'))
    const referenceImages = inputReferences.length
      ? inputReferences
      : resolveDirectorSketchReferenceImages(plan, keyShot, imageConfig?.provider, input.model || imageConfig?.model)
    // 同一镜头重建时旧图退居历史，当前视图只保留最新一张，避免列表和镜头板错位。
    db.update(schema.directorSketches)
      .set({ status: 'superseded', updatedAt: ts })
      .where(and(
        eq(schema.directorSketches.planId, plan.id),
        eq(schema.directorSketches.directorShotId, directorShotId),
      ))
      .run()
    const row = db.insert(schema.directorSketches).values({
      planId: plan.id,
      planVersion: plan.version,
      episodeId: plan.episode_id,
      dramaId: plan.drama_id,
      stage: plan.stage,
      directorShotId,
      prompt,
      negativePrompt,
      referenceImagesJson: referenceImages.length ? JSON.stringify(referenceImages) : null,
      size,
      status: 'pending',
      createdBy: input.createdBy || 'local-operator',
      createdAt: ts,
      updatedAt: ts,
    }).returning().get()
    try {
      const taskId = await enqueue({
        directorSketchId: row.id,
        dramaId: plan.drama_id,
        prompt,
        model: input.model,
        size,
        referenceImages: referenceImages.length ? referenceImages : undefined,
        configId: input.configId,
      })
      db.update(schema.directorSketches)
        .set({ taskId, status: 'generating', updatedAt: now() })
        .where(and(
          eq(schema.directorSketches.id, row.id),
          eq(schema.directorSketches.status, 'pending'),
        ))
        .run()
      sketches.push(getDirectorSketch(row.id)!)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      db.update(schema.directorSketches)
        .set({ status: 'failed', errorMsg: message, updatedAt: now() })
        .where(eq(schema.directorSketches.id, row.id))
        .run()
      sketches.push(getDirectorSketch(row.id)!)
      errors.push({ directorShotId, error: message })
    }
  }
  return { sketches, errors }
}

export function approveDirectorSketch(id: number, input: { approvedBy?: string; note?: string } = {}): DirectorSketchView {
  const sketch = getDirectorSketch(id)
  if (!sketch) throw new Error('导演草图不存在')
  if (sketch.status !== 'completed') throw new Error('只有已完成的导演草图才能批准')
  const ts = now()
  db.update(schema.directorSketches)
    .set({
      status: 'approved',
      approvedBy: input.approvedBy || 'local-operator',
      approvedAt: ts,
      approvalNote: String(input.note || '').trim() || null,
      updatedAt: ts,
    })
    .where(eq(schema.directorSketches.id, id))
    .run()
  return getDirectorSketch(id)!
}

export function rejectDirectorSketch(id: number, note?: string): DirectorSketchView {
  const sketch = getDirectorSketch(id)
  if (!sketch) throw new Error('导演草图不存在')
  if (sketch.status !== 'completed' && sketch.status !== 'failed') throw new Error('当前草图状态不能拒绝')
  db.update(schema.directorSketches)
    .set({ status: 'rejected', approvalNote: String(note || '').trim() || null, updatedAt: now() })
    .where(eq(schema.directorSketches.id, id))
    .run()
  return getDirectorSketch(id)!
}