/**
 * L3 生成后验收：从成片抽 5 帧，与合同、参考图、上一镜尾帧做 AI 对照。
 *
 * 只做验收报告，不改视频、不改合同；fail 结果供 UI/装配门禁使用。
 * 抽帧无法判断声音内容，只检查音轨是否存在；对白内容仍以台词链和人工试听为准。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { getAbsolutePath } from '../utils/storage.js'
import { probeMedia } from './export-validation.js'
import { extractVideoFrameAt } from './video-frames.js'
import { callVisionJson, loadVisionImages } from './vision-call.js'
import { readProjectProfile } from './crew-profiles.js'
import { crewBindingModel } from './crew-model.js'
import { analyzeVideoAudio, audioAcceptanceVerdict, formatAudioAnalysis, type SpeechWindow } from './video-audio-analysis.js'
import { logTaskWarn } from '../utils/task-logger.js'
import { getStoryboardPlanLineageIssues } from './storyboard-plan-document.js'
import {
  buildStoryboardContinuitySnapshot,
  formatStoryboardContinuitySnapshot,
} from './director-continuity-snapshot.js'
import {
  buildAcceptanceAudioReview,
  applyAcceptanceAudioReview,
  type AcceptanceAudioReview,
  type AcceptanceAudioReviewPatch,
} from './acceptance-audio-review.js'
import {
  acceptanceGateItem,
  acceptanceGateLevel,
  type AcceptanceGateItem as GateItem,
} from './acceptance-gate-policy.js'
import {
  buildStoryboardVisualFactContract,
  buildVisualFactAcceptance,
  formatVisualFactContract,
} from './video-visual-facts.js'

type StoryboardRow = typeof schema.storyboards.$inferSelect

export interface AcceptanceCheck {
  key: string
  label: string
  verdict: 'pass' | 'warn' | 'fail' | 'skipped'
  detail: string
}

export interface AcceptanceIssue {
  code: string
  severity: 'error' | 'warning' | 'info'
  message: string
  suggestion: string
  evidence: string
}

export interface AcceptanceReport {
  id: number
  storyboard_id: number
  verdict: 'pass' | 'warn' | 'fail'
  checks: AcceptanceCheck[]
  issues: AcceptanceIssue[]
  evidence: Array<{ label: string; path: string; time?: number }>
  audio: AcceptanceAudioReview | null
  model: string
  provider: string
  video_url: string
  created_at: string
}

const CHECK_LABELS: Record<string, string> = {
  identity: '人物身份',
  set: '场景地理',
  shot_size: '景别',
  camera_motion: '运镜',
  facing: '人物朝向',
  axis: '轴线与屏幕方向',
  action: '动作连续性',
  presence: '人物在场',
  prop: '道具变化',
  lip: '说话人口型',
  audio: '声音与台词',
  subtitle: '字幕烧入',
  text: '字幕烧入',
  visual_facts: '锁定视觉事实',
}

const CHECK_ORDER = ['identity', 'set', 'shot_size', 'camera_motion', 'facing', 'axis', 'action', 'presence', 'prop', 'lip', 'audio', 'subtitle', 'visual_facts']
const SAMPLE_RATIOS = [0.08, 0.25, 0.5, 0.75, 0.92]

function parseJsonArray(value: string | null | undefined): any[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseAudioReview(value: string | null | undefined): AcceptanceAudioReview | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && Array.isArray(parsed.cues) ? parsed as AcceptanceAudioReview : null
  } catch {
    return null
  }
}

export function videoFingerprint(videoUrl: string): string {
  let size = 0
  let mtime = 0
  try {
    const stat = fs.statSync(getAbsolutePath(videoUrl))
    size = stat.size
    mtime = stat.mtimeMs
  } catch {
    // 文件暂时不可读时仍生成指纹，后续报告会因重生成再次失效
  }
  return crypto.createHash('sha256')
    .update(JSON.stringify({ videoUrl, size, mtime }))
    .digest('hex')
    .slice(0, 20)
}

function formatContract(row: StoryboardRow, castNames: Record<number, string>, sceneName: string): string {
  const castOn = parseJsonArray(row.castOnScreen)
  const castOff = parseJsonArray(row.castOffScreen)
  const names = (ids: any[]) => ids.map(id => castNames[Number(id)] || `#${id}`).join('、') || '无'
  // 景别/运镜是物理事实，取自分镜合同的独立字段（shotSize/movement），
  // 不从 shot_type（那是镜型 master/ots/insert）或提示词散文推断。
  const shotSizeLabel: Record<string, string> = {
    wide: '全景/远景', medium: '中景', medium_close: '中近景', close_up: '特写',
  }
  const movementLabel: Record<string, string> = {
    static: '固定机位', follow: '跟拍', push_in: '推近', pull_back: '后拉成全景',
  }
  return [
    `- 镜头：第 ${row.storyboardNumber} 镜，时长 ${row.duration || 0} 秒`,
    `- 场景：${sceneName || row.location || '未指定'}；时间：${row.time || '未填'}`,
    `- 景别：${shotSizeLabel[row.shotSize || ''] || row.shotSize || '未填'}；运镜：${movementLabel[row.movement || ''] || row.movement || '未填'}（运镜须在抽帧间可见：后拉应见主体占画高比例变小、视野变宽）`,
    `- 覆盖类型：${row.coverageType || '未填'}；轴线侧：${row.axisSide || '未填'}；机位侧：${row.cameraSide || '未填'}`,
    `- 屏幕左：${parseJsonArray(row.screenLeft).join('、') || '未填'}；屏幕右：${parseJsonArray(row.screenRight).join('、') || '未填'}；过肩：${row.foregroundShoulder || '未填'}`,
    // 空镜必须区分「禁止入画的具名角色」与「允许的环境群众」。
    // 旧文案一律写「画外人物不得入画」，而空镜的正面描述常常要求「来往行人脸上染红」，
    // 验收 AI 看到行人就判违规——同一份稿子里要求与禁止互相打架，
    // ep14 S01-01 因此连续 6 次判失败并重生成。
    castOn.length
      ? `- 画内人物：${names(castOn)}；画外人物：${names(castOff)}；画外人物不得入画`
      : `- 本镜为空镜：具名角色（${names(castOff)}）一律不得入画；`
        + '但合同正面描述要求的环境群众（远景行人、围观者、宾客等无名背景人物）属于画面内容，'
        + '只要不靠近镜头、不占据前景、不成为主体，不算「人物在场」违规',
    `- 背景地标：${parseJsonArray(row.backgroundLandmarks).map((item: any) => `${item.name}:${item.side}`).join('、') || '未填'}`,
    `- 动作起点：${row.actionStart || '未填'}；动作终点：${row.actionEnd || '未填'}`,
    `- 朝向依据：站位与动作起止共同决定人物朝向（画左的人应朝向画右、画右的人应朝向画左，除非动作起止另有写定）；视线目标：${row.gazeTarget || '未填'}；人物不得无故面朝镜头`,
    `- 负面约束：${row.negativeConstraints || '未填'}`,
  ].join('\n')
}

async function buildContext(row: StoryboardRow) {
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, row.episodeId))
  const [scene] = row.sceneId
    ? await db.select().from(schema.scenes).where(eq(schema.scenes.id, row.sceneId))
    : [undefined]
  const links = await db.select().from(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, row.id))
  const castIds = links.map(link => link.characterId)
  const castRows = castIds.length
    ? await db.select().from(schema.characters).where(and(inArray(schema.characters.id, castIds), isNull(schema.characters.deletedAt)))
    : []
  const onScreenIds = parseJsonArray(row.castOnScreen).map(Number)
  const onScreen = castRows.filter(character => !onScreenIds.length || onScreenIds.includes(character.id))
  const propLinks = await db.select().from(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, row.id))
  const propIds = propLinks.map(link => link.propId)
  const props = propIds.length
    ? await db.select().from(schema.props).where(and(inArray(schema.props.id, propIds), isNull(schema.props.deletedAt)))
    : []
  const [previous] = await db.select().from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.episodeId, row.episodeId),
      eq(schema.storyboards.storyboardNumber, row.storyboardNumber - 1),
      isNull(schema.storyboards.deletedAt),
    ))
    .limit(1)
  const castNames: Record<number, string> = {}
  for (const character of castRows) castNames[character.id] = character.name
  const continuity = formatStoryboardContinuitySnapshot(await buildStoryboardContinuitySnapshot(row.id))
    || '- 连续性快照：未提供；不得声称入出状态稳定。'
  const visualFactContract = await buildStoryboardVisualFactContract(row.id)
  const visualFacts = formatVisualFactContract(visualFactContract)
  return {
    episode,
    scene,
    onScreen,
    props,
    previous,
    castNames,
    visualFactContract,
    visualFacts,
    contractText: [formatContract(row, castNames, scene?.location || ''), continuity, visualFacts].filter(Boolean).join('\n'),
  }
}

const SYSTEM_PROMPT = `你是短剧成片验收员。只根据随附的成片抽帧、参考图、台词时间表和合同做验收，不评价剧情创意，不要求补拍。
只输出一个 JSON 对象，不要 Markdown 代码块、不要解释：
{"verdict":"pass|warn|fail","summary":"一句话结论","checks":[{"key":"identity|set|shot_size|camera_motion|facing|axis|action|presence|prop|lip|audio|subtitle|visual_facts","verdict":"pass|warn|fail|skipped","detail":"证据"}],"issues":[{"code":"accept_identity|accept_set|accept_shot_size|accept_camera_motion|accept_facing|accept_axis|accept_action|accept_presence|accept_prop|accept_lip|accept_audio|accept_subtitle|accept_visual_facts_unverified","severity":"error|warning|info","message":"问题","suggestion":"修复动作","evidence":"对应帧/合同字段"}]}

判定规则：
- 身份：画内人物是否与角色参考图一致；换脸/换装/加人= fail。
- 场景：背景地标、窗/门/桌方位是否与合同和场景参考图一致；翻面/换景= fail。
- 景别：从抽帧估计主体占画高比例，与合同景别比对。全景/远景人物明显占画高大半（近景）= fail；特写却拍成全身= fail；边界模糊= warn。合同写「双人同框」而画面只有单人近景= fail。
- 运镜：对照首末抽帧判断机位是否发生了合同写定的运动。合同写「后拉成全景」但首末帧主体占比与视野几乎不变= fail；写「固定机位」却明显推近/跟拍= warn；抽帧不足以判断= skipped。若合同运镜为固定但画面有轻微手持晃动，不算违规。
- 朝向：逐人判断身体与面部的朝向是否与合同站位和动作起止一致。合同写「画右远处」的人却面朝镜头或背对合同指定的方向= fail；两个人面对面却各自看向镜头= warn；合同未写朝向或抽帧看不清= skipped。特别注意：角色背对正在逼近的威胁源、却与其谈笑，属于站位与朝向同时错误= fail。
- 轴线：人物左右、视线、过肩侧是否与合同一致；翻面= fail。
- 动作连续性：相邻抽帧的姿态/手部/道具是否连续，最后一帧是否接得上合同「动作终点」和上一镜尾帧；跳变= warn，动作方向相反或人物瞬移= fail。
- 在场：画内人物是否齐全；画外人物误入= fail。空镜（合同写明「本镜为空镜」）只判具名角色是否入画：合同正面描述要求的环境群众（远景行人、围观者、宾客等无名背景人物）不算「人物在场」违规，只有当他们靠近镜头、占据前景或成为画面主体时才判 fail。
- 道具变化：关键道具在相邻抽帧中是否凭空出现/消失、换手、换外观或位置跳变；明显不一致= fail，轻微= warn。
- 说话人口型：按台词时间表检查对应时间点抽帧。有画内对白时：说话人嘴齿应张合（上下唇分开、牙齿可见开合），其余人（含听者）嘴齿必须闭合；张冠李戴（听者动嘴/说话人闭口）= fail。画外音（旁白/内心OS）或无台词段：画面内所有人物嘴齿必须闭合、不得出现说话口型，有人动嘴= fail。无法看清嘴部= skipped。
- 声音与台词：你听不到声音，只根据输入的音轨事实填写；音轨是否存在、台词窗口是否静音由系统检测，不得编造听感。
- 字幕烧入：帧内是否出现提示词正文、英文说明、重复字幕条、乱码或与剧情无关的文字；出现明显烧入字幕= warn，大面积乱码遮挡画面= fail。场景招牌/道具文字不算。
- 锁定视觉事实：仅当合同含「视觉事实合同（硬约束）」时返回 visual_facts；逐项从抽帧寻找可比分、天气、跨场的可见证据。比分必须看清记分牌与准确数值，天气不能以旁白/字幕代替，跨场必须同时见源空间、门口动作与目标空间；缺证据= fail，无法辨认= warn。不得因其他项目通过而漏检。
- 最多 5 条 issues；每条都要给可执行修复。`

function normalizeVerdict(value: unknown): 'pass' | 'warn' | 'fail' {
  const text = String(value || '').toLowerCase()
  if (text === 'pass' || text === 'fail') return text
  return 'warn'
}

function normalizeSeverity(value: unknown): AcceptanceIssue['severity'] {
  const text = String(value || '').toLowerCase()
  if (text === 'error' || text === 'fail') return 'error'
  if (text === 'info') return 'info'
  return 'warning'
}

function normalizeChecks(value: unknown): AcceptanceCheck[] {
  if (!Array.isArray(value)) return []
  const byKey = new Map<string, AcceptanceCheck>()
  value.slice(0, 14).forEach((item: any, index: number) => {
    const rawKey = String(item?.key || `check_${index + 1}`)
    const key = rawKey === 'text' ? 'subtitle' : rawKey
    const verdict = ['pass', 'warn', 'fail', 'skipped'].includes(String(item?.verdict)) ? String(item.verdict) as AcceptanceCheck['verdict'] : 'warn'
    byKey.set(key, { key, label: CHECK_LABELS[key] || key, verdict, detail: String(item?.detail || '') })
  })
  return CHECK_ORDER
    .filter(key => byKey.has(key))
    .map(key => byKey.get(key)!)
}

function normalizeIssues(value: unknown): AcceptanceIssue[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, 6).map((item: any) => ({
    code: String(item?.code || 'accept_issue'),
    severity: normalizeSeverity(item?.severity),
    message: String(item?.message || ''),
    suggestion: String(item?.suggestion || ''),
    evidence: String(item?.evidence || ''),
  }))
}

export async function runAcceptance(
  storyboardId: number,
  opts: { configId?: number; model?: string } = {},
): Promise<AcceptanceReport> {
  const [row] = await db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.id, storyboardId), isNull(schema.storyboards.deletedAt)))
  if (!row) throw new Error('分镜不存在')
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, row.episodeId)).get()
  const reviewer = readProjectProfile('script_supervisor', episode?.dramaId)
  const videoUrl = String(row.videoUrl || '').trim()
  if (!videoUrl) throw new Error('该镜还没有视频，请先生成镜头视频')

  const context = await buildContext(row)
  const dialogueLines = await db.select({
    id: schema.storyboardLines.id,
    text: schema.storyboardLines.text,
    speakerType: schema.storyboardLines.speakerType,
    speakerName: schema.storyboardLines.speakerName,
    plannedStartMs: schema.storyboardLines.plannedStartMs,
    plannedEndMs: schema.storyboardLines.plannedEndMs,
    startMs: schema.storyboardLines.startMs,
    endMs: schema.storyboardLines.endMs,
    activeTakeId: schema.storyboardLines.activeTakeId,
    audioUrl: schema.storyboardLines.audioUrl,
  })
    .from(schema.storyboardLines)
    .where(and(eq(schema.storyboardLines.storyboardId, row.id), isNull(schema.storyboardLines.deletedAt)))
  const hasDialogue = dialogueLines.some(line => String(line.text || '').trim())
  const hasLipDialogue = dialogueLines.some(line => (
    String(line.text || '').trim()
    && line.speakerType !== 'narration'
    && line.speakerType !== 'inner'
  ))
  const speechWindows: SpeechWindow[] = dialogueLines
    .filter(line => String(line.text || '').trim() && line.plannedStartMs != null && line.plannedEndMs != null && Number(line.plannedEndMs) > Number(line.plannedStartMs))
    .map(line => ({
      startMs: Number(line.plannedStartMs),
      endMs: Number(line.plannedEndMs),
      speaker: `${String(line.speakerName || '角色')}${line.speakerType === 'narration' || line.speakerType === 'inner' ? '（旁白）' : ''}`,
      text: String(line.text || ''),
    }))
  const evidence: Array<{ label: string; path: string; time?: number }> = []
  let mediaProbe: Awaited<ReturnType<typeof probeMedia>> | null = null
  try {
    mediaProbe = await probeMedia(getAbsolutePath(videoUrl))
  } catch {
    mediaProbe = null
  }
  const duration = mediaProbe?.durationMs ? mediaProbe.durationMs / 1000 : Number(row.duration) || 0
  const sampledTimes = new Set<string>()
  const sampleFrame = async (time: number, label: string) => {
    if (duration <= 0) return
    const clamped = Math.max(0, Math.min(duration - 0.05, Math.round(time * 100) / 100))
    const key = clamped.toFixed(1)
    if (sampledTimes.has(key)) return
    sampledTimes.add(key)
    try {
      const frame = await extractVideoFrameAt(videoUrl, clamped, {
        dramaId: context.episode?.dramaId,
        label: `sb-${row.id}-accept`,
        subDir: `storyboards/acceptance/ep-${row.episodeId}`,
        tag: `t${clamped.toFixed(2)}`,
        maxEdge: 960,
      })
      evidence.push({ label, path: frame.relativePath, time: clamped })
    } catch {
      // 单帧失败不阻断整体验收
    }
  }
  if (duration > 0) {
    for (const ratio of SAMPLE_RATIOS) {
      const time = Math.max(0, Math.round(duration * ratio * 100) / 100)
      await sampleFrame(time, `成片抽帧 t=${time.toFixed(2)}s`)
    }
    for (const window of speechWindows.slice(0, 3)) {
      const mid = (window.startMs + window.endMs) / 2000
      await sampleFrame(mid, `台词帧：${window.speaker} t=${mid.toFixed(2)}s`)
    }
  }

  const referenceImages: Array<{ label: string; path: string }> = []
  if (context.scene?.imageUrl) referenceImages.push({ label: `参考图：场景「${context.scene.location || '本场'}」`, path: context.scene.imageUrl })
  for (const character of context.onScreen.slice(0, 2)) {
    if (character.imageUrl) referenceImages.push({ label: `参考图：角色「${character.name}」`, path: character.imageUrl })
  }
  for (const prop of context.props.slice(0, 1)) {
    if (prop.imageUrl) referenceImages.push({ label: `参考图：道具「${prop.name}」`, path: prop.imageUrl })
  }
  if (context.previous?.lastFrameImage) {
    referenceImages.push({ label: `上一镜尾帧（第 ${context.previous.storyboardNumber} 镜）`, path: context.previous.lastFrameImage })
  }

  const visionEvidence = evidence.slice(0, 7)
  const imageItems = [
    ...visionEvidence.map(item => ({ label: item.label, path: item.path })),
    ...referenceImages,
  ].slice(0, 12)
  const images = await loadVisionImages(imageItems)

  const hasAudio = Boolean(mediaProbe?.audio)
  const audioAnalysis = await analyzeVideoAudio(videoUrl, speechWindows)
  const audioReview = buildAcceptanceAudioReview(dialogueLines, audioAnalysis)
  const audioFact = formatAudioAnalysis(audioAnalysis, hasDialogue)
  const dialogueFact = hasDialogue ? '本镜有台词' : '本镜无台词'
  const speechTimeline = speechWindows.length
    ? speechWindows.map((window, index) => (
        `${index + 1}. ${window.speaker} ${(window.startMs / 1000).toFixed(2)}-${(window.endMs / 1000).toFixed(2)}s：「${window.text}」`
      )).join('\n')
    : '本镜没有可定位的台词窗口。'

  let verdict: AcceptanceReport['verdict'] = 'warn'
  let checks: AcceptanceCheck[] = []
  let issues: AcceptanceIssue[] = []
  let provider = ''
  let model = ''

  if (!evidence.length) {
    checks = CHECK_ORDER.map(key => ({
      key,
      label: CHECK_LABELS[key],
      verdict: key === 'audio' ? (!hasAudio && hasDialogue ? 'fail' : 'skipped') : 'skipped',
      detail: key === 'audio' ? audioFact : '抽帧失败，未做视觉对照',
    }))
    issues = [{
      code: 'accept_frames_missing',
      severity: 'error',
      message: '无法从成片抽帧，本次验收未执行。',
      suggestion: '确认视频文件可读且 FFmpeg 可用后重试验收。',
      evidence: videoUrl,
    }]
    verdict = 'fail'
  } else {
    try {
      if (!reviewer?.content.modelBindings?.visionConfigId) throw new Error('场记岗位未绑定视觉审核服务，本次未执行视觉审核')
      const result = await callVisionJson<{
        verdict?: string
        summary?: string
        checks?: unknown
        issues?: unknown
      }>({
        episodeId: row.episodeId,
        dramaId: context.episode?.dramaId,
        system: `${reviewer ? (await import('../agents/index.js')).composeCrewInstructions(reviewer.content) : ''}\n${SYSTEM_PROMPT}`,
        prompt: [
          `镜头合同：\n${context.contractText}`,
          `声音事实：${audioFact}；${dialogueFact}。`,
          `台词与口型时间表：\n${speechTimeline}`,
          `随附 ${visionEvidence.length} 张成片抽帧（按时间顺序，含台词时间点帧）和 ${referenceImages.length} 张参考图。`,
          '请重点检查：动作连续性、说话人口型、字幕烧入、道具变化。',
          ...(context.visualFacts ? ['合同含锁定视觉事实，必须额外返回 visual_facts，并逐项给出可见证据。'] : []),
        ].join('\n\n'),
        images,
        configId: reviewer.content.modelBindings.visionConfigId,
        model: crewBindingModel(reviewer.content, 'vision'),
        maxTokens: 3800,
        temperature: 0.2,
      })
      provider = result.provider
      model = result.model
      verdict = normalizeVerdict(result.data?.verdict)
      checks = normalizeChecks(result.data?.checks)
      issues = normalizeIssues(result.data?.issues)
    } catch (error) {
      verdict = 'warn'
      checks = []
      issues = [{
        code: 'accept_vision_failed',
        severity: 'warning',
        message: `视觉对照失败，本次只完成抽帧与音轨检测：${error instanceof Error ? error.message : String(error)}`,
        suggestion: '检查视觉模型配置/网络后重跑验收；音轨问题仍会照常记录。',
        evidence: videoUrl,
      }]
    }

    const visualFactAcceptance = buildVisualFactAcceptance(context.visualFactContract, checks)
    checks = checks.filter(check => check.key !== 'visual_facts')
    checks.push(...visualFactAcceptance.checks.map(check => ({ ...check, label: CHECK_LABELS.visual_facts })))
    issues.push(...visualFactAcceptance.issues)

    const audioVerdict: AcceptanceCheck['verdict'] = audioAcceptanceVerdict(audioAnalysis, hasDialogue)
    const audioCheck = checks.find(check => check.key === 'audio')
    if (audioCheck) {
      audioCheck.verdict = audioVerdict
      audioCheck.detail = audioFact
    } else {
      checks.push({ key: 'audio', label: CHECK_LABELS.audio, verdict: audioVerdict, detail: audioFact })
    }
    if (hasAudio && audioAnalysis.maxVolumeDb != null && audioAnalysis.maxVolumeDb >= -1) {
      issues.push({
        code: 'accept_audio_clipping',
        severity: 'error',
        message: `音轨峰值过高，存在削波风险：${audioAnalysis.maxVolumeDb.toFixed(1)} dB。`,
        suggestion: '在混音/导出交付层限幅并复测真实峰值；不要用原始近削波产物直接验收。',
        evidence: audioFact,
      })
    } else if (!hasAudio && hasDialogue) {
      issues.push({
        code: 'accept_audio',
        severity: 'error',
        message: '本镜有台词，但成片没有音轨。',
        suggestion: '检查生成参数的声音开关或配音合成，重新生成/合成后再验收。',
        evidence: audioFact,
      })
    } else if (hasAudio && hasDialogue && audioAnalysis.error) {
      issues.push({
        code: 'accept_audio_unknown',
        severity: 'warning',
        message: `音轨存在，但静音检测失败，无法确认台词是否真的发出：${audioAnalysis.error}`,
        suggestion: '人工试听台词窗口，或检查 FFmpeg 后重跑验收。',
        evidence: audioFact,
      })
    } else if (hasDialogue && audioAnalysis.allSpeechSilent) {
      issues.push({
        code: 'accept_audio_silent',
        severity: 'error',
        message: '本镜有台词，但所有台词时间窗口都接近静音。',
        suggestion: '检查 H3 台词标签是否完整、声音开关是否开启；重新生成或改用后期配音。',
        evidence: audioFact,
      })
    } else if (hasDialogue && audioAnalysis.speechWindows.some(window => window.silentRatio >= 0.8)) {
      issues.push({
        code: 'accept_audio_speech_gap',
        severity: 'warning',
        message: '部分台词时间窗口接近静音，可能存在丢句或时间轴偏移。',
        suggestion: '核对台词标签与时间帧；必要时重跑声音设计/后期配音。',
        evidence: audioFact,
      })
    } else if (hasDialogue && audioAnalysis.hasAudio && !audioAnalysis.error && !audioAnalysis.allSpeechSilent) {
      issues.push({
        code: 'accept_audio_content_unverified',
        severity: 'warning',
        message: '检测到台词窗口有非静音信号；系统未核对内容，也没有逐条人工听审结论。',
        suggestion: '在音频听审区逐条确认说话人/内容/时序/重叠，或标记不符/重试；未确认的 cue 仍视为待审。',
        evidence: audioFact,
      })
    }
    for (const key of ['action', 'prop', 'lip', 'subtitle'] as const) {
      if (checks.some(check => check.key === key)) continue
      checks.push({
        key,
        label: CHECK_LABELS[key],
        verdict: 'skipped',
        detail: key === 'lip'
          ? (hasLipDialogue
              ? '视觉模型没有返回该项结论'
              : '视觉模型没有返回该项结论；本镜无画内对白，仍需确认画面人物嘴唇闭合')
          : '视觉模型没有返回该项结论',
      })
    }
    checks = CHECK_ORDER
      .map(key => checks.find(check => check.key === key))
      .filter((check): check is AcceptanceCheck => Boolean(check))
    if (checks.some(check => check.verdict === 'fail')) verdict = 'fail'
    else if (issues.some(issue => issue.severity === 'error')) verdict = 'fail'
    else if ((issues.some(issue => issue.severity === 'warning') || checks.some(check => check.verdict === 'warn')) && verdict === 'pass') verdict = 'warn'
  }

  const ts = now()
  const id = getInsertId(db.insert(schema.acceptanceReports).values({
    episodeId: row.episodeId,
    storyboardId: row.id,
    taskId: null,
    videoUrl,
    videoFingerprint: videoFingerprint(videoUrl),
    contractVersion: row.contractVersion || 0,
    verdict,
    checksJson: JSON.stringify(checks),
    issuesJson: JSON.stringify(issues),
    evidenceJson: JSON.stringify(evidence),
    audioJson: JSON.stringify(audioReview),
    model: model || null,
    provider: provider || null,
    createdAt: ts,
  }).run())
  return {
    id,
    storyboard_id: row.id,
    verdict,
    checks,
    issues,
    evidence,
    audio: audioReview,
    model,
    provider,
    video_url: videoUrl,
    created_at: ts,
  }
}

const acceptanceTimers = new Map<number, NodeJS.Timeout>()

/** 视频落盘后自动跑一次抽帧/音频验收；再次落盘会重置计时，只验收最新视频。 */
export function queueAcceptance(
  storyboardId: number,
  opts: {
    configId?: number
    model?: string
    /** 自动验收完成后的回调（如阶段 5.2 的不合格重生成编排）。只在自动生成路径传入。 */
    onReport?: (report: AcceptanceReport) => void | Promise<void>
  } = {},
): void {
  if (process.env.DISABLE_AUTO_ACCEPTANCE === '1') return
  if (!storyboardId) return
  const existing = acceptanceTimers.get(storyboardId)
  if (existing) clearTimeout(existing)
  const timer = setTimeout(() => {
    acceptanceTimers.delete(storyboardId)
    void runAcceptance(storyboardId, opts)
      .then(report => opts.onReport?.(report))
      .catch(error => {
        logTaskWarn('Acceptance', 'auto-run-failed', {
          storyboardId,
          error: error instanceof Error ? error.message : String(error),
        })
      })
  }, 1500)
  timer.unref?.()
  acceptanceTimers.set(storyboardId, timer)
}

