/**
 * V3 视频提示词确定性编译。
 *
 * 只使用已确认五层计划里已有的镜头、Beat、资产名与时长：
 * - 不读数据库、不调用模型、不生成台词；
 * - 固定分区顺序：信息头 → 画面调度 → 时间帧 → 声音（有源数据时）→ 负面约束；
 * - 时间帧覆盖 0..duration，连续不重叠，每段 1-6 秒。
 */
import { DIALOGUE_CHARS_PER_SECOND } from './dialogue-timing.js'
import type { BeatSheetBeat, ShotPlanShot } from './beat-shot-plan.js'
import { buildSoundLine, type SoundSection } from './storyboard-sound.js'
import { stripDistanceWords } from './scene-geography-derivation.js'

type PromptLanguage = 'zh' | 'en' | 'ja' | 'ko'

interface PromptLabels {
  cast: string
  scene: string
  none: string
  unspecified: string
  blocking: string
  sound: string
  negative: string
  negativeText: string
  headerSeparator: string
  colon: string
  fieldSeparator: string
  timelineUnit: string
  assetReferences: string
  hold: string
  emptyShot: (sceneMention: string) => string
}

const LABELS: Record<PromptLanguage, PromptLabels> = {
  zh: {
    cast: '出场人物',
    scene: '场景',
    none: '无',
    unspecified: '未指定',
    blocking: '画面调度',
    sound: '声音',
    negative: '负面约束',
    negativeText: '只出现指定画内人物和已引用资产中的生物、物品与系统；不新增其他人物或生物；不换脸/换装；不生成字幕；不出现与项目时代、地域和设定冲突的物品、服装、文字和标识',
    headerSeparator: '｜',
    colon: '：',
    fieldSeparator: '；',
    timelineUnit: '秒',
    assetReferences: '资产引用',
    hold: '保持当前站位与调度，无新增台词。',
    emptyShot: sceneMention => `空镜：${sceneMention}，无人物入画。`,
  },
  en: {
    cast: 'Characters',
    scene: 'Scene',
    none: 'none',
    unspecified: 'Unspecified',
    blocking: 'Blocking',
    sound: 'Sound',
    negative: 'Negative constraints',
    negativeText: 'Only the listed on-screen cast and referenced asset creatures, objects and systems; no other people or creatures; no face/costume swaps; no subtitles; no objects, costumes, text or signage that conflict with the project era, region or setting',
    headerSeparator: ' | ',
    colon: ': ',
    fieldSeparator: '; ',
    timelineUnit: 's',
    assetReferences: 'Asset references',
    hold: 'Hold the current blocking and camera; no new dialogue.',
    emptyShot: sceneMention => `Empty shot: ${sceneMention}, no characters on screen.`,
  },
  ja: {
    cast: '登場人物',
    scene: 'シーン',
    none: 'なし',
    unspecified: '未指定',
    blocking: '画面演出',
    sound: '音響',
    negative: 'ネガティブ制約',
    negativeText: '指定された画面内人物と参照素材の生物・物品・システムのみ；他の人物や生物を追加しない；顔・衣装の変更なし；字幕を生成しない；プロジェクトの時代・地域・設定に反する物品・衣装・文字・標識を出さない',
    headerSeparator: '／',
    colon: '：',
    fieldSeparator: '；',
    timelineUnit: '秒',
    assetReferences: '素材参照',
    hold: '現在の立ち位置と演出を維持し、新しい台詞なし。',
    emptyShot: sceneMention => `空鏡：${sceneMention}、人物なし。`,
  },
  ko: {
    cast: '등장인물',
    scene: '장면',
    none: '없음',
    unspecified: '미지정',
    blocking: '화면 연출',
    sound: '사운드',
    negative: '네거티브 제약',
    negativeText: '지정된 화면 인물과 참조 에셋의 생물·물품·시스템만; 다른 인물이나 생물 추가 금지; 얼굴/의상 변경 금지; 자막 생성 금지; 프로젝트 시대·지역·설정과 충돌하는 물품·의상·문자·표지 금지',
    headerSeparator: ' | ',
    colon: ': ',
    fieldSeparator: '; ',
    timelineUnit: '초',
    assetReferences: '에셋 참조',
    hold: '현재 위치와 연출을 유지하고 새 대사 없음.',
    emptyShot: sceneMention => `빈 샷: ${sceneMention}, 인물 없음.`,
  },
}

