import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { serve } from '../../../../../backend/node_modules/@hono/node-server/dist/index.mjs'
import { serveStatic } from '../../../../../backend/node_modules/@hono/node-server/dist/serve-static.mjs'
import { Hono } from '../../../../../backend/node_modules/hono/dist/index.js'
const root = path.join(os.tmpdir(), 'huobao-p05z-isolated')
if (!fs.existsSync(path.join(root, 'test.sqlite3'))) throw new Error('Seed isolated database first')
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  WORKSPACE_PATH: path.join(root, 'workspace'), STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false' })
globalThis.fetch = (async () => { throw new Error('P05z network disabled') }) as typeof fetch
const app = new Hono()
for (const [prefix, module] of [
  ['/episodes', 'episodes'], ['/dramas', 'dramas'], ['/storyboards', 'storyboards'], ['', 'crewWorks'], ['/ai-configs', 'aiConfigs'],
]) app.route(`/api/v1${prefix}`, (await import(`../../../../../backend/src/routes/${module}.js`)).default)
app.get('/audit/identity', c => c.json({ root, pid: process.pid, mode: 'read-only-ui-solid-color-fixture' }))
app.get('/api/*', c => c.json({ code: 200, data: [] }))
app.use('/static/*', serveStatic({ root, rewriteRequestPath: requestPath => requestPath }))
const frontendRoot = path.resolve('frontend/.output/public')
app.use('/*', serveStatic({ root: frontendRoot }))
app.get('*', c => c.html(fs.readFileSync(path.join(frontendRoot, 'index.html'), 'utf8')))
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 5692 })
console.log(JSON.stringify({ root, pid: process.pid, port: 5692, frontendRoot }))
process.on('SIGINT', () => { server.close(); process.exit(0) })