export async function getLatestAcceptance(storyboardId: number): Promise<AcceptanceReport | null> {
  const [row] = await db.select().from(schema.acceptanceReports)
    .where(eq(schema.acceptanceReports.storyboardId, storyboardId))
    .orderBy(desc(schema.acceptanceReports.id))
    .limit(1)
  if (!row) return null
  return {
    id: row.id,
    storyboard_id: row.storyboardId,
    verdict: normalizeVerdict(row.verdict),
    checks: parseJsonArray(row.checksJson) as AcceptanceCheck[],
    issues: parseJsonArray(row.issuesJson) as AcceptanceIssue[],
    evidence: parseJsonArray(row.evidenceJson) as Array<{ label: string; path: string; time?: number }>,
    audio: parseAudioReview(row.audioJson),
    model: row.model || '',
    provider: row.provider || '',
    video_url: row.videoUrl || '',
    created_at: row.createdAt,
  }
}

/** 报告是否仍对应当前视频；视频重生成后旧报告失效 */
export async function getAcceptanceState(storyboardId: number): Promise<{
  report: AcceptanceReport | null
  stale: boolean
}> {
  const report = await getLatestAcceptance(storyboardId)
  if (!report) return { report: null, stale: false }
  const [row] = await db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.id, storyboardId), isNull(schema.storyboards.deletedAt)))
  if (!row || !row.videoUrl) return { report, stale: true }
  const latestFingerprint = videoFingerprint(row.videoUrl)
  const [stored] = await db.select({ fingerprint: schema.acceptanceReports.videoFingerprint })
    .from(schema.acceptanceReports)
    .where(eq(schema.acceptanceReports.id, report.id))
  return { report, stale: Boolean(stored?.fingerprint && stored.fingerprint !== latestFingerprint) }
}

