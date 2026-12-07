/**
 * 生成前自动准备：同步镜头合同 + 复用/补跑 L2 视觉预检，再返回门禁结果。
 *
 * 只做用户生成动作必须的准备，不修改剧本/提示词/台词：
 * - 合同从已落库的 video_prompt 确定性解析；
 * - 视觉预检仅在缺失或过期时运行，新鲜报告直接复用；
 * - 预检失败不会伪造 pass，门禁仍会暴露缺失/过期。
 */
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { syncStoryboardContractSync } from './storyboard-contract.js'
import {
  getPreflightState,
  runVisualPreflight,
  type VisualPreflightOptions,
} from './storyboard-visual-preflight.js'
import {
  evaluateStoryboardGenerationGate,
  type GenerationGateResult,
} from './storyboard-generation-gate.js'

export interface GenerationPrepareAction {
  code: 'contract_sync' | 'visual_preflight'
  status: 'done' | 'reused' | 'skipped' | 'failed'
  message: string
}

export interface GenerationPrepareResult {
  storyboard_id: number
  episode_id: number
  ready: boolean
  contract_version: number
  actions: GenerationPrepareAction[]
  preflight: {
    report_id: number
    verdict: 'pass' | 'warn' | 'block'
    stale: boolean
    reused: boolean
  } | null
  gate: GenerationGateResult
}

export interface GenerationPrepareOptions extends VisualPreflightOptions {
  /** false 时只同步合同并复用已有预检；缺报告会保持 preflight_missing。 */
  runVisualPreflight?: boolean
}

const pendingPreparations = new Map<number, Promise<GenerationPrepareResult>>()

export function prepareStoryboardForGeneration(
  storyboardId: number,
  opts: GenerationPrepareOptions = {},
): Promise<GenerationPrepareResult> {
  const pending = pendingPreparations.get(storyboardId)
  if (pending) return pending
  const task = prepareStoryboard(storyboardId, opts).finally(() => {
    if (pendingPreparations.get(storyboardId) === task) pendingPreparations.delete(storyboardId)
  })
  pendingPreparations.set(storyboardId, task)
  return task
}

async function prepareStoryboard(
  storyboardId: number,
  opts: GenerationPrepareOptions = {},
): Promise<GenerationPrepareResult> {
  const [storyboard] = await db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.id, storyboardId), isNull(schema.storyboards.deletedAt)))
  if (!storyboard) throw new Error('分镜不存在')
  const episodeId = storyboard.episodeId
  const actions: GenerationPrepareAction[] = []

  try {
    syncStoryboardContractSync(storyboardId)
    const [fresh] = await db.select({ contractVersion: schema.storyboards.contractVersion })
      .from(schema.storyboards)
      .where(eq(schema.storyboards.id, storyboardId))
    actions.push({
      code: 'contract_sync',
      status: 'done',
      message: fresh?.contractVersion
        ? '镜头合同已同步'
        : '镜头合同仍不完整：提示词缺少画面调度/负面约束/时间帧/动作端点',
    })
  } catch (error: any) {
    actions.push({
      code: 'contract_sync',
      status: 'failed',
      message: `镜头合同同步失败：${error?.message || String(error)}`,
    })
  }

  const state = await getPreflightState(storyboardId)
  let report = state.report
  let reused = Boolean(report && !state.stale)
  const initialGate = await evaluateStoryboardGenerationGate(episodeId, storyboardId)
  const requiredScene = storyboard.sceneId
    ? null
    : String(storyboard.location || '').trim()
  if (requiredScene) {
    initialGate.allowed = false
    initialGate.blockers.push({ code: 'scene_binding_missing', severity: 'error', message: `该镜头尚未绑定项目场景「${requiredScene}」，请先在场景资产中建立唯一匹配后再预检/生成。` })
  }
  const needsRepair = initialGate.blockers.length > 0
  let failureMessage = ''
  if (reused && report) {
    actions.push({
      code: 'visual_preflight',
      status: 'reused',
      message: `复用最新视觉预检（${report.verdict}）`,
    })
  } else if (opts.runVisualPreflight === false || needsRepair) {
    actions.push({
      code: 'visual_preflight',
      status: 'skipped',
      message: needsRepair ? '请先修复台词、合同或计划问题，再运行视觉预检' : '本次未允许运行视觉预检',
    })
  } else {
    try {
      report = await runVisualPreflight(storyboardId, opts)
      reused = false
      actions.push({
        code: 'visual_preflight',
        status: 'done',
        message: `视觉预检完成（${report.verdict}）`,
      })
    } catch (error: any) {
      failureMessage = `视觉预检失败：${error?.message || String(error)}`
      actions.push({
        code: 'visual_preflight',
        status: 'failed',
        message: failureMessage,
      })
    }
  }

  const [latest] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
  const gate = await evaluateStoryboardGenerationGate(episodeId, storyboardId)
  if (!latest?.sceneId && requiredScene) {
    gate.allowed = false
    if (!gate.blockers.some(item => item.code === 'scene_binding_missing')) {
      gate.blockers.push({ code: 'scene_binding_missing', severity: 'error', message: `该镜头尚未绑定项目场景「${requiredScene}」，请先在场景资产中建立唯一匹配后再预检/生成。` })
    }
  }
  if (failureMessage) {
    gate.warnings = gate.warnings.filter(item => !['preflight_missing', 'preflight_stale'].includes(item.code))
    gate.warnings.push({ code: 'visual_preflight_failed', severity: 'warning', message: failureMessage })
  }
  const finalState = await getPreflightState(storyboardId)
  return {
    storyboard_id: storyboardId,
    episode_id: episodeId,
    ready: gate.allowed,
    contract_version: latest?.contractVersion || 0,
    actions,
    preflight: report
      ? { report_id: report.id, verdict: report.verdict, stale: finalState.stale, reused }
      : null,
    gate,
  }
}
