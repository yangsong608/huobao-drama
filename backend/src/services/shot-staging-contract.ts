/**
 * 镜头站位与朝向的确定性编译（方案阶段 3 的补齐）。
 *
 * 背景：合同字段只有 screenLeft/screenRight/axisSide/foregroundShoulder，
 * 没有任何「面向哪边」「谁在纵深哪一层」的字段。gazeTarget 落了库却从未编译进提示词。
 * 后果是朝向完全交给摄影岗 AI 自由写——它把两人写成「身体朝向画面右侧 / 目光朝画面左侧」
 * 的对视构图，人物于是面向镜头；纵深层次丢失，远处的人被拉到近处同框。
 *
 * 这里只做确定性编译，不创作新站位：
 * - 朝向依据原文已写的视线目标（gazeTarget）与动作起止；没有视线目标时按轴线推断。
 * - 同场存在非人物的共同目标（兽/威胁源/被瞄准物）时，所有在场人物朝同一目标，
 *   不允许写成两人对视——这是「面向镜头」的根因。
 * - 纵深层次按距离事实排序，写明谁在最远端、谁在近处。
 * - 人物一律不得面朝镜头，除非原文明确写了「看向镜头」。
 *
 * 纯函数、零依赖，便于回归。
 */

export interface StagingSubject {
  name: string
  /** 画面内人物（true）还是地标/道具/生物（false） */
  isPerson: boolean
  /** 距离量级，来自距离事实；缺省为 null（不猜） */
  distance?: 'near' | 'mid' | 'far' | null
}

export interface StagingInput {
  /** 画面内人物名 */
  castOnScreen: string[]
  /** 画面左 / 画面右的人物名 */
  screenLeft?: string[]
  screenRight?: string[]
  /** 原文已写的视线目标（人物或物） */
  gazeTarget?: string | null
  /** 动作起止原文，用于判断是否有明确的朝向依据 */
  blockingStart?: string | null
  blockingEnd?: string | null
  /** 场景里的非人物主体（兽/威胁源/被瞄准物），来自 props 或地标 */
  sceneTargets?: string[]
  /** 各主体的距离量级，用于编译纵深层次 */
  subjects?: StagingSubject[]
  /** 该镜是否明确允许人物看向镜头（原文写了「看向镜头/直视镜头」才为 true） */
  allowsFacingCamera?: boolean
}

export interface StagingPlan {
  /** 每个人物的朝向描述；无依据时为空数组，由调用方不写朝向 */
  facings: Array<{ name: string; text: string }>
  /** 纵深层次，从远到近 */
  depthOrder: Array<{ name: string; text: string }>
  /** 共同目标（存在时所有人朝它） */
  sharedTarget: string | null
  /** 需要写进提示词的硬约束行 */
  constraints: string[]
}

const DEPTH_TEXT: Record<'far' | 'mid' | 'near', string> = {
  far: '画面最远端（人物高度约画高 1/6 至 1/8）',
  mid: '画面中段（人物高度约画高 1/3 至 1/4）',
  near: '画面近处（人物高度约画高 1/2 以上）',
}

const DEPTH_RANK: Record<'far' | 'mid' | 'near', number> = { far: 2, mid: 1, near: 0 }

/** 原文明确写了「看向镜头」才允许人物面朝镜头。 */
const FACING_CAMERA_RE = /看向镜头|直视镜头|面朝镜头|正对镜头|对着镜头/

/** 威胁源/被瞄准物：这类目标在场时，所有人物朝它，而不是彼此对视。 */
const THREAT_RE = /兽|怪|敌|尸|背甲|靶|准星|瞄/

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 编译站位与朝向。
 *
 * 朝向判定顺序（先明确后推断）：
 * 1. 原文动作起止里写明了朝向词（「朝坡后喊」「目光朝画面左侧」）→ 直接采用；
 * 2. 存在非人物共同目标（兽等威胁源）→ 所有人物朝该目标；
 * 3. 存在人物视线目标 → 朝该人物；
 * 4. 都没有 → 不写朝向（不猜），交由摄影岗按轴线处理。
 */