export async function reviewAcceptanceAudio(
  storyboardId: number,
  input: { reportId?: number | null; cueKey: string; patch: AcceptanceAudioReviewPatch },
): Promise<{ audio: AcceptanceAudioReview; cue: AcceptanceAudioReview['cues'][number] }> {
  const cueKey = String(input.cueKey || '').trim()
  if (!cueKey) throw new Error('需要 cue_key')
  const reportId = Number(input.reportId)
  const [row] = await db.select().from(schema.acceptanceReports)
    .where(and(
      eq(schema.acceptanceReports.storyboardId, storyboardId),
      ...(Number.isInteger(reportId) && reportId > 0 ? [eq(schema.acceptanceReports.id, reportId)] : []),
    ))
    .orderBy(desc(schema.acceptanceReports.id))
    .limit(1)
  if (!row) throw new Error('验收报告不存在')
  const current = parseAudioReview(row.audioJson)
  if (!current) throw new Error('该验收报告没有音频听审记录')
  const { review, cue } = applyAcceptanceAudioReview(current, cueKey, input.patch)
  await db.update(schema.acceptanceReports)
    .set({ audioJson: JSON.stringify(review) })
    .where(eq(schema.acceptanceReports.id, row.id))
  return { audio: review, cue }
}

/** 装配门禁：V3 必须有新鲜验收；legacy 缺失/过期报告保留兼容警告。 */
export type { AcceptanceGateItem, AcceptanceGateLevel } from './acceptance-gate-policy.js'

