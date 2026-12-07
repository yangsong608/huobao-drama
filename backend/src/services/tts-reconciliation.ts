import { and, eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'

export function assertTtsSubmissionResolved(submissionKey: string) {
  const rows = db.select().from(schema.sysTask).where(and(eq(schema.sysTask.type, 'audio'),
    eq(schema.sysTask.stage, 'tts.submission_unknown'))).all()
  const blocked = rows.find(row => JSON.parse(row.params || '{}').submissionKey === submissionKey)
  if (blocked) throw new Error(`语音提交结果待核对，请先核对任务 #${blocked.id}，禁止重复发送`)
}

export function reconcileTtsSubmission(id: number, expectedUpdatedAt: string, note: string) {
  if (!Number.isSafeInteger(id) || id <= 0 || typeof note !== 'string' || note.trim().length < 5 || note.length > 2000) {
    throw new Error('需要合法任务ID及5至2000字核对依据')
  }
  return db.transaction(tx => {
    const task = tx.select().from(schema.sysTask).where(eq(schema.sysTask.id, id)).get()
    if (!task || task.type !== 'audio' || task.stage !== 'tts.submission_unknown'
      || task.updatedAt !== expectedUpdatedAt) throw new Error('待核对任务已变化，请刷新后重试')
    const params = JSON.parse(task.params || '{}')
    const ts = now()
    return tx.update(schema.sysTask).set({ stage: 'tts.reconciled',
      params: JSON.stringify({ ...params, reconciliation: { decision: 'allow_explicit_retry', note: note.trim(), at: ts } }),
      updatedAt: ts }).where(eq(schema.sysTask.id, id)).returning().get()!
  }, { behavior: 'immediate' })
}

export function markInterruptedTtsRequests() {
  const ts = now()
  return db.update(schema.sysTask).set({ stage: 'tts.submission_unknown', status: 'failed',
    errorMsg: '服务重启，语音请求结果待核对，禁止自动重发', updatedAt: ts, completedAt: ts })
    .where(and(eq(schema.sysTask.type, 'audio'), eq(schema.sysTask.stage, 'tts.request'),
      inArray(schema.sysTask.status, ['processing']))).run().changes
}
