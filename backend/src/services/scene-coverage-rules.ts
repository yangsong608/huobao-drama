/**
 * 场次覆盖规则：把 D1「拍摄方案」里已写明的场次级调度（coverageMode / coverageLadder /
 * scenes[].coverageMode）确定性地编译成 P1 可直接消费的结构化规则。
 *
 * 设计约束（方案阶段 3.1）：
 * - 只读 D1 已写的调度意图，不新增创作选择；原文没写禁令的场不干预。
 * - 规则是物理事实的编译，AI 无权改写；P1 生成期按规则选镜型，门禁期按规则校验。
 * - 不让用户确认/补充：派生不出来时「不干预」是安全回退，不是 error。
 */
import { sceneOrdinal } from './scene-key.js'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export type CoverageShotFunction =
  | 'establishing' | 'master' | 'two_shot' | 'ots' | 'reverse' | 'reaction' | 'insert' | 'narration'

export interface SceneCoverageRule {
  /** 归一化场次标签 S01/S02…，或 '*' 表示全片默认 */
  sceneLabel: string
  /** 本场禁止使用的镜型（来自 D1 明写禁令） */
  forbidden: CoverageShotFunction[]
  /** 本场首选镜型（来自 D1 明写「用 xxx 承载」） */
  preferred: CoverageShotFunction[]
  /** 判定依据原文 */
  evidence: string
}

export interface SceneCoverageRules {
  rules: SceneCoverageRule[]
  /** 全局禁令（所有场次都不许用的镜型） */
  globalForbidden: CoverageShotFunction[]
  /** 派生来源摘要，便于审核与留痕 */
  sources: string[]
}

const SHOT_FUNCTION_WORDS: Array<[RegExp, CoverageShotFunction]> = [
  [/\bOTS\b|过肩|越肩|\bover.?shoulder\b/i, 'ots'],
  [/\breverse\b|反打/i, 'reverse'],
  [/\btwo[_-]?shot\b|双人同框|双人镜/i, 'two_shot'],
  [/\bestablishing\b|建立镜|交代镜/i, 'establishing'],
  [/\breaction\b|反应镜/i, 'reaction'],
  [/\binsert\b|插入镜|特写/i, 'insert'],
  [/\bmaster\b|全景主镜|主镜/i, 'master'],
  [/\bnarration\b|旁白镜/i, 'narration'],
]

/**
 * 把 coverageLadder 的 allowed/forbidden 归一化成镜型枚举（方案 3.1）。
 * 接受枚举值本身（`ots`）与中英文写法（`过肩`），未识别的项丢弃而不猜。
 */
function normalizeFunctions(value: unknown): CoverageShotFunction[] {
  if (!Array.isArray(value)) return []
  const result = new Set<CoverageShotFunction>()
  for (const raw of value) {
    const text = String(raw || '').trim()
    if (!text) continue
    if (SHOT_FUNCTION_WORDS.some(([, fn]) => fn === text)) {
      result.add(text as CoverageShotFunction)
      continue
    }
    for (const [re, fn] of SHOT_FUNCTION_WORDS) {
      if (re.test(text)) { result.add(fn); break }
    }
  }
  return [...result]
}

/** 从一句 coverageMode 文本里提取「被禁用的镜型」——只认显式禁令，不猜。 */
/** 中文否定词直接匹配，不能用 \b 包裹（中文与标点间没有词边界）。 */
const NEGATION_RE = /(?:不用|不使用|不设|不做|禁止|避免|禁用|不切|不采用|不得用|不要|禁|不|勿)/

function forbiddenFunctionsOf(sentence: string): CoverageShotFunction[] {
  const forbidden = new Set<CoverageShotFunction>()
  // 只把「否定词 + 镜型」的组合判为禁令，并要求否定词出现在镜型之前或紧邻。
  // 「S2 用 two_shot 承载交接」没有否定词，不得判成禁 ots。
  if (!NEGATION_RE.test(sentence)) return []
  for (const [re, fn] of SHOT_FUNCTION_WORDS) {
    const match = re.exec(sentence)
    if (!match) continue
    // 否定词必须出现在该镜型词之前才构成禁令。
    const before = sentence.slice(0, match.index)
    if (NEGATION_RE.test(before) && (fn === 'ots' || fn === 'reverse' || fn === 'two_shot')) {
      forbidden.add(fn)
    }
  }
  return [...forbidden]
}

