import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const base = process.env.CLOSURE_BASE_URL || 'http://127.0.0.1:5696'
const fixture = JSON.parse(await fs.readFile(path.join(process.env.CLOSURE_ROOT, 'legacy-frame-fixture.json'), 'utf8'))
const output = path.resolve(process.env.CLOSURE_EVIDENCE_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/legacy-frames-2026-11-29')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const results = { controlled: true, externalProviders: false, errors: [] }
page.on('pageerror', error => results.errors.push(String(error)))
async function get(route) { const response = await page.request.get(base + '/api/v1' + route); assert.equal(response.status(), 200); return (await response.json()).data }
try {
  const before = await get('/episodes/1/storyboards')
  const projects = await get('/dramas')
  const preview = await get('/episodes/1/frame-assets/legacy-preview')
  assert.ok(preview.migratable === 0 || preview.migratable === 1)
  await page.addInitScript(() => { localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['episode'])); localStorage.setItem('huobao:workbench:panel:1:1', JSON.stringify({ panel: 'production', prodTab: 'videos' })) })
  await page.goto(base + '/drama/1/episode/1', { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.setItem('huobao:workbench:panel:1:1', JSON.stringify({ panel: 'production', prodTab: 'videos' })))
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator(`.video-task-row[data-sb-id="${fixture.shots[0]}"]`).click()
  const panel = page.locator('.legacy-frames')
  await panel.locator('summary').click()
  if (preview.migratable) {
    await expect(panel.getByRole('button', { name: '登记可证首帧 (1)', exact: true })).toBeEnabled()
    await expect(panel).toContainText('唯一可证')
  } else await expect(panel).toContainText('已登记')
  await expect(panel).toContainText('歧义')
  await expect(panel).toContainText('来源未知')
  await expect(panel).toContainText('缺文件')
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(output, 'preview-1440.png') })
  if (preview.migratable) {
    const response = page.waitForResponse(r => r.url().endsWith('/frame-assets/legacy-migrate') && r.request().method() === 'POST')
    await panel.getByRole('button', { name: '登记可证首帧 (1)', exact: true }).click()
    const completed = await response
    assert.equal(completed.status(), 200)
    const data = (await completed.json()).data
    assert.equal(data.registered.length, 1)
  }
  await expect(panel).toContainText('已登记')
  await expect(panel.getByRole('button', { name: '登记可证首帧 (0)', exact: true })).toBeDisabled()
  assert.deepEqual(await get('/episodes/1/storyboards'), before)
  assert.deepEqual(await get('/dramas'), projects)
  const stale = await page.request.post(base + '/api/v1/episodes/1/frame-assets/legacy-migrate', { data: { token: preview.migratable ? preview.token : 'stale-preview' } })
  assert.equal(stale.status(), 409)
  const current = await get('/episodes/1/frame-assets/legacy-preview')
  const again = await page.request.post(base + '/api/v1/episodes/1/frame-assets/legacy-migrate', { data: { token: current.token } })
  assert.equal(again.status(), 200)
  assert.equal((await again.json()).data.registered.length, 0)
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    const edit = page.locator('#video-tab-edit'); if (await edit.isVisible()) await edit.click()
    if (!(await panel.isVisible())) {
      await page.locator(`.video-task-row[data-sb-id="${fixture.shots[0]}"]`).click()
      if (await edit.isVisible()) await edit.click()
    }
    await panel.scrollIntoViewIfNeeded()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    await page.screenshot({ path: path.join(output, `registered-${width}.png`) })
  }
  Object.assign(results, { classesVisible: true, registered: preview.migratable, restoredRegisteredState: preview.migratable === 0, secondPassRegistered: 0, staleRejected: true, manualAndSelectionsUnchanged: true, projectsUnchanged: true })
  assert.deepEqual(results.errors, [])
} finally { await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2)); await browser.close() }
