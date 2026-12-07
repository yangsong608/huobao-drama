import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'

const dependencyRoot = process.env.CODEX_NODE_MODULES
if (!dependencyRoot) throw new Error('Set CODEX_NODE_MODULES to the installed browser test dependency directory')
const require = createRequire(path.join(dependencyRoot, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const base = process.env.CLOSURE_UI_URL || 'http://127.0.0.1:3014'
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  if (process.env.CLOSURE_API_URL) await page.route('**/api/**', async route => {
    const original = new URL(route.request().url())
    if (!original.pathname.startsWith('/api/')) { await route.continue(); return }
    const response = await route.fetch({ url: new URL(original.pathname + original.search, process.env.CLOSURE_API_URL).href })
    await route.fulfill({ response })
  })
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  for (const [name, route] of [['settings', '/settings'], ['episode', '/drama/1/episode/1']]) {
    const response = await page.goto(new URL(route, base).href, { waitUntil: 'networkidle', timeout: 60000 })
    if (!response?.ok()) throw new Error(`${route}: HTTP ${response?.status()}`)
    await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true })
    await fs.writeFile(path.join(output, `${name}.txt`), await page.locator('body').innerText())
    if (name === 'settings') {
      if (await page.locator('.driver-popover-close-btn').isVisible()) await page.locator('.driver-popover-close-btn').click()
      await page.getByRole('tab', { name: 'Agent 配置', exact: true }).click()
      if (await page.locator('.driver-popover-close-btn').isVisible()) await page.locator('.driver-popover-close-btn').click()
      await page.getByRole('button', { name: /导演预演/ }).first().click()
      await page.locator('.crew-status').waitFor()
      await page.getByRole('combobox', { name: '岗位选版项目', exact: true }).selectOption('1')
      await page.getByRole('combobox', { name: '项目岗位版本', exact: true }).waitFor()
      if (process.env.CLOSURE_PROFILE_FIXTURE === 'true') {
        const options = page.getByRole('combobox', { name: '项目岗位版本', exact: true }).locator('option')
        const oldVersion = await options.last().getAttribute('value')
        await page.getByRole('combobox', { name: '项目岗位版本', exact: true }).selectOption(oldVersion)
        await page.getByRole('button', { name: '保存项目选择', exact: true }).click()
        await expect(page.getByRole('button', { name: '保存项目选择', exact: true })).toBeDisabled()
        await expect(page.locator('.project-selection')).toContainText(`项目生效 #${oldVersion}`)
        await fs.writeFile(path.join(output, 'project-profile-selection.json'), JSON.stringify({ projectId: 1, pinnedVersionId: Number(oldVersion) }))
      }
      await page.screenshot({ path: path.join(output, 'project-profile-desktop.png'), fullPage: true })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.locator('.project-selection').scrollIntoViewIfNeeded()
      await page.screenshot({ path: path.join(output, 'project-profile-mobile.png'), fullPage: true })
      await page.setViewportSize({ width: 1440, height: 1000 })
      if (process.env.CLOSURE_CAPTURE_DRAFT === 'true') {
        await page.getByRole('button', { name: '保存工作包草稿' }).click()
        await page.locator('.crew-models select').first().waitFor()
      }
      await page.screenshot({ path: path.join(output, 'director-profile-desktop.png'), fullPage: true })
      await fs.writeFile(path.join(output, 'director-profile.txt'), await page.locator('body').innerText())
      await page.setViewportSize({ width: 390, height: 844 })
      await page.screenshot({ path: path.join(output, 'director-profile-mobile.png'), fullPage: true })
      await page.setViewportSize({ width: 1440, height: 1000 })
      if (process.env.CLOSURE_CAPTURE_DRAFT === 'true') {
        await page.locator('.skills-agent-item').filter({ hasText: '摄影' }).click()
        await page.getByRole('button', { name: '保存工作包草稿' }).click()
        await expect(page.getByRole('button', { name: '保存工作包草稿' })).toBeEnabled()
        await page.getByRole('checkbox', { name: '金额预算', exact: true }).check()
        await page.getByRole('spinbutton', { name: '单集上限（分，可留空）' }).fill('1000')
        await page.getByRole('spinbutton', { name: '项目上限（分，可留空）' }).fill('2000')
        await page.getByRole('button', { name: '保存预算草稿' }).click()
        await expect(page.getByRole('button', { name: '保存工作包草稿' })).toBeEnabled()
        await page.getByRole('spinbutton', { name: '项目上限（分，可留空）' }).scrollIntoViewIfNeeded()
        await page.screenshot({ path: path.join(output, 'aggregate-budget-desktop.png'), fullPage: true })
        await page.setViewportSize({ width: 390, height: 844 })
        await page.getByRole('spinbutton', { name: '项目上限（分，可留空）' }).scrollIntoViewIfNeeded()
        await page.screenshot({ path: path.join(output, 'aggregate-budget-mobile.png'), fullPage: true })
        await page.setViewportSize({ width: 1440, height: 1000 })
      }
    }
  }
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ base, errors, observedAt: new Date().toISOString() }, null, 2))
  if (errors.length) throw new Error(errors.join('\n'))
} finally { await browser.close() }
