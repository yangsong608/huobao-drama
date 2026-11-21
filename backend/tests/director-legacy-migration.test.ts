import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-director-legacy-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const {
  approveDirectorPlan,
  getApprovedDirectorPlan,
} = await import('../src/services/director-plan.ts')
const {
  createLegacyDirectorDraft,
  getLegacyDirectorStatus,
} = await import('../src/services/director-legacy-migration.ts')

const ts = '2026-11-21T00:00:00.000Z'
const context = {
  skills: { ids: ['director-planner'], hash: 'legacy-skill-hash' },
  knowledge: { ids: ['director-treatment'], version: 'legacy-knowledge-hash' },
  assets: { hash: 'legacy-asset-hash', characters: 2, scenes: 1, props: 0 },
}
let seq = 0

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function seedEpisode(scriptContent = '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。\n小满：我不吃。') {
  const drama = db.insert(schema.dramas).values({
    title: `旧剧迁移${++seq}`,
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  db.insert(schema.characters).values([
    { dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts },
    { dramaId: drama.id, name: '小满', createdAt: ts, updatedAt: ts },
  ]).run()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id,
    episodeNumber: 1,
    title: '旧集',
    content: '原始小说文本',
    scriptContent,
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  db.insert(schema.storyboards).values([
    {
      episodeId: episode.id,
      storyboardNumber: 1,
      title: '旧镜一',
      location: '面馆',
      time: '夜',
      shotType: 'wide',
      angle: 'eye_level',
      movement: 'static',
      screenLeft: JSON.stringify(['阿青']),
      screenRight: JSON.stringify(['小满']),
      description: '建立面馆空间',
      createdAt: ts,
      updatedAt: ts,
    },
    {
      episodeId: episode.id,
      storyboardNumber: 2,
      title: '旧镜二',
      location: '面馆',
      time: '夜',
      shotType: 'close_up',
      angle: 'eye_level',
      movement: 'static',
      description: '小满的反应',
      createdAt: ts,
      updatedAt: ts,
    },
  ]).run()
  return { drama, episode }
}

function boardsOf(episodeId: number) {
  return db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(schema.storyboards.storyboardNumber)
    .all()
}

test('旧剧集从现有剧本/分镜建立 D0/D1 草案，不改写旧分镜', async () => {
  const { episode } = await seedEpisode()
  const before = boardsOf(episode.id)
  const statusBefore = getLegacyDirectorStatus(episode.id)
  assert.equal(statusBefore.legacy, true)
  assert.equal(statusBefore.storyboard_count, 2)
  assert.equal(statusBefore.can_seed_d0, true)
  assert.equal(statusBefore.can_seed_d1, false)

  const d0 = await createLegacyDirectorDraft(episode.id, 'preproduction', { context })
  assert.equal(d0.stage, 'preproduction')
  assert.equal(d0.plan.status, 'draft')
  assert.equal(d0.plan.source_kind, 'formatted_script')
  assert.equal(d0.plan.document.source.kind, 'formatted_script')
  assert.equal(d0.plan.gate.errorCount, 0)
  assert.equal(d0.mapped_storyboards, 2)
  assert.ok(d0.plan.document.plan.keyShots.length >= 3)
  assert.ok(d0.plan.document.plan.keyShots.every((shot: any) => shot.purpose))
  assert.ok(d0.plan.document.plan.keyShots.some((shot: any) => shot.screenLeft?.includes('阿青') && shot.screenRight?.includes('小满')))
  assert.deepEqual(boardsOf(episode.id), before, '迁移草案不能修改旧分镜')

  await assert.rejects(
    () => createLegacyDirectorDraft(episode.id, 'production', { context }),
    /必须先批准 D0/,
  )

  approveDirectorPlan(d0.plan.id, { approvedBy: 'legacy-reviewer' })
  assert.equal(getApprovedDirectorPlan(episode.id, 'preproduction')?.id, d0.plan.id)
  const statusReady = getLegacyDirectorStatus(episode.id)
  assert.equal(statusReady.can_seed_d1, true)

  const d1 = await createLegacyDirectorDraft(episode.id, 'production', { context })
  assert.equal(d1.stage, 'production')
  assert.equal(d1.plan.status, 'draft')
  assert.equal(d1.plan.source_plan_id, d0.plan.id)
  assert.equal(d1.plan.gate.errorCount, 0)
  assert.ok(d1.plan.document.plan.keyShots.every((shot: any) => shot.sourceD0ShotId))
  assert.deepEqual(boardsOf(episode.id), before, 'D1 迁移草案不能修改旧分镜')
})

test('旧分镜按场次标签分配关键镜头，不挤在首场', async () => {
  const { episode } = await seedEpisode('## S01 | 外景 · 庙会 · 黄昏\n\n阿青把碗推到小满面前。\n\n## S02 | 外景 · 庙会 · 黄昏\n\n小满：我不吃。')
  const boards = boardsOf(episode.id)
  db.update(schema.storyboards).set({ location: 'S01' }).where(eq(schema.storyboards.id, boards[0].id)).run()
  db.update(schema.storyboards).set({ location: 'S02' }).where(eq(schema.storyboards.id, boards[1].id)).run()

  const d0 = await createLegacyDirectorDraft(episode.id, 'preproduction', { context })
  const scenes = new Set((d0.plan.document.plan.keyShots as any[]).map(shot => shot.sceneKey))
  assert.ok(scenes.has('S01'))
  assert.ok(scenes.has('S02'))
  assert.equal(d0.plan.gate.errorCount, 0)
})

test('没有格式化剧本时拒绝旧剧集迁移', async () => {
  const { episode } = await seedEpisode('')
  const status = getLegacyDirectorStatus(episode.id)
  assert.equal(status.can_seed_d0, false)
  await assert.rejects(
    () => createLegacyDirectorDraft(episode.id, 'preproduction', { context }),
    /没有格式化剧本/,
  )
})
