import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/installed-crew-auto-2026-11-30')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.connectOverCDP('http://127.0.0.1:9339')
const context = browser.contexts()[0]
const page = context.pages().find(item => item.url().includes('127.0.0.1'))
assert.ok(page, 'installed main window must expose its actual backend')
const base = new URL(page.url()).origin
const result = { installed: true, mainWindow: true, modifiedSettings: false, externalProviders: false, roles: [], errors: [], screenshots: [] }
page.on('pageerror', error => result.errors.push(String(error)))
async function get(route) {
  const response = await page.request.get(base + '/api/v1' + route)
  assert.equal(response.status(), 200)
  return (await response.json()).data
}
try {
  await page.goto(base + '/settings?tab=agents', { waitUntil: 'networkidle' })
  const close = page.locator('.driver-popover-close-btn')
  if (await close.isVisible()) await close.click()
  const directory = await get('/crew/directory')
  const configs = await get('/ai-configs')
  const items = page.locator('.skills-agent-item')
  await expect(items).toHaveCount(15)
  for (let i = 0; i < directory.executors.length; i++) {
    const type = directory.executors[i].type
    await items.nth(i).click()
    const panel = page.locator('.crew-versions')
    await expect(panel.locator('details').last().locator('pre')).toContainText(`"agentType": "${type}"`)
    const state = await get(`/crew/${type}/state`)
    assert.ok(state.head?.versionId, type)
    const version = await get(`/crew/${type}/versions/${state.head.versionId}`)
    const bindings = version.content.modelBindings
    const config = configs.find(row => row.id === bindings.textConfigId)
    assert.ok(config, `${type} must reference an existing service`)
    const models = Array.isArray(config.model) ? config.model : [config.model]
    const model = bindings.textModel || version.content.model || models[0]
    assert.ok(models.includes(model), `${type} selected model must belong to its service`)
    await expect(panel.getByRole('combobox', { name: '文本模型', exact: true })).toHaveValue(model)
    result.roles.push({ type, versionId: state.head.versionId, serviceId: config.id, serviceName: config.name, model })
    if (['producer', 'sound_designer', 'editor', 'photography', 'script_supervisor'].includes(type)) {
      await panel.scrollIntoViewIfNeeded()
      const file = `${type}-main.png`
      await page.screenshot({ path: path.join(output, file), fullPage: true })
      result.screenshots.push(file)
    }
  }
  result.base = base
  assert.deepEqual(result.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'main-window.json'), JSON.stringify(result, null, 2))
  await browser.close()
}
