import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import net from 'node:net'
import { createRequire } from 'node:module'

const base = process.env.CLOSURE_BASE || 'http://127.0.0.1:5696'
const output = path.resolve(process.env.CLOSURE_EVIDENCE_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/desktop-live-2026-11-29')
await fs.mkdir(output, { recursive: true })
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const result = { runtime: process.env.CLOSURE_RUNTIME_KIND || 'isolated-source-server', externalProviders: false }
async function api(method, route, body) {
  const response = await fetch(base + route, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  assert.equal(response.status, 200)
  return (await response.json()).data
}
const port = await new Promise((resolve, reject) => {
  const server = net.createServer()
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)) })
})
let browser
try {
  const storage = await api('GET', '/api/v1/storage')
  assert.ok(storage.dataDir.includes('huobao-closure-'))
  result.storageApi = { mode: storage.mode, dataDir: storage.dataDir, usagePresent: !!storage.usage }
  const status = await api('PUT', '/api/v1/mcp', { enabled: true, port })
  assert.equal(status.running, true)
  async function rpc(method, params, authorized = true) {
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: {
      'content-type': 'application/json', ...(authorized ? { authorization: `Bearer ${status.token}` } : {})
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    return { status: response.status, body: await response.json() }
  }
  assert.equal((await rpc('initialize', {}, false)).status, 401)
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'closure-live', version: '1' } })
  assert.equal(init.body.result.serverInfo.name, 'huobao-drama')
  const tools = await rpc('tools/list')
  assert.ok(tools.body.result.tools.some(tool => tool.name === 'api_request'))
  const projects = await rpc('tools/call', { name: 'list_projects', arguments: {} })
  assert.equal(projects.status, 200)
  assert.ok(!projects.body.error && !projects.body.result.isError)
  const storageRpc = await rpc('tools/call', { name: 'api_request', arguments: { method: 'GET', path: '/api/v1/storage' } })
  assert.ok(!storageRpc.body.error && !storageRpc.body.result.isError)
  const denied = await rpc('tools/call', { name: 'api_request', arguments: { method: 'PUT', path: '/api/v1/mcp', body: { enabled: false } } })
  assert.ok(denied.body.error || denied.body.result?.isError)
  result.mcp = { unauthorized: 401, initialized: true, toolCount: tools.body.result.tools.length,
    mainRouterProjects: true, mainRouterStorage: true, selfConfigurationRejected: true }
  browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.addInitScript(() => {
    if (!localStorage.getItem('huobao:locale')) localStorage.setItem('huobao:locale', 'zh')
    localStorage.setItem('huobao:tours', JSON.stringify(['settings']))
  })
  const failures = []
  result.consoleErrors = []
  page.on('console', message => { if (message.type() === 'error' || message.text().includes('ERROR')) result.consoleErrors.push(message.text()) })
  page.on('pageerror', error => failures.push(String(error)))
  await page.goto(base + '/settings', { waitUntil: 'networkidle' })
  const close = page.locator('.driver-popover-close-btn')
  if (await close.isVisible()) await close.click()
  const storageResponse = page.waitForResponse(response => response.url().endsWith('/api/v1/storage'), { timeout: 10000 }).catch(() => null)
  await page.getByRole('tab', { name: '存储位置', exact: true }).click()
  const response = await storageResponse
  if (!response) {
    result.storageUiText = await page.locator('body').innerText()
    await page.screenshot({ path: path.join(output, 'source-storage-failure.png') })
  }
  assert.ok(response, JSON.stringify(result.consoleErrors))
  assert.equal(response.status(), 200)
  await expect(page.locator('.settings-content')).toContainText(storage.dataDir)
  await page.screenshot({ path: path.join(output, 'source-storage-loaded.png') })
  assert.deepEqual(failures, [])
  result.storageNormalUi = { http: 200, exactDataDirectoryVisible: true, pageErrors: failures }
  result.localeViews = []
  for (const locale of ['zh', 'en', 'ja', 'ko']) {
    await page.evaluate(locale => localStorage.setItem('huobao:locale', locale), locale)
    await page.goto(base + '/settings?tab=storage', { waitUntil: 'networkidle' })
    assert.equal(await page.evaluate(() => localStorage.getItem('huobao:locale')), locale)
    await expect(page.locator('.settings-content')).toContainText(storage.dataDir)
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
      await page.screenshot({ path: path.join(output, `storage-${locale}-${width}.png`) })
      result.localeViews.push({ locale, width, dataDirectoryVisible: true, pageOverflow: false })
    }
  }
} finally {
  await api('PUT', '/api/v1/mcp', { enabled: false })
  await browser?.close()
  await fs.writeFile(path.join(output, 'live-protocol-results.json'), JSON.stringify(result, null, 2))
}
