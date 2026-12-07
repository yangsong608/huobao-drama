/**
 * 分段声音设计兜底：LLM 只设计 BGM/音效时，也要保证每个场景有环境层。
 *
 * 只补环境/静默缺口，不覆盖已有 cue。**不补 crowd**：群众在场是业务事实，
 * 只能来自剧本原文或分镜计划的在场主体（判定见 sound-plan-crowd.ts）。
 * 旧实现用宽泛关键词扫场景文本（「摊开双手」命中「摊」）凭空补群众声，
 * 与 summary 声明自相矛盾，已删除。
 */
import type { ShotSoundCue } from './storyboard-sound.js'

export interface SoundDesignShot {
  storyboardNumber: number
  sceneId: number | null
  location: string | null
  time: string | null
  atmosphere: string | null
  description: string | null
}

export interface SoundDesignCue extends Omit<ShotSoundCue, 'intensity' | 'entry' | 'exit'> {
  unit_key: string
  unit_label?: string
  delivery: 'native' | 'post'
  intensity?: string
  entry?: string
  exit?: string
}

const STAGE_RE = /(舞台|杂技|演出|观众)/
const STREET_RE = /(庙会|街|市集|集市|摊|广场)/
const BACKSTAGE_RE = /(后台|通道|走廊)/
function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function unique(values: string[]): string[] {
  return [...new Set(values.map(value => value.trim()).filter(Boolean))]
}

function sceneKey(shot: SoundDesignShot): string {
  return shot.sceneId != null
    ? `scene:${shot.sceneId}`
    : `${shot.location || ''}|${shot.time || ''}`
}

function sceneLabel(shots: SoundDesignShot[]): string {
  return unique(shots.map(shot => text(shot.location))).join('、') || '未设定场景'
}

function sceneText(shots: SoundDesignShot[]): string {
  return [
    ...shots.map(shot => shot.location),
    ...shots.map(shot => shot.atmosphere),
    ...shots.map(shot => text(shot.description).split(/【\s*D1-CAMERA[^】]*】/i)[0]),
  ].map(text).join(' ')
}

export function isCrowdScene(_shots: SoundDesignShot[]): boolean {
  // 群众在场只能由剧本/分镜的在场主体判定（sound-plan-crowd.ts）。
  // 保留导出仅为兼容旧调用：这里一律返回 false，系统不再凭空补 crowd。
  return false
}

function ambienceDescription(shots: SoundDesignShot[]): string {
  const locationText = unique(shots.map(shot => text(shot.location))).join(' ')
  const textValue = sceneText(shots)
  const time = unique(shots.map(shot => text(shot.time))).join('、') || '当前时间'
  // 地点优先：街面提到「杂技团」不代表本场就是舞台，后台也不能按街面处理。
  // 兜底环境声只描述空间声学，不断言群众在场——在场与否由 crowd 依据单独判定。
  if (BACKSTAGE_RE.test(locationText) || (!locationText && BACKSTAGE_RE.test(textValue))) {
    return `${time}后台通道底噪：昏暗空间低频嗡鸣、脚步回声，无对白`
  }
  if (STAGE_RE.test(locationText) || (!locationText && STAGE_RE.test(textValue))) {
    return `${time}舞台前底噪：空旷场地的空气流动、远处火焰呼呼声，无对白`
  }
  if (STREET_RE.test(locationText) || (!locationText && STREET_RE.test(textValue))) {
    return `${time}街面底噪：远处锣鼓余响、风声与碎石轻响，无对白`
  }
  return `${time}${sceneLabel(shots)}环境底噪：空间混响、轻微风声，无对白`
}

function rangeOf(shots: SoundDesignShot[]): { from: number; to: number } {
  const numbers = shots.map(shot => shot.storyboardNumber).sort((a, b) => a - b)
  return { from: numbers[0]!, to: numbers[numbers.length - 1]! }
}

function covers(cue: SoundDesignCue, shotNumber: number): boolean {
  return cue.from_shot_number <= shotNumber && cue.to_shot_number >= shotNumber
}

function overlapsScene(cue: SoundDesignCue, from: number, to: number): boolean {
  return cue.from_shot_number <= to && cue.to_shot_number >= from
}

function unitFor(shots: SoundDesignShot[], cues: SoundDesignCue[]): { key: string; label: string } {
  const { from, to } = rangeOf(shots)
  const existing = cues.find(cue => overlapsScene(cue, from, to))
  if (existing) {
    return {
      key: existing.unit_key,
      label: existing.unit_label || `${sceneLabel(shots)}声音`,
    }
  }
  const scene = shots.find(shot => shot.sceneId != null)?.sceneId
  return {
    key: scene != null ? `scene-${scene}` : `scene-${from}-${to}`,
    label: `${sceneLabel(shots)}声音`,
  }
}

/**
 * 同一场景的声音归入同一个声音单元，避免逐镜换单元、逐镜重启。
 * 跨场景的 BGM/音效按场景边界拆分，保证每个计划镜只属于一个单元，
 * 同时保留原线索描述与曝光区间，不靠删线索消除冲突。
 */
