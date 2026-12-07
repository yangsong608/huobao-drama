import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/identity-2026-11-29')
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const evidence = { controlled: true, realProvider: false, requests: [], errors: [] }
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.on('pageerror', error => evidence.errors.push(String(error)))
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    await route.fulfill({ response: await route.fetch({ url: new URL(url.pathname + url.search, 'http://127.0.0.1:5696').href }) })
  })
  await page.goto('http://127.0.0.1:5696/drama/1/episode/1', { waitUntil: 'networkidle' })
  await page.evaluate(() => {
    localStorage.setItem('huobao:tours', JSON.stringify(['episode']))
    localStorage.setItem('huobao:workbench:panel:1:1', JSON.stringify({ panel: 'production', prodTab: 'videos' }))
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('.video-task-row[data-sb-id]').first().click()
  const section = page.locator('.specialist-section').first()
  await expect(section).toBeVisible()
  const approval = section.locator('form').first()
  for (const checkbox of await approval.locator('input[type=checkbox]').all()) await checkbox.check()
  await approval.locator('input:not([type=checkbox])').fill('受控需求批准人')
  await approval.locator('textarea').fill('明确指定抬手动作和光幕特效，不改变对白和镜头时长。')
  await approval.getByRole('button', { name: '批准岗位需求', exact: true }).click()
  await expect(section.locator('.specialist-row').first().getByRole('button', { name: 'AI生成附件', exact: true })).toBeVisible()
  for (const row of await section.locator('.specialist-row').all()) {
    await row.getByRole('button', { name: 'AI生成附件', exact: true }).click()
    await expect(row).toContainText('受控AI附件')
    const reviewedPromise = page.waitForResponse(response => /specialist.*review/.test(response.url()) && response.request().method() === 'POST')
    await row.getByRole('button', { name: '导演AI独立复核', exact: true }).click()
    const reviewed = await reviewedPromise
    evidence.requests.push({ url: reviewed.url(), status: reviewed.status(), body: await reviewed.json() })
    assert.equal(reviewed.status(), 200)
    await expect(row).toContainText('ai:director_planner:')
  }
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    const edit = page.locator('#video-tab-edit')
    if (await edit.isVisible()) await edit.click()
    await section.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(output, `specialist-independent-${width}.png`) })
    for (const [index, row] of (await section.locator('.specialist-row').all()).entries()) {
      await row.scrollIntoViewIfNeeded()
      await row.screenshot({ path: path.join(output, `specialist-${index}-${width}.png`) })
    }
  }
  evidence.text = await section.innerText()
  evidence.pass = true
  assert.deepEqual(evidence.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'specialist-review-results.json'), JSON.stringify(evidence, null, 2))
  await browser.close()
}
