/**
 * 分段声音设计兜底：LLM 只设计 BGM/音效时，也要保证每个场景有环境层；
 * 公开场所/人群场景再补一层不可辨识的群众声。只补缺口，不覆盖已有 cue。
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

const CROWD_SCENE_RE = /(庙会|街|市集|集市|广场|舞台|观众|人群|群众|众人|路人|围观|摊|店铺|商铺|后台|通道|杂技|演出|看客|宾客|学生|记者)/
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
    ...shots.map(shot => shot.description),
  ].map(text).join(' ')
}

export function isCrowdScene(shots: SoundDesignShot[]): boolean {
  return CROWD_SCENE_RE.test(sceneText(shots))
}

function ambienceDescription(shots: SoundDesignShot[]): string {
  const locationText = unique(shots.map(shot => text(shot.location))).join(' ')
  const textValue = sceneText(shots)
  const time = unique(shots.map(shot => text(shot.time))).join('、') || '当前时间'
  // 地点优先：街面提到「杂技团」不代表本场就是舞台，后台也不能按街面处理。
  if (BACKSTAGE_RE.test(locationText) || (!locationText && BACKSTAGE_RE.test(textValue))) {
    return `${time}后台通道底噪：昏暗空间低频嗡鸣、远处人群闷响、脚步回声，无对白`
  }
  if (STAGE_RE.test(locationText) || (!locationText && STAGE_RE.test(textValue))) {
    return `${time}舞台前底噪：密集人群呼吸与衣料摩擦、远处掌声、火焰呼呼声，无对白`
  }
  if (STREET_RE.test(locationText) || (!locationText && STREET_RE.test(textValue))) {
    return `${time}庙会街面底噪：远处锣鼓、摊位叫卖、行人脚步与低语、冬日风声，无对白`
  }
  return `${time}${sceneLabel(shots)}环境底噪：空间混响、轻微风声、远处人声，无对白`
}

function crowdDescription(shots: SoundDesignShot[]): string {
  const locationText = unique(shots.map(shot => text(shot.location))).join(' ')
  const textValue = sceneText(shots)
  if (BACKSTAGE_RE.test(locationText) || (!locationText && BACKSTAGE_RE.test(textValue))) {
    return '后台人群低声议论与脚步，压低音量，不可辨识，无清晰台词'
  }
  if (STAGE_RE.test(locationText) || (!locationText && STAGE_RE.test(textValue))) {
    return '观众席群众声：惊呼、掌声、衣料摩擦与低语，不可辨识，无清晰台词'
  }
  return '人群嘈杂、脚步、儿童笑闹与远处叫卖，不可辨识，无清晰台词'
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

/** 同一场景的环境/群众层归入同一个声音单元，避免逐镜换单元、逐镜重启。 */
export function normalizeSceneSoundUnits(
  shots: SoundDesignShot[],
  cues: SoundDesignCue[],
): void {
  const groups = new Map<string, SoundDesignShot[]>()
  for (const shot of shots) {
    const key = sceneKey(shot)
    const list = groups.get(key) || []
    list.push(shot)
    groups.set(key, list)
  }
  for (const groupShots of groups.values()) {
    const { from, to } = rangeOf(groupShots)
    const sceneCues = cues.filter(cue =>
      (cue.kind === 'ambience' || cue.kind === 'crowd')
      && overlapsScene(cue, from, to))
    if (!sceneCues.length) continue
    const canonical = sceneCues.find(cue => cue.kind === 'ambience')?.unit_key
      || sceneCues[0].unit_key
    const label = sceneCues.find(cue => cue.unit_label)?.unit_label
    for (const cue of sceneCues) {
      cue.unit_key = canonical
      if (label) cue.unit_label = label
    }
  }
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

    if (!isCrowdScene(sorted)) continue
    const crowdCovered = [...cues, ...added].some(cue =>
      cue.kind === 'crowd' && overlapsScene(cue, from, to))
    const anySilence = sorted.some(shot => silenceCovers(shot.storyboardNumber))
    if (!crowdCovered && !anySilence) {
      added.push({
        kind: 'crowd',
        unit_key: unit.key,
        unit_label: unit.label,
        delivery,
        from_shot_number: from,
        to_shot_number: to,
        description: crowdDescription(sorted),
        intensity: 'low',
        entry: '场景建立后淡入',
        exit: '场景结束时淡出',
      })
    }
  }
  return added
}
