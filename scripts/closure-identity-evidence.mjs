import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium } = require('playwright')
const fixture = JSON.parse(await fs.readFile(path.join(process.env.CLOSURE_ROOT, 'identity-fixture.json'), 'utf8'))
const output = path.resolve(process.env.CLOSURE_EVIDENCE_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/identity-2026-11-29')
await fs.mkdir(output, { recursive: true })
const base = 'http://127.0.0.1:5696'
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const evidence = { isolated: true, realProvider: false, operations: [], screenshots: [], errors: [] }
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  await page.addInitScript(() => localStorage.setItem('huobao:tours', JSON.stringify(['episode'])))
  page.on('pageerror', error => evidence.errors.push(String(error)))
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    await route.fulfill({ response: await route.fetch({ url: new URL(url.pathname + url.search, base).href }) })
  })
  const getRows = async id => (await (await page.request.get(`${base}/api/v1/episodes/${id}/asset-resolutions`)).json()).data
  evidence.before = await getRows(1)
  evidence.otherBefore = await getRows(fixture.secondEpisodeId)
  await page.goto(`${base}/drama/1/episode/1`, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.setItem('huobao:workbench:panel:1:1', JSON.stringify({ panel: 'production', prodTab: 'assets' })))
  await page.reload({ waitUntil: 'networkidle' })
  const close = page.locator('.driver-popover-close-btn')
  if (await close.isVisible()) await close.click()
  const panel = page.locator('.asset-resolution-panel')
  await panel.waitFor()
  await close.waitFor({ state: 'visible', timeout: 5000 }).then(() => close.click(), () => {})
  const rowFor = item => panel.locator('.resolution-row').filter({ has: page.locator('p', { hasText: `验收-${item.command}` }) })
    .filter({ has: page.locator('strong', { hasText: `验收-${item.kind}` }) })
  for (const item of fixture.rows) {
    if (evidence.before.find(entry => entry.key === item.key)?.status === 'resolved') continue
    const row = rowFor(item)
    await row.locator('select').first().selectOption(item.command)
    if (item.command === 'reuse') await row.locator('select').nth(1).selectOption(String(item.candidateId))
    await row.locator('textarea').fill(`正常UI验收：${item.kind} ${item.command}，确认实体依据`)
    // Simulate another operator changing candidates after this draft was captured.
    if (item === fixture.rows[0]) {
      const pending = evidence.before.find(entry => entry.key === item.key)
      const Database = createRequire(path.resolve('backend/package.json'))('better-sqlite3')
      const database = new Database(path.join(process.env.CLOSURE_ROOT, 'test.sqlite3'))
      const stored = JSON.parse(database.prepare('SELECT value FROM app_settings WHERE key = ?').get(item.key).value)
      stored.revision++
      database.prepare('UPDATE app_settings SET value = ? WHERE key = ?').run(JSON.stringify(stored), item.key)
      database.close()
      const rejectedPromise = page.waitForResponse(response => response.url().endsWith('/asset-resolutions') && response.request().method() === 'POST')
      await row.getByRole('button', { name: '确认处置', exact: true }).click()
      const rejected = await rejectedPromise
      assert.ok(rejected.status() >= 400)
      assert.match(await panel.locator('[role=alert]').innerText(), /变化|刷新/)
      assert.match(await row.locator('textarea').inputValue(), /确认实体依据/)
      evidence.operations.push({ action: 'stale-revision-rejected', status: rejected.status(), revision: pending.revision, draftPreserved: true })
      await panel.getByRole('button', { name: '刷新', exact: true }).click()
      await row.getByRole('button', { name: '保留填写并采用当前候选版本', exact: true }).click()
    }
    const savedPromise = page.waitForResponse(response => response.url().endsWith('/asset-resolutions') && response.request().method() === 'POST')
    await row.getByRole('button', { name: '确认处置', exact: true }).click()
    const saved = await savedPromise
    assert.equal(saved.status(), 200, await saved.text())
    await row.locator('form').waitFor({ state: 'detached' })
    const persisted = (await getRows(1)).find(entry => entry.key === item.key)
    assert.equal(persisted.resolution.command, item.command)
    if (item.command === 'reuse') assert.equal(persisted.resolution.assetId, item.candidateId)
    if (item.command === 'create') assert.notEqual(persisted.resolution.assetId, item.candidateId)
    evidence.operations.push({ kind: item.kind, command: item.command, status: saved.status(), resolution: persisted.resolution })
  }
  await panel.locator('details > summary').click()
  const form = panel.locator('details form')
  await form.locator('select').nth(0).selectOption('characters')
  await form.locator('select').nth(1).selectOption('animals')
  await form.locator('input').nth(0).fill(String(fixture.rows.find(item => item.kind === 'characters').candidateId))
  await form.locator('input').nth(1).fill(String(fixture.rows.find(item => item.kind === 'animals').candidateId))
  await form.locator('textarea').fill('受控故事实体关系，经用户明确确认')
  const linkedPromise = page.waitForResponse(response => response.url().endsWith('/asset-identities') && response.request().method() === 'POST')
  await form.getByRole('button', { name: '记录实体关系', exact: true }).click()
  assert.equal((await linkedPromise).status(), 200)
  await page.reload({ waitUntil: 'networkidle' })
  evidence.after = await getRows(1)
  assert.deepEqual(await getRows(fixture.secondEpisodeId), evidence.otherBefore)
  evidence.operations.push({ action: 'reload-and-cross-episode-isolation', persisted: true, otherEpisodeUnchanged: true })
  const Database = createRequire(path.resolve('backend/package.json'))('better-sqlite3')
  const database = new Database(path.join(process.env.CLOSURE_ROOT, 'test.sqlite3'), { readonly: true })
  evidence.protectedAssets = fixture.rows.filter(item => item.command === 'reuse').map(item => {
    const table = item.kind === 'characters' ? 'characters' : item.kind === 'scenes' ? 'scenes' : 'props'
    const asset = database.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(item.candidateId)
    assert.equal(item.kind === 'scenes' ? asset.prompt : asset.description, '人工保留描述')
    return { kind: item.kind, asset }
  })
  database.close()
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
    await panel.scrollIntoViewIfNeeded()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    await page.screenshot({ path: path.join(output, `six-kinds-${width}.png`) })
    for (const item of fixture.rows.filter(entry => entry.command === 'reuse')) {
      const row = rowFor(item)
      await row.scrollIntoViewIfNeeded()
      await row.screenshot({ path: path.join(output, `${item.kind}-${width}.png`) })
    }
    evidence.screenshots.push({ width, overflow: false })
  }
  assert.deepEqual(evidence.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(evidence, null, 2))
  await browser.close()
}