export function compileStaging(input: StagingInput): StagingPlan {
  const cast = (input.castOnScreen || []).map(textOf).filter(Boolean)
  const left = (input.screenLeft || []).map(textOf).filter(Boolean)
  const right = (input.screenRight || []).map(textOf).filter(Boolean)
  const gaze = textOf(input.gazeTarget)
  const blocking = `${textOf(input.blockingStart)} ${textOf(input.blockingEnd)}`.trim()
  const constraints: string[] = []

  // 非人物共同目标：优先取原文里的威胁源，其次取 sceneTargets 里命中威胁词的。
  const targetCandidates = (input.sceneTargets || []).map(textOf).filter(Boolean)
  const sharedTarget = targetCandidates.find(name => THREAT_RE.test(name))
    || (gaze && !cast.includes(gaze) ? gaze : null)
    || null

  const facings: Array<{ name: string; text: string }> = []
  for (const name of cast) {
    // 1) 原文已写明这个人的朝向：直接采用，不覆盖。
    const explicit = explicitFacingOf(name, blocking)
    if (explicit) {
      facings.push({ name, text: explicit })
      continue
    }
    // 2) 有共同目标：所有人朝它，不写对视。
    if (sharedTarget) {
      facings.push({ name, text: `面向${sharedTarget}（不得转向镜头，不得与对方对视）` })
      continue
    }
    // 3) 视线目标是另一人物：朝该人物。
    if (gaze && gaze !== name && cast.includes(gaze)) {
      facings.push({ name, text: `面向${gaze}（不得转向镜头）` })
      continue
    }
    // 4) 无依据：不猜，不写。
  }

  // 纵深层次：按距离事实从远到近排序；没有距离事实的人不写层次。
  const distances = new Map<string, 'near' | 'mid' | 'far'>()
  for (const subject of input.subjects || []) {
    if (!subject?.name || !subject.distance) continue
    distances.set(subject.name, subject.distance)
  }
  const depthOrder = [...distances.entries()]
    .sort((a, b) => DEPTH_RANK[b[1]] - DEPTH_RANK[a[1]])
    .map(([name, distance]) => ({ name, text: DEPTH_TEXT[distance] }))

  if (cast.length && !input.allowsFacingCamera && !FACING_CAMERA_RE.test(blocking)) {
    constraints.push('人物不得面朝镜头；朝向按上述「朝向」字段执行')
  }
  if (sharedTarget && cast.length > 1) {
    constraints.push(`所有人物朝${sharedTarget}，不得改成两人对视`)
  }
  if (depthOrder.length > 1) {
    constraints.push('纵深层次按上述顺序，不得把远处的人拉到近处同框')
  }
  return { facings, depthOrder, sharedTarget, constraints }
}

/** 原文里这个人是否已写明朝向；只取紧邻该人物的朝向短语。 */
function explicitFacingOf(name: string, blocking: string): string | null {
  if (!blocking || !name) return null
  const patterns = [
    new RegExp(`${escape(name)}[^。；;，,]{0,12}?(朝[^。；;，,]{1,10}?)(?:喊|叫|望|看|盯|瞄|说|道)`),
    new RegExp(`${escape(name)}[^。；;，,]{0,12}?(?:身体|脸|目光|视线|头)[^。；;，,]{0,6}?(朝[^。；;，,]{1,12})`),
  ]
  for (const pattern of patterns) {
    const match = blocking.match(pattern)
    if (match?.[1]) return `${match[1].replace(/[，,；;。]+$/, '')}（原文已写明）`
  }
  return null
}

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 把站位朝向编译成提示词合同行。
 * 没有可编译内容时返回空串，由调用方不写这一行（不猜、不写空字段）。
 */
export function buildStagingContractLine(plan: StagingPlan): string {
  const parts: string[] = []
  if (plan.facings.length) {
    parts.push(`朝向=${plan.facings.map(item => `${item.name}：${item.text}`).join('；')}`)
  }
  if (plan.depthOrder.length) {
    parts.push(`纵深=${plan.depthOrder.map(item => `${item.name}：${item.text}`).join('；')}`)
  }
  for (const constraint of plan.constraints) {
    parts.push(constraint)
  }
  return parts.join('；')
}
