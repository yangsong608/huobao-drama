import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-storyboard-duplicate-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { default: storyboardsRoute } = await import('../src/routes/storyboards.ts')

const app = new Hono()
app.route('/api/v1/storyboards', storyboardsRoute)

const ts = '2026-11-17T00:00:00.000Z'

after(() => fs.rmSync(root, { recursive: true, force: true }))

test('duplicates a shot as the next active number and copies plan fields and bindings', async () => {
  const source = db.insert(schema.storyboards).values({
    episodeId: 53,
    sceneId: 7,
    storyboardNumber: 3,
    title: '镜头 3',
    description: '林知夏和陆小满面对面站着',
    videoPrompt: '出场人物：@陆小满 @林知夏｜场景：@星火社摊位合影区\n0-6秒：两人面对面站着\n负面约束：不生成字幕',
    duration: 6,
    videoUrl: 'static/projects/14/videos/task-824.mp4',
    status: 'completed',
    tags: '["character","dialogue"]',
    referenceImages: '["static/projects/14/a.png"]',
    sourceHash: 'source-hash',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  db.insert(schema.storyboards).values({
    episodeId: 53,
    storyboardNumber: 9,
    deletedAt: ts,
    createdAt: ts,
    updatedAt: ts,
  }).run()
  db.insert(schema.storyboardCharacters).values({ storyboardId: source.id, characterId: 11 }).run()
  db.insert(schema.storyboardProps).values({ storyboardId: source.id, propId: 22 }).run()

  const res = await app.request(`/api/v1/storyboards/${source.id}/duplicate`, { method: 'POST' })
  assert.equal(res.status, 201)
  const body = await res.json()
  const copy = body.data

  assert.notEqual(copy.id, source.id)
  assert.equal(copy.storyboard_number, 4)
  assert.equal(copy.episode_id, 53)
  assert.equal(copy.scene_id, 7)
  assert.equal(copy.title, '镜头 3 副本')
  assert.equal(copy.description, source.description)
  assert.equal(copy.video_prompt, source.videoPrompt)
  assert.equal(copy.duration, 6)
  assert.equal(copy.status, 'pending')
  assert.equal(copy.video_url, null)
  assert.equal(copy.source_hash, null)
  assert.deepEqual(copy.character_ids, [11])
  assert.deepEqual(copy.prop_ids, [22])

  const original = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, source.id)).get()!
  assert.equal(original.storyboardNumber, 3)
  assert.equal(original.videoUrl, 'static/projects/14/videos/task-824.mp4')
  assert.equal(original.status, 'completed')
})
