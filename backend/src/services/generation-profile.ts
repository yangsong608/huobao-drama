/** P3：模型能力解析与生成切片。切片不是新分镜，不改变 P1/P2 的镜头设计。 */
import {
  MODEL_CAPABILITY_VERSION,
  videoMaxDuration,
  videoModelCapabilities,
  videoResolutionTier,
  type VideoCapabilityOptions,
} from './model-capabilities.js'
import type { EditorialPlan, EditorialShot } from './editorial-plan.js'

export interface GenerationProfile {
  provider: string
  model: string
  resolution: string
  resolutionTier: string
  minSeconds: number
  maxSeconds: number
  maxSlicesPerShot: number
  capabilityVersion: number
}

export interface GenerationProfileInput {
  provider?: string | null
  model?: string | null
  resolution?: string | null
  minSeconds?: number
  maxSeconds?: number
  maxSlicesPerShot?: number
  capabilityOptions?: VideoCapabilityOptions
}

export type SliceBoundarySource = 'shot' | 'beat' | 'duration'

export interface GenerationSlice {
  sliceId: string
  shotId: string
  index: number
  count: number
  generationSeconds: number
  timelineStart: number
  timelineEnd: number
  timelineSeconds: number
  trimSeconds: number
  seam: 'none' | 'seamless'
  boundarySource: SliceBoundarySource
}

export interface GenerationSliceIssue {
  ruleId: string
  severity: 'error' | 'warning'
  shotIds: string[]
  message: string
  evidence: string
  action: string
}

export interface GenerationSliceValidation {
  issues: GenerationSliceIssue[]
  gate: { passed: boolean; errorCount: number; warningCount: number }
}

export const DEFAULT_MAX_SLICES_PER_SHOT = 8

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

export function resolveGenerationProfile(input: GenerationProfileInput): GenerationProfile {
  const provider = String(input.provider || 'comfyui').trim() || 'comfyui'
  const model = String(input.model || '').trim()
  const resolution = String(input.resolution || '').trim() || '720p'
  const capability = videoModelCapabilities(provider, model || null, input.capabilityOptions)
  const capabilityMax = videoMaxDuration(provider, model || null, resolution, input.capabilityOptions)
  const requestedMin = Number.isFinite(Number(input.minSeconds)) ? Number(input.minSeconds) : capability.minDuration
  const requestedMax = Number.isFinite(Number(input.maxSeconds)) ? Number(input.maxSeconds) : capabilityMax
  const minSeconds = Math.max(capability.minDuration, requestedMin)
  const maxSeconds = Math.min(capabilityMax, requestedMax)
  if (!(maxSeconds >= minSeconds)) {
    throw new Error(`生成配置的时长范围无效：${minSeconds}-${maxSeconds} 秒`)
  }
  return {
    provider,
    model,
    resolution,
    resolutionTier: videoResolutionTier(resolution),
    minSeconds,
    maxSeconds,
    maxSlicesPerShot: Math.max(1, Math.floor(Number(input.maxSlicesPerShot) || DEFAULT_MAX_SLICES_PER_SHOT)),
    capabilityVersion: MODEL_CAPABILITY_VERSION,
  }
}

function chooseBoundary(
  boundaries: number[] | undefined,
  start: number,
  desiredEnd: number,
  shotEnd: number,
  minSeconds: number,
  maxSeconds: number,
): { end: number; source: SliceBoundarySource } {
  const lower = start + minSeconds
  const upper = Math.min(shotEnd, start + maxSeconds)
  if (boundaries?.length) {
    const candidates = boundaries.filter(value => value >= lower - 0.05 && value <= upper + 0.05)
    if (candidates.length) {
      const best = candidates.reduce((current, value) =>
        Math.abs(value - desiredEnd) < Math.abs(current - desiredEnd) ? value : current, candidates[0])
      return { end: best, source: 'beat' }
    }
  }
  return { end: Math.min(upper, desiredEnd), source: 'duration' }
}

function cutsForShot(
  shot: EditorialShot,
  profile: GenerationProfile,
  boundaries: number[] | undefined,
): Array<{ start: number; end: number; source: SliceBoundarySource }> {
  const timeline = round1(shot.durationSeconds)
  const end = timeline
  if (timeline <= profile.maxSeconds) {
    return [{ start: 0, end, source: boundaries?.length ? 'beat' : 'duration' }]
  }
  const cuts: Array<{ start: number; end: number; source: SliceBoundarySource }> = []
  let start = 0
  while (end - start > profile.maxSeconds) {
    const desired = Math.min(end, start + profile.maxSeconds)
    const chosen = chooseBoundary(boundaries, start, desired, end, profile.minSeconds, profile.maxSeconds)
    let cut = chosen.end
    if (end - cut < profile.minSeconds) {
      const fallback = chooseBoundary(boundaries, start, end - profile.minSeconds, end, profile.minSeconds, profile.maxSeconds)
      cut = Math.min(end - profile.minSeconds, fallback.end)
    }
    if (!(cut > start) || cut >= end) cut = Math.min(end, start + profile.maxSeconds)
    cuts.push({ start, end: round1(cut), source: chosen.source })
    start = round1(cut)
  }
  cuts.push({ start, end, source: 'shot' })
  return cuts
}

