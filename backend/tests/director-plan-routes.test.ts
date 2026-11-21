import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-director-routes-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
process.env.WORKSPACE_PATH = fileURLToPath(new URL('../workspace', import.meta.url))

const { db, schema } = await import('../src/db/index.ts')
const { errorHandler } = await import('../src/middleware/logger.ts')
const { default: storyboardV2Route } = await import('../src/routes/storyboardV2.ts')
const { directorPlanTools } = await import('../src/agents/tools/director-plan-tools.ts')
const { buildAgentRequestContext } = await import('../src/agents/context.ts')

const app = new Hono()
app.use('*', errorHandler)
app.route('/api/v1/storyboard-v2', storyboardV2Route)

const ts = '2026-11-21T00:00:00.000Z'

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function request(method: string, pathname: string, body?: unknown) {
  const res = await app.request(pathname, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: await res.json() as any }
}

function d0Plan() {
  const sourceRefs = [{ text: '阿青把碗推到小满面前。' }]
  return {
    episodeIntent: '一碗面引出信任危机。',
    episodeStructure: '开场钩子/转折/集尾。',
    scenes: [{
      sceneKey: 'S01', location: '面馆', time: '夜', cast: ['阿青', '小满'],
      goal: '让阿青吃面', obstacle: '小满拒绝', turn: '小满说出原因', result: '关系变化', sourceRefs,
    }],
    keyBeats: [{ beatId: 'B1', text: '拒绝吃面', sourceRefs }],
    keyShots: [
      { directorShotId: 'D0-SH01', sceneKey: 'S01', beatIds: ['B1'], purpose: '建立空间', sourceRefs },
      { directorShotId: 'D0-SH02', sceneKey: 'S01', beatIds: ['B1'], purpose: '关系对峙', sourceRefs },
      { directorShotId: 'D0-SH03', sceneKey: 'S01', beatIds: ['B1'], purpose: '情绪反应', sourceRefs },
    ],
  }
}

test('导演计划 API：创建、最新、批准 D0', async () => {
  const drama = db.insert(schema.dramas).values({ title: '路由项目', createdAt: ts, updatedAt: ts }).returning().get()
  db.insert(schema.characters).values([
    { dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts },
    { dramaId: drama.id, name: '小满', createdAt: ts, updatedAt: ts },
  ]).run()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: '第一集',
    content: '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。',
    scriptContent: '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。',
    createdAt: ts, updatedAt: ts,
  }).returning().get()

  const created = await request('POST', '/api/v1/storyboard-v2/director-plans', {
    episode_id: episode.id,
    stage: 'preproduction',
    source_kind: 'raw_content',
    plan: d0Plan(),
  })
  assert.equal(created.status, 201)
  assert.equal(created.body.data.stage, 'preproduction')
  assert.equal(created.body.data.status, 'draft')
  assert.equal(created.body.data.family_id, created.body.data.id)
  assert.deepEqual(created.body.data.skill_versions.ids, ['director-planner'])
  assert.ok(created.body.data.knowledge_versions.version)

  const latest = await request('GET', `/api/v1/storyboard-v2/director-plans/latest/${episode.id}?stage=preproduction`)
  assert.equal(latest.status, 200)
  assert.equal(latest.body.data.id, created.body.data.id)

  const approved = await request('POST', `/api/v1/storyboard-v2/director-plans/${created.body.data.id}/approve`, {
    approved_by: 'route-reviewer',
  })
  assert.equal(approved.status, 200)
  assert.equal(approved.body.data.status, 'approved')
  assert.equal(approved.body.data.approved_by, 'route-reviewer')

  const rc = buildAgentRequestContext({ episodeId: episode.id, dramaId: drama.id })
  const d1Source = await (directorPlanTools.readDirectorSource as any).execute({ stage: 'production' }, { requestContext: rc })
  assert.ok(d1Source.beat_sheet)
  assert.ok(d1Source.beat_sheet.beats.length > 0)
  assert.equal(d1Source.approved_d0.id, created.body.data.id)

  const patched = await request('POST', `/api/v1/storyboard-v2/director-plans/${created.body.data.id}/patch`, {
    base_hash: approved.body.data.plan_hash,
    operations: [{ op: 'set', path: '/episodeIntent', value: 'API 补丁后的意图' }],
    reason: '接口补丁测试',
  })
  assert.equal(patched.status, 200)
  assert.equal(patched.body.data.version, 2)
  assert.equal(patched.body.data.document.plan.episodeIntent, 'API 补丁后的意图')

  const revised = await request('POST', `/api/v1/storyboard-v2/director-plans/${patched.body.data.id}/revise`, {
    base_hash: patched.body.data.plan_hash,
    plan: { ...patched.body.data.document.plan, episodeStructure: '整份修改后的结构' },
    reason: '人工整份修改',
  })
  assert.equal(revised.status, 200)
  assert.equal(revised.body.data.document.plan.episodeStructure, '整份修改后的结构')
})

