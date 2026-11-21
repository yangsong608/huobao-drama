import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-script-adaptation-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { createDirectorPlan, approveDirectorPlan } = await import('../src/services/director-plan.ts')
const {
  saveScriptForEpisode,
  approveScriptAdaptation,
  getLatestScriptAdaptation,
} = await import('../src/services/script-adaptation.ts')

const ts = '2026-11-21T00:00:00.000Z'
const context = {
  skills: { ids: ['director-planner'], hash: 'skill-hash' },
  knowledge: { ids: ['director-treatment'], version: 'knowledge-hash' },
  assets: { hash: 'asset-hash', characters: 1, scenes: 0, props: 0 },
}

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function setup() {
  const drama = db.insert(schema.dramas).values({ title: '改编契约项目', createdAt: ts, updatedAt: ts }).returning().get()
  db.insert(schema.characters).values({ dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts }).run()
  const script = `## S01 | 内景 · 面馆 | 夜

△ 阿青把碗推到小满面前。

阿青：吃吧。

## S02 | 内景 · 面馆 | 夜

△ 小满起身离开。`
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: '第一集', content: script, scriptContent: script,
    createdAt: ts, updatedAt: ts,
  }).returning().get()
  const sourceRefs = [{ text: '阿青把碗推到小满面前。' }]
  const d0 = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'preproduction',
    plan: {
      episodeIntent: '一碗面引出的关系变化。',
      episodeStructure: '先试探后离开',
      scenes: [
        { sceneKey: 'S01', location: '面馆', time: '夜', cast: ['阿青'], goal: '让阿青吃面', obstacle: '小满拒绝', turn: '小满说出原因', result: '关系变化', sourceRefs },
        { sceneKey: 'S02', location: '面馆', time: '夜', cast: ['阿青'], goal: '挽留', obstacle: '小满离开', turn: '阿青沉默', result: '分开', sourceRefs: [{ text: '小满起身离开。' }] },
      ],
      keyBeats: [{ beatId: 'B1', text: '阿青推碗', sourceRefs }],
      keyShots: [
        { directorShotId: 'D0-SH01', sceneKey: 'S01', beatIds: ['B1'], purpose: '建立', sourceRefs },
        { directorShotId: 'D0-SH02', sceneKey: 'S01', beatIds: ['B1'], purpose: '关系', sourceRefs },
        { directorShotId: 'D0-SH03', sceneKey: 'S02', beatIds: ['B1'], purpose: '离开', sourceRefs: [{ text: '小满起身离开。' }] },
      ],
    },
    sourceKind: 'formatted_script',
    context,
  })
  approveDirectorPlan(d0.id, { approvedBy: 'reviewer' })
  return { episode, d0 }
}

test('保存剧本生成覆盖映射和剧本版本，缺场直接拒绝', async () => {
  const { episode, d0 } = await setup()
  const script = `## S01 | 内景 · 面馆 | 夜

△ 阿青把碗推到小满面前。

阿青：吃吧。

## S02 | 内景 · 面馆 | 夜

△ 小满起身离开。`
  const saved = saveScriptForEpisode({ episodeId: episode.id, script, createdBy: 'tester' })
  assert.equal(saved.adaptation.version, 1)
  assert.equal(saved.adaptation.d0_plan_id, d0.id)
  assert.equal(saved.adaptation.d0_hash, d0.plan_hash)
  assert.equal(saved.adaptation.gate.passed, true)
  assert.equal(saved.adaptation.coverage.sceneCount, 2)
  assert.equal(saved.adaptation.coverage.coveredSceneCount, 2)
  assert.equal(saved.adaptation.coverage.keyShotCount, 3)
  assert.equal(saved.adaptation.coverage.coveredKeyShotCount, 3)
  assert.equal(db.select().from(schema.episodes).where(eq(schema.episodes.id, episode.id)).get()?.scriptContent, script)

  assert.throws(
    () => saveScriptForEpisode({ episodeId: episode.id, script: '## S01 | 内景 · 面馆 | 夜\n\n△ 阿青把碗推到小满面前。' }),
    /没有覆盖|SC-SCENE/,
  )
})

test('未批准 D0 时拒绝保存剧本', async () => {
  const drama = db.insert(schema.dramas).values({ title: '无D0项目', createdAt: ts, updatedAt: ts }).returning().get()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: '第一集',
    scriptContent: '## S01 | 内景 · 面馆 | 夜\n\n△ 阿青把碗推到小满面前。',
    createdAt: ts, updatedAt: ts,
  }).returning().get()
  assert.throws(
    () => saveScriptForEpisode({ episodeId: episode.id, script: '## S01 | 内景 · 面馆 | 夜\n\n△ 阿青把碗推到小满面前。' }),
    /D0/,
  )
})

test('关键 Beat/镜头证据缺失是可审警告，批准必须填写理由', async () => {
  const { episode } = await setup()
  const changed = `## S01 | 内景 · 面馆 | 夜

△ 阿青把碗推到小满面前。

阿青：你吃吧。

## S02 | 内景 · 面馆 | 夜

△ 小满站起来。`
  const saved = saveScriptForEpisode({ episodeId: episode.id, script: changed })
  assert.equal(saved.adaptation.gate.passed, true)
  assert.ok(saved.adaptation.gate.warningCount > 0)
  assert.throws(() => approveScriptAdaptation(saved.adaptation.id), /警告/)
  const approved = approveScriptAdaptation(saved.adaptation.id, { approvedBy: 'reviewer', note: '离开动作由表演体现' })
  assert.equal(approved.status, 'approved')
  assert.equal(getLatestScriptAdaptation(episode.id)?.status, 'approved')
})