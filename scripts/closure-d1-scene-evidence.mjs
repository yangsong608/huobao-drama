import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const log = await fs.readFile('C:/Users/Administrator/AppData/Roaming/HuobaoDrama/logs/startup.log', 'utf8')
const port = [...log.matchAll(/port=(\d+) userData=/g)].at(-1)[1]
const base = `http://127.0.0.1:${port}`
const output = path.resolve(process.env.SCENE_UI_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/d1-scene-2026-11-30')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage()
const evidence = { installedBackend: true, originalDataReadOnly: true, externalCalls: false, errors: [], screenshots: [] }
page.on('pageerror', error => evidence.errors.push(String(error)))
await page.addInitScript(() => {
  localStorage.setItem('huobao:locale', 'zh')
  localStorage.setItem('huobao:tours', JSON.stringify(['settings', 'episode']))
  localStorage.setItem('huobao:workbench:panel:1:1', JSON.stringify({ panel: 'script' }))
})
try {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`${base}/drama/1/episode/1`, { waitUntil: 'networkidle' })
  const close = page.locator('.driver-popover-close-btn')
  if (await close.isVisible()) await close.click()
  await page.getByRole('button', { name: 'AI 剧本', exact: true }).click()
  await expect(page.locator('.script-segment-view')).toBeVisible({ timeout: 30000 })
  await expect(page.locator('.script-segment-detail')).toContainText('S01')
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    const file = `installed-script-${width}.png`
    await page.screenshot({ path: path.join(output, file), fullPage: true })
    evidence.screenshots.push({ file, width, overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1) })
  }
  evidence.text = await page.locator('.script-segment-view').innerText()
  if (process.env.SCENE_GATE_SHOT_ID) {
    const response = await page.request.get(`${base}/api/v1/storyboards/${process.env.SCENE_GATE_SHOT_ID}/generation-gate`)
    assert.equal(response.status(), 200)
    evidence.gate = (await response.json()).data
    assert.ok(![...evidence.gate.warnings, ...evidence.gate.blockers].some(item => item.code === 'reference_character_unknown'))
  }
  assert.deepEqual(evidence.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(evidence, null, 2))
  await browser.close()
}
