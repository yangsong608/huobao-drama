/**
 * 动作节奏归一化。
 *
 * D1 关键镜头声明的是“这一段动作要多久”，不是“这一镜必须 6-8 秒”。
 * 但模型给的 duration 常常偏长，武术/追逐被拉成慢吞吞的长镜。这里在 D1 映射之后、
 * P2 剪辑之前做一次确定性收口：
 * - **只有交手/追逐镜**默认快切（中景 3.5s / 插入·特写 3.0s / 全景 4.5s）；
 * - 明确慢镜、升格、定格的长镜保留；
 * - 大型法术的关键镜保留 5s，让规模与环境反应有时间读出来；
 * - 只改时长与切点标记，不改动作内容、景别、轴线和覆盖。
 *
 * 为什么只限交手/追逐：这条规则是为武打设计的，但过去对**所有**纯动作镜生效，
 * 于是「拉衣袖 + 咽口水」这种日常动作被从 4 秒压到 3.5 秒（ep14 S01-02），
 * 而被压这件事在界面上看不到，只有 `action_fast_pace` 这个 flag。
 * 日常动作的节奏由内容决定，不该由快切规则统一压短。
 *
 * 门禁在 P1 之后运行，所以这里同时产出可读的 warning，进入计划 directorIssues。
 */
import type { BeatSheet, ShotPlan, ShotPlanShot } from './beat-shot-plan.js'
import type { DirectorPlanView } from './director-plan.js'
import { normalizeDirectorActionChains } from './director-plan-action-chains.js'
import { recalculatePlanDurations } from './director-shot-map.js'

export interface ActionPacingIssue {
  ruleId: string
  severity: 'error' | 'warning'
  shotIds: string[]
  message: string
  evidence: string
  action: string
}

export interface ActionPacingResult {
  clamped: number
  issues: ActionPacingIssue[]
}

const SLOW_RE = /慢镜|慢动作|升格|定格|凝滞|时间凝|放缓|slow\s*motion|slowmo/i

/**
 * 真正需要快节奏的动作：兵器/拳脚/闪避/受力，以及追逐。
 *
 * 与 beat-shot-plan.ts 的 COMBAT_RE 同一口径（那一处是「一动作一镜」，
 * 这一处是「动作镜压短」），两处必须一起改，否则一个拆一个压会互相打架。
 * 日常动作（拉、递、咽口水、转头、坐下）不在其中。
 */
const FAST_ACTION_RE = /(刺|劈|砍|斩|横扫|横架|格挡|架住|相抵|撞|踢|踹|拳|掌|肘|膝|抓|摔|闪身|侧身|避|让过|抢进|扑|跃|翻|旋身|出鞘|拔剑|拔刀|挥刀|挥剑|对撞|震退|击飞|突进|抢攻|连击|过招|交手|追|逃|奔|冲|闯|甩开|挣脱)/

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 动作镜的默认时长上限；明确慢镜时不设上限。 */
function pacingCap(shot: ShotPlanShot, largeSpell: boolean): number {
  // 连续动作合并出来的镜头，内部已经用时间帧交代了起手/接触/受力；
  // 再按单节拍的 3.5 秒压回去，等于把刚合起来的镜头又拆碎。
  if (shot.flags.includes('action_continuity_merge')) {
    return shot.camera.shotSize === 'wide' ? 7 : 6.5
  }
  // 反应与细节插入始终短：法术再大，反应镜也不该停 5 秒。
  if (shot.function === 'insert' || shot.function === 'reaction') return 3
  if (shot.camera.shotSize === 'close_up') return 3
  if (largeSpell) return 5
  if (shot.function === 'establishing' || shot.camera.shotSize === 'wide') return 4.5
  return 3.5
}

/**
 * 判断一个镜头是否属于“纯动作镜”：镜头里的 Beat 全是动作，没有对白。
 * 对白、独白、旁白镜不参与快切，否则会把台词剪碎。
 */
function actionBeatCounts(shot: ShotPlanShot, beatById: Map<string, { kind: string }>) {
  const beats = shot.beatIds.map(id => beatById.get(id)).filter(Boolean) as Array<{ kind: string }>
  return {
    total: beats.length,
    action: beats.filter(beat => beat.kind === 'action').length,
    dialogue: beats.filter(beat => beat.kind === 'dialogue').length,
  }
}

