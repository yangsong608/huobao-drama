/**
 * 分镜合同字段校验（方案阶段 6 第 4 项）。
 *
 * 现状：合同字段（景别/角度/运镜/左右/轴线/在场）由各调用方分散保证，落镜函数内部
 * 不校验。结果是「字段为空」的计划照样落库，下游提示词只能写「未写」。
 *
 * 收口到这里：所有落镜路径都过同一套校验，不依赖调用方自觉。
 * 校验只做「事实完整性」，不做创作判断 —— 空字段说明上游某一层丢了事实，必须报出来。
 */

export interface ShotContractInput {
  shotId: string
  /** 镜型：insert/establishing/narration 允许无在场人物（拍的是道具、场景或旁白）。 */
  function?: string | null
  /** 镜头主体：insert 镜的主体是道具/细节，不是人物。 */
  subject?: string | null
  shotSize?: string | null
  angle?: string | null
  movement?: string | null
  screenLeft?: unknown
  screenRight?: unknown
  axisSide?: string | null
  castOnScreen?: unknown
  durationIntent?: number | null
  blockingStart?: string | null
  blockingEnd?: string | null
}

export interface ShotContractIssue {
  shotId: string
  field: string
  severity: 'error' | 'warning'
  message: string
}

function asList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => String(item || '').trim()).filter(Boolean)
  const text = typeof value === 'string' ? value.trim() : ''
  return text ? [text] : []
}

/**
 * 允许「无在场人物」的镜型（与 beat-shot-plan.ts 的 onScreen 口径一致）。
 * insert 拍道具/身体细节，establishing 拍场景，narration 是旁白镜 —— 画面里本来就没有人。
 */
const NO_CAST_FUNCTIONS = new Set(['insert', 'establishing', 'narration'])

/**
 * 校验一个镜头合同的事实完整性。
 *
 * - 景别/角度/运镜是提示词编译段的直接输入，缺了就写「未写」→ 必须 error。
 * - 在场人物为空：普通叙事/对话镜意味着不知道谁在画面里 → error；
 *   但 insert/establishing/narration 镜按 P1 既有口径本来就允许无人物
 *   （拍的是道具细节、场景或旁白），此时改校验「主体」是否写明 → 见 castOnScreen 分支。
 * - 左右/轴线缺失只影响站位描述的完整度，不阻断落镜 → warning。
 * - 动作起止都为空说明这个镜头没有可拍的行为 → warning。
 */
export function validateShotContract(shot: ShotContractInput): ShotContractIssue[] {
  const issues: ShotContractIssue[] = []
  const push = (field: string, severity: ShotContractIssue['severity'], message: string) => {
    issues.push({ shotId: shot.shotId, field, severity, message })
  }
  if (!String(shot.shotSize || '').trim()) {
    push('shotSize', 'error', `${shot.shotId} 缺少景别（shot_size）`)
  }
  if (!String(shot.angle || '').trim()) {
    push('angle', 'error', `${shot.shotId} 缺少角度（angle）`)
  }
  if (!String(shot.movement || '').trim()) {
    push('movement', 'error', `${shot.shotId} 缺少运镜（movement）`)
  }
  // insert/establishing/narration 按 P1 既有口径允许无在场人物：拍的是道具细节、场景或旁白。
  // 这类镜改校验「主体」是否写明（insert 必须有可拍主体，见 P1-G4）；其余镜型缺在场人物是丢事实。
  const noCastByDesign = NO_CAST_FUNCTIONS.has(String(shot.function || '').trim())
  if (!asList(shot.castOnScreen).length) {
    if (noCastByDesign) {
      if (!String(shot.subject || '').trim()) {
        push('subject', 'error', `${shot.shotId} 是${String(shot.function)}镜但没有写主体（道具/细节/场景）`)
      }
    } else {
      push('castOnScreen', 'error', `${shot.shotId} 没有在场人物`)
    }
  }
  if (!asList(shot.screenLeft).length && !asList(shot.screenRight).length) {
    push('screenLeft/screenRight', 'warning', `${shot.shotId} 没有写屏幕左右站位`)
  }
  if (!String(shot.axisSide || '').trim()) {
    push('axisSide', 'warning', `${shot.shotId} 没有写轴线侧`)
  }
  if (!String(shot.blockingStart || '').trim() && !String(shot.blockingEnd || '').trim()) {
    push('blocking', 'warning', `${shot.shotId} 没有可拍的动作起止`)
  }
  if (!(Number(shot.durationIntent) > 0)) {
    push('durationIntent', 'error', `${shot.shotId} 没有有效时长意图`)
  }
  return issues
}

/** 批量校验并汇总；errors 非空时落镜必须失败。 */
export function validateShotContracts(shots: ShotContractInput[]): {
  issues: ShotContractIssue[]
  errors: ShotContractIssue[]
  warnings: ShotContractIssue[]
} {
  const issues = shots.flatMap(validateShotContract)
  return {
    issues,
    errors: issues.filter(issue => issue.severity === 'error'),
    warnings: issues.filter(issue => issue.severity === 'warning'),
  }
}
