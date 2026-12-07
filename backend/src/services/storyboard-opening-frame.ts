import { createHash } from 'node:crypto'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getStoryboardContract } from './storyboard-contract.js'
import { getDramaStylePrompt } from './style-preset.js'

type ShotContract = NonNullable<Awaited<ReturnType<typeof getStoryboardContract>>>
type Reference = { kind: 'scene' | 'character' | 'prop'; id: number; name: string; url: string }
export interface OpeningFrameInput {
  contract: ShotContract
  scene: string
  style: string
  shotType: string
  angle: string
  references: Reference[]
  /** 场景时间（深夜/清晨…）；首帧没有时间就无法锁定光线与色温。 */
  sceneTime?: string
  /** 场景光线描述；优先于模型自由发挥。 */
  sceneLighting?: string
  /** 场景空间描述（材质、地标、陈设），保证首帧与场景设定图同一处地方。 */
  sceneSetting?: string
}

export class OpeningFrameError extends Error {
  constructor(public code: string, message: string) { super(message) }
}

// 景别防护收口到 shot-size-guard.ts（方案阶段 6.2），首帧与视频提示词链路共用。
// re-export 保持既有调用不变。
export { shotSizeLabel } from './shot-size-guard.js'
import { shotSizeLabel } from './shot-size-guard.js'

/** 从 V3 镜头描述里的【D1-CAMERA-V1】读取计划中真实的景别/角度/运镜。 */
export function cameraFromDescription(description: string | null | undefined): { shotSize: string; angle: string; movement: string } {
  const raw = String(description || '')
  const marker = /【D1-CAMERA-V1】([^\s【]+)/.exec(raw)?.[1] || ''
  const pick = (label: string) => new RegExp(`${label}=([a-z_]+)`, 'i').exec(marker)?.[1] || ''
  return { shotSize: pick('景别'), angle: pick('角度'), movement: pick('运镜') }
}

export function compileOpeningFrame(input: OpeningFrameInput) {
  const c = input.contract
  const missing = [
    !c.contract_version && 'contract_version',
    !input.scene.trim() && 'scene',
    !c.action_start?.trim() && 'action_start',
    !c.negative_constraints?.trim() && 'negative_constraints',
    ...c.cast_on_screen.filter(person => !person.name).map(person => `character:${person.id}`),
  ].filter(Boolean)
  if (missing.length) throw new OpeningFrameError('OPENING_INPUT_MISSING', `首帧合同缺项：${missing.join('、')}`)
  const onIds = new Set(c.cast_on_screen.map(person => person.id))
  if (c.cast_off_screen.some(person => onIds.has(person.id))) {
    throw new OpeningFrameError('OPENING_CAST_CONFLICT', '画内与画外人物重复，请修复镜头合同')
  }
  const references = input.references.filter(ref => ref.kind !== 'character' || onIds.has(ref.id))
  const prompt = [
    'Create one coherent cinematic opening frame at t=0. Depict only the saved starting state; do not advance the action or create a sequence.',
    `Scene: ${input.scene}.`,
    input.sceneSetting && `Setting: ${input.sceneSetting}.`,
    input.sceneTime && `Time: ${input.sceneTime}.`,
    input.sceneLighting && `Lighting: ${input.sceneLighting}.`,
    input.style && `Visual style: ${input.style}.`,
    input.shotType && `Shot size: ${input.shotType}.`,
    input.angle && `Camera angle: ${input.angle}.`,
    c.cast_on_screen.length ? `Visible cast: ${c.cast_on_screen.map(person => person.name).join('、')}.` : 'Empty shot: no visible people.',
    c.cast_off_screen.length && `Offscreen only, do not depict: ${c.cast_off_screen.map(person => person.name).join('、')}.`,
    c.screen_left.length && `Screen left: ${c.screen_left.join('、')}.`,
    c.screen_right.length && `Screen right: ${c.screen_right.join('、')}.`,
    c.axis_side && `Preserve axis side: ${c.axis_side}.`,
    c.foreground_shoulder && `Foreground shoulder: ${c.foreground_shoulder}.`,
    c.blocking_start && `Starting blocking: ${c.blocking_start}.`,
    `Starting state: ${c.action_start}.`,
    c.gaze_target && `Starting gaze: ${c.gaze_target}.`,
    `Constraints: ${c.negative_constraints}`,
    'Keep every visible face readable: no weapon, hair, foreground shoulder, smoke or VFX may cover eyes, nose or mouth.',
    ...references.map((ref, index) => `Reference ${index + 1}: ${ref.kind} ${ref.name}; preserve identity and appearance, not a separate panel.`),
    'No contact sheet, collage, product display, text, captions or watermark.',
  ].filter(Boolean).join('\n')
  // Include the complete saved contract so downstream edits invalidate a prepared request.
  const inputFingerprint = createHash('sha256').update(JSON.stringify({ ...input, references })).digest('hex')
  return { prompt, input_fingerprint: inputFingerprint, reference_images: references.map(ref => ref.url), references }
}

