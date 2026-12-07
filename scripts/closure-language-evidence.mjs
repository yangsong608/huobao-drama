import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/identity-2026-11-29')
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const evidence = { controlled: true, views: [], errors: [], cancelRequests: 0 }
try {
  const page = await browser.newPage()
  await page.addInitScript(() => localStorage.setItem('huobao:tours', JSON.stringify(['episode', 'settings'])))
  page.on('pageerror', error => evidence.errors.push(String(error)))
  page.on('request', request => { if (request.method() !== 'GET' && request.url().includes('content-language')) evidence.cancelRequests++ })
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    await route.fulfill({ response: await route.fetch({ url: new URL(url.pathname + url.search, 'http://127.0.0.1:5696').href }) })
  })
  await page.goto('http://127.0.0.1:5696/drama/1/episode/1', { waitUntil: 'networkidle' })
  await page.locator('.locale-trigger').click()
  await page.getByRole('menuitem', { name: 'English', exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.waitForTimeout(1400)
  assert.equal(await page.evaluate(() => localStorage.getItem('huobao:locale')), null)
  assert.equal(evidence.cancelRequests, 0)
  evidence.cancelPassed = true
  for (const locale of ['zh', 'en', 'ja', 'ko']) {
    await page.evaluate(locale => {
      localStorage.setItem('huobao:locale', locale)
      localStorage.setItem('huobao:workbench:panel:1:1', JSON.stringify({ panel: 'production', prodTab: 'assets' }))
    }, locale)
    await page.reload({ waitUntil: 'networkidle' })
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      const row = page.locator('.asset-resolution-panel .resolution-row').last()
      await row.scrollIntoViewIfNeeded()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
      await page.screenshot({ path: path.join(output, `locale-assets-${locale}-${width}.png`) })
      evidence.views.push({ locale, width, overflow: false })
    }
  }
  assert.deepEqual(evidence.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'language-results.json'), JSON.stringify(evidence, null, 2))
  await browser.close()
}
