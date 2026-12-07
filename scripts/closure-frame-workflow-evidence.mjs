import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const fixture = JSON.parse(await fs.readFile(path.join(process.env.CLOSURE_ROOT, 'frame-fixture.json'), 'utf8'))
const output = path.resolve(process.env.CLOSURE_EVIDENCE_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/frame-workflow-2026-11-29')
await fs.mkdir(output, { recursive: true })
const base = 'http://127.0.0.1:5696'
const browser = await chromium.launch({ headless: true })
const result = { controlledPng: true, realProvider: false, errors: [] }
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
page.on('pageerror', error => result.errors.push(String(error)))
const get = async id => {
  const episode = id === fixture.otherShotId ? fixture.otherEpisodeId : 1
  const rows = (await (await page.request.get(`${base}/api/v1/episodes/${episode}/storyboards`)).json()).data
  return rows.find(row => row.id === id)
}
try {
  const other = await get(fixture.otherShotId)
  await page.addInitScript(() => {
    localStorage.setItem('huobao:locale', 'zh')
    localStorage.setItem('huobao:tours', JSON.stringify(['episode']))
    localStorage.setItem('huobao:workbench:panel:1:1', JSON.stringify({ panel: 'production', prodTab: 'videos' }))
  })
  await page.goto(base + '/drama/1/episode/1', { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.setItem('huobao:workbench:panel:1:1', JSON.stringify({ panel: 'production', prodTab: 'videos' })))
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator(`.video-task-row[data-sb-id="${fixture.shots[1]}"]`).click()
  const card = page.locator('.frame-asset-card').filter({ has: page.locator(`img[src*="closure-frame-ui.png"]`) })
  await expect(card).toBeVisible()
  const before = await get(fixture.shots[1])
  await card.locator('img').click()
  assert.equal((await get(fixture.shots[1])).first_frame_image, before.first_frame_image)
  await page.keyboard.press('Escape')
  const response = page.waitForResponse(response => response.url().endsWith(`/storyboards/${fixture.shots[1]}/first-frame`) && response.request().method() === 'POST')
  await card.getByRole('button', { name: '设为首帧', exact: true }).click()
  assert.equal((await response).status(), 200)
  const adopted = await get(fixture.shots[1])
  assert.equal(adopted.first_frame_image, fixture.url)
  assert.equal(adopted.final_prompt_override, before.final_prompt_override)
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator(`.video-task-row[data-sb-id="${fixture.shots[1]}"]`).click()
  await expect(page.locator('.frame-asset-current-thumb').last()).toBeVisible()
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    const edit = page.locator('#video-tab-edit')
    if (await edit.isVisible()) await edit.click()
    await card.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(output, `adopted-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  }
  const wrong = await page.request.post(`${base}/api/v1/storyboards/${fixture.otherShotId}/first-frame`, { data: {
    asset_id: fixture.assetId, expected_first_frame: other.first_frame_image || null, expected_revision: other.first_frame_revision || 0 } })
  assert.equal(wrong.status(), 400)
  assert.deepEqual(await get(fixture.otherShotId), other)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const concurrent = await browser.newPage()
  const cleared = await concurrent.request.post(`${base}/api/v1/storyboards/${fixture.shots[1]}/first-frame`, { data: {
    asset_id: null, expected_first_frame: adopted.first_frame_image, expected_revision: adopted.first_frame_revision } })
  assert.equal(cleared.status(), 200)
  const rejected = page.waitForResponse(response => response.url().endsWith(`/storyboards/${fixture.shots[1]}/first-frame`) && response.request().method() === 'POST')
  await page.getByRole('button', { name: '清除首帧', exact: true }).click()
  assert.equal((await rejected).status(), 409)
  const actual = await get(fixture.shots[1])
  assert.equal(actual.first_frame_image, null)
  assert.equal(actual.final_prompt_override, before.final_prompt_override)
  await page.screenshot({ path: path.join(output, 'stale-selection-rejected.png') })
  result.staleSelectionRejected = true
  await concurrent.close()
  result.previewDidNotAdopt = true
  result.explicitAdoption = true
  result.reloadPersisted = true
  result.manualPromptUnchanged = true
  result.crossEpisodeRejected = true
  result.selection = adopted.first_frame_image
  assert.deepEqual(result.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2))
  await browser.close()
}
