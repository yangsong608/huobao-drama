import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'

export function reconcileVideoSubmission(id: number, raw: unknown) {
  const input = z.object({ expectedUpdatedAt: z.string(), note: z.string().trim().min(5).max(2000),
    command: z.enum(['attach-task', 'confirmed-not-submitted']), upstreamTaskId: z.string().trim().min(1).max(300).optional() }).strict().parse(raw)
  return db.transaction(tx => {
    const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, id)).get()
    if (!task || task.type !== 'video') throw new Error('视频任务不存在')
    if (task.updatedAt !== input.expectedUpdatedAt || task.errorCode !== 'submission_unknown') throw new Error('任务已变化或不属于未知提交，请刷新')
    if (input.command === 'attach-task' && !input.upstreamTaskId) throw new Error('请填写已核实的供应商任务编号')
    const at = new Date().toISOString()
    tx.insert(schema.appSettings).values({ key: `video.reconciliation.${id}.${at}`, value: JSON.stringify({ ...input, taskId: id, provider: task.provider, model: task.model, at }), updatedAt: at }).run()
    tx.update(schema.sysTask).set({ taskId: input.command === 'attach-task' ? input.upstreamTaskId! : task.taskId,
      stage: input.command === 'attach-task' ? 'reconciled_pending_recovery' : 'reconciled_not_submitted',
      errorCode: input.command === 'attach-task' ? 'delivery_failed' : 'submission_reconciled',
      status: 'failed', errorMsg: input.command === 'attach-task' ? '已关联原供应商任务，可恢复原任务' : '已确认未提交，可显式创建新任务', updatedAt: at })
      .where(and(eq(schema.sysTask.id, id), eq(schema.sysTask.updatedAt, input.expectedUpdatedAt))).run()
    return { id, updatedAt: at }
  }, { behavior: 'immediate' })
}
