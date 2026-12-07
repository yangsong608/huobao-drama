/**
 * 场景地理卡确定性派生（方案阶段 3.2）。
 *
 * 把 D1 已写定的 location / blocking 里的地理事实（地标、相对方位、距离量词）
 * 编译成可拍的结构化地理卡，供落镜与提示词消费。
 *
 * 原则：
 * - 只读原文已写的地理事实，不创作新地标。
 * - 把「三十步」这类文学距离量词翻译成摄影语言（景别量级 + 人物画高占比），
 *   让视频模型能执行，而不是照抄数字。
 * - 纯函数、零依赖，便于回归；落库由调用方用同步 db 完成。
 */

export interface DerivedLandmark {
  name: string
  /** 画面方位：画左/画右/画中/坡上/坡后，来自原文 */
  side: string
  /** 距离量级：near/mid/far，来自原文距离词 */
  distance: 'near' | 'mid' | 'far'
  /** 可拍的画面描述：人物高度占画高的比例区间 */
  figureRatio: string
  /** 判定依据原文 */
  note: string
}

export interface DerivedSceneGeography {
  layout: string
  landmarks: DerivedLandmark[]
  cameraSides: { A: string[]; B: string[] }
  axisLine: string
  /** 提示词可用的地标行（含距离量词翻译） */
  promptLandmarks: Array<{ name: string; side: string }>
  /** 派生依据 */
  sources: string[]
}

/** 人物/主体的距离事实：把原文距离量词翻译成可拍的景别量级 + 画高占比。 */
export interface DistanceFact {
  /** 主体名（人物或地标） */
  subject: string
  distance: 'near' | 'mid' | 'far'
  /** 人物高度占画高的比例区间 */
  figureRatio: string
  /** 可直接写进提示词的画面描述，不含「三十步」这类原文数字 */
  promptText: string
  /** 判定依据原文 */
  note: string
}

/**
 * 距离量级规则。
 *
 * 顺序即优先级：先判明确的距离量词，再判方位词。
 * 历史缺陷把「坡后」「坡上」与「二十步」并列在 mid，且靠数组顺序取首个命中，
 * 于是原文「坡后三十步」里的「坡后」把「三十步」的 far 覆盖掉，
 * 三十步被当成中景——真实成片里远处的人被拉到近处几米同框。
 * 方位词（坡后/坡上）只描述方位，不构成距离量级；距离只由量词决定。
 */
const DISTANCE_RULES: Array<{ re: RegExp; distance: DerivedLandmark['distance']; figureRatio: string; sideHint: string }> = [
  { re: /三百步|数百步|数十步|几十步|[二三四五六七八九][十百]步|三十步|四十步|五十步|百步|隔空|远处|远距离/, distance: 'far', figureRatio: '约画高 1/6 至 1/8', sideHint: '远景' },
  { re: /二十步|十步|数步|几步/, distance: 'mid', figureRatio: '约画高 1/3 至 1/4', sideHint: '中远景' },
  { re: /一步|两步|近处|身旁|身边|跟前/, distance: 'near', figureRatio: '约画高 1/2 以上', sideHint: '近景' },
]

/** 方位词只定方位，不定距离：坡后/坡上本身不构成距离量级。 */
const SIDE_ONLY_RE = /坡后|坡上|坡脚|坡头/

/**
 * 距离量词本身：提示词里照抄「三十步」对视频模型毫无意义（实测被拍成三米贴身），
 * 必须剥离，改为写景别量级 + 人物画高占比。
 */
const DISTANCE_WORD_RE = /(?:约|大约|将近|足足)?[零一二三四五六七八九十百千万两0-9]+\s*(?:步|米|丈|尺|公尺|米远)(?:开外|之外|远)?|[零一二三四五六七八九十百千万两0-9]+\s*步之?[内外]|(?:隔着|相距|距离)\s*[零一二三四五六七八九十百千万两0-9]+\s*(?:步|米|丈|尺)/g

/**
 * 把一段 blocking 文本里的距离量词剥离，其余地理与动作事实原样保留。
 * 「坡后三十步，标记桩边」→ 「坡后，标记桩边」。
 */
export function stripDistanceWords(value: unknown): string {
  return cloneText(value)
    .replace(DISTANCE_WORD_RE, '')
    .replace(/[，,]{2,}/g, '，')
    .replace(/^[，,；;、\s]+/, '')
    .replace(/[，,；;]\s*([，,；;])/g, '$1')
    .trim()
}

/**
 * 从 blocking 文本里识别人物/主体的距离事实，翻译成可拍画面语言。
 *
 * 只读原文已写的距离与主体，不创作新站位：句子里同时出现主体名与距离量词才算一条事实。
 * 同一主体取信息量最大的一条（远 > 中 > 近）。
 *
 * @param blocks 该镜/该场的 blocking 文本
 * @param subjects 该镜在场主体名（人物优先，其次地标）
 */
