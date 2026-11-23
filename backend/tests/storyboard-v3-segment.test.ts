import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { and, eq, isNull } from 'drizzle-orm'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-v3-segment-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { buildBeatSheet } = await import('../src/services/beat-shot-plan.ts')
const { buildPlanDocument, scriptFingerprint } = await import('../src/services/storyboard-plan-document.ts')
const { applyPlanDocument } = await import('../src/services/storyboard-plan-apply.ts')
const { finalizeScopedSegmentSplit } = await import('../src/services/storyboard-segment-split.ts')

const ts = '2026-11-22T00:00:00.000Z'
const script = `## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。`

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

function cloneShot(shot: any, sceneId: number, shotId: string) {
  return { ...shot, shotId, sceneId, sceneLabel: 'S01' }
}

test('V3 单段落镜只替换目标场次并保留其他场次', async () => {
  const drama = db.insert(schema.dramas).values({ title: '单段落镜', createdAt: ts, updatedAt: ts }).returning().get()
  db.insert(schema.characters).values([
    { dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts },
    { dramaId: drama.id, name: '小满', createdAt: ts, updatedAt: ts },
  ]).run()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id,
    episodeNumber: 1,
    title: '第一集',
    content: script,
    scriptContent: script,
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const sceneA = db.insert(schema.scenes).values({
    dramaId: drama.id,
    location: '面馆A',
    time: '夜',
    prompt: '面馆A',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const sceneB = db.insert(schema.scenes).values({
    dramaId: drama.id,
    location: '面馆B',
    time: '夜',
    prompt: '面馆B',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const directorPlan = {
    id: 88,
    version: 1,
    plan_hash: 'd1-segment',
    document: {
      plan: {
        scenes: [{ sceneKey: 'S01', cast: ['阿青', '小满'], beatIds: ['beat-S01-1-1', 'beat-S01-1-2'] }],
        keyShots: [{
          directorShotId: 'D1-SH01',
          sceneKey: 'S01',
          beatIds: ['beat-S01-1-1'],
          purpose: '建立空间',
          coverage: 'establishing wide',
          blocking: '阿青在画面左、小满在画面右，轴线A',
          sourceRefs: [{ text: '这碗面' }],
        }],
      },
    },
  } as any
  const sheet = buildBeatSheet({ script, characters: [{ name: '阿青' }, { name: '小满' }] })
  const document = buildPlanDocument(sheet, { directorPlan, requireDirectorPlan: true })
  // 此用例只验证分段落镜，不创建 director 表里的持久化计划；保留 synthetic mappings，但不伪造 D1 lineage。
  delete document.source.directorPlanId
  delete document.source.directorPlanVersion
  delete document.source.directorPlanHash
  document.source.episodeId = episode.id
  document.source.dramaId = drama.id
  document.source.scriptHash = scriptFingerprint(script)
  const baseShot = document.layers.shotPlan.shots[0]
  const shotA = cloneShot(baseShot, sceneA.id, 'P1-A')
  const shotB = cloneShot(baseShot, sceneB.id, 'P1-B')
  document.layers.shotPlan.shots = [shotA, shotB]
  const baseEditorial = document.layers.editorialPlan!.shots[0]
  document.layers.editorialPlan!.shots = [
    { ...baseEditorial, shotId: shotA.shotId, sceneId: sceneA.id },
    { ...baseEditorial, shotId: shotB.shotId, sceneId: sceneB.id },
  ]
  document.layers.directorMappings = [{
    directorShotId: 'D1-SH01',
    shotId: shotA.shotId,
    sceneKey: 'S01',
    purpose: '建立空间',
    reason: '同场且 1 个 Beat 交集',
    fallback: false,
  }]
  const plan = db.insert(schema.storyboardV2Plans).values({
    episodeId: episode.id,
    dramaId: drama.id,
    planKind: 'v3',
    version: 1,
    status: 'confirmed',
    planJson: JSON.stringify(document),
    issuesJson: '[]',
    confirmedAt: ts,
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const oldA = db.insert(schema.storyboards).values({
    episodeId: episode.id,
    sceneId: sceneA.id,
    storyboardNumber: 1,
    title: '旧A',
    duration: 6,
    status: 'pending',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const oldB = db.insert(schema.storyboards).values({
    episodeId: episode.id,
    sceneId: sceneB.id,
    storyboardNumber: 2,
    title: '旧B',
    duration: 6,
    status: 'pending',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()

  const applied = applyPlanDocument(plan.id, {
    replace: false,
    scopeSceneIds: [sceneA.id],
    numberBase: 2000,
  })
  assert.equal(applied.created, 1)
  assert.equal(applied.deleted, 0)
  const staging = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, applied.storyboardIds[0])).get()!
  assert.equal(staging.sceneId, sceneA.id)
  assert.equal(staging.status, 'staging')
  assert.equal(staging.planId, plan.id)
  assert.deepEqual(JSON.parse(staging.directorShotIdsJson || '[]'), ['D1-SH01'])
  assert.ok(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, oldB.id)).get())

  const job = db.insert(schema.storyboardPipelineJobs).values({
    episodeId: episode.id,
    dramaId: drama.id,
    status: 'running',
    stage: 'repair',
    chainKey: 'v3-five-layer',
    chainVersion: '1',
    message: 'test',
    totalShots: 1,
    soundStatus: 'none',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  db.insert(schema.storyboardSkeletons).values({
    jobId: job.id,
    episodeId: episode.id,
    dramaId: drama.id,
    storyboardNumber: 2000,
    sceneId: sceneA.id,
    title: 'P1-A',
    actionSummary: '建立空间',
    sourceExcerpt: '这碗面',
    status: 'validated',
    storyboardId: applied.storyboardIds[0],
    createdAt: ts,
    updatedAt: ts,
  }).run()
  const merged = finalizeScopedSegmentSplit(episode.id, job.id, {
    segmentKey: 'S01',
    shotNumberBase: 2000,
    oldStoryboardIds: [oldA.id],
    oldStoryboardNumbers: [1],
    previousStoryboardNumber: 0,
  })
  assert.equal(merged.new_shots, 1)
  assert.equal(merged.total_shots, 2)
  const rows = db.select().from(schema.storyboards)
    .where(and(eq(schema.storyboards.episodeId, episode.id), isNull(schema.storyboards.deletedAt)))
    .all()
    .sort((left, right) => left.storyboardNumber - right.storyboardNumber)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].sceneId, sceneA.id)
  assert.equal(rows[0].status, 'pending')
  assert.equal(rows[1].id, oldB.id)
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, oldA.id)).get(), undefined)
})
