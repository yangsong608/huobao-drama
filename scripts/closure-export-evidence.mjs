import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'

const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui')
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  await page.route('**/api/**', async route => {
    const original = new URL(route.request().url())
    if (!original.pathname.startsWith('/api/')) return route.continue()
    const response = await route.fetch({ url: new URL(original.pathname + original.search, 'http://127.0.0.1:5696').href })
    await route.fulfill({ response })
  })
  await page.goto('http://[::1]:3014/drama/1/episode/1?panel=export', { waitUntil: 'networkidle' })
  if (await page.locator('.driver-popover-close-btn').isVisible()) await page.locator('.driver-popover-close-btn').click()
  const silent = process.env.CLOSURE_SILENT_FIXTURE === 'true'
  const embedded = process.env.CLOSURE_EMBEDDED_FIXTURE === 'true'
  if (!silent && !embedded) await expect(page.locator('.ex-checks').first()).toContainText('999')
  if (embedded) {
    await expect(page.locator('.ex-checks').first()).toContainText('1/1')
    await page.locator('.ex-fields .base-select-trigger').nth(1).click()
    await page.getByRole('menuitem', { name: '无字幕', exact: true }).click()
    await expect(page.locator('.ex-start').nth(1)).toBeEnabled()
    await page.screenshot({ path: path.join(output, 'export-embedded-dialogue-desktop.png'), fullPage: true })
  }
  if (process.env.CLOSURE_ACCEPTANCE_FIXTURE === 'true') {
    await expect(page.locator('.ex-checks').first()).toContainText('验收未通过')
    await page.screenshot({ path: path.join(output, 'export-acceptance-blocked-desktop.png'), fullPage: true })
  }
  const buttons = page.locator('.ex-start')
  await expect(buttons).toHaveCount(3)
  if (!silent && !embedded) for (const button of await buttons.all()) await expect(button).toBeDisabled()
  else if (silent) {
    await expect(buttons.nth(0)).toBeDisabled()
    await page.locator('.ex-fields .base-select-trigger').nth(1).click()
    await page.getByRole('menuitem', { name: '无字幕', exact: true }).click()
    await expect(buttons.nth(1)).toBeEnabled()
    await page.screenshot({ path: path.join(output, 'export-silent-desktop.png'), fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await buttons.nth(1).scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(output, 'export-silent-mobile.png'), fullPage: true })
    const checks = await page.request.get('http://127.0.0.1:5696/api/v1/episodes/1/export-checks')
    const body = await checks.json()
    if (!body.data.videoReady || body.data.mixReady) throw new Error('Silent delivery readiness mismatch')
    await fs.writeFile(path.join(output, 'export-silent.json'), JSON.stringify(body, null, 2))
  }
  if (!silent && !embedded) {
  if (process.env.CLOSURE_CHECK_CURRENT === 'true') {
    const response = page.waitForResponse(response => response.url().endsWith('/current') && response.request().method() === 'POST')
    await page.locator('.merge-card').filter({ hasText: 'Closure controlled export source' })
      .getByRole('button', { name: '设为当前', exact: true }).click()
    const rejected = await response
    if (rejected.status() !== 409) throw new Error(`Expected stale film rejection, got ${rejected.status()}`)
    await expect(page.getByText('正式成片依赖已变化，请重新导出后再设为当前', { exact: true }).first()).toBeVisible()
    await page.screenshot({ path: path.join(output, 'current-film-stale-desktop.png'), fullPage: true })
    await fs.writeFile(path.join(output, 'current-film-stale.json'), JSON.stringify(await rejected.json(), null, 2))
  }
  await page.screenshot({ path: path.join(output, 'export-missing-dialogue-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.ex-checks').first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(output, 'export-missing-dialogue-mobile.png'), fullPage: true })
  await fs.writeFile(path.join(output, 'export-missing-dialogue.json'), JSON.stringify({
    observedAt: new Date().toISOString(), fixture: 'isolated controlled media; required line 999 missing',
    disabledActions: 3, checks: await page.locator('.ex-checks').first().innerText(),
  }, null, 2))
  }
} finally { await browser.close() }
