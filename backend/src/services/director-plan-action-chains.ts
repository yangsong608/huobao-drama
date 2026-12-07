/**
 * D1 动作戏事件链：起势 → 接触/局势变化 → 结果 → 各方反应。
 * 纯解析，不校验源文；逐字证据与门禁由 director-plan.ts 负责。
 */

export interface DirectorActionEvent {
  phase: string
  description: string
  sourceRefs: Array<Record<string, unknown>>
  participants: string[]
  positions: string
  direction: string
  speed: string
  landmark: string
  props: string[]
  stateBefore: string
  stateAfter: string
  cuttableAt: string
}

export interface DirectorActionCoverage {
  type: string
  shotRef: string
  participant: string
  purpose: string
}

export interface DirectorActionChain {
  actionId: string
  kind: string
  /** 法术/特效的规模：personal（贴身）/ scene（场景级）/ large（天地、全城、战场级）。 */
  scale: string
  sceneKey: string
  participants: string[]
  events: DirectorActionEvent[]
  coverage: DirectorActionCoverage[]
  score: string
  round: string
  equipment: string[]
  boundary: string
  sfx: string[]
  vfx: string[]
  safety: string
}

type AnyRecord = Record<string, any>

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function record(value: unknown): AnyRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AnyRecord : null
}

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return value.split(/[，,、/]/).map(text).filter(Boolean)
  return array(value).map(text).filter(Boolean)
}

function sourceRefs(value: unknown): Array<Record<string, unknown>> {
  return array(value)
    .map(ref => typeof ref === 'string' ? { text: text(ref) } : record(ref))
    .filter((ref): ref is Record<string, unknown> => Boolean(ref))
}

function normalizeEvent(raw: unknown): DirectorActionEvent {
  const event = record(raw) || {}
  return {
    phase: text(event.phase || event.stage).toLowerCase(),
    description: text(event.description || event.text || event.action),
    sourceRefs: sourceRefs(event.sourceRefs ?? event.source_refs),
    participants: strings(event.participants ?? event.cast),
    positions: text(event.positions ?? event.blocking ?? event.position),
    direction: text(event.direction ?? event.movement),
    speed: text(event.speed ?? event.tempo),
    landmark: text(event.landmark ?? event.geography),
    props: strings(event.props ?? event.prop),
    stateBefore: text(event.stateBefore ?? event.state_before),
    stateAfter: text(event.stateAfter ?? event.state_after),
    cuttableAt: text(event.cuttableAt ?? event.cuttable_at ?? event.cutPoint),
  }
}

function normalizeCoverage(raw: unknown): DirectorActionCoverage {
  const coverage = record(raw) || {}
  return {
    type: normalizeCoverageType(coverage.type ?? coverage.coverageType ?? coverage.coverage_type),
    shotRef: text(coverage.shotRef ?? coverage.shot_ref ?? coverage.shotId ?? coverage.directorShotId ?? coverage.beatId),
    participant: text(coverage.participant ?? coverage.character),
    purpose: text(coverage.purpose ?? coverage.reason),
  }
}

function normalizeCoverageType(value: unknown): string {
  const raw = text(value).toLowerCase().replace(/[_\-\s]/g, '')
  return COVERAGE_KEY_TYPES[raw] || text(value).toLowerCase()
}

const COVERAGE_KEY_TYPES: Record<string, string> = {
  main: 'main', mainaction: 'main', '主动作': 'main',
  geography: 'geography', wide: 'geography', establishing: 'geography', '全景': 'geography', '地理': 'geography',
  reaction: 'reaction', reactions: 'reaction', '反应': 'reaction',
  insert: 'insert', detail: 'insert', insertshot: 'insert', '插入': 'insert',
  vfx: 'vfx', effect: 'vfx', '特效': 'vfx', spell: 'vfx', magic: 'vfx', '法术': 'vfx', '术法': 'vfx',
  slowmotion: 'slow_motion', vfxslowmotion: 'slow_motion', vfxslowmo: 'slow_motion', slowmo: 'slow_motion', '慢镜': 'slow_motion', '特效慢镜': 'slow_motion',
  crowd: 'crowd', extras: 'crowd', '群演': 'crowd',
  emphasis: 'emphasis', '强调': 'emphasis',
  repeat: 'repeat', '重复': 'repeat',
  aftermath: 'aftermath', aftereffect: 'aftermath', '余波': 'aftermath', '后果': 'aftermath',
}

