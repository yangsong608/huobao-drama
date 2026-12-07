import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { serve } from '../../../../../backend/node_modules/@hono/node-server/dist/index.mjs'
import { serveStatic } from '../../../../../backend/node_modules/@hono/node-server/dist/serve-static.mjs'
import { Hono } from '../../../../../backend/node_modules/hono/dist/index.js'

const root = path.join(os.tmpdir(), 'huobao-p05y-isolated')
if (!fs.existsSync(path.join(root, 'test.sqlite3'))) throw new Error('Seed isolated database first')
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  WORKSPACE_PATH: path.join(root, 'workspace'), STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false' })
let providerCalls = 0
globalThis.fetch = (async () => {
  providerCalls += 1
  return new Response(JSON.stringify({ id: 'controlled-p05y', object: 'chat.completion', created: 1, model: 'gpt-4o',
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({
      composition: '受控本地测试：钟表铺空镜，钟摆静止。', missing: [], verdict: 'ready' }) } }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }),
  { headers: { 'content-type': 'application/json' } })
}) as typeof fetch
const { default: episodes } = await import('../../../../../backend/src/routes/episodes.js')
const { default: dramas } = await import('../../../../../backend/src/routes/dramas.js')
const { default: storyboards } = await import('../../../../../backend/src/routes/storyboards.js')
const { default: crewWorks } = await import('../../../../../backend/src/routes/crewWorks.js')
const { default: aiConfigs } = await import('../../../../../backend/src/routes/aiConfigs.js')
const { tickCrewWorker } = await import('../../../../../backend/src/services/crew-worker.js')
const { recoverReceivedCrewCompositions } = await import('../../../../../backend/src/services/crew-results.js')
const app = new Hono()
app.route('/api/v1/episodes', episodes)
app.route('/api/v1/dramas', dramas)
app.route('/api/v1/storyboards', storyboards)
app.route('/api/v1', crewWorks)
app.route('/api/v1/ai-configs', aiConfigs)
app.post('/audit/tick', async c => c.json({ worked: await tickCrewWorker(), providerCalls }))
app.post('/audit/recover', async c => c.json({ ...await recoverReceivedCrewCompositions(), providerCalls }))
app.get('/audit/identity', c => c.json({ root, pid: process.pid, providerCalls, mode: 'controlled-no-network' }))
app.get('/api/*', c => c.json({ code: 200, data: [] }))
const frontendRoot = path.resolve('frontend/.output/public')
app.use('/*', serveStatic({ root: frontendRoot }))
app.get('*', c => c.html(fs.readFileSync(path.join(frontendRoot, 'index.html'), 'utf8')))
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 5691 })
console.log(JSON.stringify({ port: 5691, pid: process.pid, root, frontendRoot, mode: 'controlled-no-network' }))
process.on('SIGINT', () => { server.close(); process.exit(0) })