/** 这一镜是否属于需要快节奏的交手/追逐：看节拍文本与调度文本。 */
function isFastActionShot(shot: ShotPlanShot, beatById: Map<string, { kind: string; text?: string }>): boolean {
  const beatText = shot.beatIds
    .map(id => text(beatById.get(id)?.text))
    .join(' ')
  const shotText = [beatText, text(shot.blockingStart), text(shot.blockingEnd), text(shot.reason)].join(' ')
  return FAST_ACTION_RE.test(shotText)
}

function largeSpellShotIds(director?: DirectorPlanView | null): Set<string> {
  const plan = (director?.document?.plan || {}) as Record<string, any>
  const chains = normalizeDirectorActionChains(plan.actionChains)
  return new Set(chains
    .filter(chain => chain.kind === 'spell' && chain.scale === 'large')
    .flatMap(chain => chain.coverage.map(item => item.shotRef))
    .filter(Boolean))
}

export function applyActionPacing(
  shotPlan: ShotPlan,
  sheet: BeatSheet,
  director?: DirectorPlanView | null,
): ActionPacingResult {
  const beatById = new Map(sheet.beats.map(beat => [beat.beatId, beat]))
  const spellShots = largeSpellShotIds(director)
  const keyShotText = new Map<string, string>()
  for (const raw of array((director?.document?.plan as Record<string, any> | undefined)?.keyShots)) {
    if (!raw || typeof raw !== 'object') continue
    const id = text((raw as any).directorShotId || (raw as any).shotId)
    if (!id) continue
    keyShotText.set(id, JSON.stringify(raw))
  }

  let clamped = 0
  const issues: ActionPacingIssue[] = []
  for (const scene of shotPlan.scenes) {
    scene.shots.forEach((shot, index) => {
      const counts = actionBeatCounts(shot, beatById)
      if (!counts.total || counts.action === 0 || counts.dialogue > 0) return
      // 场首建立镜承担空间与气氛，不能按交手节奏压短；后续动作镜才快切。
      if (shot.flags.includes('scene_opening')) return
      if (!Number.isFinite(shot.durationIntent) || shot.durationIntent <= 0) return
      // 只有交手/追逐才快切。日常动作（拉衣袖、咽口水、坐下）按内容时长走，不压。
      if (!isFastActionShot(shot, beatById)) return
      const slow = SLOW_RE.test([
        shot.reason,
        shot.coverageReason || '',
        shot.sourceExcerpt || '',
        ...(shot.directorShotIds || []).map(id => keyShotText.get(id) || ''),
      ].join(' '))
      if (slow) return
      const largeSpell = (shot.directorShotIds || []).some(id => spellShots.has(id))
      const cap = pacingCap(shot, largeSpell)
      if (shot.durationIntent <= cap + 0.05) return
      shot.durationIntent = cap
      shot.flags = [...new Set([...shot.flags, 'action_fast_pace'])]
      // 快切必须带切点理由：P1-G10 与后续切片都要求动作镜的切点是可解释的。
      if (index > 0 && !shot.requiredCutStart) {
        shot.requiredCutStart = true
        shot.requiredCutReason = shot.requiredCutReason
          || `动作快切：${counts.action} 个动作 Beat 保持交手节奏`
      }
      clamped += 1
    })
    const actionShots = scene.shots.filter(shot => {
      const counts = actionBeatCounts(shot, beatById)
      return counts.total > 0 && counts.action > 0 && counts.dialogue === 0
        && isFastActionShot(shot, beatById)
    })
    if (actionShots.length >= 3) {
      const total = actionShots.reduce((sum, shot) => sum + (Number(shot.durationIntent) || 0), 0)
      // 按“动作节拍”而不是“镜头”算均长：连续动作合并后一镜承载多个节拍，
      // 用镜头数做分母会把合并误判成节奏变慢。
      const beats = actionShots.reduce((sum, shot) => sum + Math.max(1, shot.beatIds.length), 0)
      const average = total / Math.max(1, beats)
      if (average > 4.3) {
        issues.push({
          ruleId: 'P1-ACTION-PACE',
          severity: 'warning',
          shotIds: actionShots.map(shot => shot.shotId),
          message: `${scene.label} 动作节拍均长 ${average.toFixed(1)}s，默认快节奏仍偏慢`,
          evidence: actionShots.map(shot => `${shot.shotId}=${shot.durationIntent}s/${shot.beatIds.length}拍`).join('；'),
          action: '未明确慢镜/升格时，把交手拆成更多接触、受力与反应镜；只有强调镜保留长镜',
        })
      }
    }
  }
  if (clamped) recalculatePlanDurations(shotPlan)
  return { clamped, issues }
}
