import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium } = require('playwright')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/identity-2026-11-29')
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const evidence = { packagedBackend: true, installedApplication: false, port: 5697, results: [], errors: [] }
try {
  const page = await browser.newPage()
  await page.addInitScript(() => localStorage.setItem('huobao:tours', JSON.stringify(['home', 'settings'])))
  page.on('pageerror', error => evidence.errors.push(String(error)))
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    for (const view of ['/', '/settings']) {
      const response = await page.goto(`http://127.0.0.1:5697${view}`, { waitUntil: 'networkidle' })
      assert.equal(response.status(), 200)
      assert.ok((await page.locator('body').innerText()).trim().length > 20)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
      await page.screenshot({ path: path.join(output, `packaged-${view === '/' ? 'home' : 'settings'}-${width}.png`) })
      evidence.results.push({ width, view, status: response.status(), overflow: false })
    }
  }
  assert.deepEqual(evidence.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'packaged-results.json'), JSON.stringify(evidence, null, 2))
  await browser.close()
}