/** AI 常把 kind 写成中文或同义词；映射到门禁使用的英文枚举。 */
const KIND_ALIASES: Record<string, string> = {
  fight: 'fight', combat: 'fight', martial: 'fight', martialarts: 'fight', '武术': 'fight', '打斗': 'fight',
  '对决': 'fight', '战斗': 'fight', '格斗': 'fight', '比武': 'fight', '动作': 'fight', '厮打': 'fight',
  sport: 'sport', sports: 'sport', match: 'sport', '比赛': 'sport', '体育': 'sport', '竞技': 'sport',
  chase: 'chase', pursuit: 'chase', '追逐': 'chase', '追车': 'chase', '逃跑': 'chase',
  struggle: 'struggle', grapple: 'struggle', '扭打': 'struggle', '搏斗': 'struggle', '缠斗': 'struggle',
  spell: 'spell', magic: 'spell', ritual: 'spell', sorcery: 'spell', arcane: 'spell',
  '法术': 'spell', '施法': 'spell', '术法': 'spell', '咒术': 'spell', '禁术': 'spell', '阵法': 'spell',
  '召唤': 'spell', '神通': 'spell', '大招': 'spell', '术式': 'spell',
  other: 'other', '其他': 'other',
}

/** 复合写法（“法术对决”“施放大阵”）优先归为 spell，避免被“对决/动作”吞掉。 */
const SPELL_KEYWORDS = ['法术', '施法', '术法', '咒术', '禁术', '阵法', '召唤', '神通', '术式', '结印']

function normalizeKind(value: unknown): string {
  const raw = text(value).toLowerCase().replace(/[\s_\-]/g, '')
  if (!raw) return ''
  if (KIND_ALIASES[raw]) return KIND_ALIASES[raw]
  if (SPELL_KEYWORDS.some(keyword => raw.includes(keyword))) return 'spell'
  // “武术对决”“近身格斗”这类复合写法：按关键词归类，避免整条链因 kind 不在枚举内被判错。
  for (const [keyword, kind] of Object.entries(KIND_ALIASES)) {
    if ([...keyword].length >= 2 && /[\u4e00-\u9fa5]/.test(keyword) && raw.includes(keyword)) return kind
  }
  return raw
}

const SCALE_ALIASES: Record<string, string> = {
  large: 'large', epic: 'large', landscape: 'large', massive: 'large', catastrophic: 'large',
  scene: 'scene', area: 'scene', medium: 'scene', local: 'scene',
  personal: 'personal', close: 'personal', small: 'personal',
  '大型': 'large', '超大': 'large', '天地': 'large', '全城': 'large', '山河': 'large', '战场': 'large',
  '山崩': 'large', '海啸': 'large', '遮天': 'large', '毁天': 'large', '灭世': 'large', '巨型': 'large', '漫天': 'large',
  '场景': 'scene', '场景级': 'scene', '区域': 'scene', '中程': 'scene',
  '个人': 'personal', '贴身': 'personal', '近身': 'personal', '小型': 'personal',
}

function normalizeScale(value: unknown, kind: string): string {
  const raw = text(value).toLowerCase().replace(/[\s_\-]/g, '')
  if (!raw) return kind === 'spell' ? 'scene' : ''
  if (SCALE_ALIASES[raw]) return SCALE_ALIASES[raw]
  for (const [keyword, scale] of Object.entries(SCALE_ALIASES)) {
    if ([...keyword].length >= 2 && /[\u4e00-\u9fa5]/.test(keyword) && raw.includes(keyword)) return scale
  }
  return kind === 'spell' ? 'scene' : ''
}

function shotRefsOf(value: unknown): string[] {
  if (typeof value === 'string') {
    return value.split(/[，,、/;；\s]+/).map(text).filter(item => /^[A-Za-z0-9][\w.-]*$/.test(item))
  }
  return array(value).map(item => typeof item === 'string' ? text(item) : text(record(item)?.shotRef ?? record(item)?.shot_ref)).filter(Boolean)
}

