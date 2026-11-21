/**
 * 分镜动作检验 — 活链路用例（只读视图 / 互斥 / 中断 / 恢复 / 过期标记）。
 * 旧批量审计引擎已于决策二（2026-11-21）删除；创建与引擎用例随之下线，
 * 拆分完成不再自动触发检验（见 storyboard-split-jobs.test.ts 回归用例）。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'

const serviceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-audit-jobs-'))
process.env.SQLITE_PATH = path.join(serviceRoot, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = serviceRoot
process.env.STORAGE_PATH = path.join(serviceRoot, 'static')
process.env.WORKSPACE_PATH = path.join(serviceRoot, 'workspace')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db } = await import('../src/db/index.ts')
const schema = await import('../src/db/schema.ts')
const svc = await import('../src/services/storyboard-audit-jobs.ts')
const contextSvc = await import('../src/services/storyboard-audit-context.ts')

after(() => {
  try { (db as any).$client?.close() } catch {}
  fs.rmSync(serviceRoot, { recursive: true, force: true })
})

const TS = '2026-01-01T00:00:00.000Z'
const DRAMA_ID = 1
let episodeSeq = 0
let characterId = 0
let sceneId = 0

function seedAssets() {
  const character = db.insert(schema.characters).values({
    dramaId: DRAMA_ID,
    name: '甲',
    imageUrl: 'https://example.com/char.png',
    createdAt: TS,
    updatedAt: TS,
  }).returning().get()
  const scene = db.insert(schema.scenes).values({
    dramaId: DRAMA_ID,
    location: '房间A',
    time: '日',
    prompt: '房间A',
    imageUrl: 'https://example.com/scene.png',
    createdAt: TS,
    updatedAt: TS,
  }).returning().get()
  characterId = character.id
  sceneId = scene.id
}

function createEpisode(script = '剧本'): number {
  const row = db.insert(schema.episodes).values({
    dramaId: DRAMA_ID,
    episodeNumber: ++episodeSeq,
    title: `第${episodeSeq}集`,
    content: script,
    scriptContent: script,
    createdAt: TS,
    updatedAt: TS,
  }).returning().get()
  const episodeId = row.id
  db.insert(schema.episodeCharacters).values({ episodeId, characterId, createdAt: TS }).run()
  db.insert(schema.episodeScenes).values({ episodeId, sceneId, createdAt: TS }).run()
  return episodeId
}

function createShot(episodeId: number, number: number, overrides: Record<string, any> = {}) {
  return db.insert(schema.storyboards).values({
    episodeId,
    storyboardNumber: number,
    title: `镜头${number}`,
    sceneId,
    location: '房间A',
    shotType: '中景',
    angle: '平视',
    movement: '固定',
    description: `【镜头${number}】@甲站在原地。`,
    videoPrompt: `出场人物：@甲｜场景：@房间A\n0-3秒：@甲站在原地`,
    transition: 'cut',
    duration: 3,
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  }).returning().get()
}

function createEpisodeWithShots(count: number) {
  const episodeId = createEpisode('剧本')
  const shots = Array.from({ length: count }, (_, index) => createShot(episodeId, index + 1))
  return { episodeId, shots }
}

function pendingStatusMap(shots: Array<{ id: number }>) {
  const map: Record<string, unknown> = {}
  for (const shot of shots) {
    map[String(shot.id)] = {
      status: 'pending', ruleDone: false, semanticDone: false, ruleOnly: false,
      transition: false, errorCount: 0, warningCount: 0, infoCount: 0, updatedAt: TS,
    }
  }
  return map
}

function insertAuditJob(episodeId: number, overrides: Record<string, any> = {}) {
  const shots = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .all()
  return db.insert(schema.storyboardAuditJobs).values({
    episodeId,
    dramaId: DRAMA_ID,
    trigger: 'manual',
    status: 'preparing',
    totalShots: shots.length,
    shotStatusJson: JSON.stringify(pendingStatusMap(shots)),
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  }).returning().get()
}

function sysAuditTasks(episodeId: number) {
  return db.select().from(schema.sysTask)
    .where(eq(schema.sysTask.stage, 'storyboard_audit'))
    .all()
    .filter((row) => row.episodeId === episodeId)
}

test('启动恢复中断未完成任务、running 回到 pending 并失败对应任务中心记录', async () => {
  seedAssets()
  const a = createEpisodeWithShots(1)
  const b = createEpisodeWithShots(1)
  const first = insertAuditJob(a.episodeId, { status: 'auditing', phase: 'semantic' })
  const second = insertAuditJob(b.episodeId, { status: 'preparing', phase: 'wait_prompts' })

  const statuses = JSON.parse(first.shotStatusJson || '{}')
  statuses[String(a.shots[0].id)].status = 'running'
  db.update(schema.storyboardAuditJobs).set({ shotStatusJson: JSON.stringify(statuses) })
    .where(eq(schema.storyboardAuditJobs.id, first.id)).run()
  const taskA = db.insert(schema.sysTask).values({
    type: 'text', stage: 'storyboard_audit', episodeId: a.episodeId, dramaId: DRAMA_ID,
    status: 'processing', params: JSON.stringify({ audit_job_id: first.id }), createdAt: TS, updatedAt: TS,
  }).returning().get()
  const taskB = db.insert(schema.sysTask).values({
    type: 'text', stage: 'storyboard_audit', episodeId: b.episodeId, dramaId: DRAMA_ID,
    status: 'processing', params: JSON.stringify({ audit_job_id: second.id }), createdAt: TS, updatedAt: TS,
  }).returning().get()

  const recovered = await svc.recoverInterruptedStoryboardAuditJobs()
  assert.ok(recovered.jobs >= 2)

  const viewA = svc.getStoryboardAuditJob(first.id)!
  const viewB = svc.getStoryboardAuditJob(second.id)!
  assert.equal(viewA.status, 'interrupted')
  assert.equal(viewB.status, 'interrupted')
  assert.match(viewA.error_msg || '', /应用重启/)
  assert.equal(viewA.shot_status[String(a.shots[0].id)].status, 'pending')
  assert.equal(db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskA.id)).get()!.status, 'failed')
  assert.equal(db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskB.id)).get()!.status, 'failed')
})

test('重新拆分中断进行中的检验，running 回到 pending', async () => {
  seedAssets()
  const { episodeId, shots } = createEpisodeWithShots(2)
  const job = insertAuditJob(episodeId, { status: 'auditing', phase: 'semantic' })
  const statuses = JSON.parse(job.shotStatusJson || '{}')
  statuses[String(shots[0].id)].status = 'running'
  db.update(schema.storyboardAuditJobs).set({ shotStatusJson: JSON.stringify(statuses) })
    .where(eq(schema.storyboardAuditJobs.id, job.id)).run()
  const task = db.insert(schema.sysTask).values({
    type: 'text', stage: 'storyboard_audit', episodeId, dramaId: DRAMA_ID,
    status: 'processing', params: JSON.stringify({ audit_job_id: job.id }), createdAt: TS, updatedAt: TS,
  }).returning().get()

  const interrupted = await svc.interruptStoryboardAuditForEpisode(episodeId, '重新拆分，检验作废')
  assert.equal(interrupted, 1)
  const view = svc.getStoryboardAuditJob(job.id)!
  assert.equal(view.status, 'interrupted')
  assert.match(view.error_msg || '', /重新拆分/)
  assert.equal(view.shot_status[String(shots[0].id)].status, 'pending')
  assert.equal(db.select().from(schema.sysTask).where(eq(schema.sysTask.id, task.id)).get()!.status, 'failed')
})

test('互斥：活动状态的任务占用该集，终态释放', async () => {
  seedAssets()
  const { episodeId } = createEpisodeWithShots(1)
  const job = insertAuditJob(episodeId, { status: 'repairing', phase: 'repair' })

  assert.equal(await svc.hasActiveStoryboardAudit(episodeId), true)

  db.update(schema.storyboardAuditJobs).set({ status: 'done' })
    .where(eq(schema.storyboardAuditJobs.id, job.id)).run()
  assert.equal(await svc.hasActiveStoryboardAudit(episodeId), false)

  db.update(schema.storyboardAuditJobs).set({ status: 'interrupted' })
    .where(eq(schema.storyboardAuditJobs.id, job.id)).run()
  assert.equal(await svc.hasActiveStoryboardAudit(episodeId), false)
})

test('读取最近任务叠加过期标记，删除分镜移除状态，新增分镜显示待检查', async () => {
  seedAssets()
  const { episodeId, shots } = createEpisodeWithShots(3)
  const snapshot = contextSvc.loadAuditFingerprintSnapshot(episodeId)
  const job = insertAuditJob(episodeId, {
    status: 'done',
    fingerprintsJson: JSON.stringify({ shots: snapshot.shots, lines: snapshot.lines }),
  })

  const clean = svc.getLatestStoryboardAuditJob(episodeId)!
  assert.equal(clean.id, job.id)
  assert.equal(clean.stale, false)

  db.update(schema.storyboards).set({ description: '检验后手工修改' }).where(eq(schema.storyboards.id, shots[1].id)).run()
  db.update(schema.storyboards).set({ deletedAt: TS }).where(eq(schema.storyboards.id, shots[2].id)).run()
  const added = createShot(episodeId, 4)

  const stale = svc.getLatestStoryboardAuditJob(episodeId)!
  assert.equal(stale.id, clean.id)
  assert.equal(stale.stale, true)
  assert.equal(stale.shot_status[String(shots[0].id)].stale, false)
  assert.equal(stale.shot_status[String(shots[1].id)].stale, true)
  assert.equal(stale.shot_status[String(shots[2].id)], undefined)
  assert.equal(stale.shot_status[String(added.id)].status, 'pending')
})

test('旧引擎入口已删除：恢复扫描只处理活动状态，终态任务不受影响', async () => {
  seedAssets()
  const { episodeId } = createEpisodeWithShots(1)
  insertAuditJob(episodeId, { status: 'done' })

  const recovered = await svc.recoverInterruptedStoryboardAuditJobs()
  const view = svc.getStoryboardAuditJob(
    db.select().from(schema.storyboardAuditJobs)
      .where(eq(schema.storyboardAuditJobs.episodeId, episodeId))
      .all()[0].id,
  )!
  assert.equal(view.status, 'done')
  assert.equal(recovered.jobs >= 0, true)
  assert.equal(sysAuditTasks(episodeId).length, 0)
})
