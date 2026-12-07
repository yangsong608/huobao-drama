import { and, desc, eq, inArray, isNull, lt } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { buildActionOptimizationContext } from './action-shot-optimization.js'
import { buildStoryboardContinuitySnapshot } from './director-continuity-snapshot.js'
import { parseSceneGeography } from './scene-contract.js'

export interface VisualFactContract {
  score?: string | null
  weather?: string | null
  crossScene?: {
    fromLocation?: string | null
    toLocation?: string | null
  } | null
}

export interface VisualFactValidation {
  errors: string[]
}

export interface VisualFactAcceptanceCheck {
  key: 'visual_facts'
  verdict: 'pass' | 'warn' | 'fail'
  detail: string
}

export interface VisualFactAcceptanceIssue {
  code: 'accept_visual_facts_unverified'
  severity: 'warning' | 'error'
  message: string
  suggestion: string
  evidence: string
}

const FACT_HEADER = '## 视觉事实合同（硬约束）'
const SCORE_RE = /^\s*\d+\s*[:：]\s*\d+\s*$/
const SCOREBOARD_RE = /记分牌|比分牌|记分板|score\s*board|scoreboard|score\s+display/i
const RAIN_VISUAL_RE = /轻雨|小雨|细雨|雨滴|雨丝|雨幕|雨中|下雨|暴雨|light\s+rain|rain\s+drops|rainy|downpour/i
const SNOW_VISUAL_RE = /飘雪|雪景|大雪|飞雪|snow(?:ing|flakes|storm)/i
const FOG_VISUAL_RE = /雾气|雾中|大雾|foggy|misty/i
const WIND_VISUAL_RE = /大风|刮风|强风|strong\s+wind|gale/i
const SCREEN_TEXT_BAN_RE = /(?:禁止|不要|不出现|不得出现)[^。；;\n]*(?:屏幕文字|画面文字)|(?:no|without)\s+(?:any\s+)?on[- ]screen\s+text/i
const SCORE_EXCEPTION_RE = /记分牌属于场景内信息，不是字幕|scoreboard\s+is\s+diegetic[^.]*not\s+subtitle/i
const DOORWAY_RE = /门口|门内|门外|出门|穿过门|走向门|doorway|through\s+the\s+door|cross(?:es|ing)?\s+the\s+(?:door|threshold)/i
const EXTERIOR_RE = /外景|室外|街道|街头|街面|exterior|outdoors|street/i
const INTERIOR_RE = /内景|室内|店内|馆内|interior|indoors/i

function text(value: string | null | undefined): string {
  return String(value || '').trim()
}

function hasVisualWeather(prompt: string, weather: string): boolean {
  if (/雨/.test(weather) || /rain/i.test(weather)) return RAIN_VISUAL_RE.test(prompt)
  if (/雪/.test(weather) || /snow/i.test(weather)) return SNOW_VISUAL_RE.test(prompt)
  if (/雾/.test(weather) || /fog|mist/i.test(weather)) return FOG_VISUAL_RE.test(prompt)
  if (/风/.test(weather) || /wind|gale/i.test(weather)) return WIND_VISUAL_RE.test(prompt)
  return true
}

export async function buildStoryboardVisualFactContract(storyboardId: number): Promise<VisualFactContract> {
  const row = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).get()
  if (!row) return {}
  const [action, snapshot] = await Promise.all([
    buildActionOptimizationContext(row.id),
    buildStoryboardContinuitySnapshot(row.id),
  ])
  const continuityWeather = snapshot?.states
    .flatMap(state => [state.exit.weather, state.entry.weather])
    .find(value => /雨|雪|雾|风|rain|snow|fog|wind/i.test(value)) || ''
  let sceneWeather = ''
  if (!continuityWeather && row.sceneId) {
    const [contract] = db.select().from(schema.sceneContracts)
      .where(eq(schema.sceneContracts.sceneId, row.sceneId))
      .orderBy(desc(schema.sceneContracts.version), desc(schema.sceneContracts.id))
      .limit(1)
      .all()
    sceneWeather = parseSceneGeography(contract?.geographyJson).weather
  }
  let crossScene: VisualFactContract['crossScene'] = null
  if (row.transitionKind === 'scene' && row.sceneId) {
    const [previous] = db.select().from(schema.storyboards)
      .where(and(
        eq(schema.storyboards.episodeId, row.episodeId),
        lt(schema.storyboards.storyboardNumber, row.storyboardNumber),
        isNull(schema.storyboards.deletedAt),
      ))
      .orderBy(desc(schema.storyboards.storyboardNumber))
      .limit(1)
      .all()
    if (previous?.sceneId && previous.sceneId !== row.sceneId) {
      const [episode] = db.select().from(schema.episodes).where(eq(schema.episodes.id, row.episodeId)).all()
      const scenes = episode
        ? db.select().from(schema.scenes).where(inArray(schema.scenes.id, [previous.sceneId, row.sceneId])).all()
        : []
      const from = scenes.find(scene => scene.id === previous.sceneId)
      const to = scenes.find(scene => scene.id === row.sceneId)
      if (from?.location && to?.location) crossScene = { fromLocation: from.location, toLocation: to.location }
    }
  }
  return {
    score: action?.score || '',
    weather: continuityWeather || sceneWeather,
    crossScene,
  }
}