/**
 * 阶段 2.4/2.5：供视频提示词链路复用的「画面调度编译段」。
 * 机位/景别/站位/轴线/动作起止是物理事实，必须由代码从合同字段编译，
 * AI 只能写光影/景深/氛围散文，不能改写本段。复用本文件的枚举映射，不另写一份。
 */
export function buildCameraContractLine(shot: {
  camera?: { shotSize?: string | null; angle?: string | null; movement?: string | null } | null
  screenLeft?: string | string[] | null
  screenRight?: string | string[] | null
  foregroundShoulder?: string | null
  axisSide?: string | null
  blockingStart?: string | null
  blockingEnd?: string | null
  /** 距离事实：把「三十步」翻译成可拍的景别量级 + 人物画高占比（方案阶段 3.2）。 */
  distanceFacts?: Array<{ subject: string; promptText: string }> | null
  /** 站位朝向与纵深层次（编译结果），由调用方用 compileStaging 生成。 */
  staging?: string | null
}): string {
  const camera = shot.camera
  const parts: string[] = []
  const size = camera?.shotSize ? CAMERA_SHOT_SIZE[camera.shotSize as keyof typeof CAMERA_SHOT_SIZE] : ''
  const angle = camera?.angle ? CAMERA_ANGLE[camera.angle as keyof typeof CAMERA_ANGLE] : ''
  const movement = camera?.movement ? CAMERA_MOVEMENT[camera.movement as keyof typeof CAMERA_MOVEMENT] : ''
  if (size) parts.push(`景别=${size}`)
  if (angle) parts.push(`角度=${angle}`)
  if (movement) parts.push(`运镜=${movement}`)
  const sideText = (value: string | string[] | null | undefined) => {
    if (Array.isArray(value)) return value.join('、') || '无'
    return value || '无'
  }
  parts.push(`画面左=${sideText(shot.screenLeft)}`)
  parts.push(`画面右=${sideText(shot.screenRight)}`)
  parts.push(shot.foregroundShoulder ? `过${shot.foregroundShoulder.replace(/肩$/, '')}肩` : '无过肩')
  if (shot.axisSide) parts.push(`轴线=${shot.axisSide}`)
  // 距离是物理事实：写可拍的量级与画高占比，不照抄「三十步」这类原文数字。
  for (const fact of shot.distanceFacts || []) {
    if (!fact?.subject || !fact?.promptText) continue
    parts.push(`距离=${fact.subject}：${fact.promptText}`)
  }
  // 朝向与纵深是物理事实：AI 不得改写本段，否则人物会面向镜头、远处的人被拉到近处。
  if (shot.staging && String(shot.staging).trim()) parts.push(String(shot.staging).trim())
  // 动作起止剥离距离量词，避免与上一行的距离事实自相矛盾。
  // 同时剥掉引号台词：合同段是画面事实，不能携带对白——H3 会把引号内容
  // 当成第二个 <d> 念一遍，且这里的引用常被截断成残句（ep15 镜4）。
  if (shot.blockingStart) parts.push(`动作起点=${stripContractQuotes(stripDistanceWords(shot.blockingStart))}`)
  if (shot.blockingEnd) parts.push(`动作终点=${stripContractQuotes(stripDistanceWords(shot.blockingEnd))}`)
  return parts.join('；')
}

