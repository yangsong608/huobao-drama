/**
 * Explicit storyboard tail-frame references.
 *
 * A tail frame is consumed only when the approved prompt contains
 * `@镜头N末帧`. This module resolves that reference to an existing
 * storyboard_frame asset. It never extracts a frame, appends prompt text,
 * selects a first frame, or infers a dependency from shot adjacency.
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { FRAME_ASSET_CATEGORY } from './storyboard-frame-assets.js'

export interface ExplicitTailFrame {
  url: string
  token: string
  shotNumber: number
  sourceStoryboardId: number
}

export interface ApplyExplicitTailFramesResult {
  request: Record<string, unknown>
  changed: boolean
  reason?: 'not-referenced' | 'reference-limit' | 'invalid-picture-reference'
}

export class ExplicitTailFrameError extends Error {
  constructor(message: string, readonly shotNumber?: number) {
    super(message)
    this.name = 'ExplicitTailFrameError'
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function uniqueShotNumbers(prompt: string): number[] {
  return [...new Set(
    [...String(prompt || '').matchAll(/@(?:图片\d+)?镜头(\d+)末帧/g)]
      .map(match => Number(match[1]))
      .filter(number => Number.isSafeInteger(number) && number > 0),
  )]
}

/** Shot numbers explicitly referenced by `@镜头N末帧` or `@图片N镜头N末帧`. */
export function explicitTailFrameShotNumbers(prompt: string): number[] {
  return uniqueShotNumbers(prompt)
}

/**
 * Resolve every explicit tail-frame reference to the live asset belonging to
 * the named shot. A missing asset is a blocker, not a reason to extract one.
 */
export async function resolveExplicitTailFrames(
  episodeId: number,
  prompt: string,
): Promise<ExplicitTailFrame[]> {
  const numbers = explicitTailFrameShotNumbers(prompt)
  if (!numbers.length) return []

  const shots = await db.select().from(schema.storyboards).where(and(
    eq(schema.storyboards.episodeId, episodeId),
    inArray(schema.storyboards.storyboardNumber, numbers),
    isNull(schema.storyboards.deletedAt),
  ))
  const shotByNumber = new Map(shots.map(shot => [Number(shot.storyboardNumber), shot]))

  const resolved: ExplicitTailFrame[] = []
  for (const shotNumber of numbers) {
    const shot = shotByNumber.get(shotNumber)
    if (!shot) {
      throw new ExplicitTailFrameError(
        `视频提示显式引用了 @镜头${shotNumber}末帧，但本集不存在该分镜`,
        shotNumber,
      )
    }
    const candidates = await db.select().from(schema.assets).where(and(
      eq(schema.assets.episodeId, episodeId),
      eq(schema.assets.storyboardId, shot.id),
      eq(schema.assets.category, FRAME_ASSET_CATEGORY),
      isNull(schema.assets.deletedAt),
    )).orderBy(desc(schema.assets.id))
    const asset = candidates.find(candidate =>
      Boolean(String(candidate.url || '').trim())
      && candidate.sourceKind !== 'generated_first',
    )
    if (!asset?.url) {
      throw new ExplicitTailFrameError(
        `视频提示显式引用了 @镜头${shotNumber}末帧，但该镜没有可用的末帧资产；请先生成并选用末帧，系统不会自动抽取`,
        shotNumber,
      )
    }
    resolved.push({
      url: String(asset.url),
      token: `镜头${shotNumber}末帧`,
      shotNumber,
      sourceStoryboardId: shot.id,
    })
  }
  return resolved
}

/**
 * Source storyboard ids used to order a batch. This deliberately does not
 * require the frame asset to exist yet because the source shot may still be
 * queued in the same batch.
 */
export async function explicitTailFrameSourceStoryboardIds(
  episodeId: number,
  prompt: string,
): Promise<number[]> {
  const numbers = explicitTailFrameShotNumbers(prompt)
  if (!numbers.length) return []
  const shots = await db.select({
    id: schema.storyboards.id,
    storyboardNumber: schema.storyboards.storyboardNumber,
  }).from(schema.storyboards).where(and(
    eq(schema.storyboards.episodeId, episodeId),
    inArray(schema.storyboards.storyboardNumber, numbers),
    isNull(schema.storyboards.deletedAt),
  ))
  return shots.map(shot => shot.id)
}

/**
 * Bind already resolved tail frames to an existing request. Prompt text is
 * changed only by replacing the explicit token with its stable `@图片N`
 * reference. No tail frame is added when the prompt contains no reference.
 */
export function applyExplicitTailFramesToRequest(
  request: Record<string, unknown>,
  tails: ExplicitTailFrame[],
  options: { referenceLimit?: number } = {},
): ApplyExplicitTailFramesResult {
  const next: Record<string, unknown> = { ...request }
  if (!tails.length) return { request: next, changed: false, reason: 'not-referenced' }

  const limit = Number.isFinite(Number(options.referenceLimit))
    ? Math.max(1, Math.floor(Number(options.referenceLimit)))
    : 9
  const refs = Array.isArray(next.reference_image_urls)
    ? next.reference_image_urls.map(value => String(value))
    : []
  let prompt = String(next.prompt || '')
  let changed = false

  for (const tail of tails) {
    const escapedToken = escapeRegExp(tail.token)
    const numbered = new RegExp(`@图片(\\d+)${escapedToken}`, 'g')
    let foundNumbered = false
    prompt = prompt.replace(numbered, (_match, rawIndex: string) => {
      foundNumbered = true
      const index = Number(rawIndex)
      if (!Number.isSafeInteger(index) || index < 1 || index > refs.length || index > limit) {
        throw new ExplicitTailFrameError(
          `视频提示引用了不存在的参考图 @图片${rawIndex}${tail.token}`,
          tail.shotNumber,
        )
      }
      if (refs[index - 1] !== tail.url) {
        refs[index - 1] = tail.url
        changed = true
      }
      return `@图片${index}${tail.token}`
    })
    if (foundNumbered) continue

    const unnumbered = new RegExp(`@${escapedToken}`, 'g')
    if (!unnumbered.test(prompt)) continue
    unnumbered.lastIndex = 0
    let index = refs.indexOf(tail.url)
    if (index < 0) {
      if (refs.length >= limit) {
        throw new ExplicitTailFrameError(
          `视频提示显式引用了 @${tail.token}，但参考图已达 ${limit} 张上限，无法绑定该末帧`,
          tail.shotNumber,
        )
      }
      refs.push(tail.url)
      index = refs.length - 1
    }
    prompt = prompt.replace(unnumbered, `@图片${index + 1}${tail.token}`)
    changed = true
  }

  if (!changed) return { request: next, changed: false, reason: 'not-referenced' }
  next.prompt = prompt
  next.reference_image_urls = refs
  return { request: next, changed: true }
}