export function validateVisualFactContract(prompt: string, facts: VisualFactContract): VisualFactValidation {
  const source = text(prompt)
  const errors: string[] = []
  const score = text(facts.score)
  const weather = text(facts.weather)
  const fromLocation = text(facts.crossScene?.fromLocation)
  const toLocation = text(facts.crossScene?.toLocation)

  if (score && SCORE_RE.test(score)) {
    if (!SCOREBOARD_RE.test(source) || !source.includes(score)) {
      errors.push(`D1 锁定比分 ${score}，但提示词没有明确写入可见记分牌及该比分。`)
    }
    if (SCOREBOARD_RE.test(source) && source.includes(score) && SCREEN_TEXT_BAN_RE.test(source) && !SCORE_EXCEPTION_RE.test(source)) {
      errors.push(`提示词同时要求记分牌显示比分和禁止屏幕文字；必须明确记分牌属于场景内信息，不是字幕。`)
    }
  }
  if (weather && !hasVisualWeather(source, weather)) {
    errors.push(`D1 锁定天气「${weather}」，但提示词只有天气名称或声音，没有可见的天气画面证据。`)
  }
  if (fromLocation || toLocation) {
    if (!fromLocation || !toLocation || !source.includes(fromLocation) || !source.includes(toLocation)) {
      errors.push(`跨场过渡必须同时交代源场景「${fromLocation || '未提供'}」与目标场景「${toLocation || '未提供'}」。`)
    }
    if (!DOORWAY_RE.test(source) || !INTERIOR_RE.test(source) || !EXTERIOR_RE.test(source)) {
      errors.push('跨场过渡必须呈现从内景经门口/门槛到外景的连续空间变化，不能只给外景结果。')
    }
  }
  return { errors }
}

export function formatVisualFactContract(facts: VisualFactContract): string {
  const lines = [FACT_HEADER]
  const score = text(facts.score)
  const weather = text(facts.weather)
  const fromLocation = text(facts.crossScene?.fromLocation)
  const toLocation = text(facts.crossScene?.toLocation)

  if (score && SCORE_RE.test(score)) {
    lines.push(`- 比分=${score}：比赛画面中必须出现可辨认的记分牌，稳定显示 ${score}，不得省略、遮挡或改成其他比分。`)
    lines.push('- 记分牌属于场景内信息，不是字幕；“不生成字幕/不出现叠加文字”不得删除记分牌。')
  }
  if (weather) {
    const evidence = /雨/.test(weather) || /rain/i.test(weather)
      ? '画面必须实际出现雨滴/雨丝与湿润反光，不能只写天气名称或只出现雨声'
      : /雪/.test(weather) || /snow/i.test(weather)
        ? '画面必须实际出现飘落雪花与地面积雪，不能只写天气名称'
        : /雾/.test(weather) || /fog|mist/i.test(weather)
          ? '画面必须实际出现雾气遮挡与远景能见度变化，不能只写天气名称'
          : /风/.test(weather) || /wind|gale/i.test(weather)
            ? '画面必须实际出现风吹动衣摆/树叶等视觉证据，不能只写天气名称'
            : '天气必须保持可见且与场景一致'
    lines.push(`- 天气=${weather}：${evidence}。`)
  }
  if (fromLocation || toLocation) {
    lines.push(`- 跨场：${fromLocation || '源场景未提供'} → ${toLocation || '目标场景未提供'}。前半段保留源场景，角色经门口/门槛连续走出，后半段建立目标外景；禁止只生成目标外景结果。`)
  }
  if (lines.length > 1) lines.push('- 以上是本镜必须被画面证实的锁定事实，不得用字幕、旁白或文字说明代替可见证据。')
  return lines.length > 1 ? lines.join('\n') : ''
}

export function compileStoryboardVisualFacts(prompt: string, facts: VisualFactContract): { prompt: string; errors: string[] } {
  const source = text(prompt)
  const block = formatVisualFactContract(facts)
  if (source.includes(FACT_HEADER)) {
    return { prompt: source, errors: validateVisualFactContract(source, facts).errors }
  }
  const errors = validateVisualFactContract(source, facts).errors.filter(error => error.includes('同时要求'))
  if (errors.length || !block) return { prompt: source, errors }
  return { prompt: `${source.replace(/\s+$/, '')}\n\n${block}`, errors: [] }
}

export function buildVisualFactAcceptance(
  facts: VisualFactContract,
  modelChecks: AcceptanceVisualFactCheck[],
): { checks: VisualFactAcceptanceCheck[]; issues: VisualFactAcceptanceIssue[] } {
  const contract = formatVisualFactContract(facts)
  if (!contract) return { checks: [], issues: [] }
  const modelCheck = modelChecks.find(check => check.key === 'visual_facts')
  const verdict = modelCheck?.verdict === 'pass' || modelCheck?.verdict === 'fail'
    ? modelCheck.verdict
    : 'warn'
  const detail = modelCheck?.detail || '视觉模型未逐项回报比分、天气和跨场证据，锁定视觉事实尚未通过验收。'
  return {
    checks: [{ key: 'visual_facts', verdict, detail }],
    issues: verdict === 'pass' ? [] : [{
      code: 'accept_visual_facts_unverified',
      severity: verdict === 'fail' ? 'error' : 'warning',
      message: detail,
      suggestion: '重生成后逐项核对合同要求的可见证据；不得以字幕、旁白或天气名称代替。',
      evidence: contract,
    }],
  }
}

export interface AcceptanceVisualFactCheck {
  key: string
  verdict: string
  detail?: string
}
