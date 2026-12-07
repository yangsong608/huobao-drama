export function crewEventLabel(event) {
  const payload = JSON.parse(event.payloadJson)
  if (event.kind === 'cost_settlement') return `费用已核对：${payload.actualMinor} 分 ${payload.currency}`
  if (event.kind === 'cost_correction') return `费用已更正：${payload.actualMinor} 分 ${payload.currency} · 原记录 #${payload.replacesEventId}`
  if (event.kind === 'automation_control') return payload.enabled ? '自动制作与返修已启动' : '自动推进已停止'
  if (event.kind === 'submission_reconciliation') return payload.decision === 'abandon_work' ? '人工核对后放弃工单，上游取消未确认' : '人工核对已记录，提交仍未知'
  if (event.kind === 'composition_received') return '构图结果已保存，待状态核对'
  if (event.kind === 'composition_review_received') return '构图文字审核已保存，待状态核对'
  if (event.kind === 'visual_review_received') return '画面审核结果已保存，待状态核对'
  if (event.kind === 'composition_missing') return `缺件：${payload.output.missing.join('、')}`
  if (event.kind === 'composition') return '构图已交付，等待媒体'
  if (event.kind === 'composition_rejected') return `文字退回：${payload.report.checks.filter(check => check.verdict === 'reject').map(check => check.field).join('、') || '请查看审核依据'}`
  if (event.kind === 'composition_review') return '文字通过，画面待检'
  if (event.kind === 'image_candidate') return `图片候选 #${payload.assetId}，待画面审核`
  if (event.kind === 'archived_image_candidate') return `图片候选 #${payload.assetId} 已归档，未进入当前工单`
  if (event.kind === 'visual_review') return `画面${({ pass: '通过', reject: '退回', insufficient: '证据不足' })[payload.report.verdict]}`
  if (event.kind === 'archived_visual_review') return '过期或取消画面审核已归档'
  if (event.kind === 'adoption') return `已采用候选 #${payload.assetId}`
  return ({ archived_composition: '过期或取消结果已归档', archived_composition_review: '过期或取消审核已归档' })[event.kind] || event.kind
}
