import { createRequire } from 'node:module'
import path from 'node:path'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const browser = await chromium.launch({ headless: true })
const base = 'http://127.0.0.1:5696'
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/profile-workflow-2026-11-29')
const result = { externalProviders: false }
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await context.addInitScript(() => localStorage.setItem('huobao:tours', JSON.stringify(['settings'])))
  const pages = await Promise.all([context.newPage(), context.newPage()])
  for (const page of pages) {
    await page.goto(base + '/settings?tab=agents', { waitUntil: 'networkidle' })
    await page.locator('.skills-agent-item').filter({ hasText: '导演预演' }).click()
    await expect(page.locator('.crew-status')).toBeVisible()
  }
  const [first, stale] = pages
  const panel = page => page.locator('.crew-versions')
  const capture = async page => {
    const response = page.waitForResponse(response => response.url().endsWith('/crew/director_planner/capture') && response.request().method() === 'POST')
    await panel(page).getByRole('button', { name: '保存工作包草稿', exact: true }).click()
    return (await response).status()
  }
  assert.equal(await capture(first), 200)
  assert.equal(await capture(stale), 409)
  await expect(panel(stale).getByRole('alert')).toContainText('草稿已变化')
  await stale.screenshot({ path: path.join(output, 'stale-capture-conflict.png') })
  const state = async () => (await (await first.request.get(base + '/api/v1/crew/director_planner/state')).json()).data
  const before = await state()
  assert.ok(before.draft)
  assert.equal(await capture(stale), 409)
  assert.deepEqual(await state(), before)
  await stale.reload({ waitUntil: 'networkidle' })
  await stale.locator('.skills-agent-item').filter({ hasText: '导演预演' }).click()
  await expect(panel(stale).getByRole('button', { name: '保存工作包草稿', exact: true })).toBeEnabled()
  assert.equal(await capture(stale), 200)
  result.staleRevisionRejected = true
  result.repeatedConflictDidNotOverwrite = true
  result.reloadThenCaptureRecovered = true
  result.modelBindingRetained = (await state()).draft.content.modelBindings
  assert.deepEqual(result.modelBindingRetained, before.draft.content.modelBindings)
  await stale.screenshot({ path: path.join(output, 'capture-conflict-recovered.png') })
} finally {
  await fs.writeFile(path.join(output, 'conflict-results.json'), JSON.stringify(result, null, 2))
  await browser.close()
}
