export function imageTaskOutcome(task: any): { done: boolean; error: string } {
  if (task?.status === 'failed') return { done: true, error: String(task.errorMsg || task.error_msg || '图片生成失败，请查看任务记录') }
  return { done: task?.status === 'completed', error: '' }
}