/** 从一句 coverageMode 文本里提取「被点名使用的镜型」。 */
function preferredFunctionsOf(sentence: string): CoverageShotFunction[] {
  const preferred = new Set<CoverageShotFunction>()
  if (!/(?:用|采用|以|为主|承载|主导)/.test(sentence)) return []
  const forbidden = forbiddenFunctionsOf(sentence)
  for (const [re, fn] of SHOT_FUNCTION_WORDS) {
    const match = re.exec(sentence)
    if (!match) continue
    // 只取肯定语境：镜型词之前的就近片段里没有否定词。
    const before = sentence.slice(0, match.index)
    const lastClause = before.split(/[，,；;]/).at(-1) || ''
    if (!NEGATION_RE.test(lastClause) && !forbidden.includes(fn)) preferred.add(fn)
  }
  return [...preferred]
}

/** 拆分覆盖模式文本为分句（；/; / 。/换行）。 */
function splitSentences(value: unknown): string[] {
  return text(value)
    .split(/[；;。\n]+/)
    .map(s => s.trim())
    .filter(Boolean)
}

/**
 * 从 D1 计划派生场次规则。
 * @param directorPlanView 已批准的 D1（document.plan 结构）
 */
export function deriveSceneCoverageRules(directorPlanView: unknown): SceneCoverageRules {
  const root = directorPlanView && typeof directorPlanView === 'object'
    ? directorPlanView as Record<string, unknown>
    : null
  const doc = root && typeof root.document === 'object' && root.document
    ? root.document as Record<string, unknown>
    : root
  const plan = doc && typeof doc.plan === 'object' && doc.plan
    ? doc.plan as Record<string, unknown>
    : null
  if (!plan) return { rules: [], globalForbidden: [], sources: [] }

  // coverageLadder 是导演对全片镜型分布的结构化声明：ots=0 表示这场戏不用过肩。
  // 与 coverageMode 的自然语言禁令互相印证，避免「一句话被当成随口说说」。
  const ladder = plan.coverageLadder && typeof plan.coverageLadder === 'object'
    ? plan.coverageLadder as Record<string, unknown>
    : null
  // 但系统兜底版自己写的 ladder 不是艺术决定：`buildD1Plan` 按 D0 的关键镜头结构
  // 机械生成，note 里就写着「由系统按已批准 D0 的关键镜头结构生成」。
  // 把它当成导演禁令，会让**每一集**都被禁用过肩/反打——实测 ep14 S03 一个正常的
  // 反打镜因此被 P1-COVERAGE-01 判 error，整份计划卡在 P1。
  // 判据：D1 是兜底产出的（deliveryProvenance.mode 以 deterministic 开头）或 note 自述由系统生成。
  const ladderIsSystemDefault = String((plan as Record<string, any>)?.deliveryProvenance?.mode || '')
    .startsWith('deterministic')
    || /^由系统/.test(String(ladder?.note || ''))
  const ladderBansOts = !ladderIsSystemDefault && ladder && Number(ladder.ots) === 0
  // 结构化 allowed/forbidden（方案 3.1）优先于自然语言：导演显式写了的规则直接生效，
  // 不再靠正则从散文里猜。散文解析只作为没有结构化声明时的兜底。
  // 注意：只对「ots 计数」做系统默认值的豁免——显式 forbidden/allowed 永远生效，
  // 因为 autofix 也会把「不用 OTS」的结论写进 forbidden，那是有效证据，不能一起丢掉。
  const ladderForbidden = ladder ? normalizeFunctions(ladder.forbidden) : []
  const ladderAllowed = ladder ? normalizeFunctions(ladder.allowed) : []
  const sentences = [
    ...splitSentences(plan.coverageMode),
    ...(ladderBansOts && !ladderForbidden.includes('ots') ? ['coverageLadder 声明 ots=0，本集不使用过肩/反打镜'] : []),
    ...Array.isArray(plan.scenes)
      ? plan.scenes.flatMap(scene => splitSentences((scene as Record<string, unknown>)?.coverageMode))
      : [],
  ]
  const perScene = new Map<string, SceneCoverageRule>()
  const sources: string[] = []

  for (const sentence of sentences) {
    const forbidden = forbiddenFunctionsOf(sentence)
    const preferred = preferredFunctionsOf(sentence)
    if (!forbidden.length && !preferred.length) continue
    sources.push(sentence)

    // 点名场次的句子只作用于该场；没点名场次的句子（如「隔空对话场…不用 OTS」）是全片默认。
    const sceneRefs = [...sentence.matchAll(/\bS\s*0*(\d+)\b/gi)].map(m => sceneOrdinal(`S${m[1]}`))
    const targets = sceneRefs.length ? [...new Set(sceneRefs)] : ['*']
    for (const label of targets) {
      const key = label === '*' ? '*' : label
      const existing = perScene.get(key) || { sceneLabel: key, forbidden: [], preferred: [], evidence: sentence }
      existing.forbidden = [...new Set([...existing.forbidden, ...forbidden])]
      existing.preferred = [...new Set([...existing.preferred, ...preferred])]
      if (!existing.evidence.includes(sentence)) existing.evidence += `；${sentence}`
      perScene.set(key, existing)
    }
  }

  const global = perScene.get('*')
  // coverageLadder 的结构化声明直接进全局规则，不再依赖散文解析结果。
  const globalForbidden = [...new Set([
    ...(global?.forbidden || []),
    ...ladderForbidden,
  ])]
  const globalPreferred = [...new Set([
    ...(global?.preferred || []),
    ...(ladderAllowed.length ? ladderAllowed : []),
  ])]
  // 全片禁令下沉到每个具体场次；场次自身点名的规则并入，不覆盖。
  const explicit = [...perScene.entries()].filter(([label]) => label !== '*')
  const rules = explicit.map(([label, rule]) => ({
    ...rule,
    forbidden: [...new Set([...globalForbidden, ...rule.forbidden])],
    // 首选镜型以场次点名为准；只有场次没点名时才继承全片首选。
    preferred: rule.preferred.length ? rule.preferred : [...globalPreferred],
  }))
  // 全片规则必须始终存在：一条都没点名场次时它兜底；点名了也要给未点名场次兜底。
  const globalRule = global || (globalForbidden.length || globalPreferred.length
    ? { sceneLabel: '*', forbidden: globalForbidden, preferred: globalPreferred, evidence: 'coverageLadder 结构化声明' }
    : null)
  if (globalRule && explicit.some(([, rule]) => rule.forbidden.length || rule.preferred.length)) {
    rules.push({ ...globalRule, forbidden: globalForbidden, preferred: globalPreferred })
  } else if (!rules.length && globalRule) {
    rules.push({ ...globalRule, forbidden: globalForbidden, preferred: globalPreferred })
  }

  return { rules, globalForbidden, sources }
}

