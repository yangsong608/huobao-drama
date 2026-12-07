/**
 * T14 语义审计缺口决策：不恢复旧批量语义审计引擎，保留显式警告并使用人工语义复核补偿。
 * 这不是“语义审计通过”；确定性门禁与人工复核都不能伪装成引擎结论。
 */
export const SEMANTIC_AUDIT_POLICY = {
  decision: 'accepted_warning',
  warningCode: 'semantic_audit_unavailable',
  warningLabel: '跨镜语义复核未完成',
  reason: '旧批量语义审计无输出消费者，已退役；恢复引擎成本高且会再次产生不可见 token 消耗。',
  compensatingControl: 'T02/T05.2/T04/T06 确定性合同 + T11 人工语义复核清单',
  releaseCondition: '发布/真实成片前必须完成 T11 语义复核；缺证据只能标未验证，不得关闭质量任务。',
} as const

export const SEMANTIC_AUDIT_REVIEW_CHECKLIST = [
  '逐镜核对人物身份、关系变化与知情范围，不只看 sourceRefs 是否存在。',
  '核对关键动作/比分/胜负的因果顺序与可剪端点。',
  '核对同场空间、轴线、眼线、正反打/OTS 与反应镜头。',
  '核对声音 cue、room tone、BGM/静默与对白的语义一致性。',
  '记录问题时间码、证据帧/音频、是否可剪和修复动作；缺真实素材则标未验证。',
] as const