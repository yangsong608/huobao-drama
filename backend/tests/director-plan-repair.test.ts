import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-director-repair-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
process.env.WORKSPACE_PATH = fileURLToPath(new URL('../workspace', import.meta.url))

const { db, schema } = await import('../src/db/index.ts')
const { createDirectorPlan } = await import('../src/services/director-plan.ts')
const { repairDirectorPlanWithAI } = await import('../src/services/director-plan-repair.ts')

const ts = '2026-11-21T00:00:00.000Z'
const context = {
  skills: { ids: ['director-planner'], hash: 'skill-hash' },
  knowledge: { ids: ['director-treatment'], version: 'knowledge-hash' },
  assets: { hash: 'asset-hash', characters: 2, scenes: 0, props: 0 },
}

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function setup() {
  const drama = db.insert(schema.dramas).values({ title: 'AI修复项目', createdAt: ts, updatedAt: ts }).returning().get()
  db.insert(schema.characters).values([
    { dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts },
    { dramaId: drama.id, name: '小满', createdAt: ts, updatedAt: ts },
  ]).run()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id,
    episodeNumber: 1,
    title: '第一集',
    content: '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。',
    scriptContent: '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。',
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  const sourceRefs = [{ text: '阿青把碗推到小满面前。' }]
  const plan = {
    episodeIntent: '旧意图',
    episodeStructure: '旧结构',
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
  const view = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'preproduction',
    plan,
    sourceKind: 'raw_content',
    context,
  })
  return view
}

test('AI 修复走专业上下文、结构化补丁和服务端门禁', async () => {
  const view = await setup()
  const calls: any[] = []
  const textCall = async (options: any) => {
    calls.push(options)
    return {
      data: {
        operations: [{ op: 'set', path: '/episodeIntent', value: 'AI 修复后的意图' }],
        reason: '加强本集压迫感',
      },
      result: { text: '{}', provider: 'fake', model: 'fake-model' },
    }
  }
  const repaired = await repairDirectorPlanWithAI(view.id, {
    requirement: '把本集意图改得更压迫，不改 Beat',
    baseHash: view.plan_hash,
    textCall: textCall as any,
  })
  assert.equal(repaired.view.version, 2)
  assert.equal(repaired.view.document.plan.episodeIntent, 'AI 修复后的意图')
  assert.equal(repaired.view.document.lastChange?.createdBy, 'director_planner_ai')
  assert.equal(repaired.operations[0].path, '/episodeIntent')
  assert.equal(repaired.provider, 'fake')
  assert.match(calls[0].system, /导演预演/)
  assert.match(calls[0].prompt, /把本集意图改得更压迫/)
})

test('AI 修复返回不可变 sourceRefs 补丁时整体拒绝', async () => {
  const view = await setup()
  const textCall = async () => ({
    data: {
      operations: [{ op: 'set', path: '/scenes/0/sourceRefs/0/text', value: '伪造来源' }],
      reason: '错误补丁',
    },
    result: { text: '{}', provider: 'fake', model: 'fake-model' },
  })
  await assert.rejects(
    () => repairDirectorPlanWithAI(view.id, {
      requirement: '伪造来源',
      baseHash: view.plan_hash,
      textCall: textCall as any,
    }),
    /sourceRefs|不可变/,
  )
})