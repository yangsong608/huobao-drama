import type { DirectorPlanView } from './director-plan.js'
import { formatEpisodeIntent } from './director-plan-intent.js'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

/** 剧本改写 Agent 的 D0 硬约束块；只给叙事/覆盖要求，不给镜头语言。 */
export function renderDirectorPlanForScript(d0: DirectorPlanView): string {
  const plan = d0.document.plan || {}
  const scenes = array(plan.scenes).map((raw, index) => {
    const scene = raw && typeof raw === 'object' ? raw : {}
    const fields = [
      text(scene.sceneKey) || `S${String(index + 1).padStart(2, '0')}`,
      [text(scene.location), text(scene.time)].filter(Boolean).join(' · '),
      `cast=${array(scene.cast).map(text).filter(Boolean).join('、') || '无'}`,
      `goal=${text(scene.goal) || '未写'}`,
      `obstacle=${text(scene.obstacle) || '未写'}`,
      `turn=${text(scene.turn) || '未写'}`,
      `result=${text(scene.result) || '未写'}`,
    ]
    return `- ${fields.join('｜')}`
  }).join('\n')
  const keyBeats = array(plan.keyBeats).map((raw, index) => {
    const beat = raw && typeof raw === 'object' ? raw : { text: String(raw || '') }
    return `- ${text(beat.beatId || beat.id) || `B${index + 1}`}｜${text(beat.text || beat.summary) || '未写'}`
  }).join('\n')
  const keyShots = array(plan.keyShots).map((raw, index) => {
    const shot = raw && typeof raw === 'object' ? raw : {}
    return `- ${text(shot.directorShotId || shot.shotId) || `SH${index + 1}`}｜${text(shot.sceneKey) || '未定'}｜${text(shot.purpose) || '未写'}`
  }).join('\n')
  const derivations = array(plan.derivations).map(raw => {
    const item = raw && typeof raw === 'object' ? raw : {}
    const refs = array(item.sourceRefs).map(ref => {
      const refRecord = ref && typeof ref === 'object' ? ref : { text: String(ref || '') }
      return text(refRecord.text) || [refRecord.start, refRecord.end].filter(value => Number.isInteger(value)).join('-')
    }).filter(Boolean).join('；')
    const target = item.target && typeof item.target === 'object'
      ? [text(item.target.sceneKey), text(item.target.beatId), text(item.target.directorShotId)].filter(Boolean).join('/')
      : ''
    return `- ${text(item.result) || '未写改写结果'}｜理由=${text(item.reason) || '未写'}｜源=${refs || '未写'}${target ? `｜目标=${target}` : ''}`
  }).join('\n')
  return [
    '## 已批准 D0 剧本导演预演（最高约束，必须遵守）',
    `- 计划：${d0.id} v${d0.version}；hash=${d0.plan_hash}`,
    `- 本集意图：${formatEpisodeIntent(plan.episodeIntent) || '未写'}`,
    `- 本集结构：${text(plan.episodeStructure) || '未写'}`,
    '',
    '场次与叙事目标：',
    scenes || '- 未提供',
    '',
    '关键 Beat（必须在剧本中落地）：',
    keyBeats || '- 未提供',
    '',
    '关键导演镜头（剧本必须提供动作/台词/道具/空间前置条件，但不能写景别/机位/运镜）：',
    keyShots || '- 未提供',
    '',
    '已批准的改写依据（保持源→改写→理由；不得把改写伪装成原文）：',
    derivations || '- 未提供',
    '',
    '硬要求：覆盖每个 D0 场次和关键 Beat；保留源材料因果链/人物关系/结局走向；不新增无来源角色、地点、道具；不写镜头语言、时间帧或视频提示词。',
  ].join('\n')
}