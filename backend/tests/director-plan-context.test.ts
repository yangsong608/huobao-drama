import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-director-context-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
process.env.WORKSPACE_PATH = fileURLToPath(new URL('../workspace', import.meta.url))

const { db, schema } = await import('../src/db/index.ts')
const { captureDirectorPlanContext } = await import('../src/services/director-plan-context.ts')

const ts = '2026-11-21T00:00:00.000Z'

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

test('director_planner 已注册且注入 D0/D1 指令', async () => {
  const agents = await import('../src/agents/index.ts')
  assert.ok(agents.validAgentTypes.includes('director_planner'))
  assert.match(agents.DEFAULT_PROMPTS.director_planner.instructions, /D0/)
  assert.match(agents.DEFAULT_PROMPTS.director_planner.instructions, /save_director_plan/)
  assert.ok(agents.agentRegistry.director_planner)
})

test('导演预演上下文固化 Skill、知识和资产版本', async () => {
  const drama = db.insert(schema.dramas).values({ title: '上下文项目', createdAt: ts, updatedAt: ts }).returning().get()
  db.insert(schema.characters).values({ dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts }).run()
  db.insert(schema.scenes).values({ dramaId: drama.id, location: '面馆', time: '夜', prompt: '面馆', createdAt: ts, updatedAt: ts }).run()
  db.insert(schema.props).values({ dramaId: drama.id, name: '碗', createdAt: ts, updatedAt: ts }).run()

  const context = await captureDirectorPlanContext(drama.id, 'zh')
  assert.deepEqual(context.skills.ids, ['director-planner'])
  assert.match(context.skills.hash, /^[a-f0-9]{64}$/)
  assert.deepEqual(context.knowledge.ids.sort(), [
    'continuity-and-transitions',
    'director-treatment',
    'short-drama-grammar',
    'storyboard-direction',
  ])
  assert.ok(context.knowledge.version)
  assert.equal(context.assets.characters, 1)
  assert.equal(context.assets.scenes, 1)
  assert.equal(context.assets.props, 1)
  assert.match(context.assets.hash, /^[a-f0-9]{64}$/)
})