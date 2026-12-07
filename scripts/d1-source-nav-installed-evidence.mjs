import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'

const dependencyRoot = process.env.CODEX_NODE_MODULES
if (!dependencyRoot) throw new Error('Set CODEX_NODE_MODULES to the browser test dependency directory')
const { chromium, expect } = createRequire(path.join(dependencyRoot, 'playwright/package.json'))('playwright/test')

const startupLog = await fs.readFile('C:/Users/Administrator/AppData/Roaming/HuobaoDrama/logs/startup.log', 'utf8')
const port = [...startupLog.matchAll(/port=(\d+) userData=/g)].at(-1)?.[1]
assert.ok(port, 'Installed app startup port not found')
const base = `http://127.0.0.1:${port}`
const output = path.resolve(
  process.env.SOURCE_NAV_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/d1-source-nav-2026-11-30',
)
await fs.mkdir(output, { recursive: true })

const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const evidence = {
  installedBackend: true,
  originalDataReadOnly: true,
  externalCalls: false,
  base,
  screenshots: [],
  errors: [],
}
page.on('pageerror', error => evidence.errors.push(String(error)))

await page.addInitScript(() => {
  localStorage.setItem('huobao:locale', 'zh')
  localStorage.setItem('huobao:tours', JSON.stringify(['settings', 'episode']))
  localStorage.setItem('huobao:workbench:panel:1:1', JSON.stringify({ panel: 'script' }))
})

try {
  const health = await page.request.get(`${base}/api/v1/health`)
  assert.equal(health.status(), 200)
  await page.goto(`${base}/drama/1/episode/1`, { waitUntil: 'networkidle' })
  const close = page.locator('.driver-popover-close-btn')
  if (await close.isVisible()) await close.click()

  const assets = page.locator('.pipe-item-sub').filter({ hasText: '资产制作' }).first()
  const videos = page.locator('.pipe-item-sub').filter({ hasText: '视频制作' }).first()
  await expect(assets).toBeVisible()
  await assets.click()
  await expect(assets).toHaveClass(/active/)
  await expect(page.locator('.content-panel')).toContainText('资产制作')
  const assetsShot = 'assets-active-1440.png'
  await page.screenshot({ path: path.join(output, assetsShot), fullPage: true })
  evidence.screenshots.push(assetsShot)

  await videos.click()
  await expect(videos).toHaveClass(/active/)
  await expect(page.locator('.content-panel')).toContainText('视频制作')
  const videosShot = 'videos-active-1440.png'
  await page.screenshot({ path: path.join(output, videosShot), fullPage: true })
  evidence.screenshots.push(videosShot)

  const d1Entry = page.locator('.director-gate-btn').filter({ hasText: 'D1 镜头预演' }).first()
  await expect(d1Entry).toBeVisible()
  await d1Entry.click()
  const dialog = page.locator('.v2-preview-dialog')
  await expect(dialog).toBeVisible()
  const summary = dialog.locator('.v2-preview-summary').first()
  await expect(summary).toBeVisible({ timeout: 30000 })
  await expect(summary).toContainText('门禁 通过')
  await expect(summary).toContainText('输入依赖已变更')
  evidence.d1Summary = await summary.innerText()
  const d1Shot = 'd1-preview-1440.png'
  await page.screenshot({ path: path.join(output, d1Shot), fullPage: true })
  evidence.screenshots.push(d1Shot)

  const response = await page.request.get(`${base}/api/v1/storyboard-v2/director-plans/38`)
  assert.equal(response.status(), 200)
  const plan = (await response.json()).data
  evidence.plan38 = {
    status: plan.status,
    gate: plan.gate,
    sourceRuleErrors: plan.issues.filter(issue =>
      ['D1-SOURCE', 'D1-DERIV'].includes(issue.ruleId) && issue.severity === 'error'),
    sourceRuleWarnings: plan.issues.filter(issue =>
      ['D1-SOURCE', 'D1-DERIV'].includes(issue.ruleId) && issue.severity === 'warning'),
  }
  assert.equal(plan.gate.errorCount, 0)
  assert.deepEqual(evidence.plan38.sourceRuleErrors, [])

  await page.setViewportSize({ width: 390, height: 844 })
  const mobileShot = 'd1-preview-390.png'
  await page.screenshot({ path: path.join(output, mobileShot), fullPage: true })
  evidence.screenshots.push(mobileShot)
  evidence.mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
  assert.equal(evidence.mobileOverflow, false)
  assert.deepEqual(evidence.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(evidence, null, 2))
  await browser.close()
}
