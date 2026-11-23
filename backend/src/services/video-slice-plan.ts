/**
 * V3 多切片生成的纯计算部分：切片解析、prompt 分窗、续段指令、切片状态机。
 * 不触库不触网；DB/文件校验由调用方注入。
 */
import { createHash } from 'node:crypto'

export interface V3GenerationSlice {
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
  boundarySource?: string
}

export interface V3SliceEntry {
  index: number
  localPath: string
  resultUrl?: string
  durationSeconds?: number
  endFramePath?: string
}

export interface V3SliceState {
  completed: V3SliceEntry[]
}

export interface PromptSection {
  kind: 'header' | 'frame' | 'tail'
  text: string
}

export interface PromptFrame {
  start: number
  end: number
  unit: string
  /** line = `N-M秒：` 原始格式；bracket = H3 shim 编译后的 `[N-Ms] ` 格式 */
  style: 'line' | 'bracket'
  text: string
}

// 原始格式：`0-3秒：`/`0-3s：`/单点 `3秒：`；h3-prompt.ts 编译后会把两者都转成 `[0-3s] ` 行内标记
const RANGE_LINE_RE = /^(\d+(?:\.\d+)?)\s*[-–—~至到]\s*(\d+(?:\.\d+)?)\s*(秒|s|sec)\s*[：:]\s*/i
const POINT_LINE_RE = /^(\d+(?:\.\d+)?)\s*(秒|s|sec)\s*[：:]\s*/i
const BRACKET_RANGE_RE = /^\[(\d+(?:\.\d+)?)[\-–—~](\d+(?:\.\d+)?)s\]\s*/i
const BRACKET_POINT_RE = /^\[(\d+(?:\.\d+)?)s\]\s*/i
const TAIL_LINE_RE = /^(声音|音频|负面约束|备注|声音设计)\s*[：:]/

function matchFrameLine(line: string): PromptFrame | null {
  const range = line.match(RANGE_LINE_RE)
  if (range) {
    return {
      start: Number(range[1]),
      end: Number(range[2]),
      unit: range[3].toLowerCase() === '秒' ? '秒' : 's',
      style: 'line',
      text: line.slice(range[0].length).trim(),
    }
  }
  const point = line.match(POINT_LINE_RE)
  if (point) {
    return {
      start: Number(point[1]),
      end: Number(point[1]),
      unit: point[2].toLowerCase() === '秒' ? '秒' : 's',
      style: 'line',
      text: line.slice(point[0].length).trim(),
    }
  }
  const bracketRange = line.match(BRACKET_RANGE_RE)
  if (bracketRange) {
    return {
      start: Number(bracketRange[1]),
      end: Number(bracketRange[2]),
      unit: 's',
      style: 'bracket',
      text: line.slice(bracketRange[0].length).trim(),
    }
  }
  const bracketPoint = line.match(BRACKET_POINT_RE)
  if (bracketPoint) {
    return {
      start: Number(bracketPoint[1]),
      end: Number(bracketPoint[1]),
      unit: 's',
      style: 'bracket',
      text: line.slice(bracketPoint[0].length).trim(),
    }
  }
  return null
}

/** 解析 generationSlicesJson；非法或缺席返回空数组。 */
export function parseStoryboardSlices(raw: unknown): V3GenerationSlice[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed
    .map((item): V3GenerationSlice | null => {
      const index = Number((item as any)?.index)
      const count = Number((item as any)?.count)
      const generationSeconds = Number((item as any)?.generationSeconds)
      const timelineStart = Number((item as any)?.timelineStart)
      const timelineEnd = Number((item as any)?.timelineEnd)
      if (![index, count, generationSeconds, timelineStart, timelineEnd].every(Number.isFinite)) return null
      return {
        sliceId: String((item as any).sliceId ?? ''),
        shotId: String((item as any).shotId ?? ''),
        index,
        count,
        generationSeconds,
        timelineStart,
        timelineEnd,
        timelineSeconds: Number((item as any)?.timelineSeconds) || Math.max(0, timelineEnd - timelineStart),
        trimSeconds: Number((item as any)?.trimSeconds) || 0,
        seam: (item as any)?.seam === 'none' ? 'none' : 'seamless',
        boundarySource: typeof (item as any)?.boundarySource === 'string' ? (item as any).boundarySource : undefined,
      }
    })
    .filter((item): item is V3GenerationSlice => item !== null)
    .sort((a, b) => a.index - b.index)
}

/**
 * 按「时间帧行 / 头部 / 尾部」三段切分 prompt：
 * - 首个时间帧之前的行 → header（出场人物｜场景、画面调度）
 * - `N-M秒：` 行 → frame（相邻缩进续行并入当前帧）
 * - `声音：`/`负面约束：` 等 → tail
 */
export function splitPromptSections(prompt: string): { headers: string[]; frames: PromptFrame[]; tails: string[] } {
  const headers: string[] = []
  const frames: PromptFrame[] = []
  const tails: string[] = []
  for (const rawLine of String(prompt || '').split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const frame = matchFrameLine(line)
    if (frame) {
      frames.push(frame)
      continue
    }
    if (TAIL_LINE_RE.test(line)) {
      tails.push(line)
      continue
    }
    if (frames.length === 0) headers.push(line)
    else tails.push(line)
  }
  return { headers, frames, tails }
}