/** 合同字段里的引号段一律删除：那是台词引用，不是画面事实。 */
function stripContractQuotes(text: string): string {
  const cleaned = String(text || '')
    .replace(/[「『“‘"'][^」』”"']*[」』”"']/g, '')
    .replace(/[，,]{2,}/g, '，')
    .replace(/[，,]\s*$/g, '')
    .trim()
  // 剥掉台词后只剩「某某 说完」会悬空：补一个可见收束，让动作终点仍可核验。
  // 幂等：已是「说完这句话…」的不会再匹配。
  return cleaned.replace(/说完\s*$/, '说完这句话，嘴唇合上')
}

const CAMERA_SHOT_SIZE: Record<ShotPlanShot['camera']['shotSize'], string> = {
  wide: '全景',
  medium: '中景',
  medium_close: '中近景',
  close_up: '特写',
}

const CAMERA_ANGLE: Record<ShotPlanShot['camera']['angle'], string> = {
  eye_level: '平视',
  high_angle: '俯拍',
  low_angle: '仰拍',
  over_shoulder: '过肩',
}

const CAMERA_MOVEMENT: Record<ShotPlanShot['camera']['movement'], string> = {
  static: '固定',
  follow: '跟拍',
  push_in: '推近',
  pull_back: '后拉成全景',
}

const NARRATION_SPEAKERS = new Set(['旁白', '画外音', 'narration', 'voice over', 'voice-over', 'ナレーション', '내레이션'])

export interface V3VideoPromptInput {
  shot: ShotPlanShot
  beats: BeatSheetBeat[]
  durationSeconds: number
  sceneLocation: string
  /** 当前镜头已绑定的角色、场景、动物、物品、系统等资产名。 */
  assetNames: string[]
  language?: string | null
  /** 仅当第四步已经产出本镜声音短增量时传入；没有源数据时省略声音分区。 */
  sound?: string | Partial<SoundSection> | null
}

interface TextEntry {
  text: string
  weight: number
}

function normalizeLanguage(value: string | null | undefined): PromptLanguage {
  const language = String(value || '').trim().toLowerCase()
  return language === 'en' || language === 'ja' || language === 'ko' ? language : 'zh'
}

function normalizeName(value: string | null | undefined): string {
  return String(value ?? '').trim().replace(/^@+/, '').trim()
}

function mention(value: string | null | undefined): string {
  const name = normalizeName(value)
  return name ? `@${name}` : ''
}

function uniqueNames(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const name = normalizeName(value)
    if (!name || seen.has(name)) continue
    seen.add(name)
    result.push(name)
  }
  return result
}

function isNone(value: string): boolean {
  return /^(?:无|none|なし|없음|未指定|unspecified)$/i.test(value.trim())
}

function isNarrationSpeaker(value: string): boolean {
  return NARRATION_SPEAKERS.has(value.trim().toLowerCase())
}