export function normalizeSceneSoundUnits(
  shots: SoundDesignShot[],
  cues: SoundDesignCue[],
): void {
  if (!shots.length || !cues.length) return
  const groups = new Map<string, SoundDesignShot[]>()
  for (const shot of shots) {
    const key = sceneKey(shot)
    const list = groups.get(key) || []
    list.push(shot)
    groups.set(key, list)
  }

  const canonicalByScene = new Map<string, { key: string; label: string }>()
  for (const [key, groupShots] of groups) {
    const { from, to } = rangeOf(groupShots)
    const overlapping = cues.filter(cue => overlapsScene(cue, from, to))
    const canonical = overlapping.find(cue => cue.kind === 'ambience')
      || overlapping.find(cue => cue.kind === 'silence')
      || overlapping.find(cue => cue.kind === 'crowd')
      || overlapping[0]
    if (!canonical) continue
    canonicalByScene.set(key, {
      key: canonical.unit_key,
      label: canonical.unit_label || sceneLabel(groupShots) + '声音',
    })
  }

  const shotScene = new Map(shots.map(shot => [shot.storyboardNumber, sceneKey(shot)]))
  const canonicalByShot = new Map<number, { key: string; label: string }>()
  for (const shot of shots) {
    const key = shotScene.get(shot.storyboardNumber) || ''
    canonicalByShot.set(shot.storyboardNumber, canonicalByScene.get(key) || {
      key: cues.find(cue => covers(cue, shot.storyboardNumber))?.unit_key || `scene-${key || 'unknown'}`,
      label: '',
    })
  }

  const next: SoundDesignCue[] = []
  for (const cue of cues) {
    const runs: Array<{ from: number; to: number; unit: { key: string; label: string } }> = []
    for (let number = cue.from_shot_number; number <= cue.to_shot_number; number += 1) {
      const unit = canonicalByShot.get(number) || { key: cue.unit_key, label: cue.unit_label || '' }
      const last = runs[runs.length - 1]
      if (last && last.unit.key === unit.key && last.to + 1 === number) last.to = number
      else runs.push({ from: number, to: number, unit })
    }
    if (runs.length <= 1) {
      next.push({ ...cue, unit_key: runs[0]?.unit.key || cue.unit_key })
      continue
    }
    for (const run of runs) {
      next.push({
        ...cue,
        unit_key: run.unit.key,
        unit_label: run.unit.label || cue.unit_label,
        from_shot_number: run.from,
        to_shot_number: run.to,
        entry: run.from === cue.from_shot_number ? cue.entry : undefined,
        exit: run.to === cue.to_shot_number ? cue.exit : undefined,
      })
    }
  }
  cues.splice(0, cues.length, ...next)
}

export function ensureSceneSoundLayers(
  shots: SoundDesignShot[],
  cues: SoundDesignCue[],
  delivery: 'native' | 'post',
): SoundDesignCue[] {
  if (!shots.length) return []
  const groups = new Map<string, SoundDesignShot[]>()
  for (const shot of shots) {
    const key = sceneKey(shot)
    const list = groups.get(key) || []
    list.push(shot)
    groups.set(key, list)
  }

  const added: SoundDesignCue[] = []
  for (const groupShots of groups.values()) {
    const sorted = [...groupShots].sort((a, b) => a.storyboardNumber - b.storyboardNumber)
    const { from, to } = rangeOf(sorted)
    const unit = unitFor(sorted, [...cues, ...added])
    const silenceCovers = (shotNumber: number) => [...cues, ...added].some(cue =>
      cue.kind === 'silence' && covers(cue, shotNumber))
    const ambienceCovers = (shotNumber: number) => [...cues, ...added].some(cue =>
      cue.kind === 'ambience' && covers(cue, shotNumber))

    let gapStart: number | null = null
    let gapEnd: number | null = null
    const flushGap = () => {
      if (gapStart == null || gapEnd == null) return
      added.push({
        kind: 'ambience',
        unit_key: unit.key,
        unit_label: unit.label,
        delivery,
        from_shot_number: gapStart,
        to_shot_number: gapEnd,
        description: ambienceDescription(sorted),
        intensity: 'medium',
        entry: '场景建立时淡入',
        exit: '场景结束时淡出',
      })
      gapStart = null
      gapEnd = null
    }
    for (const shot of sorted) {
      const needsAmbience = !silenceCovers(shot.storyboardNumber) && !ambienceCovers(shot.storyboardNumber)
      if (needsAmbience) {
        if (gapStart == null) gapStart = shot.storyboardNumber
        gapEnd = shot.storyboardNumber
      } else {
        flushGap()
      }
    }
    flushGap()
    // 不再兜底补 crowd：群众在场依据见 sound-plan-crowd.ts，AI 提交的 crowd
    // 由落库函数按依据过滤，系统自己不得凭空造一条群众声。
  }
  return added
}
