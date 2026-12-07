import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const Database = createRequire(path.resolve('backend/package.json'))('better-sqlite3')
const root = process.env.CLOSURE_ROOT
assert.ok(path.basename(root || '').startsWith('huobao-closure-'), 'Isolated fixture root required')
const base = process.env.CLOSURE_BASE || 'http://127.0.0.1:5697'
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/export-gate-2026-11-29')
await fs.mkdir(output, { recursive: true })
const db = new Database(path.join(root, 'test.sqlite3'))
const at = new Date().toISOString()
const episode = db.prepare('SELECT * FROM episodes WHERE id=1').get()
const inserted = db.prepare(`INSERT INTO storyboard_lines(episode_id,drama_id,line_no,text,status,created_at,updated_at)
  VALUES(1,?,999,'必需对白验收缺句','pending',?,?)`).run(episode.drama_id, at, at)
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const result = { realProvider: false, isolatedFixture: true, otherBlockersPresent: true, responses: [], errors: [] }
page.on('pageerror', error => result.errors.push(String(error)))
async function get(route) {
  const response = await page.request.get(base + '/api/v1' + route)
  assert.equal(response.status(), 200)
  return (await response.json()).data
}
try {
  const before = { exports: await get('/episodes/1/exports'), films: await get('/episodes/1/films') }
  const checks = await get('/episodes/1/export-checks')
  assert.equal(checks.lines.ok, false)
  assert.equal(checks.lines.total, 1)
  assert.equal(checks.lines.ready, 0)
  result.checks = checks
  for (const kind of ['video', 'mix', 'stems']) {
    const response = await page.request.post(base + '/api/v1/episodes/1/exports', { data: { kind, subtitle_mode: 'none' } })
    assert.equal(response.status(), 409)
    result.responses.push({ kind, status: response.status(), body: await response.json() })
  }
  await page.addInitScript(() => { localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['episode'])) })
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(base + '/drama/1/episode/1?panel=export', { waitUntil: 'networkidle' })
    const stage = page.locator('.ex-stage')
    await expect(stage.locator('.ex-checks').first()).toContainText('0/1')
    await expect(stage.locator('.ex-start')).toHaveCount(3)
    for (const button of await stage.locator('.ex-start').all()) await expect(button).toBeDisabled()
    await stage.locator('.ex-checks').first().scrollIntoViewIfNeeded()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    await page.screenshot({ path: path.join(output, `missing-required-${width}.png`) })
  }
  await page.route('**/api/v1/episodes/1/export-checks', route => route.fulfill({ status: 503,
    contentType: 'application/json', body: JSON.stringify({ code: 503, message: '受控导出检查暂不可用' }) }))
  const stage = page.locator('.ex-stage')
  await stage.locator('.ex-card-head button').first().click()
  await expect(stage.locator('.ex-alert').first()).toContainText('受控导出检查暂不可用')
  await page.screenshot({ path: path.join(output, 'checks-unavailable-390.png') })
  await page.unroute('**/api/v1/episodes/1/export-checks')
  await stage.locator('.ex-card-head button').first().click()
  await expect(stage.locator('.ex-alert')).toHaveCount(0)
  await expect(stage.locator('.ex-checks').first()).toContainText('0/1')
  await page.screenshot({ path: path.join(output, 'checks-recovered-390.png') })
  assert.deepEqual({ exports: await get('/episodes/1/exports'), films: await get('/episodes/1/films') }, before)
  assert.deepEqual(result.errors, [])
  result.refreshRecovered = true
  result.exportsAndFilmsUnchanged = true
} finally {
  db.prepare('DELETE FROM storyboard_lines WHERE id=?').run(Number(inserted.lastInsertRowid))
  db.close()
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2))
  await browser.close()
}