test('旧剧集迁移 API：状态、D0 草案、旧分镜不改写', async () => {
  const drama = db.insert(schema.dramas).values({ title: '迁移路由项目', createdAt: ts, updatedAt: ts }).returning().get()
  db.insert(schema.characters).values([
    { dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts },
    { dramaId: drama.id, name: '小满', createdAt: ts, updatedAt: ts },
  ]).run()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: '旧集',
    content: '旧小说',
    scriptContent: '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。\n小满：我不吃。',
    createdAt: ts, updatedAt: ts,
  }).returning().get()
  db.insert(schema.storyboards).values({
    episodeId: episode.id,
    storyboardNumber: 1,
    title: '旧镜一',
    location: '面馆',
    time: '夜',
    shotType: 'wide',
    createdAt: ts,
    updatedAt: ts,
  }).run()
  const before = db.select().from(schema.storyboards).all()

  const status = await request('GET', `/api/v1/storyboard-v2/director-plans/legacy-status/${episode.id}`)
  assert.equal(status.status, 200)
  assert.equal(status.body.data.legacy, true)
  assert.equal(status.body.data.storyboard_count, 1)
  assert.equal(status.body.data.can_seed_d0, true)
  assert.equal(status.body.data.can_seed_d1, false)

  const seeded = await request('POST', '/api/v1/storyboard-v2/director-plans/legacy-draft', {
    episode_id: episode.id,
    stage: 'preproduction',
  })
  assert.equal(seeded.status, 201)
  assert.equal(seeded.body.data.plan.status, 'draft')
  assert.equal(seeded.body.data.plan.source_kind, 'formatted_script')
  assert.equal(seeded.body.data.plan.gate.errorCount, 0)
  assert.equal(seeded.body.data.mapped_storyboards, 1)
  assert.deepEqual(db.select().from(schema.storyboards).all(), before)
})

test('director_planner 工具保存 draft，不自动批准', async () => {
  const drama = db.insert(schema.dramas).values({ title: '工具项目', createdAt: ts, updatedAt: ts }).returning().get()
  db.insert(schema.characters).values([
    { dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts },
    { dramaId: drama.id, name: '小满', createdAt: ts, updatedAt: ts },
  ]).run()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: '第一集',
    content: '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。',
    scriptContent: '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。',
    createdAt: ts, updatedAt: ts,
  }).returning().get()
  const rc = buildAgentRequestContext({ episodeId: episode.id, dramaId: drama.id })
  const source = await (directorPlanTools.readDirectorSource as any).execute({ stage: 'preproduction' }, { requestContext: rc })
  assert.equal(source.episode.id, episode.id)
  assert.equal(source.characters.length, 2)

  const saved = await (directorPlanTools.saveDirectorPlan as any).execute({
    stage: 'preproduction',
    plan: d0Plan(),
  }, { requestContext: rc })
  assert.ok(saved.plan_id)
  assert.equal(saved.status, 'draft')
  assert.equal(saved.gate.passed, true)
  assert.equal(db.select().from(schema.storyboardV2Plans).all().find(row => row.id === saved.plan_id)?.status, 'draft')
})