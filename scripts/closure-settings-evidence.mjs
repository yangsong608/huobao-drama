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
    await route.fulfill({ response: await route.fetch({ url: new URL(original.pathname + original.search, 'http://127.0.0.1:5696').href }) })
  })
  await page.goto('http://[::1]:3014/settings', { waitUntil: 'networkidle' })
  const close = page.locator('.driver-popover-close-btn')
  if (await close.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) await close.click()
  await page.getByRole('tab', { name: '存储位置', exact: true }).click()
  const section = page.locator('.snapshot-section')
  await expect(section).toBeVisible()
  const downloadPromise = page.waitForEvent('download')
  await section.getByRole('button', { name: '导出设置', exact: true }).click()
  const download = await downloadPromise
  const snapshot = JSON.parse(await fs.readFile(await download.path(), 'utf8'))
  const bindingMismatch = process.env.CLOSURE_BINDING_MISMATCH === 'true'
  if (bindingMismatch) {
    if (!snapshot.crewDrafts.some(draft => draft.modelBindings?.textConfigId)) throw new Error('Missing bound draft fixture')
    snapshot.modelIdentities = []
  }
  const language = snapshot.preferences.find(row => row.key === 'content_language')
  if (language) language.value = language.value === 'ja' ? 'zh' : 'ja'
  else snapshot.preferences.push({ key: 'content_language', value: 'ja' })
  await section.locator('input[type=file]').setInputFiles({ name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(snapshot)) })
  await expect(section.locator('.snapshot-preview')).toContainText('content_language')
  if (bindingMismatch) await expect(section.locator('.snapshot-preview')).toContainText('将清除草稿绑定')
  await section.scrollIntoViewIfNeeded()
  const prefix = bindingMismatch ? 'settings-binding-reset' : 'settings-restore-preview'
  await page.screenshot({ path: path.join(output, `${prefix}-desktop.png`), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await section.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(output, `${prefix}-mobile.png`), fullPage: true })
  const responsePromise = page.waitForResponse(response => response.url().endsWith('/snapshot/restore'))
  await section.getByRole('button', { name: '确认恢复设置', exact: true }).click()
  const response = await responsePromise
  if (response.status() !== 200) throw new Error(await response.text())
  await expect(section.getByRole('status')).toHaveText('设置已恢复')
  const stored = await (await page.request.get('http://127.0.0.1:5696/api/v1/settings/snapshot')).json()
  if (stored.data.preferences.find(row => row.key === 'content_language')?.value !== snapshot.preferences.find(row => row.key === 'content_language').value) throw new Error('Setting not persisted')
  if (bindingMismatch && stored.data.crewDrafts.some(draft => draft.modelBindings?.textConfigId)) throw new Error('Unmatched binding not cleared')
  await fs.writeFile(path.join(output, bindingMismatch ? 'settings-binding-reset-ui.json' : 'settings-restore-ui.json'), JSON.stringify({ isolated: true, bindingMismatch, downloadObserved: true, restored: await response.json(), persistedLanguage: stored.data.preferences.find(row => row.key === 'content_language').value }, null, 2))
} finally { await browser.close() }