/**
 * 从 D1/D0 关键镜头的 coverage 文本确定性派生一条 coverageMode 声明（方案阶段 4/6 修复）。
 *
 * 用途：AI 交付或兜底生成若漏写 coverageMode，整集就没有场次规则、OTS 不会被拦。
 * 系统自己从已写的关键镜调度里归纳出声明，不让用户补、不让镜头规则凭空消失。
 * 只归纳原文已出现的调度事实，不创作新规则。
 */
export function deriveCoverageModeFromKeyShots(keyShots: unknown): string {
  const shots = Array.isArray(keyShots) ? keyShots : []
  const texts = shots
    .map(shot => {
      const record = shot && typeof shot === 'object' ? shot as Record<string, unknown> : null
      const coverage = record?.coverage
      if (typeof coverage === 'string') return coverage
      const cov = coverage && typeof coverage === 'object' ? coverage as Record<string, unknown> : null
      return cov ? [cov.text, cov.coverageText].filter(t => typeof t === 'string').join(' ') : ''
    })
    .filter(Boolean)
  if (!texts.length) return ''
  const joined = texts.join('；')
  const clauses: string[] = []
  const separated = /三十步|数十步|几十步|隔空|不设前景肩|不用\s*OTS|双人同框|双方同框/i.test(joined)
  if (separated) clauses.push('隔空对话场以 wide 双人同框为主，不设前景肩、不用 OTS')
  if (/insert|特写|爆点|碎石堆塌|失底/i.test(joined)) clauses.push('动作爆点用 medium + insert 特写')
  const sceneSpecific = [...joined.matchAll(/\bS\s*0*(\d+)\b[^；;。]{0,20}?(two[_-]?shot|双人|wide|全景|medium|中景)/gi)]
    .map(match => `S${Number(match[1])} 用 ${match[2]}`)
  for (const clause of [...new Set(sceneSpecific)]) clauses.push(clause)
  return clauses.join('；')
}

/** 取某场次生效的规则（先按场次，再按全片默认）。 */
export function ruleForScene(rules: SceneCoverageRules, sceneLabel: string): SceneCoverageRule | null {
  const normalized = sceneOrdinal(sceneLabel)
  const exact = rules.rules.find(rule => rule.sceneLabel === normalized)
  if (exact) return exact
  return rules.rules.find(rule => rule.sceneLabel === '*') || null
}
