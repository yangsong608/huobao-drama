/**
 * L2 视觉预检：生成前用合同 + 参考图/首帧/上一镜尾帧做 AI 对照。
 *
 * 不生成新图，只使用现有场景 canonical 图、画内人物图、道具图和首帧/尾帧。
 * verdict=block 时生成门禁阻断；warn/pass 允许生成但记录。
 */
import crypto from 'node:crypto'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { callVisionJson, loadVisionImages, type VisionCallOptions, type VisionCallResult } from './vision-call.js'
import { readProjectProfile } from './crew-profiles.js'
import { crewBindingModel } from './crew-model.js'
import { latestApprovedVideoPromptOrNull } from './production-contracts.js'

type StoryboardRow = typeof schema.storyboards.$inferSelect

export interface PreflightCheck {
  key: string
  label: string
  verdict: 'pass' | 'warn' | 'block' | 'skipped'
  detail: string
}

export interface PreflightIssue {
  code: string
  severity: 'error' | 'warning' | 'info'
  message: string
  suggestion: string
  evidence: string
}

export interface VisualPreflightReport {
  id: number
  storyboard_id: number
  verdict: 'pass' | 'warn' | 'block'
  checks: PreflightCheck[]
  issues: PreflightIssue[]
  evidence: Array<{ label: string; path: string }>
  model: string
  provider: string
  created_at: string
}

interface PreflightEvidence {
  fingerprint: string
  images: Array<{ label: string; path: string }>
  contractText: string
  missingAssets: string[]
}

const CHECK_LABELS: Record<string, string> = {
  identity: '人物身份',
  set: '场景地理',
  axis: '轴线与屏幕方向',
  blocking: '站位与调度',
  composition: '构图与景别',
}

