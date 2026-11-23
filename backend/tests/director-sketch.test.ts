import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-director-sketch-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { createDirectorPlan } = await import('../src/services/director-plan.ts')
const {
  buildDirectorSketchPrompt,
  createDirectorSketches,
  listDirectorSketches,
  approveDirectorSketch,
  rejectDirectorSketch,
  resolveDirectorSketchReferenceImages,
} = await import('../src/services/director-sketch.ts')

const ts = '2026-11-21T00:00:00.000Z'
const context = {
  skills: { ids: ['director-planner'], hash: 'skill-hash' },
  knowledge: { ids: ['director-treatment'], version: 'knowledge-hash' },
  assets: { hash: 'asset-hash', characters: 1, scenes: 1, props: 0 },
}

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function setup() {
  const drama = db.insert(schema.dramas).values({
    title: '草图项目', aspectRatio: '16:9', createdAt: ts, updatedAt: ts,
  }).returning().get()
  db.insert(schema.characters).values({ dramaId: drama.id, name: '阿青', imageUrl: 'static/characters/aqing.png', createdAt: ts, updatedAt: ts }).run()
  db.insert(schema.scenes).values({
    dramaId: drama.id, location: '面馆', time: '夜', prompt: '面馆',
    imageUrl: 'static/scenes/noodle.png', createdAt: ts, updatedAt: ts,
  }).run()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: '第一集',
    content: '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。',
    scriptContent: '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。',
    createdAt: ts, updatedAt: ts,
  }).returning().get()
  const sourceRefs = [{ text: '阿青把碗推到小满面前。' }]
  const plan = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'preproduction',
    sourceKind: 'raw_content',
    context,
    plan: {
      episodeIntent: '草图测试',
      episodeStructure: '测试',
      scenes: [{ sceneKey: 'S01', location: '面馆', time: '夜', cast: ['阿青'], goal: '测试', result: '测试', sourceRefs }],
      keyBeats: [{ beatId: 'B1', text: '推碗', sourceRefs }],
      keyShots: [
        { directorShotId: 'D0-SH01', sceneKey: 'S01', beatIds: ['B1'], purpose: '建立空间', coverage: { shotSize: 'wide', angle: 'eye_level', movement: 'static' }, sourceRefs },
        { directorShotId: 'D0-SH02', sceneKey: 'S01', beatIds: ['B1'], purpose: '人物反应', coverage: { shotSize: 'close_up', angle: 'eye_level' }, sourceRefs },
        { directorShotId: 'D0-SH03', sceneKey: 'S01', beatIds: ['B1'], purpose: '关系', sourceRefs },
      ],
    },
  })
  return { plan }
}

test('草图提示词包含镜头字段并明确非成片', async () => {
  const { plan } = await setup()
  const shot = plan.document.plan.keyShots[0]
  const { prompt, negativePrompt } = buildDirectorSketchPrompt(plan, shot, '16:9')
  assert.match(prompt, /线稿/)
  assert.match(prompt, /D0 剧本预演/)
  assert.match(prompt, /建立空间/)
  assert.match(prompt, /宽|wide|wide/)
  assert.match(prompt, /不写文字/)
  assert.match(negativePrompt, /文字/)
  assert.match(negativePrompt, /水印/)
  const refs = resolveDirectorSketchReferenceImages(plan, shot, 'openai', 'gpt-image-2')
  assert.ok(refs.includes('static/scenes/noodle.png'))
  assert.ok(refs.includes('static/characters/aqing.png'))
  assert.deepEqual(resolveDirectorSketchReferenceImages(plan, shot, 'openai', 'dall-e-3'), [])
})

test('同一镜头重新生成时只暴露最新一张，旧图标记 superseded', async () => {
  const { plan } = await setup()
  const first = await createDirectorSketches(plan.id, { directorShotIds: ['D0-SH01'] }, {
    enqueueImage: (async () => 2001) as any,
  })
  const firstId = first.sketches[0].id
  const second = await createDirectorSketches(plan.id, { directorShotIds: ['D0-SH01'] }, {
    enqueueImage: (async () => 2002) as any,
  })
  const current = listDirectorSketches(plan.id).filter(sketch => sketch.director_shot_id === 'D0-SH01')
  assert.equal(current.length, 1)
  assert.equal(current[0].id, second.sketches[0].id)
  const old = db.select().from(schema.directorSketches)
    .where(eq(schema.directorSketches.id, firstId))
    .get()
  assert.equal(old?.status, 'superseded')
})

test('创建草图记录任务、加载并审批/拒绝', async () => {
  const { plan } = await setup()
  const calls: any[] = []
  const result = await createDirectorSketches(plan.id, { directorShotIds: ['D0-SH01', 'D0-SH02'] }, {
    enqueueImage: (async (params: any) => {
      calls.push(params)
      return 1000 + calls.length
    }) as any,
  })
  assert.equal(result.errors.length, 0)
  assert.equal(result.sketches.length, 2)
  assert.equal(result.sketches[0].status, 'generating')
  assert.equal(result.sketches[0].task_id, 1001)
  assert.equal(calls.length, 2)
  assert.match(calls[0].prompt, /建立空间/)
  assert.ok(listDirectorSketches(plan.id).length >= 2)

  const first = result.sketches[0]
  db.update(schema.directorSketches)
    .set({ status: 'completed', localPath: 'static/projects/1/images/sketch.png', updatedAt: ts })
    .where(eq(schema.directorSketches.id, first.id))
    .run()
  db.update(schema.directorSketches)
    .set({ status: 'completed', localPath: 'static/projects/1/images/sketch-2.png', updatedAt: ts })
    .where(eq(schema.directorSketches.id, result.sketches[1].id))
    .run()
  const approved = approveDirectorSketch(first.id, { approvedBy: 'reviewer' })
  assert.equal(approved.status, 'approved')
  const rejected = rejectDirectorSketch(result.sketches[1].id, '构图不对')
  assert.equal(rejected.status, 'rejected')
})