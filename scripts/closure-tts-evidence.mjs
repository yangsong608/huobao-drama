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
  await page.goto('http://[::1]:3014/drama/1/episode/1', { waitUntil: 'networkidle' })
  if (await page.locator('.driver-popover-close-btn').isVisible()) await page.locator('.driver-popover-close-btn').click()
  await page.locator('.task-drawer-trigger').click()
  const review = page.getByRole('button', { name: '核对语音提交', exact: true })
  await expect(review).toBeVisible()
  const tourClose = page.locator('.driver-popover-close-btn')
  if (await tourClose.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) await tourClose.click()
  await review.click()
  const note = page.getByLabel('供应商核对依据（5至2000字）')
  const submit = page.getByRole('button', { name: '记录核对并允许重试', exact: true })
  await note.fill('短')
  await expect(submit).toBeDisabled()
  await note.fill('隔离验证：模拟核对依据，仅验证操作与状态流转。')
  await page.screenshot({ path: path.join(output, 'tts-reconciliation-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await note.scrollIntoViewIfNeeded()
  await expect(submit).toBeVisible()
  const bounds = await submit.boundingBox()
  if (!bounds || bounds.x < 0 || bounds.x + bounds.width > 390) throw new Error('Mobile submit overflows viewport')
  await page.screenshot({ path: path.join(output, 'tts-reconciliation-mobile.png'), fullPage: true })
  const responsePromise = page.waitForResponse(response => response.url().includes('/tts-reconciliation') && response.request().method() === 'POST')
  await submit.click()
  const response = await responsePromise
  const result = await response.json()
  if (response.status() !== 200 || result.data.stage !== 'tts.reconciled') throw new Error(JSON.stringify(result))
  await expect(review).toHaveCount(0)
  const stored = await (await page.request.get('http://127.0.0.1:5696/api/v1/episodes/1/task-center')).json()
  const task = stored.data.tasks.find(task => task.id === result.data.id)
  if (task?.stage !== 'tts.reconciled') throw new Error('Reconciliation not persisted')
  await page.screenshot({ path: path.join(output, 'tts-reconciliation-recorded-mobile.png'), fullPage: true })
  await fs.writeFile(path.join(output, 'tts-reconciliation.json'), JSON.stringify({ observedAt: new Date().toISOString(),
    fixture: 'isolated controlled unknown TTS task; external fetch disabled; no provider reconciliation or cost settlement',
    response: result, persistedStage: task.stage, shortNoteRejected: true, mobileSubmitWithinViewport: true }, null, 2))
} finally { await browser.close() }