function parseJsonArray(value: string | null | undefined): any[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function fingerprintOf(
  storyboard: StoryboardRow,
  castIds: number[],
  sceneId: number | null,
  images: PreflightEvidence['images'],
  contractText: string,
  prompt: string,
): string {
  return crypto.createHash('sha256')
    .update(JSON.stringify({
      policyVersion: 2,
      images,
      contractText,
      videoPrompt: prompt,
      contractVersion: storyboard.contractVersion || 0,
      sceneId,
      castIds: [...castIds].sort((a, b) => a - b),
      firstFrame: storyboard.firstFrameImage || '',
      lastFrame: storyboard.lastFrameImage || '',
    }))
    .digest('hex')
    .slice(0, 20)
}

function formatContract(
  storyboard: StoryboardRow,
  castNames: Record<number, string>,
  sceneName: string,
  prompt: string,
): string {
  const castOn = parseJsonArray(storyboard.castOnScreen)
  const castOff = parseJsonArray(storyboard.castOffScreen)
  const names = (ids: any[]) => ids.map(id => castNames[Number(id)] || `#${id}`).join('、') || '无'
  return [
    `- 镜头：第 ${storyboard.storyboardNumber} 镜，时长 ${storyboard.duration || 0} 秒`,
    `- 场景：${sceneName || storyboard.location || '未指定'}；时间：${storyboard.time || '未填'}`,
    `- 覆盖类型：${storyboard.coverageType || '未填'}；轴线侧：${storyboard.axisSide || '未填'}；机位侧：${storyboard.cameraSide || '未填'}`,
    `- 屏幕左：${parseJsonArray(storyboard.screenLeft).join('、') || '未填'}；屏幕右：${parseJsonArray(storyboard.screenRight).join('、') || '未填'}；过肩：${storyboard.foregroundShoulder || '未填'}`,
    // 空镜口径与成片验收保持一致：具名角色禁入画，环境群众不算违规。
    castOn.length
      ? `- 画内人物：${names(castOn)}；画外人物：${names(castOff)}；画外人物不得入画`
      : `- 本镜为空镜：具名角色（${names(castOff)}）一律不得入画；`
        + '但合同正面描述要求的环境群众（远景行人、围观者、宾客等无名背景人物）属于画面内容，'
        + '只要不靠近镜头、不占据前景、不成为主体，不算「人物在场」违规',
    `- 背景地标：${parseJsonArray(storyboard.backgroundLandmarks).map((item: any) => `${item.name}:${item.side}`).join('、') || '未填'}`,
    `- 动作起点：${storyboard.actionStart || '未填'}；动作终点：${storyboard.actionEnd || '未填'}`,
    `- 负面约束：${storyboard.negativeConstraints || '未填'}`,
    '- 视频提示词：',
    prompt || '（空）',
  ].join('\n')
}

async function buildEvidence(row: StoryboardRow, prompt: string): Promise<PreflightEvidence> {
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
  const onScreen = castRows.filter(character => onScreenIds.includes(character.id))
  const props = await db.select({ id: schema.props.id, name: schema.props.name, imageUrl: schema.props.imageUrl })
    .from(schema.props)
    .where(and(eq(schema.props.dramaId, episode?.dramaId || 0), isNull(schema.props.deletedAt)))
  const propLinks = await db.select().from(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, row.id))
  const linkedProps = props.filter(prop => propLinks.some(link => link.propId === prop.id) && prop.imageUrl)

  const images: Array<{ label: string; path: string }> = []
  const missingAssets: string[] = []
  if (scene?.imageUrl) images.push({ label: `场景设定参考（非当前镜头画面，机位可变）：「${scene.location || '本场'}」`, path: scene.imageUrl })
  else missingAssets.push('场景参考图')
  for (const character of onScreen.slice(0, 4)) {
    if (character.imageUrl) images.push({ label: `参考图：角色「${character.name}」`, path: character.imageUrl })
    else missingAssets.push(`角色「${character.name}」参考图`)
  }
  for (const prop of linkedProps.slice(0, 2)) {
    if (prop.imageUrl) images.push({ label: `参考图：道具「${prop.name}」`, path: prop.imageUrl })
  }

  const [previous] = await db.select().from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.episodeId, row.episodeId),
      eq(schema.storyboards.storyboardNumber, row.storyboardNumber - 1),
      isNull(schema.storyboards.deletedAt),
    ))
    .limit(1)
  const previousTail = String(previous?.lastFrameImage || '').trim()
  const firstFrame = String(row.firstFrameImage || '').trim()
  if (firstFrame) images.push({ label: '本镜已指定首帧', path: firstFrame })
  if (previousTail && firstFrame !== previousTail) images.push({ label: '上一镜尾帧（衔接参考）', path: previousTail })

  const castNames: Record<number, string> = {}
  for (const character of castRows) castNames[character.id] = character.name
  const contractText = formatContract(row, castNames, scene?.location || '', prompt)
  return {
    fingerprint: fingerprintOf(row, castIds, row.sceneId ?? null, images, contractText, prompt),
    images,
    contractText,
    missingAssets,
  }
}

const SYSTEM_PROMPT = `你是短剧分镜的视觉预检员。你只能在生成前用现有参考图和合同文本做对照，不评价剧情创意，不要求补拍。
只输出一个 JSON 对象，不要 Markdown 代码块、不要解释：
{"verdict":"pass|warn|block","summary":"一句话结论","checks":[{"key":"identity|set|axis|blocking|composition","verdict":"pass|warn|block|skipped","detail":"证据"}],"issues":[{"code":"preflight_identity|preflight_set|preflight_axis|preflight_blocking|preflight_composition","severity":"error|warning|info","message":"问题","suggestion":"修复动作","evidence":"对应合同字段或图"}]}

判定规则：
- 人物身份：画内人物与角色参考图是否一致；参考图缺人物时该项 skipped，不据此 block。
- 先辨别图片角色：场景设定图、角色/道具参考只定义外观与环境，不是本镜画面；上一镜尾帧只用于连续性参考，除非明确标为本镜已指定首帧，否则不能作为本镜首帧。
- 场景地理：设定图的地标可以因景别、遮挡、机位而不入画；合同地标为空、无或未填表示未指定，不表示禁止场景存在地标，不得据此 block。只有合同明确要求且与本镜已指定首帧的可见事实直接矛盾才 block；设定图差异给出具体 warning。
- 轴线：设定图的左右随机位变化，不能以设定图构图约束本镜轴线。仅本镜已指定首帧与明确屏幕关系直接矛盾时 block；缺少证据时 skipped。
- 调度：动作起点/终点、站位、距离是否可执行；不可执行 warn，与参考图直接矛盾 block。
- 构图：景别、主体位置是否成立；仅明显矛盾时 warn。
- 没有参考图时 verdict=warn，checks 全部 skipped，issues 为空；不要编造画面细节。
- 最多 3 条 issues；问题必须给可执行修复。`

