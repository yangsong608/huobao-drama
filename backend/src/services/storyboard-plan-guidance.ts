/** V3 分镜计划只读准则。运行时不可由设置页改写，也不读取旧 V2 预设。 */

export interface PlanReviewChecklistItem {
  key: string
  label: string
  prompt: string
  enabled: boolean
}

export interface PlanReviewChecklist {
  items: PlanReviewChecklistItem[]
  enabled: string[]
}

const ITEMS: Omit<PlanReviewChecklistItem, 'enabled'>[] = [
  {
    key: 'scene_grounding',
    label: '场次依据',
    prompt: '每个计划镜是否可返回同一版剧本、场次、原文范围和逐句对白？',
  },
  {
    key: 'single_camera',
    label: '单镜单位',
    prompt: '是否满足一个分镜 = 一个机位 + 一个主体 + 一段连续动作，没有把切镜藏进单镜描述？',
  },
  {
    key: 'specialist_final',
    label: '专业定稿',
    prompt: '计划是否只包含获批段落候选派工后的唯一逐镜武打、特效定稿，并写清动作与效果先后？',
  },
  {
    key: 'sound_pair',
    label: '同版声音',
    prompt: '声音计划是否引用同一剧本版本和同一组 planShotId，并与分镜计划作为一对提交合审？',
  },
  {
    key: 'duration_capability',
    label: '时长能力',
    prompt: '计划镜时长是否由生成模型能力与获批生成配置决定，而不是由旧拆分方案决定？',
  },
  {
    key: 'dialogue_identity',
    label: '对白身份',
    prompt: '每句对白是否有稳定 dialogueId、明确说话人、画内外与可容纳时间窗？',
  },
  {
    key: 'continuity',
    label: '连戏',
    prompt: '画内外、轴线、视点、持物和动作起止是否可与上下镜连续核对？',
  },
  {
    key: 'approval_version',
    label: '版本门禁',
    prompt: '是否只消费当前获批计划对，未混入过期审核、请求体旧提示或晚到专业附件？',
  },
]

export function getPlanReviewChecklist(): PlanReviewChecklist {
  const enabled = ITEMS.map(item => item.key)
  return {
    enabled: [...enabled],
    items: ITEMS.map(item => ({ ...item, enabled: true })),
  }
}

export function getPlanGuidanceSnapshot() {
  return {
    schema_version: 3,
    plan_engine: 'v3' as const,
    production_enabled: false,
    active_preset_key: null,
    presets: [],
    review_checklist: getPlanReviewChecklist(),
    notice: 'V3 计划准则为只读常量；旧覆盖预设、验收清单写入和引擎切换均不再参与生产。',
  }
}
