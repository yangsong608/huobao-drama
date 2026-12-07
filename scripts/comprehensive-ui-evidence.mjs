import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'

const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium } = require('playwright')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/comprehensive-2026-11-29')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const results = []
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    await route.fulfill({ response: await route.fetch({ url: new URL(url.pathname + url.search, 'http://127.0.0.1:5696').href }) })
  })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
    for (const [name, url] of [['settings', '/settings'], ['episode', '/drama/1/episode/1']]) {
      const response = await page.goto(`http://127.0.0.1:5696${url}`, { waitUntil: 'networkidle' })
      if (!response?.ok()) throw new Error(`${url}: ${response?.status()}`)
      await page.locator('body').filter({ hasText: /设置|剧|Settings/ }).waitFor({ timeout: 30000 })
      const close = page.locator('.driver-popover-close-btn')
      if (await close.isVisible()) await close.click()
      const text = await page.locator('body').innerText()
      if (text.trim().length < 20) throw new Error('Blank application surface')
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
      await page.screenshot({ path: path.join(output, `${name}-${width}.png`), fullPage: true })
      await fs.writeFile(path.join(output, `${name}-${width}.txt`), text)
      results.push({ name, width, status: response.status(), overflow, textLength: text.length })
    }
    for (const [name, selection] of [['assets', { panel: 'production', prodTab: 'assets' }], ['videos', { panel: 'production', prodTab: 'videos' }], ['export', { panel: 'export' }]]) {
      await page.evaluate(selection => localStorage.setItem('huobao:workbench:panel:1:1', JSON.stringify(selection)), selection)
      await page.reload({ waitUntil: 'networkidle' })
      await page.locator('body').filter({ hasText: /隔离工单验证/ }).waitFor()
      if (name === 'export') {
        const summary = page.locator('.delivery-review > summary')
        await summary.waitFor()
        await summary.click()
        await page.locator('.delivery-review input').first().waitFor()
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
      await page.screenshot({ path: path.join(output, `${name}-${width}.png`), fullPage: true })
      results.push({ name, width, overflow, textLength: (await page.locator('body').innerText()).length })
    }
  }
  const review = page.locator('.delivery-review')
  await review.getByRole('button', { name: '采用当前输入', exact: true }).click()
  await review.locator('input[maxlength="100"]').first().fill('隔离受控验证员')
  await review.locator('textarea[maxlength="6000"]').first().fill('受控无媒体夹具，仅验证正常页面保存复核及输入版本，不作为真实内容听看验收。')
  for (const checkbox of await review.locator('.review-flags input').all()) await checkbox.check()
  const saved = page.waitForResponse(response => response.url().endsWith('/delivery-review') && response.request().method() === 'POST')
  await review.getByRole('button', { name: '保存具名复核', exact: true }).click()
  const response = await saved
  if (response.status() !== 200) throw new Error(await response.text())
  const stored = await (await page.request.get('http://127.0.0.1:5696/api/v1/episodes/1/delivery-review')).json()
  if (!stored.data.current || stored.data.review.reviewer !== '隔离受控验证员') throw new Error('Review did not persist')
  results.push({ action: 'save-controlled-review', status: response.status(), persisted: true, inputHash: stored.data.inputHash })
  await page.screenshot({ path: path.join(output, 'review-saved-390.png'), fullPage: true })
  await page.goto('http://127.0.0.1:5696/settings', { waitUntil: 'networkidle' })
  await page.getByRole('tab', { name: '存储位置', exact: true }).click()
  const snapshotSection = page.locator('.snapshot-section')
  const downloadPromise = page.waitForEvent('download')
  await snapshotSection.getByRole('button', { name: '导出设置', exact: true }).click()
  const download = await downloadPromise
  const snapshot = JSON.parse(await fs.readFile(await download.path(), 'utf8'))
  const preference = snapshot.preferences.find(row => row.key === 'content_language')
  if (preference) preference.value = preference.value === 'ja' ? 'zh' : 'ja'
  else snapshot.preferences.push({ key: 'content_language', value: 'ja' })
  await snapshotSection.locator('input[type=file]').setInputFiles({ name: 'controlled-settings.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(snapshot)) })
  await snapshotSection.locator('.snapshot-preview').waitFor()
  await snapshotSection.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(output, 'settings-restore-390.png'), fullPage: true })
  const restoredPromise = page.waitForResponse(response => response.url().endsWith('/snapshot/restore'))
  await snapshotSection.getByRole('button', { name: '确认恢复设置', exact: true }).click()
  const restored = await restoredPromise
  if (restored.status() !== 200) throw new Error(await restored.text())
  results.push({ action: 'settings-download-preview-restore', status: restored.status(), workspaceFiles: snapshot.workspaceFiles?.length || 0 })
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ isolated: true, providerAccessDisabled: true, results, errors }, null, 2))
  if (errors.length) throw new Error(errors.join('\n'))
} finally { await browser.close() }