export function sliceEditorialShots(
  plan: EditorialPlan,
  profile: GenerationProfile,
  boundariesByShot: Record<string, number[]> = {},
): GenerationSlice[] {
  const slices: GenerationSlice[] = []
  for (const shot of plan.shots) {
    const cuts = cutsForShot(shot, profile, boundariesByShot[shot.shotId])
    const count = cuts.length
    cuts.forEach((cut, index) => {
      const timelineSeconds = round1(cut.end - cut.start)
      const generationSeconds = round1(Math.max(timelineSeconds, profile.minSeconds))
      slices.push({
        sliceId: `${shot.shotId}-g${String(index + 1).padStart(2, '0')}`,
        shotId: shot.shotId,
        index: index + 1,
        count,
        generationSeconds,
        timelineStart: round1(shot.startSeconds + cut.start),
        timelineEnd: round1(shot.startSeconds + cut.end),
        timelineSeconds,
        trimSeconds: round1(generationSeconds - timelineSeconds),
        seam: index === 0 ? 'none' : 'seamless',
        boundarySource: cut.source,
      })
    })
  }
  return slices
}

export function validateGenerationSlices(
  plan: EditorialPlan,
  slices: GenerationSlice[],
  profile: GenerationProfile,
): GenerationSliceValidation {
  const issues: GenerationSliceIssue[] = []
  const add = (ruleId: string, severity: 'error' | 'warning', shotIds: string[], message: string, evidence: string, action: string) =>
    issues.push({ ruleId, severity, shotIds, message, evidence, action })
  const byShot = new Map<string, GenerationSlice[]>()
  for (const slice of slices) {
    const list = byShot.get(slice.shotId) || []
    list.push(slice)
    byShot.set(slice.shotId, list)
  }
  const known = new Set(plan.shots.map(shot => shot.shotId))
  for (const shotId of byShot.keys()) {
    if (!known.has(shotId)) add('P3-SLC-01', 'error', [shotId], '切片引用了不存在的镜头', shotId, '回到 P3 重新切片')
  }
  for (const shot of plan.shots) {
    const list = (byShot.get(shot.shotId) || []).sort((left, right) => left.index - right.index)
    if (!list.length) {
      add('P3-SLC-02', 'error', [shot.shotId], '镜头没有生成切片', shot.shotId, '回到 P3 为每个镜头生成至少一个切片')
      continue
    }
    if (list.length > profile.maxSlicesPerShot) {
      add('P3-SLC-03', 'error', [shot.shotId], '切片数量超过单镜上限', `${list.length} > ${profile.maxSlicesPerShot}`, '换更长时长模型或重新评估内容上限')
    }
    let cursor = shot.startSeconds
    for (const slice of list) {
      if (Math.abs(slice.timelineStart - cursor) > 0.05) {
        add('P3-SLC-04', 'error', [shot.shotId], '切片时间线不连续', `${slice.sliceId} 从 ${slice.timelineStart} 开始，期望 ${round1(cursor)}`, '重排切片并保持原镜头时间位置')
      }
      if (slice.generationSeconds < profile.minSeconds - 0.05 || slice.generationSeconds > profile.maxSeconds + 0.05) {
        add('P3-SLC-05', 'error', [shot.shotId], '切片生成时长超出模型能力', `${slice.sliceId} = ${slice.generationSeconds}s，范围 ${profile.minSeconds}-${profile.maxSeconds}s`, '按当前模型重切或换模型')
      }
      cursor = slice.timelineEnd
    }
    if (Math.abs(cursor - shot.endSeconds) > 0.05) {
      add('P3-SLC-06', 'error', [shot.shotId], '切片没有覆盖原镜头时间线', `${cursor} != ${shot.endSeconds}`, '补齐最后一个切片')
    }
    if (list.length > 1 && list.some(slice => slice.index > 1 && slice.seam !== 'seamless')) {
      add('P3-SLC-07', 'error', [shot.shotId], '同镜切片没有使用无缝接缝', shot.shotId, '把切片接缝改为 seamless，并保持同机位/轴线')
    }
  }
  const errorCount = issues.filter(issue => issue.severity === 'error').length
  const warningCount = issues.filter(issue => issue.severity === 'warning').length
  return { issues, gate: { passed: errorCount === 0, errorCount, warningCount } }
}