import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const base = process.env.CLOSURE_BASE_URL || 'http://127.0.0.1:5696'
const output = path.resolve(process.env.CLOSURE_EVIDENCE_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/profile-workflow-2026-11-29')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const result = { controlled: true, externalProviders: false, roles: [], errors: [] }
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
page.on('pageerror', error => result.errors.push(String(error)))
await page.addInitScript(() => {
  localStorage.setItem('huobao:locale', 'zh')
  localStorage.setItem('huobao:tours', JSON.stringify(['settings', 'episode']))
})
async function get(route) { const response = await page.request.get(base + route); assert.equal(response.status(), 200); return (await response.json()).data }
async function command(button, route, expected = 200) {
  const response = page.waitForResponse(response => response.url().endsWith(route) && response.request().method() !== 'GET')
  await button.click()
  const completed = await response
  assert.equal(completed.status(), expected, await completed.text())
  await expect(page.locator('.crew-versions').getByRole('button', { name: '保存工作包草稿', exact: true })).toBeEnabled()
}
try {
  const baseline = await get('/api/v1/dramas')
  const directory = await get('/api/v1/crew/directory')
  const configs = await get('/api/v1/ai-configs')
  if (!configs.some(row => row.service_type === 'text' && /gpt-4o/.test(JSON.stringify(row.model)))) {
    const response = await page.request.post(base + '/api/v1/ai-configs', { data: { service_type: 'text', provider: 'openai',
      name: 'Closure controlled vision', model: ['gpt-4o'], base_url: 'https://example.invalid/v1', api_key: 'fixture-only' } })
    assert.equal(response.status(), 201)
    configs.push((await response.json()).data)
  }
  let image = configs.find(row => row.service_type === 'image' && row.is_active)
  if (!image) {
    const response = await page.request.post(base + '/api/v1/ai-configs', { data: { service_type: 'image', provider: 'openai',
      name: 'Closure controlled image', model: ['gpt-image-1'], base_url: 'https://example.invalid/v1', api_key: 'fixture-only' } })
    assert.equal(response.status(), 201)
    image = (await response.json()).data
  }
  await page.goto(base + '/settings?tab=agents', { waitUntil: 'networkidle' })
  const roles = page.locator('.skills-agent-item')
  await expect(roles).toHaveCount(directory.executors.length)
  for (let index = 0; index < directory.executors.length; index++) {
    await roles.nth(index).click()
    const panel = page.locator('.crew-versions')
    const type = await page.locator('.skills-head-copy .dim').first().innerText()
    const agent = directory.executors.find(row => type.includes(row.type))?.type
    assert.ok(agent, type)
    const before = await get(`/api/v1/crew/${agent}/state`)
    await command(panel.getByRole('button', { name: '保存工作包草稿', exact: true }), `/crew/${agent}/capture`)
    const draft = await get(`/api/v1/crew/${agent}/state`)
    assert.ok(draft.draft.revision > (before.draft?.revision || 0))
    if (!draft.draft.content.modelBindings?.textConfigId) {
      await command(panel.getByRole('button', { name: '发布草稿', exact: true }), `/crew/${agent}/publish`, 400)
      await expect(panel.getByRole('alert')).toBeVisible()
    }
    const text = panel.locator('.crew-models label').filter({ hasText: /^文本模型/ }).locator('select')
    const options = await text.locator('option').allTextContents()
    const controlledIndex = options.findIndex(value => value.includes('Closure controlled text'))
    assert.ok(controlledIndex > 0)
    await text.selectOption({ index: controlledIndex })
    if (['photography', 'script_supervisor'].includes(agent)) {
      const vision = panel.locator('.crew-models label').filter({ hasText: /^视觉审核模型/ }).locator('select')
      const visionConfig = configs.find(row => row.service_type === 'text' && /gpt-4o|gpt-4.1|gemini|claude/.test(JSON.stringify(row.model)))
      assert.ok(visionConfig, 'A known vision-capable fixture config is required')
      await vision.selectOption(String(visionConfig.id))
      if (agent === 'photography') await panel.locator('.crew-models label').filter({ hasText: /^图片生成模型/ }).locator('select').selectOption(String(image.id))
    }
    const save = panel.getByRole('button', { name: '保存模型绑定', exact: true })
    if (await save.isEnabled()) await command(save, `/crew/${agent}/model-bindings`)
    await command(panel.getByRole('button', { name: '发布草稿', exact: true }), `/crew/${agent}/publish`)
    const a = await get(`/api/v1/crew/${agent}/state`)
    assert.ok(a.head.versionId)
    await command(panel.getByRole('button', { name: '保存工作包草稿', exact: true }), `/crew/${agent}/capture`)
    assert.equal((await get(`/api/v1/crew/${agent}/state`)).head.versionId, a.head.versionId)
    assert.deepEqual((await get(`/api/v1/crew/${agent}/state`)).draft.content.modelBindings, a.draft.content.modelBindings)
    await command(panel.getByRole('button', { name: '发布草稿', exact: true }), `/crew/${agent}/publish`)
    const b = await get(`/api/v1/crew/${agent}/state`)
    assert.notEqual(b.head.versionId, a.head.versionId)
    await panel.getByRole('combobox', { name: '岗位选版项目', exact: true }).selectOption('1')
    await panel.getByRole('combobox', { name: '项目岗位版本', exact: true }).selectOption(String(a.head.versionId))
    await command(panel.getByRole('button', { name: '保存项目选择', exact: true }), `/crew/${agent}/projects/1`)
    assert.equal((await get(`/api/v1/crew/${agent}/projects/1`)).effectiveVersionId, a.head.versionId)
    await panel.getByRole('combobox', { name: '历史工作包版本', exact: true }).selectOption(String(a.head.versionId))
    await command(panel.getByRole('button', { name: '切换生效版', exact: true }), `/crew/${agent}/select`)
    assert.equal((await get(`/api/v1/crew/${agent}/state`)).head.versionId, a.head.versionId)
    result.roles.push({ agent, captured: true, a: a.head.versionId, b: b.head.versionId, draftDidNotPublish: true, projectPinnedA: true, rolledBackA: true })
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      await panel.scrollIntoViewIfNeeded()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
      await page.screenshot({ path: path.join(output, `${agent}-${width}.png`) })
    }
    await page.setViewportSize({ width: 1440, height: 1000 })
  }
  assert.deepEqual(await get('/api/v1/dramas'), baseline)
  result.projectsUnchanged = true
  assert.deepEqual(result.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2))
  await browser.close()
}
