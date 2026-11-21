import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-script-segments-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.WORKSPACE_PATH = path.join(root, 'workspace')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db } = await import('../src/db/index.ts')
const schema = await import('../src/db/schema.ts')
const { Hono } = await import('hono')
const episodesRoute = await import('../src/routes/episodes.ts')
const { createDirectorPlan, approveDirectorPlan } = await import('../src/services/director-plan.ts')

const api = new Hono()
api.route('/episodes', episodesRoute.default)

after(() => {
  try { (db as any).$client?.close() } catch {}
  fs.rmSync(root, { recursive: true, force: true })
})

const ts = '2026-01-01T00:00:00.000Z'
const drama = db.insert(schema.dramas).values({ title: '场次接口', createdAt: ts, updatedAt: ts }).returning().get()
const script = [
  '# 第一集',
  '',
  '## S01 | 内景 · 317宿舍 | 清晨',
  '',
  '△ 赵一鸣抱着电脑坐在床上。',
  '',
  '## S02 | 内景 · 412宿舍 | 清晨',
  '',
  '△ 同时：林知夏在镜子前扎头发；许棠往包里塞相机电池；王珊举着授权须知站在门口；陆小满最后冲出来。',
  '',
  '## S03 | 外景 · 操场招新区 | 上午',
  '',
  '△ 太阳把地砖晒得发白。',
].join('\n')
const episode = db.insert(schema.episodes).values({
  dramaId: drama.id,
  episodeNumber: 1,
  title: '第一集',
  scriptContent: script,
  createdAt: ts,
  updatedAt: ts,
}).returning().get()
const d0 = await createDirectorPlan({
  episodeId: episode.id,
  stage: 'preproduction',
  sourceKind: 'formatted_script',
  context: {
    skills: { ids: ['director-planner'], hash: 'test-skill' },
    knowledge: { ids: ['director-treatment'], version: 'test-knowledge' },
    assets: { hash: 'test-assets', characters: 0, scenes: 0, props: 0 },
  },
  plan: {
    episodeIntent: '场次接口测试',
    episodeStructure: '三场测试',
    scenes: [
      { sceneKey: 'S01', location: '317宿舍', time: '清晨', goal: '建立', obstacle: '无', turn: '无', result: '建立', sourceRefs: [{ text: '赵一鸣抱着电脑坐在床上。' }] },
      { sceneKey: 'S02', location: '412宿舍', time: '清晨', goal: '群像', obstacle: '无', turn: '无', result: '群像', sourceRefs: [{ text: '林知夏' }] },
      { sceneKey: 'S03', location: '操场招新区', time: '上午', goal: '外景', obstacle: '无', turn: '无', result: '外景', sourceRefs: [{ text: '太阳把地砖晒得发白' }] },
    ],
    keyBeats: [{ beatId: 'B1', text: '宿舍建立', sourceRefs: [{ text: '赵一鸣抱着电脑' }] }],
    keyShots: [
      { directorShotId: 'D0-SH01', sceneKey: 'S01', beatIds: ['B1'], purpose: '建立', sourceRefs: [{ text: '赵一鸣抱着电脑' }] },
      { directorShotId: 'D0-SH02', sceneKey: 'S02', beatIds: ['B1'], purpose: '群像', sourceRefs: [{ text: '林知夏' }] },
      { directorShotId: 'D0-SH03', sceneKey: 'S03', beatIds: ['B1'], purpose: '外景', sourceRefs: [{ text: '太阳把地砖晒得发白' }] },
    ],
  },
})
approveDirectorPlan(d0.id, { approvedBy: 'test-reviewer' })

const job = db.insert(schema.storyboardPipelineJobs).values({
  episodeId: episode.id,
  dramaId: drama.id,
  status: 'done',
  stage: 'sound',
  message: 'seed',
  totalShots: 4,
  createdAt: ts,
  updatedAt: ts,
}).returning().get()

const storyboardSeeds = [
  { number: 1, excerpt: '△ 赵一鸣抱着电脑坐在床上。' },
  { number: 2, excerpt: '△ 同时：林知夏在镜子前扎头发；许棠往包里塞相机电池；王珊举着授权须知站在门口；陆小满最后冲出来。' },
  { number: 3, excerpt: '△ 同时：林知夏在镜子前扎头发；许棠往包里塞相机电池；王珊举着授权须知站在门口；陆小满最后冲出来。' },
  { number: 4, excerpt: '△ 太阳把地砖晒得发白。' },
]
for (const seed of storyboardSeeds) {
  const storyboard = db.insert(schema.storyboards).values({
    episodeId: episode.id,
    storyboardNumber: seed.number,
    title: `镜${seed.number}`,
    description: seed.excerpt,
    duration: 6,
    status: 'pending',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  db.insert(schema.storyboardSkeletons).values({
    jobId: job.id,
    episodeId: episode.id,
    dramaId: drama.id,
    storyboardNumber: seed.number,
    title: `镜${seed.number}`,
    duration: 6,
    actionSummary: seed.excerpt,
    sourceExcerpt: seed.excerpt,
    status: 'validated',
    storyboardId: storyboard.id,
    attempts: 1,
    createdAt: ts,
    updatedAt: ts,
  }).run()
}

async function json(res: Response) {
  return await res.json() as any
}

test('GET script-segments maps each shot back to its scene', async () => {
  const res = await api.request(`/episodes/${episode.id}/script-segments`)
  assert.equal(res.status, 200)
  const body = await json(res)
  assert.equal(body.data.segment_count, 3)
  assert.equal(body.data.segments[0].key, 'S01')
  assert.deepEqual(body.data.segments[0].shots.map((shot: any) => shot.storyboard_number), [1])
  assert.deepEqual(body.data.segments[1].shots.map((shot: any) => shot.storyboard_number), [2, 3])
  assert.deepEqual(body.data.segments[2].shots.map((shot: any) => shot.storyboard_number), [4])
  assert.equal(body.data.segments[1].stale, false)
  assert.equal(body.data.unassigned_shots.length, 0)
})

test('PUT script-segments replaces only the target scene', async () => {
  const next = `## S02 | 内景 · 412宿舍 | 清晨

△ 同时：林知夏在镜前扎头发；许棠往包里塞相机电池；王珊举着授权须知站在门口；陆小满最后冲出来。

林知夏（对着镜子）：你们去哪个社团？`
  const res = await api.request(`/episodes/${episode.id}/script-segments/S02`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: next }),
  })
  assert.equal(res.status, 200)
  const body = await json(res)
  assert.match(body.data.script_content, /## S01 \| 内景 · 317宿舍 \| 清晨[\s\S]*△ 赵一鸣抱着电脑坐在床上/)
  assert.match(body.data.script_content, /## S02 \| 内景 · 412宿舍 \| 清晨[\s\S]*△ 同时：林知夏在镜前扎头发/)
  assert.match(body.data.script_content, /## S03 \| 外景 · 操场招新区 \| 上午[\s\S]*△ 太阳把地砖晒得发白/)
  const [fresh] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episode.id)).all()
  assert.match(fresh.scriptContent || '', /△ 同时：林知夏在镜前扎头发/)
  assert.doesNotMatch(fresh.scriptContent || '', /林知夏在镜子前扎头发。许棠往包里塞相机电池。/)
})

test('PUT script-segments rejects a scene-key mismatch', async () => {
  const res = await api.request(`/episodes/${episode.id}/script-segments/S02`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: '## S03 | 外景 · 操场招新区 | 上午\n\n△ 内容。' }),
  })
  assert.equal(res.status, 400)
  assert.match((await json(res)).message, /目标场次不一致/)
})
