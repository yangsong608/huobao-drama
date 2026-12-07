import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const base = process.env.CLOSURE_BASE || 'http://127.0.0.1:5697'
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/packaged-agent-entry-2026-11-29')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const result = { runtimeKind: 'packaged-backend-and-frontend', realProvider: false, errors: [] }
page.on('pageerror', error => result.errors.push(String(error)))
async function get(route) { const r = await page.request.get(base + '/api/v1' + route); assert.equal(r.status(), 200); return (await r.json()).data }
try {
  const created = await page.request.post(base + '/api/v1/ai-configs', { data: { service_type: 'video', provider: 'minimax',
    name: 'Controlled MCP capability', model: ['MiniMax-H3'], base_url: 'http://127.0.0.1:8190', api_key: 'fixture-only', settings: { h3_gateway: true } } })
  assert.equal(created.status(), 201)
  const config = (await created.json()).data
  const r = await page.request.post(base + '/api/v1/storyboards', { data: { episode_id: 1, storyboard_number: 987,
    title: 'Agent入口默认参数验收', duration: 10, video_prompt: '人工保存的十秒镜头内容' } })
  assert.equal(r.status(), 201, await r.text())
  const shot = (await r.json()).data
  const updated = await page.request.put(`${base}/api/v1/storyboards/${shot.id}`, { data: { video_prompt: '人工保存的十秒镜头内容', duration: 10 } })
  assert.equal(updated.status(), 200)
  const before = await get('/episodes/1/storyboards')
  const tasks = await get('/episodes/1/task-center')
  const rejected = await page.request.post(base + '/api/v1/tasks', { data: { type: 'video', storyboard_id: shot.id, config_id: config.id, resolution: '720p' } })
  assert.equal(rejected.status(), 400)
  const body = await rejected.json()
  assert.match(body.message, /当前 10 秒/)
  assert.match(body.message, /8 秒/)
  assert.deepEqual(await get('/episodes/1/storyboards'), before)
  assert.deepEqual(await get('/episodes/1/task-center'), tasks)
  await page.addInitScript(() => { localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['episode'])) })
  await page.goto(base + '/drama/1/episode/1', { waitUntil: 'networkidle' })
  await page.locator('.task-drawer-trigger').click()
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await expect(page.locator('.task-drawer-trigger')).toBeVisible()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    await page.screenshot({ path: path.join(output, `task-center-${width}.png`) })
  }
  Object.assign(result, { defaultPromptAndDurationResolved: true, response: body, taskCenterUnchanged: true, shotsUnchanged: true })
  assert.deepEqual(result.errors, [])
} finally { await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2)); await browser.close() }