function singleLine(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/** 去掉内部镜头/导演元数据，但保留正常画面文字和 #音色 规则。 */
function cleanVisualText(value: string | null | undefined): string {
  return singleLine(value)
    .replace(/【\s*D1-CAMERA[^】]*】/gi, '')
    .replace(/D1-CAMERA[-\w]*/gi, '')
    .replace(/【\s*镜头\s*\d+\s*】/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

function formatSeconds(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '')
}

function normalizeDuration(value: number): number {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return 1
  return Math.max(1, Math.round(number * 10) / 10)
}

function castNamesOf(shot: ShotPlanShot): string[] {
  const offScreen = new Set(uniqueNames([...(shot.castOffScreen || []), shot.speakerOffscreen]))
  const result = uniqueNames(shot.castOnScreen || [])
  for (const value of [...(shot.speakers || []), shot.listener]) {
    const name = normalizeName(value)
    if (!name || offScreen.has(name) || isNarrationSpeaker(name) || isNone(name)) continue
    if (!result.includes(name)) result.push(name)
  }
  return result
}

function sideText(value: string | null | undefined, knownNames: Set<string>): string {
  const text = cleanVisualText(value)
  if (!text || isNone(text)) return '无'
  return text
    .split(/([、，,；;／/])/)
    .map(part => {
      if (!part || /^[、，,；;／/]$/.test(part)) return part
      const trimmed = part.trim()
      if (!trimmed) return ''
      const name = normalizeName(trimmed)
      if (knownNames.has(name)) return mention(name)
      if (trimmed.startsWith('@')) return mention(name)
      return trimmed
    })
    .join('')
    .trim()
}

function mentionKnown(value: string | null | undefined, knownNames: Set<string>): string {
  const text = cleanVisualText(value)
  if (!text) return ''
  const name = normalizeName(text)
  if (knownNames.has(name)) return mention(name)
  if (text.startsWith('@')) return mention(name)
  return text
}

function axisText(value: string | null | undefined): string {
  const text = cleanVisualText(value).replace(/^轴线?\s*/, '')
  if (!text || isNone(text)) return '轴线无'
  return `轴线${text}`
}

function buildHeader(cast: string[], sceneName: string, labels: PromptLabels): string {
  const castText = cast.length ? cast.map(mention).join('、') : labels.none
  const sceneText = sceneName && !isNone(sceneName) ? mention(sceneName) : labels.unspecified
  return `${labels.cast}${labels.colon}${castText}${labels.headerSeparator}${labels.scene}${labels.colon}${sceneText}`
}

function buildBlocking(shot: ShotPlanShot, knownNames: Set<string>, labels: PromptLabels): string {
  const camera = shot.camera
  const parts: string[] = []
  const shotSize = camera ? CAMERA_SHOT_SIZE[camera.shotSize] : ''
  const angle = camera ? CAMERA_ANGLE[camera.angle] : ''
  const movement = camera ? CAMERA_MOVEMENT[camera.movement] : ''
  if (shotSize) parts.push(`景别${labels.colon}${shotSize}`)
  if (angle) parts.push(`角度${labels.colon}${angle}`)
  if (movement) parts.push(`运镜${labels.colon}${movement}`)
  parts.push(`画面左${labels.colon}${sideText(shot.screenLeft, knownNames)}`)
  parts.push(`画面右${labels.colon}${sideText(shot.screenRight, knownNames)}`)
  const shoulder = mentionKnown(cleanVisualText(shot.foregroundShoulder).replace(/肩$/, ''), knownNames)
  parts.push(shoulder && !isNone(shoulder) ? `过${shoulder}肩` : '无过肩')
  parts.push(`背景地标${labels.colon}未指定（沿用场景设定，按本镜景别取景）`)
  parts.push(axisText(shot.axisSide))
  const actionStart = mentionKnown(shot.blockingStart, knownNames)
  const actionEnd = mentionKnown(shot.blockingEnd, knownNames)
  parts.push(`动作起点${labels.colon}${actionStart && !isNone(actionStart) ? actionStart : '无'}`)
  parts.push(`动作终点${labels.colon}${actionEnd && !isNone(actionEnd) ? actionEnd : '无'}`)
  return `${labels.blocking}${labels.colon}${parts.join(labels.fieldSeparator)}`
}

function dialogueLine(beat: BeatSheetBeat): string {
  const text = cleanVisualText(beat.dialogueText || beat.text)
  if (!text) return ''
  const speaker = normalizeName(beat.speaker)
  if (beat.os) {
    return speaker
      ? `${mention(speaker)}（内心OS，嘴唇闭合）：「${text}」`
      : `（内心OS，嘴唇闭合）：「${text}」`
  }
  if (speaker === '旁白') return `旁白（画外音）：「${text}」`
  if (speaker === '画外音') return `画外音：「${text}」`
  if (!speaker) return `「${text}」`
  return `${mention(speaker)}说：「${text}」`
}

function entryText(beat: BeatSheetBeat): string {
  if (beat.kind === 'dialogue') return dialogueLine(beat)
  const action = String(beat.text || '').replace(/^[△▲]\s*/, '')
  return cleanVisualText(action)
}

function weightOf(beat: BeatSheetBeat): number {
  const estimate = Number(beat.estimatedSeconds)
  if (Number.isFinite(estimate) && estimate > 0) return estimate
  const text = cleanVisualText(beat.dialogueText || beat.text)
  return Math.max(1, Math.ceil([...text].length / DIALOGUE_CHARS_PER_SECOND + 0.5))
}

function orderedBeats(shot: ShotPlanShot, beats: BeatSheetBeat[]): BeatSheetBeat[] {
  if (!beats.length) return []
  if (!shot.beatIds?.length) return beats
  const byId = new Map(beats.map(beat => [beat.beatId, beat]))
  const ordered = shot.beatIds.map(beatId => byId.get(beatId)).filter((beat): beat is BeatSheetBeat => Boolean(beat))
  return ordered.length ? ordered : beats
}

function buildEntries(shot: ShotPlanShot, beats: BeatSheetBeat[]): TextEntry[] {
  const entries: TextEntry[] = []
  for (const beat of orderedBeats(shot, beats)) {
    const text = entryText(beat)
    if (!text) continue
    entries.push({ text, weight: weightOf(beat) })
  }
  return entries
}

function segmentCount(duration: number, contentCount: number): number {
  const tenths = Math.max(10, Math.round(duration * 10))
  const minimum = Math.ceil(tenths / 60)
  const maximum = Math.max(1, Math.floor(tenths / 10))
  const desired = Math.max(minimum, Math.min(Math.max(1, contentCount), maximum))
  return Math.max(1, desired)
}

function mergeEntriesToCount(entries: TextEntry[], count: number): TextEntry[][] {
  if (count >= entries.length) return entries.map(entry => [entry])
  const groups: TextEntry[][] = []
  let start = 0
  for (let groupIndex = 0; groupIndex < count; groupIndex += 1) {
    const groupsLeft = count - groupIndex
    if (groupsLeft === 1) {
      groups.push(entries.slice(start))
      start = entries.length
      break
    }
    const entriesLeft = entries.length - start
    if (entriesLeft === groupsLeft) {
      groups.push([entries[start]])
      start += 1
      continue
    }
    const remainingWeight = entries.slice(start).reduce((sum, entry) => sum + Math.max(0.0001, entry.weight), 0)
    const target = remainingWeight / groupsLeft
    let end = start + 1
    let accumulated = Math.max(0.0001, entries[start].weight)
    while (
      end < entries.length - (groupsLeft - 1)
      && accumulated + Math.max(0.0001, entries[end].weight) <= target + 0.0001
    ) {
      accumulated += Math.max(0.0001, entries[end].weight)
      end += 1
    }
    groups.push(entries.slice(start, end))
    start = end
  }
  if (start < entries.length) groups[groups.length - 1].push(...entries.slice(start))
  return groups
}

function fallbackText(shot: ShotPlanShot, cast: string[], sceneName: string, labels: PromptLabels): string {
  const start = cleanVisualText(shot.blockingStart)
  const end = cleanVisualText(shot.blockingEnd)
  const points = [...new Set([start && !isNone(start) ? start : '', end && !isNone(end) ? end : ''].filter(Boolean))]
  if (points.length) return points.join('，')
  if (!cast.length && sceneName && !isNone(sceneName)) return labels.emptyShot(mention(sceneName))
  return labels.hold
}

function buildGroups(
  entries: TextEntry[],
  duration: number,
  fallback: string,
  labels: PromptLabels,
): string[] {
  const count = segmentCount(duration, entries.length)
  if (!entries.length) {
    const groups = [fallback]
    while (groups.length < count) groups.push(labels.hold)
    return groups
  }
  if (count <= entries.length) {
    return mergeEntriesToCount(entries, count).map(group => group.map(entry => entry.text).join(' '))
  }
  const groups = entries.map(entry => entry.text)
  while (groups.length < count) groups.push(labels.hold)
  return groups
}

function distributeTenths(duration: number, count: number): number[] {
  const total = Math.max(10, Math.round(duration * 10))
  const base = Math.floor(total / count)
  const remainder = total - base * count
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0))
}

