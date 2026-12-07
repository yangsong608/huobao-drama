import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const base = process.env.CREW_UI_BASE || 'http://127.0.0.1:5709'
const output = path.resolve(process.env.CREW_UI_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/crew-auto-2026-11-30')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const evidence = { controlled: true, externalProviders: false, installed: false, packaged: process.env.CREW_UI_PACKAGED === 'true', roles: [], screenshots: [], errors: [] }
page.on('pageerror', error => evidence.errors.push(String(error)))
await page.addInitScript(() => { localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['settings', 'episode'])) })
async function get(route) { const response = await page.request.get(base + '/api/v1' + route); assert.equal(response.status(), 200); return (await response.json()).data }
async function screenshot(name) {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `${name}/${width} overflow`)
    const file = `${name}-${width}.png`
    await page.screenshot({ path: path.join(output, file), fullPage: true })
    evidence.screenshots.push(file)
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
}
try {
  const directory = await get('/crew/directory')
  const configs = await get('/ai-configs')
  await page.goto(base + '/settings?tab=agents', { waitUntil: 'networkidle' })
  const items = page.locator('.skills-agent-item')
  await expect(items).toHaveCount(directory.executors.length)
  for (let i = 0; i < directory.executors.length; i++) {
    await items.nth(i).click()
    const type = directory.executors[i].type
    const panel = page.locator('.crew-versions')
    await expect(page.locator('.skills-head-copy')).toContainText(type)
    await expect(panel.locator('details').last().locator('pre')).toContainText(`"agentType": "${type}"`)
    await expect(panel.locator('.crew-status')).not.toContainText('未发布')
    const service = panel.getByRole('combobox', { name: '文本模型 · AI服务', exact: true })
    const model = panel.getByRole('combobox', { name: '文本模型', exact: true })
    await expect(model).toBeEnabled()
    const before = await get(`/crew/${type}/state`)
    const config = configs.find(row => row.name === (i % 2 ? 'UI text B' : 'UI text A'))
    assert.ok(config)
    await service.selectOption(String(config.id))
    const models = Array.isArray(config.model) ? config.model : [config.model]
    assert.deepEqual(await model.locator('option').allTextContents(), models)
    const selectedModel = before.draft.content.modelBindings.textModel === models[1] ? models[0] : models[1]
    await model.selectOption(selectedModel)
    const response = page.waitForResponse(response => response.url().endsWith(`/crew/${type}/model-bindings`) && response.request().method() === 'PUT')
    await panel.getByRole('button', { name: '保存并生效', exact: true }).click()
    const savedResponse = await response
    assert.equal(savedResponse.status(), 200, await savedResponse.text())
    await expect(panel.getByRole('button', { name: '保存并生效', exact: true })).toBeDisabled()
    const after = await get(`/crew/${type}/state`)
    assert.notEqual(after.head.versionId, before.head.versionId)
    const published = await get(`/crew/${type}/versions/${after.head.versionId}`)
    assert.equal(published.content.modelBindings.textConfigId, config.id)
    assert.equal(published.content.modelBindings.textModel, selectedModel)
    assert.equal((await get(`/crew/${type}/versions/${before.head.versionId}`)).contentHash, before.versions.find(row => row.id === before.head.versionId).contentHash)
    const invalid = await page.request.put(base + `/api/v1/crew/${type}/model-bindings`, { data: {
      expected_draft_revision: after.draft.revision, model_bindings: { ...after.draft.content.modelBindings, textModel: 'unconfigured-model' } } })
    assert.equal(invalid.status(), 400)
    assert.equal((await get(`/crew/${type}/state`)).head.versionId, after.head.versionId)
    evidence.roles.push({ type, serviceId: config.id, model: selectedModel, versionId: after.head.versionId, oldVersionPreserved: true, invalidRejected: true })
    if (['producer', 'photography', 'script_supervisor', 'sound_designer', 'editor'].includes(type)) { await panel.scrollIntoViewIfNeeded(); await screenshot(type) }
  }
  await page.reload({ waitUntil: 'networkidle' })
  for (let i = 0; i < evidence.roles.length; i++) {
    await items.nth(i).click()
    await expect(page.locator('.skills-head-copy')).toContainText(evidence.roles[i].type)
    const model = page.locator('.crew-versions').getByRole('combobox', { name: '文本模型', exact: true })
    await expect(model).toHaveValue(evidence.roles[i].model)
  }
  evidence.reloadPreserved = true
  await page.goto(base + '/drama/1/episode/1', { waitUntil: 'networkidle' })
  const tour = page.locator('.driver-popover-close-btn')
  if (await tour.isVisible()) await tour.click()
  await page.locator('.pipe-item').filter({ hasText: '资产' }).first().click()
  await expect(page.locator('.crew-workflow-status').first()).toBeVisible()
  await expect(page.locator('.crew-workflow-status').first()).toContainText('流程继续')
  assert.equal(await page.locator('.crew-workflow-status button, .delivery-review, .episode-recovery, .asset-resolution-panel').count(), 0)
  await screenshot('workflow')
  assert.deepEqual(evidence.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(evidence, null, 2))
  await browser.close()
}
