import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-director-apply-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { buildBeatSheet } = await import('../src/services/beat-shot-plan.ts')
const { buildPlanDocument, scriptFingerprint } = await import('../src/services/storyboard-plan-document.ts')
const { applyPlanDocument } = await import('../src/services/storyboard-plan-apply.ts')
const { createV3ProductionJob } = await import('../src/services/storyboard-v3-production.ts')

const ts = '2026-11-21T00:00:00.000Z'
const script = `## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。`

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

test('落镜把 D1 关键镜头映射写入 storyboards', async () => {
  const drama = db.insert(schema.dramas).values({ title: '落镜映射', createdAt: ts, updatedAt: ts }).returning().get()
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

  const sheet = buildBeatSheet({ script, characters: [{ name: '阿青' }, { name: '小满' }] })
  const directorPlan = {
    id: 77,
    version: 2,
    plan_hash: 'd1-hash',
    document: {
      plan: {
        scenes: [{ sceneKey: 'S01', beatIds: ['beat-S01-1-1', 'beat-S01-1-2'] }],
        keyShots: [{
          directorShotId: 'D1-SH01',
          sceneKey: 'S01',
          beatIds: ['beat-S01-1-1'],
          purpose: '建立空间',
          coverage: { shotSize: 'wide', angle: 'eye_level', movement: 'static' },
          sourceRefs: [{ text: '这碗面' }],
        }],
      },
    },
  } as any
  const document = buildPlanDocument(sheet, { directorPlan, requireDirectorPlan: true })
  // 本用例只验证导演镜头 ID 落到 storyboard；合成 D1 不对应持久化审批记录。
  delete document.source.directorPlanId
  delete document.source.directorPlanVersion
  delete document.source.directorPlanHash
  document.source.episodeId = episode.id
  document.source.dramaId = drama.id
  document.source.scriptHash = scriptFingerprint(script)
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

  const result = applyPlanDocument(plan.id, { replace: true })
  assert.ok(result.created > 0)
  const rows = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episode.id))
    .all()
  const mapped = rows.filter(row => row.directorShotIdsJson)
  assert.equal(mapped.length, 1)
  assert.deepEqual(JSON.parse(mapped[0].directorShotIdsJson || '[]'), ['D1-SH01'])
  assert.equal(mapped[0].planId, plan.id)

  await assert.rejects(
    () => createV3ProductionJob({ episodeId: episode.id, dramaId: drama.id, message: 'test' }),
    /D1/,
  )
})

test('合法越轴从D1经V3落库后进入真实批量提示词请求', async (t) => {
  const drama = db.insert(schema.dramas).values({ title: '越轴合同贯通', createdAt: ts, updatedAt: ts }).returning().get()
  const episode = db.insert(schema.episodes).values({ dramaId: drama.id, episodeNumber: 1, title: '越轴集', content: script, scriptContent: script, createdAt: ts, updatedAt: ts }).returning().get()
  const sheet = buildBeatSheet({ script, characters: [{ name: '阿青' }, { name: '小满' }] })
  const document = buildPlanDocument(sheet, { p1: { shotTargetSeconds: 8 }, p2: { singleBeatMaxShare: 1, minAverageDuration: 0 }, directorPlan: {
    id: 78, version: 1, plan_hash: 'fixture-cross', document: { plan: { scenes: [{ sceneKey: 'S01' }], keyShots: [{
      directorShotId: 'D1-CROSS', sceneKey: 'S01', beatIds: [sheet.beats[0].beatId], coverage: { schemaVersion: 1, steps: [
        { text: '建立', shotSize: 'wide', screenLeft: '阿青', screenRight: '小满', axisSide: 'A' },
        { text: '跨轴后建立', shotSize: 'medium', screenLeft: '小满', screenRight: '阿青', axisSide: 'B', axisCrossingReason: '摄影机连续运动建立新轴' },
      ] },
    }] } },
  } as any })
  assert.equal(document.gates.combined.passed, true, JSON.stringify(document.gates))
  // 合成D1不伪造审批记录；本例验证批准后合同的下游传播，审批另有独立测试。
  delete document.source.directorPlanId
  delete document.source.directorPlanVersion
  delete document.source.directorPlanHash
  Object.assign(document.source, { episodeId: episode.id, dramaId: drama.id, scriptHash: scriptFingerprint(script) })
  const plan = db.insert(schema.storyboardV2Plans).values({ episodeId: episode.id, dramaId: drama.id, planKind: 'v3', version: 1, status: 'confirmed', planJson: JSON.stringify(document), issuesJson: '[]', confirmedAt: ts, createdAt: ts, updatedAt: ts }).returning().get()
  const applied = applyPlanDocument(plan.id)
  const rows = db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, episode.id)).all()
  const crossing = rows.find(row => row.axisSide === 'B')!
  assert.ok(crossing)
  assert.match(crossing.screenLeft || '', /小满/)
  assert.match(crossing.screenRight || '', /阿青/)
  assert.equal(applied.storyboardIds.includes(crossing.id), true)
  const { mastra } = await import('../src/mastra/index.ts')
  const { startVideoPromptBatch, getVideoPromptBatchStatus } = await import('../src/services/video-prompts.ts')
  const requests: string[] = []
  t.mock.method(mastra, 'getAgent', () => ({ generate: async (messages: Array<{content: string}>) => {
    requests.push(messages[0].content)
    db.update(schema.storyboards).set({ videoPrompt: '隔离Agent边界响应' }).where(eq(schema.storyboards.id, crossing.id)).run()
  } }))
  await startVideoPromptBatch(episode.id, drama.id, {}, [crossing.id])
  const deadline = Date.now() + 5000
  while (getVideoPromptBatchStatus(episode.id)?.status === 'running' && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(getVideoPromptBatchStatus(episode.id)?.completed, 1)
  assert.equal(requests.length, 1)
  assert.match(requests[0], /屏幕左：小满/)
  assert.match(requests[0], /屏幕右：阿青/)
  assert.match(requests[0], /轴线：B/)
})