export function deriveDistanceFacts(
  blocks: Array<string | null | undefined>,
  subjects: string[],
): DistanceFact[] {
  const names = subjects.map(name => String(name || '').trim()).filter(Boolean)
  const facts: DistanceFact[] = []
  if (!names.length) return facts
  const rank = { far: 2, mid: 1, near: 0 }
  for (const block of blocks) {
    // 距离与主体必须按句判定：原文常写成「坡后三十步，标记桩边；郑铎把望远镜搁在桩顶上」，
    // 按逗号切会把距离量词与主体名切到不同片段而漏判。
    const sentences = cloneText(block).split(/[。！？!?\n]+/).map(s => s.trim()).filter(Boolean)
    for (const sentence of sentences) {
      const subject = names.find(name => sentence.includes(name))
      if (!subject) continue
      const rule = DISTANCE_RULES.find(item => item.re.test(sentence))
      if (!rule) continue
      const existing = facts.find(fact => fact.subject === subject)
      if (existing && rank[rule.distance] <= rank[existing.distance]) continue
      const promptText = rule.distance === 'far'
        ? `远景（人物高度${rule.figureRatio}）`
        : rule.distance === 'near'
          ? `近景（人物高度${rule.figureRatio}）`
          : `中远景（人物高度${rule.figureRatio}）`
      const fact: DistanceFact = {
        subject,
        distance: rule.distance,
        figureRatio: rule.figureRatio,
        promptText,
        note: sentence,
      }
      if (existing) Object.assign(existing, fact)
      else facts.push(fact)
    }
  }
  return facts
}

function cloneText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function splitClauses(value: unknown): string[] {
  return cloneText(value)
    .split(/[；;。，,、\n]+/)
    .map(s => s.trim())
    .filter(Boolean)
}

/** 从一段 blocking/location 文本里识别地标及其方位。 */
function landmarkOf(clause: string, distanceClause = clause): DerivedLandmark | null {
  // 地标词表按优先级排列；一句只取首个命中的地标，避免拼出「断水泥板/标记桩/碎石坡」这种长串。
  const candidates: Array<[RegExp, string]> = [
    [/断水泥板|水泥板/, '断水泥板'],
    [/标记桩|桩身|桩根|桩边|桩内/, '标记桩'],
    [/油灯|灯柱|车灯/, '油灯'],
    [/碎石堆|碎石坡/, '碎石坡'],
    [/兽尸|背甲|裂背兽/, '裂背兽'],
    [/缓冲带/, '缓冲带'],
    [/沟沿/, '沟沿'],
  ]
  const found = candidates.find(([re]) => re.test(clause))
  if (!found) return null
  const name = found[1]
  // 距离按整句判定：原文「坡后三十步，标记桩边」按逗号切开后，
  // 地标名与距离量词落在不同片段，距离会被漏掉（三十步被当成默认中景）。
  const distanceRule = DISTANCE_RULES.find(rule => rule.re.test(distanceClause))
  const distance = distanceRule?.distance || 'mid'
  const figureRatio = distanceRule?.figureRatio || '约画高 1/3'
  let side = '画中'
  if (/画左|左手|左侧/.test(clause)) side = '画左'
  else if (/画右|右手|右侧/.test(clause)) side = '画右'
  else if (/坡后/.test(distanceClause)) side = '坡后'
  else if (/坡上/.test(distanceClause)) side = '坡上'
  else if (/缓冲带那头|远处|远景/.test(distanceClause)) side = '画右'
  return {
    name,
    side,
    distance,
    figureRatio,
    note: distanceClause,
  }
}

/**
 * 从场景 location + D1 keyShots 的 blocking 派生地理卡。
 * @param scene { location, screenLeft, screenRight, axisSide }
 * @param blocks D1 该场的 blocking 文本数组
 */
export function deriveSceneGeography(
  scene: { location?: unknown; screenLeft?: unknown; screenRight?: unknown; axisSide?: unknown },
  blocks: Array<string | null | undefined>,
): DerivedSceneGeography {
  // 距离与方位按整句判定（句号/分号/换行为界），地标名在句内按子句找：
  // 原文常把距离量词与地标名用逗号隔开，按逗号切会丢掉距离。
  const sentences = [scene.location, ...blocks]
    .flatMap(block => cloneText(block).split(/[。！？!?；;\n]+/))
    .map(s => s.trim())
    .filter(Boolean)
  const clauses = sentences.flatMap(sentence => splitClauses(sentence).map(clause => ({ clause, sentence })))
  const landmarks: DerivedLandmark[] = []
  for (const { clause, sentence } of clauses) {
    const landmark = landmarkOf(clause, sentence)
    if (!landmark) continue
    // 同一地标只保留信息量最大的一条：远景 > 中景 > 近景，且带明确方位的优先。
    const key = landmark.name
    const existing = landmarks.find(l => l.name === key)
    const rank = { far: 2, mid: 1, near: 0 }
    if (existing) {
      if (rank[landmark.distance] > rank[existing.distance]
        || (rank[landmark.distance] === rank[existing.distance] && landmark.side !== '画中' && existing.side === '画中')) {
        Object.assign(existing, landmark)
      }
      continue
    }
    landmarks.push(landmark)
  }

  const left = cloneText(scene.screenLeft)
  const right = cloneText(scene.screenRight)
  const axis = cloneText(scene.axisSide) || 'A'
  const layoutParts = [
    cloneText(scene.location) ? `场景：${cloneText(scene.location)}` : '',
    landmarks.length ? `地标：${landmarks.map(l => `${l.name}（${l.side}，${l.distance === 'far' ? '远景' : l.distance === 'near' ? '近景' : '中景'}）`).join('／')}` : '',
    left || right ? `站位：${left || '未定'} 画左 / ${right || '未定'} 画右` : '',
  ].filter(Boolean)

  return {
    layout: layoutParts.join('；'),
    landmarks,
    cameraSides: {
      A: left ? [left, ...(right ? [right] : [])] : [],
      B: right && left ? [right, left] : [],
    },
    axisLine: axis,
    promptLandmarks: landmarks.map(l => ({
      name: l.name,
      side: l.distance === 'far' ? `远景（人物高度${l.figureRatio}）` : l.distance === 'near' ? '近景' : `中景·${l.side}`,
    })),
    sources: sentences.slice(0, 12),
  }
}