/**
 * AI 常把动作覆盖写成 { main: ["D1S03"], reaction: { 沈砚: ["D1S02"] }, vfxSlowmo: [...] }。
 * 旧实现只处理“键 → 文字说明”，数组和按角色分组的映射会被整体丢弃，导致动作链明明写了覆盖
 * 却被门禁判为“没有动作覆盖”，计划无法采用。这里按值为数组/嵌套映射/对象三种形态展开。
 */
function normalizeCoverageList(raw: unknown): DirectorActionCoverage[] {
  if (Array.isArray(raw)) return raw.map(normalizeCoverage)
  const coverageMap = record(raw)
  if (!coverageMap) return []
  const items: DirectorActionCoverage[] = []
  for (const [rawKey, rawValue] of Object.entries(coverageMap)) {
    const key = text(rawKey).toLowerCase().replace(/[_\-\s]/g, '')
    const type = COVERAGE_KEY_TYPES[key]
    if (!type) continue

    // 数组：值是镜头/Beat 引用列表
    if (Array.isArray(rawValue)) {
      for (const ref of rawValue) {
        const nested = record(ref)
        if (nested) {
          const item = normalizeCoverage(nested)
          items.push({ ...item, type: item.type || type, purpose: item.purpose || `${rawKey} 覆盖` })
        } else {
          const shotRef = text(ref)
          if (shotRef) items.push({ type, shotRef, participant: '', purpose: `${rawKey} 覆盖 ${shotRef}` })
        }
      }
      continue
    }

    // 嵌套映射：如 reaction: { 沈砚: ["D1S02"], 黑衣人: ["D1S04"] }
    const nestedMap = record(rawValue)
    if (nestedMap) {
      const single = normalizeCoverage(nestedMap)
      const isSingleCoverage = Boolean(single.shotRef || single.purpose || (single.type && single.type !== type))
      if (isSingleCoverage) {
        items.push({ ...single, type: single.type || type, purpose: single.purpose || `${rawKey} 覆盖` })
        continue
      }
      for (const [participant, value] of Object.entries(nestedMap)) {
        const refs = shotRefsOf(value)
        if (refs.length) {
          for (const shotRef of refs) items.push({ type, shotRef, participant, purpose: `${participant} ${rawKey} 覆盖` })
        } else {
          const purpose = text(value)
          if (purpose) items.push({ type, shotRef: '', participant, purpose })
        }
      }
      continue
    }

    // 字符串：保留原描述，并尽量识别镜头编号
    const purpose = text(rawValue)
    if (!purpose) continue
    const shotRef = purpose.match(/\bD1S[\w-]+\b/)?.[0] || ''
    items.push({ type, shotRef, participant: '', purpose })
  }
  return items
}


export function normalizeDirectorActionChains(value: unknown): DirectorActionChain[] {
  return array(value).map(raw => {
    const chain = record(raw) || {}
    const events = array(chain.events).map(normalizeEvent)
    const participants = strings(chain.participants ?? chain.cast)
    const kind = normalizeKind(chain.kind ?? chain.type)
    const boundary = text(chain.boundary ?? chain.boundaries)
    const safety = text(chain.safety ?? chain.safetyBoundary ?? chain.safety_boundary)
    return {
      actionId: text(chain.actionId ?? chain.action_id ?? chain.chainId ?? chain.chain_id ?? chain.id),
      kind,
      scale: normalizeScale(chain.scale ?? chain.vfxScale ?? chain.vfx_scale ?? chain.magnitude ?? chain.size, kind),
      sceneKey: text(chain.sceneKey ?? chain.scene_key),
      // 参与者可能只写在事件里；链级缺失时从事件合并，避免“没有参与者”误判。
      participants: participants.length
        ? participants
        : [...new Set(events.flatMap(event => event.participants))],
      events,
      coverage: normalizeCoverageList(chain.coverage ?? chain.coverageMap ?? chain.coverage_map),
      score: text(chain.score),
      round: text(chain.round),
      equipment: strings(chain.equipment),
      boundary,
      sfx: strings(chain.sfx),
      vfx: strings(chain.vfx),
      // 模型常用 boundary 写安全边界（而非比赛边界）；只在非 sport 时兜底，避免丢掉武打安全信息。
      safety: safety || (kind === 'sport' ? '' : boundary),
    }
  })
}