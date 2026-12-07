import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const base = process.env.CLOSURE_BASE_URL || 'http://127.0.0.1:5696'
const output = path.resolve(process.env.CLOSURE_EVIDENCE_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/profile-trials-2026-11-29')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const results = { controlled: true, externalProviders: false, roles: [], locales: [], errors: [] }
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
page.on('pageerror', error => results.errors.push(String(error)))
await page.addInitScript(() => { if (!localStorage.getItem('huobao:locale')) localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['settings', 'episode'])) })
async function get(route) { const r = await page.request.get(base + '/api/v1' + route); assert.equal(r.status(), 200); return (await r.json()).data }
try {
  const projectsBefore = await get('/dramas')
  const directory = await get('/crew/directory')
  const configs = await get('/ai-configs')
  for (const [service, model] of [['text', 'gpt-4o'], ['image', 'gpt-image-1']]) {
    const r = await page.request.post(base + '/api/v1/ai-configs', { data: { service_type: service, provider: 'openai', name: `Trial ${service}`, model: [model], base_url: 'https://example.invalid/v1', api_key: 'fixture-only' } })
    assert.equal(r.status(), 201); configs.push((await r.json()).data)
  }
  const text = configs.find(c => c.name === 'Trial text'), image = configs.find(c => c.name === 'Trial image')
  for (const row of directory.executors) {
    const state = await get(`/crew/${row.type}/state`)
    if (!state.draft) {
      const r = await page.request.post(`${base}/api/v1/crew/${row.type}/capture`, { data: { expected_draft_revision: 0 } }); assert.equal(r.status(), 200)
    }
    const current = await get(`/crew/${row.type}/state`)
    const r = await page.request.put(`${base}/api/v1/crew/${row.type}/model-bindings`, { data: { expected_draft_revision: current.draft.revision, model_bindings: { textConfigId: text.id, visionConfigId: text.id, imageConfigId: image.id } } }); assert.equal(r.status(), 200)
  }
  await page.goto(base + '/settings?tab=agents', { waitUntil: 'networkidle' })
  const panel = page.locator('.crew-versions')
  for (let index = 0; index < directory.executors.length; index++) {
    await page.locator('.skills-agent-item').nth(index).click()
    const typeLabel = await page.locator('.skills-head-copy .dim').first().innerText()
    const agent = directory.executors.find(row => typeLabel.includes(row.type)).type
    await expect(panel.getByRole('button', { name: '运行正反例试岗', exact: true })).toBeEnabled()
    const before = await get(`/crew/${agent}/state`)
    const response = page.waitForResponse(r => r.url().endsWith(`/crew/${agent}/trials`) && r.request().method() === 'POST')
    await panel.getByRole('button', { name: '运行正反例试岗', exact: true }).click()
    assert.equal((await response).status(), 200)
    await expect(panel.locator('.profile-trials article').first()).toContainText('通过')
    const history = await get(`/crew/${agent}/trials`)
    assert.equal(history[0].status, 'passed')
    assert.equal(history[0].results.length, 2)
    assert.deepEqual(await get(`/crew/${agent}/state`), before)
    await panel.getByRole('button', { name: '比较版本', exact: true }).click()
    await expect(panel.locator('.profile-comparison')).toBeVisible()
    results.roles.push({ agent, trialId: history[0].id, passed: true, stateUnchanged: true })
  }
  // Concurrent capture produces a genuine stale revision; refresh preserves the local attempt edit.
  const typeLabel = await page.locator('.skills-head-copy .dim').first().innerText()
  const agent = directory.executors.find(row => typeLabel.includes(row.type)).type
  const state = await get(`/crew/${agent}/state`)
  const attempts = state.draft.content.budget.maxAttempts === 6 ? 5 : 6
  await panel.locator('input[type=number]').fill(String(attempts))
  await page.request.post(`${base}/api/v1/crew/${agent}/capture`, { data: { expected_draft_revision: state.draft.revision } })
  const conflict = page.waitForResponse(r => r.url().endsWith(`/crew/${agent}/budget`) && r.request().method() === 'PUT')
  await panel.getByRole('button', { name: '保存尝试上限', exact: true }).click()
  assert.equal((await conflict).status(), 409)
  await expect(panel.getByRole('alert')).toBeVisible()
  await page.screenshot({ path: path.join(output, 'conflict-1440.png') })
  await panel.getByRole('button', { name: '刷新并保留编辑', exact: true }).click()
  await expect(panel.locator('input[type=number]')).toHaveValue(String(attempts))
  await expect(panel.locator('.profile-comparison')).toBeVisible()
  const saved = page.waitForResponse(r => r.url().endsWith(`/crew/${agent}/budget`) && r.request().method() === 'PUT')
  await panel.getByRole('button', { name: '保存尝试上限', exact: true }).click()
  assert.equal((await saved).status(), 200)
  results.conflictRecoveredWithEdits = true
  for (const [language, name, compare] of [['zh', '运行正反例试岗', '比较版本'], ['en', 'Run role trial cases', 'Compare versions'], ['ja', '適合・不適合例を試行', '版を比較'], ['ko', '역할 정례 및 반례 실행', '버전 비교']]) {
    await page.evaluate(language => localStorage.setItem('huobao:locale', language), language)
    await page.reload({ waitUntil: 'networkidle' })
    await expect(panel.getByRole('button', { name, exact: true })).toBeVisible()
    await panel.getByRole('button', { name: compare, exact: true }).click()
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1100 })
      await panel.scrollIntoViewIfNeeded()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
      await page.screenshot({ path: path.join(output, `${language}-${width}.png`) })
    }
    results.locales.push(language)
  }
  assert.deepEqual(await get('/dramas'), projectsBefore)
  results.projectsUnchanged = true
  assert.deepEqual(results.errors, [])
} finally { await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2)); await browser.close() }