function frameLabel(frame: PromptFrame, windowStart: number, windowEnd: number): string {
  const start = Math.max(0, Math.round((frame.start - windowStart) * 10) / 10)
  const end = Math.max(0.1, Math.round((Math.min(frame.end, windowEnd) - windowStart) * 10) / 10)
  if (frame.style === 'bracket') {
    return start === end ? `[${start}s] ` : `[${start}-${end}s] `
  }
  return start === end ? `${start}${frame.unit}：` : `${start}-${end}${frame.unit}：`
}

function continuationDirective(index: number, count: number, isLocalShim: boolean): string {
  if (isLocalShim) {
    return `This is segment ${index}/${count} of one continuous shot: same camera, same framing, same axis. The scene continues naturally from the end of the previous segment with consistent character positions, wardrobe and lighting.`
  }
  return `【镜头续段 第${index}/${count}段】本段与前后段是同一镜头的连续生成：同机位、同景别、同轴线，画面从上一段结束处自然延续，人物位置、服装、光线保持一致。`
}

/** 无时间帧的降级：续段去掉台词引用，避免台词跨段重复出现。 */
function stripDialogueText(text: string, isLocalShim: boolean): string {
  return isLocalShim
    ? text.replace(/<d>(\[[^\]]*\])?[\s\S]*?<\/d>/gi, '')
    : text.replace(/[「『][^」』]*[」』]/g, '')
}

function framesForSlice(frames: PromptFrame[], slice: V3GenerationSlice, slices: V3GenerationSlice[]): PromptFrame[] {
  if (slices.length === 1) return frames
  const shotStart = slices[0]?.timelineStart ?? 0
  const windowStart = slice.timelineStart - shotStart
  const windowEnd = slice.timelineEnd - shotStart
  const assigned: PromptFrame[] = []
  for (const frame of frames) {
    const midpoint = (frame.start + frame.end) / 2
    const inWindow = midpoint >= windowStart && midpoint < windowEnd
    const isLast = slice.index === slices[slices.length - 1]?.index
    const fallbackLast = isLast && midpoint >= windowEnd
    if (!inWindow && !fallbackLast) continue
    assigned.push({ ...frame, text: `${frameLabel(frame, windowStart, windowEnd)}${frame.text}` })
  }
  return assigned
}

/**
 * 生成第 slice 段的完整 prompt：头部 + 续段指令（k>1）+ 命中窗口的时间帧 + 尾部。
 * basePrompt 是未分窗的整镜 prompt（含全部时间帧）；无时间帧时 k=1 用全文、k>1 去台词降级。
 */
export function buildSlicePrompt(
  basePrompt: string,
  slice: V3GenerationSlice,
  slices: V3GenerationSlice[],
  options: { isLocalShim?: boolean } = {},
): string {
  const { headers, frames, tails } = splitPromptSections(basePrompt)
  const lines: string[] = slice.index > 1
    ? headers.map(line => stripDialogueText(line, options.isLocalShim === true))
    : [...headers]
  if (slice.index > 1) lines.push(continuationDirective(slice.index, slice.count, options.isLocalShim === true))
  if (frames.length) {
    for (const frame of framesForSlice(frames, slice, slices)) lines.push(frame.text)
  } else if (slice.index > 1) {
    for (const line of tails) lines.push(stripDialogueText(line, options.isLocalShim === true))
    return lines.filter(Boolean).join('\n')
  }
  for (const line of tails) lines.push(line)
  return lines.filter(Boolean).join('\n')
}

/** 切片链配置指纹：切片序列 + prompt 变了就必须整链重做。 */
export function computeSliceChainHash(slices: V3GenerationSlice[], basePrompt: string): string {
  return createHash('sha256')
    .update(JSON.stringify({
      slices: slices.map((slice) => [
        slice.sliceId,
        slice.index,
        slice.count,
        slice.generationSeconds,
        slice.timelineStart,
        slice.timelineEnd,
        slice.timelineSeconds,
        slice.seam,
      ]),
      prompt: basePrompt,
    }))
    .digest('hex')
}

/**
 * 成本保护：上一失败任务的切片状态在新链可复用（同切片配置 + 同 basePrompt + 文件仍在）。
 * fileExists 由调用方注入（fs.existsSync），保持本模块纯函数。
 */
export function reusableSliceState(
  previousParams: unknown,
  slices: V3GenerationSlice[],
  basePrompt: string,
  fileExists: (path: string) => boolean,
): V3SliceState | undefined {
  if (!slices.length || !previousParams || typeof previousParams !== 'object') return undefined
  const params = previousParams as Record<string, unknown>
  if (params.sliceChainHash !== computeSliceChainHash(slices, basePrompt)) return undefined
  const rawState = params.v3SliceState as V3SliceState | undefined
  if (!rawState || !Array.isArray(rawState.completed) || !rawState.completed.length) return undefined
  const expected = rawState.completed.length
  const completed: V3SliceEntry[] = []
  for (const entry of rawState.completed) {
    const index = Number((entry as any)?.index)
    if (!Number.isFinite(index) || index < 1 || index > slices.length) return undefined
    if (index !== completed.length + 1) return undefined
    if (typeof (entry as any)?.localPath !== 'string' || !fileExists((entry as any).localPath)) return undefined
    completed.push({
      index,
      localPath: (entry as any).localPath,
      resultUrl: typeof (entry as any)?.resultUrl === 'string' ? (entry as any).resultUrl : undefined,
      durationSeconds: Number((entry as any)?.durationSeconds) || undefined,
      endFramePath: typeof (entry as any)?.endFramePath === 'string' ? (entry as any).endFramePath : undefined,
    })
  }
  if (completed.length >= slices.length) return undefined
  if (completed.length === expected && completed.length < slices.length) return { completed }
  return undefined
}