export async function evaluateEpisodeAcceptanceGate(
  episodeId: number,
  storyboardIds?: number[],
  options: { formal?: boolean } = {},
): Promise<{ allowed: boolean; blockers: GateItem[]; warnings: GateItem[] }> {
  const rows = await db.select({
    id: schema.storyboards.id,
    number: schema.storyboards.storyboardNumber,
    planId: schema.storyboards.planId,
    videoUrl: schema.storyboards.videoUrl,
    composedVideoUrl: schema.storyboards.composedVideoUrl,
  }).from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt)))
    .orderBy(schema.storyboards.storyboardNumber)
  const allow = storyboardIds?.length ? new Set(storyboardIds.map(Number)) : null
  const numberById = new Map(rows.map(row => [row.id, row.number]))
  const blockers: GateItem[] = getStoryboardPlanLineageIssues(episodeId, storyboardIds).map(issue => ({
    code: issue.code,
    storyboard_number: numberById.get(issue.storyboardId) || 0,
    message: issue.message,
  }))
  const warnings: GateItem[] = []
  for (const row of rows) {
    if (allow && !allow.has(row.id)) continue
    if (!row.videoUrl && !row.composedVideoUrl) continue
    const { report, stale: legacyStale } = await getAcceptanceState(row.id)
    const stored = report && options.formal ? db.select().from(schema.acceptanceReports).where(eq(schema.acceptanceReports.id, report.id)).get() : null
    const stale = legacyStale || Boolean(options.formal && report && (!stored?.videoFingerprint || stored.videoUrl !== (row.composedVideoUrl || row.videoUrl) || stored.videoFingerprint !== videoFingerprint(row.composedVideoUrl || row.videoUrl || '')))
    const level = acceptanceGateLevel({ hasReport: Boolean(report), stale, verdict: report?.verdict }, Boolean(options.formal))
    if (!level) continue
    const item = acceptanceGateItem(row.number, report, stale)
    if (level === 'blocker') blockers.push(item)
    else warnings.push(item)
  }
  return { allowed: blockers.length === 0, blockers, warnings }
}