function normalizeVerdict(value: unknown): 'pass' | 'warn' | 'block' {
  const text = String(value || '').toLowerCase()
  if (text === 'pass' || text === 'block') return text
  return 'warn'
}

function normalizeSeverity(value: unknown): PreflightIssue['severity'] {
  const text = String(value || '').toLowerCase()
  if (text === 'error' || text === 'block') return 'error'
  if (text === 'info') return 'info'
  return 'warning'
}

function normalizeChecks(value: unknown): PreflightCheck[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, 8).map((item: any, index: number) => {
    const key = String(item?.key || `check_${index + 1}`)
    const verdict = ['pass', 'warn', 'block', 'skipped'].includes(String(item?.verdict)) ? String(item.verdict) as PreflightCheck['verdict'] : 'warn'
    return { key, label: CHECK_LABELS[key] || key, verdict, detail: String(item?.detail || '') }
  })
}

function normalizeIssues(value: unknown): PreflightIssue[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, 5).map((item: any) => ({
    code: String(item?.code || 'preflight_issue'),
    severity: normalizeSeverity(item?.severity),
    message: String(item?.message || ''),
    suggestion: String(item?.suggestion || ''),
    evidence: String(item?.evidence || ''),
  }))
}

export interface VisualPreflightOptions {
  configId?: number
  model?: string
  /** 测试/离线校验注入；不传时调用真实视觉模型（可能产生费用）。 */
  visionCall?: (options: VisionCallOptions) => Promise<VisionCallResult<unknown>>
  /** 测试可注入参考图装载；不传时读取本地/远程图片。 */
  loadImages?: typeof loadVisionImages
}

