import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const Database = createRequire(path.resolve('backend/package.json'))('better-sqlite3')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/delivery-review-2026-11-29')
await fs.mkdir(output, { recursive: true })
const base = 'http://127.0.0.1:5696'
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const result = { controlledMedia: true, realContentReview: false, operations: [], errors: [] }
page.on('pageerror', error => result.errors.push(String(error)))
async function get(route) { const response = await page.request.get(base + '/api/v1' + route); assert.equal(response.status(), 200); return (await response.json()).data }
async function submit(form, button, route, status) {
  const pending = page.waitForResponse(response => response.url().endsWith(route) && response.request().method() === 'POST')
  await form.getByRole('button', { name: button, exact: true }).click()
  const response = await pending
  assert.equal(response.status(), status, await response.text())
  result.operations.push({ route, status })
}
try {
  await page.addInitScript(() => { localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['episode'])) })
  const films = await get('/episodes/1/films')
  const film = films.films.find(row => row.title === 'Closure controlled export source')
  assert.ok(film)
  const exportsBefore = await get('/episodes/1/exports')
  const rejected = await page.request.post(base + '/api/v1/episodes/1/exports', { data: { kind: 'video', subtitle_mode: 'none' } })
  assert.equal(rejected.status(), 409)
  assert.deepEqual(await get('/episodes/1/exports'), exportsBefore)
  result.unreviewedExportRejected = true
  await page.goto(base + '/drama/1/episode/1?panel=export', { waitUntil: 'networkidle' })
  const review = page.locator('.delivery-review')
  await review.locator(':scope > summary').click()
  await expect(review.getByText('当前输入待复核', { exact: true })).toBeVisible()
  const form = review.locator(':scope > form')
  await form.getByLabel('复核者', { exact: true }).fill('受控流程验证员')
  await form.getByLabel('复核依据', { exact: true }).fill('仅验证技术流程，合成色块和音调不作为真实内容签验。')
  for (const checkbox of await form.locator('.review-flags input').all()) await checkbox.check()
  const state = await get('/episodes/1/delivery-review')
  const database = new Database(path.join(process.env.CLOSURE_ROOT, 'test.sqlite3'))
  const line = database.prepare('SELECT id,text FROM storyboard_lines WHERE episode_id=1 AND deleted_at IS NULL').get()
  database.prepare('UPDATE storyboard_lines SET text=? WHERE id=?').run(line.text + '变化', line.id)
  database.close()
  await submit(form, '保存具名复核', '/episodes/1/delivery-review', 400)
  await expect(review.getByRole('alert')).toContainText('输入已变化')
  await expect(form.getByLabel('复核者', { exact: true })).toHaveValue('受控流程验证员')
  await review.getByRole('button', { name: '采用当前输入', exact: true }).click()
  for (const checkbox of await form.locator('.review-flags input').all()) await expect(checkbox).not.toBeChecked()
  for (const checkbox of await form.locator('.review-flags input').all()) await checkbox.check()
  await submit(form, '保存具名复核', '/episodes/1/delivery-review', 200)
  result.staleDraftPreserved = true
  result.adoptClearedOldConfirmations = true
  const legacy = review.locator('details').filter({ has: page.locator('summary', { hasText: '历史成片审核迁移' }) }).last()
  await legacy.locator(':scope > summary').click()
  const legacyForm = legacy.locator('form')
  await legacyForm.locator('select').selectOption(String(film.id))
  await legacyForm.getByLabel('复核者', { exact: true }).fill('受控历史验证员')
  await legacyForm.getByLabel('全片听看及来源依据', { exact: true }).fill('仅验证清单保存，色块音调不含真实对白，不能用于内容验收。')
  await submit(legacyForm, '保存历史成片审核', `/films/${film.id}/legacy-review`, 400)
  await expect(review.getByRole('alert')).toContainText('缺少必需台词')
  await legacyForm.getByLabel('此文件实际包含该句', { exact: true }).check()
  await legacyForm.getByLabel('终点（毫秒）', { exact: true }).fill('99999')
  await submit(legacyForm, '保存历史成片审核', `/films/${film.id}/legacy-review`, 400)
  await expect(review.getByRole('alert')).toContainText('时间窗不符')
  await legacyForm.getByLabel('终点（毫秒）', { exact: true }).fill('1000')
  await submit(legacyForm, '保存历史成片审核', `/films/${film.id}/legacy-review`, 200)
  result.legacyMissingLineRejected = true
  result.legacyInvalidWindowRejected = true
  result.controlledManifestSaved = true
  await page.reload({ waitUntil: 'networkidle' })
  await review.locator(':scope > summary').click()
  await expect(form.getByLabel('复核者', { exact: true })).toHaveValue('受控流程验证员')
  await legacy.locator(':scope > summary').click()
  await legacyForm.locator('select').selectOption(String(film.id))
  await expect(legacyForm.getByLabel('复核者', { exact: true })).toHaveValue('受控历史验证员')
  await expect(legacyForm.getByLabel('终点（毫秒）', { exact: true })).toHaveValue('1000')
  const changed = new Database(path.join(process.env.CLOSURE_ROOT, 'test.sqlite3'))
  changed.prepare('UPDATE storyboard_lines SET text=? WHERE id=?').run(line.text + '再次变化', line.id)
  changed.close()
  await submit(legacyForm, '保存历史成片审核', `/films/${film.id}/legacy-review`, 400)
  await expect(review.getByRole('alert')).toContainText('输入已变化')
  await expect(legacyForm.getByLabel('全片听看及来源依据', { exact: true })).toHaveValue('仅验证清单保存，色块音调不含真实对白，不能用于内容验收。')
  result.reloadDraftPersisted = true
  result.staleLegacyRejectedAndPreserved = true
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await legacyForm.getByRole('button', { name: '保存历史成片审核' }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(output, `legacy-review-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  }
  result.inputChanged = state.inputHash !== (await get('/episodes/1/delivery-review')).inputHash
  assert.deepEqual(result.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2))
  await browser.close()
}
