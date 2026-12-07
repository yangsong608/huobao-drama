/** 真实分镜生成参数的唯一来源：获批 V3 计划中的 generationProfile。 */
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { assertApprovedPlanPair } from './production-contracts.js'
import { resolveGenerationProfile, type GenerationProfile } from './generation-profile.js'
import { logTaskWarn } from '../utils/task-logger.js'

export interface StoryboardPlanGenerationSource {
  planId: number
  planVersion: number
  planShotId: string
  storyboardId: number
  minSeconds: number
  maxSeconds: number
  provider: string
  model: string
  resolution: string
  /** true 表示计划没有写 generationProfile，参数按项目当前视频配置推导 */
  fallback: boolean
}

function firstModelName(raw: string | null | undefined): string {
  const text = String(raw || '').trim()
  if (!text) return ''
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) return String(parsed.find(item => typeof item === 'string') || '').trim()
    if (typeof parsed === 'string') return parsed.trim()
  } catch { /* 非 JSON，按纯文本处理 */ }
  return text.split(',')[0].trim()
}

/**
 * 计划未写 generationProfile 时，用这一集实际选用的视频配置推导模型能力。
 *
 * generationProfile 只描述运行参数（provider/model/分辨率/时长信封），不是创作内容。
 * 早期计划在剪辑层被放行越过时会留空，下游不能因此拒绝生成；按当前配置补一份等价
 * 能力即可，保证逐镜规则检查与切片逻辑照常运行。
 */
function fallbackGenerationProfile(episodeId: number | null): GenerationProfile {
  let provider = ''
  let model = ''
  let resolution = ''
  if (episodeId && Number.isSafeInteger(episodeId) && episodeId > 0) {
    const episode = db.select({
      videoConfigId: schema.episodes.videoConfigId,
      resolution: schema.episodes.resolution,
    }).from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
    resolution = String(episode?.resolution || '').trim()
    if (episode?.videoConfigId) {
      const config = db.select({
        provider: schema.aiServiceConfigs.provider,
        model: schema.aiServiceConfigs.model,
      }).from(schema.aiServiceConfigs)
        .where(eq(schema.aiServiceConfigs.id, Number(episode.videoConfigId)))
        .get()
      provider = String(config?.provider || '').trim()
      model = firstModelName(config?.model)
    }
  }
  return resolveGenerationProfile({ provider, model, resolution })
}

function parseGenerationProfile(
  plan: typeof schema.storyboardV2Plans.$inferSelect,
  episodeId: number | null,
): { minSeconds: number; maxSeconds: number; provider: string; model: string; resolution: string; fallback: boolean } {
  let document: any
  try {
    document = JSON.parse(plan.planJson || '{}')
  } catch {
    throw new Error('获批 V3 计划内容损坏，无法读取生成时长')
  }
  const stored = document?.layers?.generationProfile
  const minSeconds = Number(stored?.minSeconds)
  const maxSeconds = Number(stored?.maxSeconds)
  if (Number.isFinite(minSeconds) && Number.isFinite(maxSeconds) && minSeconds > 0 && maxSeconds >= minSeconds) {
    return {
      minSeconds,
      maxSeconds,
      provider: String(stored.provider || '').trim(),
      model: String(stored.model || '').trim(),
      resolution: String(stored.resolution || '').trim(),
      fallback: false,
    }
  }
  const profile = fallbackGenerationProfile(episodeId)
  logTaskWarn('GenerationSource', 'profile-fallback', {
    planId: plan.id,
    planVersion: plan.version,
    episodeId,
    provider: profile.provider,
    model: profile.model,
    resolution: profile.resolution,
    minSeconds: profile.minSeconds,
    maxSeconds: profile.maxSeconds,
  })
  return {
    minSeconds: profile.minSeconds,
    maxSeconds: profile.maxSeconds,
    provider: profile.provider,
    model: profile.model,
    resolution: profile.resolution,
    fallback: true,
  }
}

export function resolveStoryboardGenerationSource(storyboardId: number): StoryboardPlanGenerationSource {
  const mapping = db.select().from(schema.planStoryboardMappings).where(and(
    eq(schema.planStoryboardMappings.storyboardId, storyboardId),
    eq(schema.planStoryboardMappings.status, 'active'),
  )).get()
  if (!mapping) throw new Error('该分镜没有有效的获批 V3 计划映射，不能重算或生成')
  const plan = db.select().from(schema.storyboardV2Plans).where(and(
    eq(schema.storyboardV2Plans.id, mapping.planId),
    eq(schema.storyboardV2Plans.planKind, 'v3'),
    eq(schema.storyboardV2Plans.version, mapping.planVersion),
  )).get()
  if (!plan) throw new Error('分镜映射指向的 V3 计划版本不存在')
  assertApprovedPlanPair(plan.id, plan.version)
  return {
    planId: plan.id,
    planVersion: plan.version,
    planShotId: mapping.planShotId,
    storyboardId,
    ...parseGenerationProfile(plan, plan.episodeId ?? null),
  }
}

export function resolveEpisodeGenerationSource(episodeId: number): Omit<StoryboardPlanGenerationSource, 'planShotId' | 'storyboardId'> {
  const shotIds = db.select({ id: schema.storyboards.id }).from(schema.storyboards).where(and(
    eq(schema.storyboards.episodeId, episodeId),
    isNull(schema.storyboards.deletedAt),
  )).all().map(row => row.id)
  if (!shotIds.length) throw new Error('该集没有真实分镜，无法读取 V3 生成参数')
  const mappings = db.select().from(schema.planStoryboardMappings).where(and(
    inArray(schema.planStoryboardMappings.storyboardId, shotIds),
    eq(schema.planStoryboardMappings.status, 'active'),
  )).all()
  const mappedShotIds = new Set(mappings.map(row => row.storyboardId))
  if (shotIds.some(id => !mappedShotIds.has(id))) {
    throw new Error('该集仍有分镜缺少有效 V3 计划映射，不能读取生成参数')
  }
  const versions = new Set(mappings.map(row => `${row.planId}:${row.planVersion}`))
  if (versions.size !== 1) {
    throw new Error(versions.size === 0
      ? '该集分镜没有有效的获批 V3 计划映射'
      : '同一集混用了多个 V3 计划版本，必须先收敛到唯一获批计划对')
  }
  const [rawPlanId, rawVersion] = [...versions][0].split(':')
  const planId = Number(rawPlanId)
  const planVersion = Number(rawVersion)
  const plan = db.select().from(schema.storyboardV2Plans).where(and(
    eq(schema.storyboardV2Plans.id, planId),
    eq(schema.storyboardV2Plans.planKind, 'v3'),
    eq(schema.storyboardV2Plans.version, planVersion),
  )).get()
  if (!plan) throw new Error('该集分镜映射指向的 V3 计划版本不存在')
  assertApprovedPlanPair(plan.id, plan.version)
  return { planId: plan.id, planVersion: plan.version, ...parseGenerationProfile(plan, episodeId) }
}