export async function runVisualPreflight(
  storyboardId: number,
  opts: VisualPreflightOptions = {},
): Promise<VisualPreflightReport> {
  const [row] = await db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.id, storyboardId), isNull(schema.storyboards.deletedAt)))
  if (!row) throw new Error('分镜不存在')
  const approved = latestApprovedVideoPromptOrNull(storyboardId)
  const prompt = approved?.prompt
    || (row.planKind === 'v3' || Number(row.planId) > 0 ? '' : row.finalPromptOverride || row.videoPrompt || '')
  if (!prompt.trim()) throw new Error('该镜还没有经分镜导演审定的视频提示词，无法预检')

  const evidence = await buildEvidence(row, prompt)
  const images = await (opts.loadImages ?? loadVisionImages)(evidence.images)
  let verdict: 'pass' | 'warn' | 'block' = 'warn'
  let checks: PreflightCheck[] = []
  let issues: PreflightIssue[] = []
  let provider = ''
  let model = ''

  if (!images.length) {
    checks = ['identity', 'set', 'axis', 'blocking', 'composition'].map(key => ({
      key,
      label: CHECK_LABELS[key],
      verdict: 'skipped' as const,
      detail: '没有可用参考图',
    }))
    issues = [{
      code: 'preflight_no_reference',
      severity: 'warning',
      message: evidence.missingAssets.length
        ? `缺少参考图：${evidence.missingAssets.join('、')}；本次预检未做视觉对照。`
        : '该镜没有可用的场景/人物/首帧参考图，本次预检未做视觉对照。',
      suggestion: '先在资产页补齐场景 canonical 图、画内人物参考图，或设置首帧/上一镜尾帧后再预检。',
      evidence: evidence.images.map(item => item.path).join('、'),
    }]
  } else {
    const visionCall = opts.visionCall ?? ((options: VisionCallOptions) => callVisionJson(options))
    const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, row.episodeId)).get()
    const supervisor = readProjectProfile('script_supervisor', episode?.dramaId)
    if (!supervisor?.content.modelBindings?.visionConfigId && !opts.visionCall) throw new Error('场记AI没有可用的视觉服务绑定')
    const result = await visionCall({
      episodeId: row.episodeId,
      dramaId: episode?.dramaId,
      system: `${supervisor ? (await import('../agents/index.js')).composeCrewInstructions(supervisor.content) : ''}\n${SYSTEM_PROMPT}`,
      prompt: `镜头合同：\n${evidence.contractText}\n\n请对照随附的 ${images.length} 张参考图做生成前预检。`,
      images,
      configId: supervisor?.content.modelBindings?.visionConfigId ?? opts.configId ?? undefined,
      model: supervisor ? crewBindingModel(supervisor.content, 'vision') : opts.model,
      maxTokens: 3200,
      temperature: 0.2,
    })
    provider = result.provider
    model = result.model
    const data = (result.data || {}) as {
      verdict?: string
      summary?: string
      checks?: unknown
      issues?: unknown
    }
    verdict = normalizeVerdict(data.verdict)
    checks = normalizeChecks(data.checks)
    issues = normalizeIssues(data.issues)
    if (issues.some(issue => issue.severity === 'error')) verdict = 'block'
  }

  const ts = now()
  const id = getInsertId(db.insert(schema.visualPreflightReports).values({
    episodeId: row.episodeId,
    storyboardId: row.id,
    contractVersion: row.contractVersion || 0,
    promptHash: evidence.fingerprint,
    verdict,
    checksJson: JSON.stringify(checks),
    issuesJson: JSON.stringify(issues),
    evidenceJson: JSON.stringify(evidence.images.map(item => ({ label: item.label, path: item.path }))),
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
    evidence: evidence.images.map(item => ({ label: item.label, path: item.path })),
    model,
    provider,
    created_at: ts,
  }
}

export async function getLatestPreflight(storyboardId: number): Promise<VisualPreflightReport | null> {
  const [row] = await db.select().from(schema.visualPreflightReports)
    .where(eq(schema.visualPreflightReports.storyboardId, storyboardId))
    .orderBy(desc(schema.visualPreflightReports.id))
    .limit(1)
  if (!row) return null
  return {
    id: row.id,
    storyboard_id: row.storyboardId,
    verdict: normalizeVerdict(row.verdict),
    checks: parseJsonArray(row.checksJson) as PreflightCheck[],
    issues: parseJsonArray(row.issuesJson) as PreflightIssue[],
    evidence: parseJsonArray(row.evidenceJson) as Array<{ label: string; path: string }>,
    model: row.model || '',
    provider: row.provider || '',
    created_at: row.createdAt,
  }
}

/** 当前合同指纹；与报告里的 prompt_hash 不同则报告已过期 */
export async function currentPreflightFingerprint(storyboardId: number): Promise<string | null> {
  const [row] = await db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.id, storyboardId), isNull(schema.storyboards.deletedAt)))
  if (!row) return null
  const approved = latestApprovedVideoPromptOrNull(storyboardId)
  const prompt = approved?.prompt
    || (row.planKind === 'v3' || Number(row.planId) > 0 ? '' : row.finalPromptOverride || row.videoPrompt || '')
  if (!prompt.trim()) return null
  return (await buildEvidence(row, prompt)).fingerprint
}

export async function getPreflightState(storyboardId: number): Promise<{
  report: VisualPreflightReport | null
  stale: boolean
}> {
  const report = await getLatestPreflight(storyboardId)
  if (!report) return { report: null, stale: false }
  const fingerprint = await currentPreflightFingerprint(storyboardId)
  const [row] = await db.select({ promptHash: schema.visualPreflightReports.promptHash })
    .from(schema.visualPreflightReports)
    .where(eq(schema.visualPreflightReports.id, report.id))
  return { report, stale: Boolean(fingerprint && row?.promptHash && row.promptHash !== fingerprint) }
}