function buildTimeline(groups: string[], duration: number, labels: PromptLabels): string[] {
  const durations = distributeTenths(duration, groups.length)
  let cursor = 0
  return groups.map((text, index) => {
    const start = cursor / 10
    const end = (cursor + durations[index]) / 10
    cursor += durations[index]
    return `${formatSeconds(start)}-${formatSeconds(end)}${labels.timelineUnit}${labels.colon}${text}`
  })
}

function hasMention(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`@${escaped}(?![\\p{L}\\p{N}_@])`, 'u').test(text)
}

function soundLineOf(
  sound: string | Partial<SoundSection> | null | undefined,
  language: PromptLanguage,
  labels: PromptLabels,
): string | null {
  if (!sound) return null
  if (typeof sound === 'string') {
    const text = singleLine(sound)
    if (!text) return null
    return /^(?:声音|Sound|音響|사운드)\s*[：:]/i.test(text) ? text : `${labels.sound}${labels.colon}${text}`
  }
  const hasContent = Object.values(sound).some(value => typeof value === 'string' && value.trim())
  if (!hasContent) return null
  return buildSoundLine(sound, language)
}

export function buildV3VideoPrompt(input: V3VideoPromptInput): string {
  const shot = input.shot
  const language = normalizeLanguage(input.language)
  const labels = LABELS[language]
  const duration = normalizeDuration(input.durationSeconds)
  const sceneName = normalizeName(input.sceneLocation)
  const cast = castNamesOf(shot)
  const assetPool = uniqueNames([...(input.assetNames || []), ...(shot.props || [])])
  const knownNames = new Set(uniqueNames([...cast, ...assetPool, ...(sceneName ? [sceneName] : [])]))
  const header = buildHeader(cast, sceneName, labels)
  const entries = buildEntries(shot, input.beats || [])
  const groups = buildGroups(entries, duration, fallbackText(shot, cast, sceneName, labels), labels)
  const timeline = buildTimeline(groups, duration, labels)
  let blocking = buildBlocking(shot, knownNames, labels)
  const describedText = entries.map(entry => entry.text).join('\n')
  const supportingCast = cast.filter(name => !describedText.includes(name))
  for (const name of supportingCast) {
    const side = name === shot.screenLeft ? 'left' : name === shot.screenRight ? 'right' : ''
    const visibility = language === 'en'
      ? `${mention(name)} remains visible throughout this shot${side ? ` on screen ${side}` : ''}`
      : language === 'ja'
        ? `${mention(name)}は本ショットを通して${side === 'left' ? '画面左に' : side === 'right' ? '画面右に' : ''}見える状態を維持`
        : language === 'ko'
          ? `${mention(name)}은 이 샷 내내 ${side === 'left' ? '화면 왼쪽에 ' : side === 'right' ? '화면 오른쪽에 ' : ''}보이도록 유지`
          : `${mention(name)}在本镜全程${side === 'left' ? '位于画面左侧并' : side === 'right' ? '位于画面右侧并' : ''}保持可见`
    blocking += `${labels.fieldSeparator}${visibility}`
  }
  const soundLine = soundLineOf(input.sound, language, labels)
  const promptBody = [header, blocking, ...timeline, soundLine].filter(Boolean).join('\n')
  const missingAssets = assetPool.filter(name => !hasMention(promptBody, name))
  if (missingAssets.length) {
    blocking += `${labels.fieldSeparator}${labels.assetReferences}${labels.colon}${missingAssets.map(mention).join('、')}`
  }
  const lines = [header, blocking, ...timeline]
  if (soundLine) lines.push(soundLine)
  lines.push(`${labels.negative}${labels.colon}${labels.negativeText}`)
  return lines.join('\n')
}