export async function prepareOpeningFrame(storyboardId: number) {
  const shot = db.select().from(schema.storyboards).where(and(eq(schema.storyboards.id, storyboardId), isNull(schema.storyboards.deletedAt))).get()
  if (!shot) throw new OpeningFrameError('OPENING_SHOT_MISSING', '镜头不存在')
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, shot.episodeId)).get()
  if (!episode) throw new OpeningFrameError('OPENING_EPISODE_MISSING', '剧集不存在')
  const contract = await getStoryboardContract(storyboardId)
  if (!contract) throw new OpeningFrameError('OPENING_SHOT_MISSING', '镜头不存在')
  const scene = shot.sceneId ? db.select().from(schema.scenes).where(and(eq(schema.scenes.id, shot.sceneId), eq(schema.scenes.dramaId, episode.dramaId), isNull(schema.scenes.deletedAt))).get() : undefined
  const characters = contract.cast_on_screen.length ? db.select().from(schema.characters).where(and(inArray(schema.characters.id, contract.cast_on_screen.map(person => person.id)), eq(schema.characters.dramaId, episode.dramaId), isNull(schema.characters.deletedAt))).all() : []
  if (characters.length !== contract.cast_on_screen.length) throw new OpeningFrameError('OPENING_CAST_MISSING', '画内人物已删除或不属于当前项目')
  const links = db.select().from(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, storyboardId)).all()
  const props = links.length ? db.select().from(schema.props).where(and(inArray(schema.props.id, links.map(link => link.propId)), eq(schema.props.dramaId, episode.dramaId), isNull(schema.props.deletedAt))).all() : []
  const references: Reference[] = [
    ...(scene?.imageUrl ? [{ kind: 'scene' as const, id: scene.id, name: scene.location, url: scene.imageUrl }] : []),
    ...characters.filter(item => item.imageUrl).map(item => ({ kind: 'character' as const, id: item.id, name: item.name, url: item.imageUrl! })),
    ...props.filter(item => item.imageUrl).map(item => ({ kind: 'prop' as const, id: item.id, name: item.name, url: item.imageUrl! })),
  ]
  const camera = cameraFromDescription(shot.description)
  return {
    ...compileOpeningFrame({
      contract,
      scene: scene?.location || shot.location || '',
      style: await getDramaStylePrompt(episode.dramaId),
      shotType: shotSizeLabel(shot.shotType) || camera.shotSize,
      angle: shot.angle || camera.angle,
      sceneTime: scene?.time || shot.time || '',
      sceneLighting: scene?.lighting || '',
      sceneSetting: scene?.prompt || '',
      references,
    }),
    contract,
    storyboard_id: shot.id, episode_id: shot.episodeId, drama_id: episode.dramaId,
  }
}
